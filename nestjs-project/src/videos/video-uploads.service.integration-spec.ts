import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import { VideoUploadIncompleteException } from '../common/exceptions/domain.exception';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import { QueueModule } from '../queue/queue.module';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { putPart } from '../test/upload-helpers';
import { createUserWithChannel } from '../test/video-fixtures';
import { User } from '../users/entities/user.entity';
import { Video } from './entities/video.entity';
import { VideoUploadsService } from './video-uploads.service';
import {
  UPLOAD_PART_SIZE_BYTES,
  VIDEO_PROCESSING_QUEUE,
} from './videos.constants';
import { VideosModule } from './videos.module';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

jest.setTimeout(30_000);

describe('VideoUploadsService (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let service: VideoUploadsService;
  let queue: Queue;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [queueConfig, storageConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        QueueModule,
        VideosModule,
      ],
    }).compile();
    dataSource = module.get(DataSource);
    service = module.get(VideoUploadsService);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
  });

  it('should upload in parts, resume after an interruption and complete', async () => {
    const { user } = await createUserWithChannel(dataSource);
    const file = Buffer.alloc(UPLOAD_PART_SIZE_BYTES + 100, 1);
    const draft = await service.start(user.id, {
      filename: 'clip.mp4',
      content_type: 'video/mp4',
      size_bytes: file.length,
    });
    const { parts } = await service.createPartUrls(
      user.id,
      draft.public_id,
      [1, 2],
    );

    // The connection drops after the first part
    await expect(
      putPart(parts[0].url, file.subarray(0, UPLOAD_PART_SIZE_BYTES)),
    ).resolves.toBe(200);
    const state = await service.getState(user.id, draft.public_id);
    expect(state.uploaded_parts).toEqual([
      { part_number: 1, size_bytes: UPLOAD_PART_SIZE_BYTES },
    ]);
    await expect(
      service.complete(user.id, draft.public_id),
    ).rejects.toBeInstanceOf(VideoUploadIncompleteException);

    // The client resumes with the missing part only
    await expect(
      putPart(parts[1].url, file.subarray(UPLOAD_PART_SIZE_BYTES)),
    ).resolves.toBe(200);
    await expect(service.complete(user.id, draft.public_id)).resolves.toEqual({
      public_id: draft.public_id,
      status: 'processing',
    });

    const video = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ public_id: draft.public_id });
    expect(video.status).toBe('processing');
    expect(video.upload_id).toBeNull();
    await expect(
      module.get(StorageService).getObjectSize(video.storage_key),
    ).resolves.toBe(file.length);
    const job = await queue.getJob(video.id);
    expect(job?.data).toEqual({ videoId: video.id });

    // Repeating the completion does not duplicate the job
    await service.complete(user.id, draft.public_id);
    await expect(queue.getJobCountByTypes('waiting')).resolves.toBe(1);
  });
});
