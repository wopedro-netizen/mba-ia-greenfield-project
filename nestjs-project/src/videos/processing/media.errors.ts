import { UnrecoverableError } from 'bullmq';

export const PROCESSING_ERROR = {
  INVALID_MEDIA: 'INVALID_MEDIA',
  NO_VIDEO_STREAM: 'NO_VIDEO_STREAM',
  PROCESSING_FAILED: 'PROCESSING_FAILED',
} as const;

export type ProcessingErrorCode =
  (typeof PROCESSING_ERROR)[keyof typeof PROCESSING_ERROR];

/**
 * Failure while reading a video. `permanent` failures come from the file
 * itself and are not retried; the others may succeed on a new attempt.
 */
export class MediaProcessingError extends Error {
  constructor(
    readonly code: ProcessingErrorCode,
    readonly permanent: boolean,
    message: string,
  ) {
    super(message);
    this.name = MediaProcessingError.name;
  }
}

/** Tells BullMQ not to retry, keeping the code to record on the video. */
export class PermanentProcessingError extends UnrecoverableError {
  constructor(
    readonly code: ProcessingErrorCode,
    message: string,
  ) {
    super(message);
  }
}
