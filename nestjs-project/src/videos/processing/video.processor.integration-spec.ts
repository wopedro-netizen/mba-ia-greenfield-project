import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { StorageService } from '../../storage/storage.service';
import { cleanAllTables } from '../../test/create-test-data-source';
import { generateSampleMedia } from '../../test/media-fixtures';
import { createUserWithChannel, createVideo } from '../../test/video-fixtures';
import { waitFor } from '../../test/wait-for';
import { WorkerModule } from '../../worker.module';
import { Video } from '../entities/video.entity';
import {
  PROCESS_VIDEO_JOB,
  PROCESS_VIDEO_JOB_OPTIONS,
  VIDEO_PROCESSING_QUEUE,
} from '../videos.constants';

describe('VideoProcessor (integration)', () => {
  const samples = generateSampleMedia();
  let worker: TestingModule;
  let dataSource: DataSource;
  let storage: StorageService;
  let queue: Queue;

  beforeAll(async () => {
    worker = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await worker.init();
    dataSource = worker.get(DataSource);
    storage = worker.get(StorageService);
    queue = worker.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  afterAll(async () => {
    await worker.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
  });

  async function enqueueVideo(content: Buffer | null): Promise<Video> {
    const { channel } = await createUserWithChannel(dataSource);
    const video = await createVideo(dataSource, channel, {
      status: 'processing',
    });
    if (content) {
      await storage.putObject(video.storage_key, content, 'video/mp4');
    }
    await queue.add(
      PROCESS_VIDEO_JOB,
      { videoId: video.id },
      { ...PROCESS_VIDEO_JOB_OPTIONS, jobId: video.id },
    );
    return video;
  }

  async function finalStatus(video: Video, timeoutMs: number): Promise<Video> {
    return waitFor(async () => {
      const found = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: video.id });
      return found.status === 'ready' || found.status === 'error'
        ? found
        : null;
    }, timeoutMs);
  }

  it('should consume the job from Redis and make the video ready', async () => {
    const video = await enqueueVideo(samples.mp4);

    const done = await finalStatus(video, 20000);

    expect(done.status).toBe('ready');
    expect(done.duration_seconds).toBeCloseTo(3, 0);
  }, 30000);

  it('should end an invalid file as error without retries', async () => {
    const video = await enqueueVideo(Buffer.from('not a video'));

    const done = await finalStatus(video, 20000);

    expect(done.status).toBe('error');
    expect(done.processing_error).toBe('INVALID_MEDIA');
    const job = await queue.getJob(video.id);
    expect(job?.attemptsMade).toBe(1);
  }, 30000);

  it('should retry a temporary failure 3 times before ending as error', async () => {
    // No object in the storage: every attempt fails with a temporary error
    const video = await enqueueVideo(null);

    const done = await finalStatus(video, 40000);

    expect(done.status).toBe('error');
    expect(done.processing_error).toBe('PROCESSING_FAILED');
    const job = await queue.getJob(video.id);
    expect(job?.attemptsMade).toBe(3);
  }, 50000);
});
