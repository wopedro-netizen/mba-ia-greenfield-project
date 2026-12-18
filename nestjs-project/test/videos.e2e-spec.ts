import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../src/common/filters/validation-exception.filter';
import { MailService } from '../src/mail/mail.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { generateSampleMedia } from '../src/test/media-fixtures';
import { putPart } from '../src/test/upload-helpers';
import { waitFor } from '../src/test/wait-for';
import { Video } from '../src/videos/entities/video.entity';
import { WorkerModule } from '../src/worker.module';

const GiB = 1024 ** 3;

describe('Videos (e2e)', () => {
  let app: INestApplication<App>;
  let worker: TestingModule;
  let dataSource: DataSource;
  let throttlerStorage: ThrottlerStorageService;
  let userCounter = 0;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(
      new DomainExceptionFilter(),
      new ValidationExceptionFilter(),
    );
    await app.init();

    dataSource = moduleFixture.get(DataSource);
    throttlerStorage =
      moduleFixture.get<ThrottlerStorageService>(ThrottlerStorage);

    // The real consumer, in this process and on the test queue prefix
    worker = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await worker.init();
  });

  afterAll(async () => {
    await worker.close();
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    throttlerStorage.storage.clear();
  });

  function http() {
    return request(app.getHttpServer());
  }

  async function loginNewUser(): Promise<string> {
    const email = `videos_e2e_${++userCounter}@example.com`;
    const password = 'password123';
    const mailService = app.get(MailService);
    let token = '';
    jest
      .spyOn(mailService, 'sendConfirmationEmail')
      .mockImplementationOnce(async (_e: string, _n: string, t: string) => {
        token = t;
      });
    await http().post('/auth/register').send({ email, password }).expect(201);
    await http().get('/auth/confirm-email').query({ token }).expect(204);
    const res = await http()
      .post('/auth/login')
      .send({ email, password })
      .expect(200);
    return res.body.access_token as string;
  }

  describe('POST /videos', () => {
    it('returns 201 and registers a draft in the channel of the user', async () => {
      const token = await loginNewUser();

      const res = await http()
        .post('/videos')
        .auth(token, { type: 'bearer' })
        .send({
          filename: 'Holiday.mp4',
          content_type: 'video/mp4',
          size_bytes: 40 * 1024 * 1024,
        })
        .expect(201);

      expect(res.body).toEqual({
        public_id: expect.stringMatching(/^[A-Za-z0-9_-]{11}$/),
        title: 'Holiday',
        status: 'draft',
        upload: { part_size: 16 * 1024 * 1024, part_count: 3 },
      });
      const video = await dataSource.getRepository(Video).findOneOrFail({
        where: { public_id: res.body.public_id },
        relations: { channel: { user: true } },
      });
      expect(video.status).toBe('draft');
      expect(video.upload_id).toEqual(expect.any(String));
      expect(video.channel.user.email).toContain('videos_e2e_');
    });

    it('accepts exactly 10 GiB and refuses one byte more', async () => {
      const token = await loginNewUser();
      const body = { filename: 'big.mkv', content_type: 'video/x-matroska' };

      const accepted = await http()
        .post('/videos')
        .auth(token, { type: 'bearer' })
        .send({ ...body, size_bytes: 10 * GiB })
        .expect(201);
      const refused = await http()
        .post('/videos')
        .auth(token, { type: 'bearer' })
        .send({ ...body, size_bytes: 10 * GiB + 1 })
        .expect(400);

      expect(accepted.body.upload.part_count).toBe(640);
      expect(refused.body.error).toBe('VALIDATION_ERROR');
    });

    it('returns 400 for an unsupported content type and unknown fields', async () => {
      const token = await loginNewUser();

      const res = await http()
        .post('/videos')
        .auth(token, { type: 'bearer' })
        .send({
          filename: 'notes.txt',
          content_type: 'text/plain',
          size_bytes: 10,
          status: 'ready',
        })
        .expect(400);

      expect(res.body.error).toBe('VALIDATION_ERROR');
      expect(res.body.message).toEqual(
        expect.arrayContaining([
          expect.stringContaining('content_type'),
          expect.stringContaining('status'),
        ]),
      );
    });

    it('returns 401 without an access token', async () => {
      await http()
        .post('/videos')
        .send({ filename: 'a.mp4', content_type: 'video/mp4', size_bytes: 1 })
        .expect(401);
    });
  });

  async function startUpload(
    token: string,
    file: Buffer,
  ): Promise<{ public_id: string }> {
    const res = await http()
      .post('/videos')
      .auth(token, { type: 'bearer' })
      .send({
        filename: 'clip.mp4',
        content_type: 'video/mp4',
        size_bytes: file.length,
      })
      .expect(201);
    return res.body as { public_id: string };
  }

  describe('upload flow', () => {
    const file = Buffer.from('not a real video, enough for the upload');

    it('lists stored parts, signs part URLs and completes with 202', async () => {
      const token = await loginNewUser();
      const { public_id } = await startUpload(token, file);

      const empty = await http()
        .get(`/videos/${public_id}/upload`)
        .auth(token, { type: 'bearer' })
        .expect(200);
      expect(empty.body).toEqual({
        part_size: 16 * 1024 * 1024,
        part_count: 1,
        uploaded_parts: [],
      });

      const urls = await http()
        .post(`/videos/${public_id}/upload/part-urls`)
        .auth(token, { type: 'bearer' })
        .send({ part_numbers: [1] })
        .expect(200);
      expect(urls.body.expires_in).toBe(3600);
      expect(urls.body.parts).toEqual([
        { part_number: 1, size_bytes: file.length, url: expect.any(String) },
      ]);
      await expect(putPart(urls.body.parts[0].url, file)).resolves.toBe(200);

      const stored = await http()
        .get(`/videos/${public_id}/upload`)
        .auth(token, { type: 'bearer' })
        .expect(200);
      expect(stored.body.uploaded_parts).toEqual([
        { part_number: 1, size_bytes: file.length },
      ]);

      const completed = await http()
        .post(`/videos/${public_id}/upload/complete`)
        .auth(token, { type: 'bearer' })
        .expect(202);
      expect(completed.body).toEqual({ public_id, status: 'processing' });

      const repeated = await http()
        .post(`/videos/${public_id}/upload/complete`)
        .auth(token, { type: 'bearer' })
        .expect(202);
      expect(repeated.body.status).toBe('processing');

      const closed = await http()
        .get(`/videos/${public_id}/upload`)
        .auth(token, { type: 'bearer' })
        .expect(409);
      expect(closed.body.error).toBe('VIDEO_UPLOAD_CLOSED');
    });

    it('returns 409 VIDEO_UPLOAD_INCOMPLETE when parts are missing', async () => {
      const token = await loginNewUser();
      const { public_id } = await startUpload(token, file);

      const res = await http()
        .post(`/videos/${public_id}/upload/complete`)
        .auth(token, { type: 'bearer' })
        .expect(409);

      expect(res.body.error).toBe('VIDEO_UPLOAD_INCOMPLETE');
      const video = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ public_id });
      expect(video.status).toBe('draft');
    });

    it('validates part numbers', async () => {
      const token = await loginNewUser();
      const { public_id } = await startUpload(token, file);
      const partUrls = (body: object) =>
        http()
          .post(`/videos/${public_id}/upload/part-urls`)
          .auth(token, { type: 'bearer' })
          .send(body);

      const outside = await partUrls({ part_numbers: [2] }).expect(400);
      expect(outside.body.error).toBe('INVALID_PART_NUMBER');

      for (const part_numbers of [[], [0], [1, 1], [1.5]]) {
        const invalid = await partUrls({ part_numbers }).expect(400);
        expect(invalid.body.error).toBe('VALIDATION_ERROR');
      }
    });

    it('answers 404 to anyone who is not the owner', async () => {
      const owner = await loginNewUser();
      const other = await loginNewUser();
      const { public_id } = await startUpload(owner, file);

      const calls = [
        () => http().get(`/videos/${public_id}/upload`),
        () =>
          http()
            .post(`/videos/${public_id}/upload/part-urls`)
            .send({ part_numbers: [1] }),
        () => http().post(`/videos/${public_id}/upload/complete`),
      ];
      for (const call of calls) {
        const res = await call().auth(other, { type: 'bearer' }).expect(404);
        expect(res.body.error).toBe('VIDEO_NOT_FOUND');
      }
    });

    it('returns 401 without an access token', async () => {
      await http().get('/videos/abcdefghijk/upload').expect(401);
      await http()
        .post('/videos/abcdefghijk/upload/part-urls')
        .send({ part_numbers: [1] })
        .expect(401);
      await http().post('/videos/abcdefghijk/upload/complete').expect(401);
    });
  });

  describe('processing, streaming and download', () => {
    const { mp4 } = generateSampleMedia();

    async function uploadVideo(
      token: string,
      file: Buffer,
      filename: string,
    ): Promise<string> {
      const created = await http()
        .post('/videos')
        .auth(token, { type: 'bearer' })
        .send({ filename, content_type: 'video/mp4', size_bytes: file.length })
        .expect(201);
      const publicId = created.body.public_id as string;
      const urls = await http()
        .post(`/videos/${publicId}/upload/part-urls`)
        .auth(token, { type: 'bearer' })
        .send({ part_numbers: [1] })
        .expect(200);
      await expect(putPart(urls.body.parts[0].url, file)).resolves.toBe(200);
      await http()
        .post(`/videos/${publicId}/upload/complete`)
        .auth(token, { type: 'bearer' })
        .expect(202);
      return publicId;
    }

    async function waitForStatus(
      token: string,
      publicId: string,
    ): Promise<{ status: string; processing_error: string | null }> {
      return waitFor(async () => {
        const res = await http()
          .get(`/videos/${publicId}/status`)
          .auth(token, { type: 'bearer' })
          .expect(200);
        return res.body.status === 'processing' ? null : res.body;
      }, 20000);
    }

    it('processes an uploaded video and serves it by range, download and thumbnail', async () => {
      const token = await loginNewUser();
      const publicId = await uploadVideo(token, mp4, 'Férias 2026.mp4');

      // Not public while processing
      await http().get(`/videos/${publicId}`).expect(404);

      await expect(waitForStatus(token, publicId)).resolves.toEqual({
        public_id: publicId,
        status: 'ready',
        processing_error: null,
      });

      const details = await http().get(`/videos/${publicId}`).expect(200);
      expect(details.body).toMatchObject({
        public_id: publicId,
        title: 'Férias 2026',
        content_type: 'video/mp4',
        size_bytes: mp4.length,
        metadata: { width: 640, height: 360, video_codec: 'h264' },
      });
      expect(details.body.duration_seconds).toBeCloseTo(3, 0);

      // Anonymous streaming: redirect, then a range answered with 206
      const stream = await http().get(`/videos/${publicId}/stream`).expect(302);
      const partial = await fetch(stream.headers.location, {
        headers: { Range: 'bytes=0-1023' },
      });
      expect(partial.status).toBe(206);
      expect(partial.headers.get('content-range')).toBe(
        `bytes 0-1023/${mp4.length}`,
      );
      expect(Buffer.from(await partial.arrayBuffer())).toEqual(
        mp4.subarray(0, 1024),
      );

      const download = await http()
        .get(`/videos/${publicId}/download`)
        .expect(302);
      const file = await fetch(download.headers.location);
      expect(file.status).toBe(200);
      expect(file.headers.get('content-disposition')).toBe(
        `attachment; filename="Ferias 2026.mp4"; filename*=UTF-8''F%C3%A9rias%202026.mp4`,
      );
      expect(Buffer.from(await file.arrayBuffer())).toEqual(mp4);

      const thumbnail = await http()
        .get(`/videos/${publicId}/thumbnail`)
        .expect(302);
      const image = await fetch(thumbnail.headers.location);
      expect(image.headers.get('content-type')).toBe('image/jpeg');
      expect(
        Buffer.from(await image.arrayBuffer())
          .subarray(0, 3)
          .toString('hex'),
      ).toBe('ffd8ff');
    }, 40000);

    it('shows a failed processing to the owner and hides the video', async () => {
      const token = await loginNewUser();
      const publicId = await uploadVideo(
        token,
        Buffer.from('this is not a video'),
        'broken.mp4',
      );

      await expect(waitForStatus(token, publicId)).resolves.toMatchObject({
        status: 'error',
        processing_error: 'INVALID_MEDIA',
      });
      for (const path of ['', '/stream', '/download', '/thumbnail']) {
        const res = await http().get(`/videos/${publicId}${path}`).expect(404);
        expect(res.body.error).toBe('VIDEO_NOT_FOUND');
      }
      const closed = await http()
        .post(`/videos/${publicId}/upload/complete`)
        .auth(token, { type: 'bearer' })
        .expect(409);
      expect(closed.body.error).toBe('VIDEO_UPLOAD_CLOSED');
    }, 40000);

    it('keeps the status private to the owner', async () => {
      const owner = await loginNewUser();
      const other = await loginNewUser();
      const created = await http()
        .post('/videos')
        .auth(owner, { type: 'bearer' })
        .send({ filename: 'a.mp4', content_type: 'video/mp4', size_bytes: 10 })
        .expect(201);
      const publicId = created.body.public_id as string;

      const own = await http()
        .get(`/videos/${publicId}/status`)
        .auth(owner, { type: 'bearer' })
        .expect(200);
      expect(own.body.status).toBe('draft');
      await http()
        .get(`/videos/${publicId}/status`)
        .auth(other, { type: 'bearer' })
        .expect(404);
      await http().get(`/videos/${publicId}/status`).expect(401);
      await http().get(`/videos/${publicId}/stream`).expect(404);
    });

    it('answers 404 for an unknown video', async () => {
      const res = await http().get('/videos/doesNotExis').expect(404);
      expect(res.body.error).toBe('VIDEO_NOT_FOUND');
    });
  });
});
