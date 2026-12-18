import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { VIDEO_PROCESSING_QUEUE } from '../videos.constants';
import {
  MediaProcessingError,
  PermanentProcessingError,
  PROCESSING_ERROR,
  ProcessingErrorCode,
} from './media.errors';
import { VideoProcessingService } from './video-processing.service';
import type { ProcessVideoJobData } from './video-processing.types';

export function isFinalFailure(job: Job, error: Error): boolean {
  return (
    error instanceof UnrecoverableError ||
    job.attemptsMade >= (job.opts.attempts ?? 1)
  );
}

export function failureCode(error: Error): ProcessingErrorCode {
  return error instanceof PermanentProcessingError
    ? error.code
    : PROCESSING_ERROR.PROCESSING_FAILED;
}

@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessor.name);

  constructor(private readonly processingService: VideoProcessingService) {
    super();
  }

  async process(job: Job<ProcessVideoJobData>): Promise<void> {
    try {
      await this.processingService.process(job.data.videoId);
    } catch (err) {
      if (err instanceof MediaProcessingError && err.permanent) {
        throw new PermanentProcessingError(err.code, err.message);
      }
      throw err;
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<ProcessVideoJobData> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    const { videoId } = job.data;
    if (!isFinalFailure(job, error)) {
      this.logger.warn(
        `Attempt ${job.attemptsMade} for video ${videoId} failed, retrying: ${error.message}`,
      );
      return;
    }
    const code = failureCode(error);
    this.logger.error(`Video ${videoId} failed with ${code}: ${error.message}`);
    try {
      await this.processingService.markFailed(videoId, code);
    } catch (err) {
      // Event handler outside any request: log instead of crashing the worker
      this.logger.error(
        `Could not record the failure of video ${videoId}: ${(err as Error).message}`,
      );
    }
  }
}
