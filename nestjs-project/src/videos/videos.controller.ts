import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Redirect,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import { RequestPartUrlsDto } from './dto/request-part-urls.dto';
import { VideoDetailsResponseDto } from './dto/video-details-response.dto';
import {
  CreatedVideoResponseDto,
  PartUrlsResponseDto,
  UploadStateResponseDto,
  VideoStatusResponseDto,
} from './dto/video-upload-response.dto';
import { VideoPlaybackService } from './video-playback.service';
import { VideoUploadsService } from './video-uploads.service';
import { VideosService } from './videos.service';

const ERROR_SCHEMA = { $ref: getSchemaPath(ApiErrorEnvelope) };
const UNAUTHORIZED = {
  status: 401,
  description: 'Missing or invalid access token',
  schema: ERROR_SCHEMA,
};
const NOT_OWNED = {
  status: 404,
  description: 'Video not found or owned by another user',
  schema: ERROR_SCHEMA,
};
const NOT_READY = {
  status: 404,
  description: 'Video not found or not ready',
  schema: ERROR_SCHEMA,
};
const UPLOAD_CLOSED = {
  status: 409,
  description: 'The video is no longer a draft',
  schema: ERROR_SCHEMA,
};
const UPLOAD_EXPIRED = {
  status: 410,
  description: 'The storage discarded the upload; start a new one',
  schema: ERROR_SCHEMA,
};

@ApiTags('videos')
// Uploads request part URLs in batches and players request the stream on
// every seek: the global limit of 10 per minute does not fit these routes
@Throttle({ default: { limit: 300, ttl: 60000 } })
@Controller('videos')
export class VideosController {
  constructor(
    private readonly videosService: VideosService,
    private readonly videoUploadsService: VideoUploadsService,
    private readonly videoPlaybackService: VideoPlaybackService,
  ) {}

  @Post()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Registers the video as a draft in the channel of the user and opens a multipart upload in the object storage. The file itself is sent to the storage, never to the API.',
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created and upload opened',
    type: CreatedVideoResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse(UNAUTHORIZED)
  @ApiResponse({
    status: 404,
    description: 'The user has no channel',
    schema: ERROR_SCHEMA,
  })
  async create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<CreatedVideoResponseDto> {
    return this.videoUploadsService.start(user.sub, dto);
  }

  @Get(':publicId/upload')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get the upload progress',
    description:
      'Lists the parts already stored, so that an interrupted upload resumes by sending only the missing parts.',
  })
  @ApiResponse({
    status: 200,
    description: 'Parts already stored',
    type: UploadStateResponseDto,
  })
  @ApiResponse(UNAUTHORIZED)
  @ApiResponse(NOT_OWNED)
  @ApiResponse(UPLOAD_CLOSED)
  @ApiResponse(UPLOAD_EXPIRED)
  async getUpload(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<UploadStateResponseDto> {
    return this.videoUploadsService.getState(user.sub, publicId);
  }

  @Post(':publicId/upload/part-urls')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get presigned URLs for upload parts',
    description:
      'Returns one presigned URL per requested part. Each part is sent with PUT straight to the object storage and must have exactly the informed size.',
  })
  @ApiResponse({
    status: 200,
    description: 'Presigned URLs for the parts',
    type: PartUrlsResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed or part number outside the upload',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse(UNAUTHORIZED)
  @ApiResponse(NOT_OWNED)
  @ApiResponse(UPLOAD_CLOSED)
  async createPartUrls(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() dto: RequestPartUrlsDto,
  ): Promise<PartUrlsResponseDto> {
    return this.videoUploadsService.createPartUrls(
      user.sub,
      publicId,
      dto.part_numbers,
    );
  }

  @Post(':publicId/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete the upload',
    description:
      'Joins the stored parts into the video file and schedules its processing. Safe to repeat: while the video is processing, the call schedules it again without duplicating the job.',
  })
  @ApiResponse({
    status: 202,
    description: 'Upload completed; processing scheduled',
    type: VideoStatusResponseDto,
  })
  @ApiResponse(UNAUTHORIZED)
  @ApiResponse(NOT_OWNED)
  @ApiResponse({
    status: 409,
    description:
      'Parts missing (VIDEO_UPLOAD_INCOMPLETE) or video already processed (VIDEO_UPLOAD_CLOSED)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse(UPLOAD_EXPIRED)
  @ApiResponse({
    status: 503,
    description: 'Processing queue unavailable; repeat the call',
    schema: ERROR_SCHEMA,
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<VideoStatusResponseDto> {
    return this.videoUploadsService.complete(user.sub, publicId);
  }

  @Get(':publicId/status')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get the processing status',
    description:
      'Lets the owner follow the video through draft, processing, ready or error, with the failure code when processing failed.',
  })
  @ApiResponse({
    status: 200,
    description: 'Current status',
    type: VideoStatusResponseDto,
  })
  @ApiResponse(UNAUTHORIZED)
  @ApiResponse(NOT_OWNED)
  async getStatus(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<VideoStatusResponseDto> {
    return this.videosService.getStatus(publicId, user.sub);
  }

  @Public()
  @Get(':publicId')
  @ApiOperation({
    summary: 'Get a video',
    description:
      'Returns the details of a ready video, including duration and metadata. Anyone with the URL can see it.',
  })
  @ApiResponse({
    status: 200,
    description: 'Video details',
    type: VideoDetailsResponseDto,
  })
  @ApiResponse(NOT_READY)
  async findOne(
    @Param('publicId') publicId: string,
  ): Promise<VideoDetailsResponseDto> {
    return this.videosService.getPublicDetails(publicId);
  }

  @Public()
  @Get(':publicId/stream')
  @Redirect()
  @ApiOperation({
    summary: 'Stream a video',
    description:
      'Redirects to a short-lived storage URL that answers HTTP range requests with 206 Partial Content, so playback starts without downloading the file. Usable directly as the source of a video element.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to the video file' })
  @ApiResponse(NOT_READY)
  async stream(@Param('publicId') publicId: string): Promise<{ url: string }> {
    return { url: await this.videoPlaybackService.getStreamUrl(publicId) };
  }

  @Public()
  @Get(':publicId/download')
  @Redirect()
  @ApiOperation({
    summary: 'Download a video',
    description:
      'Redirects to a short-lived storage URL that delivers the file as an attachment with its original name.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to the video file' })
  @ApiResponse(NOT_READY)
  async download(
    @Param('publicId') publicId: string,
  ): Promise<{ url: string }> {
    return { url: await this.videoPlaybackService.getDownloadUrl(publicId) };
  }

  @Public()
  @Get(':publicId/thumbnail')
  @Redirect()
  @ApiOperation({
    summary: 'Get the thumbnail of a video',
    description:
      'Redirects to a short-lived storage URL of the JPEG frame captured during processing.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to the JPEG image' })
  @ApiResponse(NOT_READY)
  async thumbnail(
    @Param('publicId') publicId: string,
  ): Promise<{ url: string }> {
    return { url: await this.videoPlaybackService.getThumbnailUrl(publicId) };
  }
}
