import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import { randomUUID } from 'crypto';
import { VideoProcessingUnavailableException } from '../../common/exceptions/domain.exception';
import queueConfig from '../../config/queue.config';
import { QueueModule } from '../../queue/queue.module';
import { VIDEO_PROCESSING_QUEUE } from '../videos.constants';
import { VideoProcessingQueueModule } from './video-processing-queue.module';
import { VideoProcessingProducer } from './video-processing.producer';

async function createModule(): Promise<TestingModule> {
  return Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
      QueueModule,
      VideoProcessingQueueModule,
    ],
  }).compile();
}

describe('VideoProcessingProducer (integration)', () => {
  let module: TestingModule;
  let producer: VideoProcessingProducer;
  let queue: Queue;

  beforeAll(async () => {
    module = await createModule();
    producer = module.get(VideoProcessingProducer);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
  });

  it('should add one job carrying only the video id', async () => {
    const videoId = randomUUID();

    await producer.enqueue(videoId);

    const job = await queue.getJob(videoId);
    expect(job?.name).toBe('process-video');
    expect(job?.data).toEqual({ videoId });
    expect(job?.opts).toMatchObject({
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
    });
  });

  it('should not duplicate the job when called twice', async () => {
    const videoId = randomUUID();

    await producer.enqueue(videoId);
    await producer.enqueue(videoId);

    await expect(queue.getJobCountByTypes('waiting')).resolves.toBe(1);
  });

  it('should replace a job that failed before', async () => {
    const videoId = randomUUID();
    await producer.enqueue(videoId);
    const worker = new Worker(
      VIDEO_PROCESSING_QUEUE,
      () => {
        throw new UnrecoverableError('boom');
      },
      { connection: queue.opts.connection, prefix: queue.opts.prefix },
    );
    await new Promise((resolve) => worker.once('failed', resolve));
    await worker.close();

    await producer.enqueue(videoId);

    const job = await queue.getJob(videoId);
    await expect(job?.getState()).resolves.toBe('waiting');
  });

  it('should fail fast when Redis cannot be reached', async () => {
    process.env.REDIS_PORT = '6390';
    const unreachable = await createModule();
    delete process.env.REDIS_PORT;
    const started = Date.now();

    await expect(
      unreachable.get(VideoProcessingProducer).enqueue(randomUUID()),
    ).rejects.toBeInstanceOf(VideoProcessingUnavailableException);

    expect(Date.now() - started).toBeLessThan(5000);
    await unreachable.close();
  }, 15000);
});
