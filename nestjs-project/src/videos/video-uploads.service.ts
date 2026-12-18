import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { ChannelsService } from '../channels/channels.service';
import {
  ChannelNotFoundException,
  InvalidPartNumberException,
  VideoUploadClosedException,
  VideoUploadExpiredException,
  VideoUploadIncompleteException,
} from '../common/exceptions/domain.exception';
import { StorageService, UploadedPart } from '../storage/storage.service';
import { CreateVideoDto } from './dto/create-video.dto';
import {
  CreatedVideoResponseDto,
  PartUrlsResponseDto,
  UploadStateResponseDto,
  VideoStatusResponseDto,
} from './dto/video-upload-response.dto';
import { Video } from './entities/video.entity';
import { VideoProcessingProducer } from './processing/video-processing.producer';
import { countUploadParts, uploadPartSize } from './upload-parts.util';
import {
  PART_URL_EXPIRES_IN_SECONDS,
  UPLOAD_PART_SIZE_BYTES,
  VIDEO_STATUS,
  videoStorageKeys,
} from './videos.constants';
import { VideosService } from './videos.service';

@Injectable()
export class VideoUploadsService {
  constructor(
    private readonly channelsService: ChannelsService,
    private readonly videosService: VideosService,
    private readonly storageService: StorageService,
    private readonly processingProducer: VideoProcessingProducer,
  ) {}

  /** Opens the multipart upload in the storage and registers the draft. */
  async start(
    userId: string,
    dto: CreateVideoDto,
  ): Promise<CreatedVideoResponseDto> {
    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) throw new ChannelNotFoundException();

    const videoId = randomUUID();
    const storageKey = videoStorageKeys(videoId).original;
    const uploadId = await this.storageService.createMultipartUpload(
      storageKey,
      dto.content_type,
    );

    try {
      const video = await this.videosService.createDraft({
        id: videoId,
        channelId: channel.id,
        title: dto.title,
        originalFilename: dto.filename,
        contentType: dto.content_type,
        sizeBytes: dto.size_bytes,
        storageKey,
        uploadId,
      });
      return {
        public_id: video.public_id,
        title: video.title,
        status: video.status,
        upload: {
          part_size: UPLOAD_PART_SIZE_BYTES,
          part_count: countUploadParts(video.size_bytes),
        },
      };
    } catch (err) {
      await this.storageService.abortMultipartUpload(storageKey, uploadId);
      throw err;
    }
  }

  /** Parts already stored, so an interrupted client sends only the rest. */
  async getState(
    userId: string,
    publicId: string,
  ): Promise<UploadStateResponseDto> {
    const video = await this.findOpenUpload(userId, publicId);
    const parts = await this.storageService.listUploadedParts(
      video.storage_key,
      video.upload_id,
    );
    if (parts === null) throw new VideoUploadExpiredException();

    return {
      part_size: UPLOAD_PART_SIZE_BYTES,
      part_count: countUploadParts(video.size_bytes),
      uploaded_parts: parts.map((part) => ({
        part_number: part.partNumber,
        size_bytes: part.sizeBytes,
      })),
    };
  }

  async createPartUrls(
    userId: string,
    publicId: string,
    partNumbers: number[],
  ): Promise<PartUrlsResponseDto> {
    const video = await this.findOpenUpload(userId, publicId);
    const partCount = countUploadParts(video.size_bytes);
    if (partNumbers.some((n) => n > partCount)) {
      throw new InvalidPartNumberException();
    }

    const parts = await Promise.all(
      partNumbers.map(async (partNumber) => {
        const sizeBytes = uploadPartSize(video.size_bytes, partNumber);
        const url = await this.storageService.presignUploadPart(
          video.storage_key,
          video.upload_id,
          partNumber,
          sizeBytes,
          PART_URL_EXPIRES_IN_SECONDS,
        );
        return { part_number: partNumber, size_bytes: sizeBytes, url };
      }),
    );
    return { expires_in: PART_URL_EXPIRES_IN_SECONDS, parts };
  }

  /**
   * Joins the parts and schedules the processing. Repeatable: after a failure
   * at any step the client calls it again and it continues from there.
   */
  async complete(
    userId: string,
    publicId: string,
  ): Promise<VideoStatusResponseDto> {
    const video = await this.videosService.findOwnedOrFail(publicId, userId);

    if (video.status === VIDEO_STATUS.DRAFT) {
      await this.joinParts(video);
      await this.videosService.markProcessing(video.id);
    } else if (video.status !== VIDEO_STATUS.PROCESSING) {
      throw new VideoUploadClosedException();
    }

    await this.processingProducer.enqueue(video.id);
    return { public_id: video.public_id, status: VIDEO_STATUS.PROCESSING };
  }

  private async joinParts(video: Video): Promise<void> {
    const uploadId = video.upload_id;
    const parts = uploadId
      ? await this.storageService.listUploadedParts(video.storage_key, uploadId)
      : null;

    if (parts === null) {
      // A previous call may have joined the parts before failing
      const storedSize = await this.storageService.getObjectSize(
        video.storage_key,
      );
      if (storedSize === null) throw new VideoUploadExpiredException();
      if (storedSize !== video.size_bytes) {
        throw new VideoUploadIncompleteException();
      }
      return;
    }

    if (!this.coversWholeFile(parts, video.size_bytes)) {
      throw new VideoUploadIncompleteException();
    }
    await this.storageService.completeMultipartUpload(
      video.storage_key,
      uploadId!,
      parts,
    );
  }

  private coversWholeFile(parts: UploadedPart[], sizeBytes: number): boolean {
    const partCount = countUploadParts(sizeBytes);
    return (
      parts.length === partCount &&
      parts.every((part, index) => part.partNumber === index + 1) &&
      parts.reduce((total, part) => total + part.sizeBytes, 0) === sizeBytes
    );
  }

  private async findOpenUpload(
    userId: string,
    publicId: string,
  ): Promise<Video & { upload_id: string }> {
    const video = await this.videosService.findOwnedOrFail(publicId, userId);
    if (video.status !== VIDEO_STATUS.DRAFT || !video.upload_id) {
      throw new VideoUploadClosedException();
    }
    return video as Video & { upload_id: string };
  }
}
