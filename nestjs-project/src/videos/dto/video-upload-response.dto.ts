import { ApiProperty } from '@nestjs/swagger';
import { UPLOAD_PART_SIZE_BYTES } from '../videos.constants';

export class UploadPlanDto {
  @ApiProperty({ example: UPLOAD_PART_SIZE_BYTES })
  part_size: number;

  @ApiProperty({ example: 4 })
  part_count: number;
}

export class CreatedVideoResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({ example: 'My trip' })
  title: string;

  @ApiProperty({ example: 'draft' })
  status: string;

  @ApiProperty({ type: UploadPlanDto })
  upload: UploadPlanDto;
}

export class UploadedPartDto {
  @ApiProperty({ example: 1 })
  part_number: number;

  @ApiProperty({ example: UPLOAD_PART_SIZE_BYTES })
  size_bytes: number;
}

export class UploadStateResponseDto extends UploadPlanDto {
  @ApiProperty({ type: [UploadedPartDto] })
  uploaded_parts: UploadedPartDto[];
}

export class PartUrlDto extends UploadedPartDto {
  @ApiProperty({
    description:
      'Presigned URL. Send exactly `size_bytes` bytes of the part with PUT.',
  })
  url: string;
}

export class PartUrlsResponseDto {
  @ApiProperty({
    example: 3600,
    description: 'Validity of the URLs in seconds',
  })
  expires_in: number;

  @ApiProperty({ type: [PartUrlDto] })
  parts: PartUrlDto[];
}

export class VideoStatusResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({ enum: ['draft', 'processing', 'ready', 'error'] })
  status: string;

  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    example: null,
    description: 'Processing failure code when the status is `error`',
  })
  processing_error?: string | null;
}
