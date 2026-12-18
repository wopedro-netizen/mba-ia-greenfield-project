export const VIDEO_STATUS = {
  DRAFT: 'draft',
  PROCESSING: 'processing',
  READY: 'ready',
  ERROR: 'error',
} as const;

export type VideoStatus = (typeof VIDEO_STATUS)[keyof typeof VIDEO_STATUS];

export const PUBLIC_ID_LENGTH = 11;

const MiB = 1024 * 1024;

export const MAX_VIDEO_SIZE_BYTES = 10 * 1024 * MiB;
export const UPLOAD_PART_SIZE_BYTES = 16 * MiB;
export const MAX_PART_URLS_PER_REQUEST = 100;
export const PART_URL_EXPIRES_IN_SECONDS = 60 * 60;

export const ACCEPTED_VIDEO_CONTENT_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
] as const;

export function videoStorageKeys(videoId: string): {
  original: string;
  thumbnail: string;
} {
  return {
    original: `videos/${videoId}/original`,
    thumbnail: `videos/${videoId}/thumbnail.jpg`,
  };
}

export const VIDEO_PROCESSING_QUEUE = 'video-processing';
export const PROCESS_VIDEO_JOB = 'process-video';

export const PROCESS_VIDEO_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: true,
  removeOnFail: { count: 1000 },
} as const;

// BullMQ waits forever for a connection that never opened; past this the
// completion answers 503 and the client repeats it
export const ENQUEUE_TIMEOUT_MS = 3000;

// The worker reads the source through this URL during one processing attempt
export const SOURCE_URL_EXPIRES_IN_SECONDS = 60 * 60;

// Long enough to watch a long video or download 10GB on a slow link
export const PLAYBACK_URL_EXPIRES_IN_SECONDS = 6 * 60 * 60;
