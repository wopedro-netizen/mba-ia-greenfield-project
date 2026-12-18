import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StorageService } from '../../storage/storage.service';
import { Video } from '../entities/video.entity';
import {
  SOURCE_URL_EXPIRES_IN_SECONDS,
  VIDEO_STATUS,
  videoStorageKeys,
} from '../videos.constants';
import type { ProcessingErrorCode } from './media.errors';
import { MediaService } from './media.service';

@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storageService: StorageService,
    private readonly mediaService: MediaService,
  ) {}

  /**
   * Extracts duration, metadata and thumbnail. Idempotent: jobs are delivered
   * at least once, so a video that is not processing is left untouched.
   */
  async process(videoId: string): Promise<void> {
    const video = await this.videoRepository.findOneBy({ id: videoId });
    if (video?.status !== VIDEO_STATUS.PROCESSING) {
      this.logger.warn(
        `Skipping video ${videoId}: status is ${video?.status ?? 'missing'}`,
      );
      return;
    }

    const sourceUrl = await this.storageService.presignInternalGet(
      video.storage_key,
      { expiresInSeconds: SOURCE_URL_EXPIRES_IN_SECONDS },
    );
    const { durationSeconds, metadata } =
      await this.mediaService.probe(sourceUrl);
    const thumbnail = await this.mediaService.captureThumbnail(
      sourceUrl,
      durationSeconds,
    );
    const thumbnailKey = videoStorageKeys(video.id).thumbnail;
    await this.storageService.putObject(thumbnailKey, thumbnail, 'image/jpeg');

    await this.videoRepository.update(
      { id: video.id, status: VIDEO_STATUS.PROCESSING },
      {
        status: VIDEO_STATUS.READY,
        duration_seconds: durationSeconds,
        metadata,
        thumbnail_key: thumbnailKey,
        processing_error: null,
      },
    );
  }

  async markFailed(videoId: string, code: ProcessingErrorCode): Promise<void> {
    await this.videoRepository.update(
      { id: videoId, status: VIDEO_STATUS.PROCESSING },
      { status: VIDEO_STATUS.ERROR, processing_error: code },
    );
  }
}
