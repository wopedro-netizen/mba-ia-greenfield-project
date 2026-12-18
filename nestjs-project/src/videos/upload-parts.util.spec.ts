import { countUploadParts, uploadPartSize } from './upload-parts.util';
import {
  MAX_VIDEO_SIZE_BYTES,
  UPLOAD_PART_SIZE_BYTES,
} from './videos.constants';

describe('upload parts', () => {
  it('uses one part for a file smaller than the part size', () => {
    expect(countUploadParts(10)).toBe(1);
    expect(uploadPartSize(10, 1)).toBe(10);
  });

  it('gives the remainder to the last part', () => {
    const size = UPLOAD_PART_SIZE_BYTES * 2 + 5;

    expect(countUploadParts(size)).toBe(3);
    expect(uploadPartSize(size, 1)).toBe(UPLOAD_PART_SIZE_BYTES);
    expect(uploadPartSize(size, 2)).toBe(UPLOAD_PART_SIZE_BYTES);
    expect(uploadPartSize(size, 3)).toBe(5);
  });

  it('fills the last part when the size is an exact multiple', () => {
    const size = UPLOAD_PART_SIZE_BYTES * 2;

    expect(countUploadParts(size)).toBe(2);
    expect(uploadPartSize(size, 2)).toBe(UPLOAD_PART_SIZE_BYTES);
  });

  it('stays within the S3 limit of 10000 parts at the maximum size', () => {
    expect(countUploadParts(MAX_VIDEO_SIZE_BYTES)).toBe(640);
  });
});
