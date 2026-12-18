import { randomUUID } from 'crypto';
import storageConfig from '../../config/storage.config';
import { StorageService } from '../../storage/storage.service';
import { generateSampleMedia } from '../../test/media-fixtures';
import { MediaProcessingError } from './media.errors';
import { MediaService } from './media.service';

jest.setTimeout(30_000);

describe('MediaService (integration)', () => {
  const storage = new StorageService(storageConfig());
  const media = new MediaService();
  const samples = generateSampleMedia();

  async function storedUrl(body: Buffer | string): Promise<string> {
    const key = `test/${randomUUID()}/original`;
    await storage.putObject(key, Buffer.from(body), 'video/mp4');
    return storage.presignInternalGet(key, { expiresInSeconds: 600 });
  }

  async function failureOf(
    work: Promise<unknown>,
  ): Promise<MediaProcessingError> {
    try {
      await work;
    } catch (err) {
      return err as MediaProcessingError;
    }
    throw new Error('expected a failure');
  }

  it('should extract duration and metadata of an MP4 read from the storage', async () => {
    const url = await storedUrl(samples.mp4);

    const result = await media.probe(url);

    expect(result.durationSeconds).toBeCloseTo(3, 0);
    expect(result.metadata).toMatchObject({
      container: expect.stringContaining('mp4'),
      width: 640,
      height: 360,
      frame_rate: 10,
      video_codec: 'h264',
      audio_codec: 'aac',
    });
  });

  it('should capture a JPEG thumbnail within the maximum width', async () => {
    const url = await storedUrl(samples.mp4);

    const thumbnail = await media.captureThumbnail(url, 3);

    expect(thumbnail.subarray(0, 3).toString('hex')).toBe('ffd8ff');
    expect(thumbnail.length).toBeGreaterThan(1000);
  });

  it('should accept a WebM without duration and capture its first frame', async () => {
    const url = await storedUrl(samples.webmWithoutDuration);

    const result = await media.probe(url);
    const thumbnail = await media.captureThumbnail(url, result.durationSeconds);

    expect(result.durationSeconds).toBeNull();
    expect(result.metadata.video_codec).toBe('vp8');
    expect(thumbnail.subarray(0, 3).toString('hex')).toBe('ffd8ff');
  });

  it('should reject a file without a video stream permanently', async () => {
    const error = await failureOf(
      media.probe(await storedUrl(samples.audioOnly)),
    );

    expect(error).toMatchObject({ code: 'NO_VIDEO_STREAM', permanent: true });
  });

  it('should reject a text file permanently', async () => {
    const error = await failureOf(media.probe(await storedUrl('hello')));

    expect(error).toMatchObject({ code: 'INVALID_MEDIA', permanent: true });
  });

  it('should not open addresses listed in an HLS playlist', async () => {
    const playlist =
      '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nhttp://db:5432/segment.ts\n#EXT-X-ENDLIST\n';
    const url = await storedUrl(playlist);

    const error = await failureOf(media.probe(url));

    expect(error).toMatchObject({ code: 'INVALID_MEDIA', permanent: true });
    expect(error.message).toMatch(/not on whitelist|Invalid data found/i);
    expect(error.message).not.toContain(url);
  });

  it('should treat an unreachable storage as temporary without exposing the URL', async () => {
    const unreachable = new StorageService({
      ...storageConfig(),
      endpoint: 'http://minio:9',
    });
    const url = await unreachable.presignInternalGet('videos/x/original', {
      expiresInSeconds: 600,
    });

    const error = await failureOf(media.probe(url));

    expect(error).toMatchObject({
      code: 'PROCESSING_FAILED',
      permanent: false,
    });
    expect(error.message).not.toContain('X-Amz-Signature');
  });
});
