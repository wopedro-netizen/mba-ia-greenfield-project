import { Injectable } from '@nestjs/common';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { StorageService } from '../storage/storage.service';
import { attachmentDisposition } from './content-disposition.util';
import { PLAYBACK_URL_EXPIRES_IN_SECONDS } from './videos.constants';
import { VideosService } from './videos.service';

/**
 * Hands out short-lived storage URLs: the bytes of a video never cross the
 * API, and the storage answers range requests with 206.
 */
@Injectable()
export class VideoPlaybackService {
  constructor(
    private readonly videosService: VideosService,
    private readonly storageService: StorageService,
  ) {}

  async getStreamUrl(publicId: string): Promise<string> {
    const video = await this.videosService.findReadyOrFail(publicId);
    return this.storageService.presignPublicGet(video.storage_key, {
      expiresInSeconds: PLAYBACK_URL_EXPIRES_IN_SECONDS,
    });
  }

  async getDownloadUrl(publicId: string): Promise<string> {
    const video = await this.videosService.findReadyOrFail(publicId);
    return this.storageService.presignPublicGet(video.storage_key, {
      expiresInSeconds: PLAYBACK_URL_EXPIRES_IN_SECONDS,
      contentDisposition: attachmentDisposition(video.original_filename),
    });
  }

  async getThumbnailUrl(publicId: string): Promise<string> {
    const video = await this.videosService.findReadyOrFail(publicId);
    if (!video.thumbnail_key) throw new VideoNotFoundException();
    return this.storageService.presignPublicGet(video.thumbnail_key, {
      expiresInSeconds: PLAYBACK_URL_EXPIRES_IN_SECONDS,
    });
  }
}
