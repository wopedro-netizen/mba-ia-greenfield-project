import { UPLOAD_PART_SIZE_BYTES } from './videos.constants';

export function countUploadParts(sizeBytes: number): number {
  return Math.ceil(sizeBytes / UPLOAD_PART_SIZE_BYTES);
}

/** Every part has the fixed size, except the last one, which takes the rest. */
export function uploadPartSize(sizeBytes: number, partNumber: number): number {
  const lastPart = countUploadParts(sizeBytes);
  return partNumber < lastPart
    ? UPLOAD_PART_SIZE_BYTES
    : sizeBytes - (lastPart - 1) * UPLOAD_PART_SIZE_BYTES;
}
