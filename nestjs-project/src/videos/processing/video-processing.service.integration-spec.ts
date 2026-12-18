import { DataSource } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import storageConfig from '../../config/storage.config';
import { StorageService } from '../../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { generateSampleMedia } from '../../test/media-fixtures';
import { createUserWithChannel, createVideo } from '../../test/video-fixtures';
import { User } from '../../users/entities/user.entity';
import { Video } from '../entities/video.entity';
import { MediaService } from './media.service';
import { VideoProcessingService } from './video-processing.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

jest.setTimeout(30_000);

describe('VideoProcessingService (integration)', () => {
  const storage = new StorageService(storageConfig());
  const samples = generateSampleMedia();
  let dataSource: DataSource;
  let service: VideoProcessingService;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    service = new VideoProcessingService(
      dataSource.getRepository(Video),
      storage,
      new MediaService(),
    );
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  async function uploadedVideo(status: Video['status']): Promise<Video> {
    const { channel } = await createUserWithChannel(dataSource);
    const video = await createVideo(dataSource, channel, {
      status,
      size_bytes: samples.mp4.length,
    });
    await storage.putObject(video.storage_key, samples.mp4, 'video/mp4');
    return video;
  }

  it('should make a processing video ready with duration, metadata and thumbnail', async () => {
    const video = await uploadedVideo('processing');

    await service.process(video.id);

    const ready = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(ready.status).toBe('ready');
    expect(ready.duration_seconds).toBeCloseTo(3, 0);
    expect(ready.metadata).toMatchObject({ width: 640, height: 360 });
    expect(ready.thumbnail_key).toBe(`videos/${video.id}/thumbnail.jpg`);
    await expect(
      storage.getObjectSize(ready.thumbnail_key!),
    ).resolves.toBeGreaterThan(1000);
  });

  it('should not change a video twice when the job is delivered again', async () => {
    const video = await uploadedVideo('processing');
    await service.process(video.id);
    const first = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });

    await service.process(video.id);

    const second = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(second.updated_at).toEqual(first.updated_at);
  });

  it('should ignore a video that is not processing', async () => {
    const video = await uploadedVideo('draft');

    await service.process(video.id);

    const untouched = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(untouched.status).toBe('draft');
    expect(untouched.thumbnail_key).toBeNull();
  });

  it('should record a failure only on a processing video', async () => {
    const processing = await uploadedVideo('processing');
    const ready = await uploadedVideo('ready');

    await service.markFailed(processing.id, 'INVALID_MEDIA');
    await service.markFailed(ready.id, 'INVALID_MEDIA');

    const repository = dataSource.getRepository(Video);
    await expect(
      repository.findOneByOrFail({ id: processing.id }),
    ).resolves.toMatchObject({
      status: 'error',
      processing_error: 'INVALID_MEDIA',
    });
    await expect(
      repository.findOneByOrFail({ id: ready.id }),
    ).resolves.toMatchObject({ status: 'ready', processing_error: null });
  });
});
