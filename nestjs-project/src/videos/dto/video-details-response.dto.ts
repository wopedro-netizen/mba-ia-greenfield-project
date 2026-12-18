import { ApiProperty } from '@nestjs/swagger';

export class VideoMetadataDto {
  @ApiProperty({
    nullable: true,
    type: String,
    example: 'mov,mp4,m4a,3gp,3g2,mj2',
  })
  container: string | null;

  @ApiProperty({ nullable: true, type: Number, example: 1920 })
  width: number | null;

  @ApiProperty({ nullable: true, type: Number, example: 1080 })
  height: number | null;

  @ApiProperty({ nullable: true, type: Number, example: 29.97 })
  frame_rate: number | null;

  @ApiProperty({ nullable: true, type: String, example: 'h264' })
  video_codec: string | null;

  @ApiProperty({ nullable: true, type: String, example: 'aac' })
  audio_codec: string | null;

  @ApiProperty({ nullable: true, type: Number, example: 5000000 })
  bit_rate: number | null;
}

export class VideoChannelDto {
  @ApiProperty({ example: 'johndoe' })
  name: string;

  @ApiProperty({ example: 'johndoe' })
  nickname: string;
}

export class VideoDetailsResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({ example: 'My trip' })
  title: string;

  @ApiProperty({ nullable: true, type: Number, example: 212.4 })
  duration_seconds: number | null;

  @ApiProperty({ type: VideoMetadataDto, nullable: true })
  metadata: VideoMetadataDto | null;

  @ApiProperty({ example: 'video/mp4' })
  content_type: string;

  @ApiProperty({ example: 104857600 })
  size_bytes: number;

  @ApiProperty({ type: VideoChannelDto })
  channel: VideoChannelDto;

  @ApiProperty({ type: String, format: 'date-time' })
  created_at: Date;
}
