import { VideoProcessingUnavailableException } from '../../common/exceptions/domain.exception';
import { VideoProcessingProducer } from './video-processing.producer';

function makeQueue(overrides: Record<string, jest.Mock> = {}): any {
  return {
    getJob: jest.fn().mockResolvedValue(undefined),
    add: jest.fn().mockResolvedValue({}),
    ...overrides,
  };
}

describe('VideoProcessingProducer', () => {
  it('adds the job with the video id as job id', async () => {
    const queue = makeQueue();
    const producer = new VideoProcessingProducer(queue);

    await producer.enqueue('video-id');

    expect(queue.add).toHaveBeenCalledWith(
      'process-video',
      { videoId: 'video-id' },
      expect.objectContaining({ jobId: 'video-id', attempts: 3 }),
    );
  });

  it('removes a failed job with the same id before adding again', async () => {
    const failedJob = {
      isFailed: jest.fn().mockResolvedValue(true),
      remove: jest.fn(),
    };
    const queue = makeQueue({ getJob: jest.fn().mockResolvedValue(failedJob) });
    const producer = new VideoProcessingProducer(queue);

    await producer.enqueue('video-id');

    expect(failedJob.remove).toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalled();
  });

  it('keeps a job that has not failed', async () => {
    const activeJob = {
      isFailed: jest.fn().mockResolvedValue(false),
      remove: jest.fn(),
    };
    const queue = makeQueue({ getJob: jest.fn().mockResolvedValue(activeJob) });
    const producer = new VideoProcessingProducer(queue);

    await producer.enqueue('video-id');

    expect(activeJob.remove).not.toHaveBeenCalled();
  });

  it('translates a queue failure into the domain error', async () => {
    const queue = makeQueue({
      add: jest.fn().mockRejectedValue(new Error('Connection is closed.')),
    });
    const producer = new VideoProcessingProducer(queue);

    await expect(producer.enqueue('video-id')).rejects.toBeInstanceOf(
      VideoProcessingUnavailableException,
    );
  });

  it('gives up when the queue does not answer in time', async () => {
    jest.useFakeTimers();
    const queue = makeQueue({ add: jest.fn(() => new Promise(() => {})) });
    const producer = new VideoProcessingProducer(queue);

    const result = producer.enqueue('video-id');
    const assertion = expect(result).rejects.toBeInstanceOf(
      VideoProcessingUnavailableException,
    );
    await jest.advanceTimersByTimeAsync(3000);

    await assertion;
    jest.useRealTimers();
  });
});
