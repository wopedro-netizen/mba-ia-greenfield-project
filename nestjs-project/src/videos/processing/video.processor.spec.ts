import { Job, UnrecoverableError } from 'bullmq';
import { MediaProcessingError, PermanentProcessingError } from './media.errors';
import { failureCode, isFinalFailure, VideoProcessor } from './video.processor';

function makeJob(attemptsMade: number, attempts = 3): Job {
  return {
    data: { videoId: 'video-id' },
    attemptsMade,
    opts: { attempts },
  } as unknown as Job;
}

function makeProcessor(process: jest.Mock = jest.fn()) {
  const service = {
    process,
    markFailed: jest.fn().mockResolvedValue(undefined),
  };
  return { processor: new VideoProcessor(service as any), service };
}

describe('VideoProcessor', () => {
  describe('process', () => {
    it('turns a permanent media failure into an unrecoverable error', async () => {
      const { processor } = makeProcessor(
        jest
          .fn()
          .mockRejectedValue(
            new MediaProcessingError('INVALID_MEDIA', true, 'bad file'),
          ),
      );

      const result = processor.process(makeJob(0) as never);

      await expect(result).rejects.toBeInstanceOf(PermanentProcessingError);
      await expect(result).rejects.toMatchObject({ code: 'INVALID_MEDIA' });
    });

    it('lets temporary failures be retried', async () => {
      const temporary = new MediaProcessingError(
        'PROCESSING_FAILED',
        false,
        'storage down',
      );
      const { processor } = makeProcessor(
        jest.fn().mockRejectedValue(temporary),
      );

      await expect(processor.process(makeJob(0) as never)).rejects.toBe(
        temporary,
      );
    });
  });

  describe('isFinalFailure', () => {
    it('is final for unrecoverable errors and for the last attempt', () => {
      expect(isFinalFailure(makeJob(1), new UnrecoverableError('x'))).toBe(
        true,
      );
      expect(isFinalFailure(makeJob(3), new Error('x'))).toBe(true);
      expect(isFinalFailure(makeJob(2), new Error('x'))).toBe(false);
    });
  });

  describe('failureCode', () => {
    it('keeps the code of permanent failures', () => {
      expect(
        failureCode(new PermanentProcessingError('NO_VIDEO_STREAM', 'x')),
      ).toBe('NO_VIDEO_STREAM');
      expect(failureCode(new Error('timeout'))).toBe('PROCESSING_FAILED');
    });
  });

  describe('onFailed', () => {
    it('records only the final failure', async () => {
      const { processor, service } = makeProcessor();

      await processor.onFailed(makeJob(1) as never, new Error('retry me'));
      await processor.onFailed(makeJob(3) as never, new Error('gave up'));

      expect(service.markFailed).toHaveBeenCalledTimes(1);
      expect(service.markFailed).toHaveBeenCalledWith(
        'video-id',
        'PROCESSING_FAILED',
      );
    });

    it('logs instead of throwing when the failure cannot be recorded', async () => {
      const { processor, service } = makeProcessor();
      service.markFailed.mockRejectedValue(new Error('database down'));

      await expect(
        processor.onFailed(
          makeJob(1) as never,
          new PermanentProcessingError('INVALID_MEDIA', 'x'),
        ),
      ).resolves.toBeUndefined();
    });
  });
});
