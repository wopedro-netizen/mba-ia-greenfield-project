import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { isPgUniqueViolationOnColumn } from '../common/database/pg-errors';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { VideoDetailsResponseDto } from './dto/video-details-response.dto';
import { VideoStatusResponseDto } from './dto/video-upload-response.dto';
import { Video } from './entities/video.entity';
import { generatePublicId } from './public-id.util';
import { VIDEO_STATUS } from './videos.constants';

const PUBLIC_ID_COLUMN = 'public_id';
const MAX_PUBLIC_ID_ATTEMPTS = 5;

export interface NewDraft {
  id: string;
  channelId: string;
  title?: string;
  originalFilename: string;
  contentType: string;
  sizeBytes: number;
  storageKey: string;
  uploadId: string;
}

export function defaultTitle(filename: string): string {
  const withoutExtension = filename.replace(/\.[^.]*$/, '').trim();
  return withoutExtension || filename;
}

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
  ) {}

  async createDraft(draft: NewDraft): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.videoRepository.save(
          this.videoRepository.create({
            id: draft.id,
            public_id: generatePublicId(),
            channel_id: draft.channelId,
            title: draft.title ?? defaultTitle(draft.originalFilename),
            status: VIDEO_STATUS.DRAFT,
            original_filename: draft.originalFilename,
            content_type: draft.contentType,
            size_bytes: draft.sizeBytes,
            storage_key: draft.storageKey,
            upload_id: draft.uploadId,
          }),
        );
      } catch (err) {
        const collided = isPgUniqueViolationOnColumn(err, PUBLIC_ID_COLUMN);
        if (!collided || attempt >= MAX_PUBLIC_ID_ATTEMPTS) throw err;
      }
    }
  }

  /** Other users get the same error as a missing video. */
  async findOwnedOrFail(publicId: string, userId: string): Promise<Video> {
    const video = await this.videoRepository.findOne({
      where: { public_id: publicId, channel: { user_id: userId } },
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  /** Guarded transition: only a draft moves on, so repeated calls do nothing. */
  async markProcessing(videoId: string): Promise<boolean> {
    const result = await this.videoRepository.update(
      { id: videoId, status: VIDEO_STATUS.DRAFT },
      { status: VIDEO_STATUS.PROCESSING, upload_id: null },
    );
    return (result.affected ?? 0) > 0;
  }

  async getStatus(
    publicId: string,
    userId: string,
  ): Promise<VideoStatusResponseDto> {
    const video = await this.findOwnedOrFail(publicId, userId);
    return {
      public_id: video.public_id,
      status: video.status,
      processing_error: video.processing_error,
    };
  }

  /** Public routes only see ready videos; anything else does not exist. */
  async findReadyOrFail(publicId: string): Promise<Video> {
    const video = await this.videoRepository.findOne({
      where: { public_id: publicId, status: VIDEO_STATUS.READY },
      relations: { channel: true },
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  async getPublicDetails(publicId: string): Promise<VideoDetailsResponseDto> {
    const video = await this.findReadyOrFail(publicId);
    return {
      public_id: video.public_id,
      title: video.title,
      duration_seconds: video.duration_seconds,
      metadata: video.metadata,
      content_type: video.content_type,
      size_bytes: video.size_bytes,
      channel: { name: video.channel.name, nickname: video.channel.nickname },
      created_at: video.created_at,
    };
  }
}
