import type { VideoMetadata } from '../entities/video.entity';
import { MediaProcessingError, PROCESSING_ERROR } from './media.errors';

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  duration?: string;
  disposition?: { attached_pic?: number };
}

export interface ProbeOutput {
  format?: { format_name?: string; duration?: string; bit_rate?: string };
  streams?: ProbeStream[];
}

export interface ProbeResult {
  durationSeconds: number | null;
  metadata: VideoMetadata;
}

function positiveNumber(value: string | number | undefined): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** `ffprobe` writes frame rates as fractions such as `30000/1001`. */
export function parseFrameRate(rate: string | undefined): number | null {
  if (!rate) return null;
  const [numerator, denominator = '1'] = rate.split('/');
  const value = positiveNumber(Number(numerator) / Number(denominator));
  return value === null ? null : Math.round(value * 1000) / 1000;
}

export function parseProbeOutput(output: ProbeOutput): ProbeResult {
  const streams = output.streams ?? [];
  // Cover art is stored as a video stream with the attached_pic flag
  const video = streams.find(
    (s) => s.codec_type === 'video' && !s.disposition?.attached_pic,
  );
  if (!video) {
    throw new MediaProcessingError(
      PROCESSING_ERROR.NO_VIDEO_STREAM,
      true,
      'The file has no video stream',
    );
  }
  const audio = streams.find((s) => s.codec_type === 'audio');

  return {
    durationSeconds:
      positiveNumber(output.format?.duration) ?? positiveNumber(video.duration),
    metadata: {
      container: output.format?.format_name ?? null,
      width: video.width ?? null,
      height: video.height ?? null,
      frame_rate: parseFrameRate(video.avg_frame_rate),
      video_codec: video.codec_name ?? null,
      audio_codec: audio?.codec_name ?? null,
      bit_rate: positiveNumber(output.format?.bit_rate),
    },
  };
}
