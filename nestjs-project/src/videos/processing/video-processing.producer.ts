import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { VideoProcessingUnavailableException } from '../../common/exceptions/domain.exception';
import {
  ENQUEUE_TIMEOUT_MS,
  PROCESS_VIDEO_JOB,
  PROCESS_VIDEO_JOB_OPTIONS,
  VIDEO_PROCESSING_QUEUE,
} from '../videos.constants';
import type { ProcessVideoJobData } from './video-processing.types';

@Injectable()
export class VideoProcessingProducer {
  private readonly logger = new Logger(VideoProcessingProducer.name);

  constructor(
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly queue: Queue<ProcessVideoJobData>,
  ) {}

  /**
   * Schedules the processing of a video. Safe to call more than once: the
   * video id is the job id, so BullMQ ignores the call while the job exists.
   */
  async enqueue(videoId: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Timed out after ${ENQUEUE_TIMEOUT_MS}ms`)),
        ENQUEUE_TIMEOUT_MS,
      );
    });
    try {
      await Promise.race([this.addJob(videoId), timeout]);
    } catch (err) {
      this.logger.error(
        `Could not enqueue video ${videoId}: ${(err as Error).message}`,
      );
      throw new VideoProcessingUnavailableException();
    } finally {
      clearTimeout(timer);
    }
  }

  private async addJob(videoId: string): Promise<void> {
    // A failed job is kept for inspection and would block the job id
    const existing = await this.queue.getJob(videoId);
    if (existing && (await existing.isFailed())) {
      await existing.remove();
    }
    await this.queue.add(
      PROCESS_VIDEO_JOB,
      { videoId },
      { ...PROCESS_VIDEO_JOB_OPTIONS, jobId: videoId },
    );
  }
}
