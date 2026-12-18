import { randomUUID } from 'crypto';
import storageConfig from '../config/storage.config';
import { StorageService } from './storage.service';

const MiB = 1024 * 1024;
const PART_SIZE = 5 * MiB;
const EXPIRES = 600;

jest.setTimeout(30_000);

describe('StorageService (integration)', () => {
  const config = storageConfig();
  const storage = new StorageService(config);

  function newKey(): string {
    return `test/${randomUUID()}/original`;
  }

  async function putPart(url: string, body: Buffer): Promise<Response> {
    return fetch(url, { method: 'PUT', body: new Uint8Array(body) });
  }

  async function uploadInParts(key: string, file: Buffer): Promise<string> {
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    const sizes = [PART_SIZE, file.length - PART_SIZE];
    let offset = 0;
    for (const [index, size] of sizes.entries()) {
      const url = await storage.presignUploadPart(
        key,
        uploadId,
        index + 1,
        size,
        EXPIRES,
      );
      const response = await putPart(url, file.subarray(offset, offset + size));
      expect(response.status).toBe(200);
      offset += size;
    }
    return uploadId;
  }

  const file = Buffer.alloc(PART_SIZE + 1234, 7);

  it('should join parts sent through presigned URLs into one object', async () => {
    const key = newKey();
    const uploadId = await uploadInParts(key, file);

    const parts = await storage.listUploadedParts(key, uploadId);
    expect(parts?.map((p) => [p.partNumber, p.sizeBytes])).toEqual([
      [1, PART_SIZE],
      [2, 1234],
    ]);

    await storage.completeMultipartUpload(key, uploadId, parts!);

    await expect(storage.getObjectSize(key)).resolves.toBe(file.length);
    await expect(storage.listUploadedParts(key, uploadId)).resolves.toBeNull();
  });

  it('should refuse a part whose size differs from the signed one', async () => {
    const key = newKey();
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    const url = await storage.presignUploadPart(
      key,
      uploadId,
      1,
      PART_SIZE,
      EXPIRES,
    );

    const response = await putPart(url, Buffer.alloc(PART_SIZE - 1));

    expect(response.status).toBe(403);
    await expect(storage.listUploadedParts(key, uploadId)).resolves.toEqual([]);
    await storage.abortMultipartUpload(key, uploadId);
  });

  it('should return null for an upload that no longer exists', async () => {
    const key = newKey();
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    await storage.abortMultipartUpload(key, uploadId);

    await expect(storage.listUploadedParts(key, uploadId)).resolves.toBeNull();
  });

  it('should return null for an object that does not exist', async () => {
    await expect(storage.getObjectSize(newKey())).resolves.toBeNull();
  });

  it('should serve ranges and the signed attachment header', async () => {
    const key = newKey();
    await storage.putObject(key, Buffer.from('0123456789'), 'video/mp4');
    const url = await storage.presignPublicGet(key, {
      expiresInSeconds: EXPIRES,
      contentDisposition: 'attachment; filename="clip.mp4"',
    });

    const response = await fetch(url, { headers: { Range: 'bytes=2-5' } });

    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(response.headers.get('content-type')).toBe('video/mp4');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="clip.mp4"',
    );
    await expect(response.text()).resolves.toBe('2345');
  });

  it('should not allow anonymous reads of the bucket', async () => {
    const key = newKey();
    await storage.putObject(key, Buffer.from('private'), 'video/mp4');

    const response = await fetch(`${config.endpoint}/${config.bucket}/${key}`);

    expect(response.status).toBe(403);
  });

  it('should sign client URLs with the public endpoint and worker URLs with the internal one', async () => {
    const publicStorage = new StorageService({
      ...config,
      publicEndpoint: 'http://localhost:9000',
    });
    const key = newKey();

    const publicUrl = await publicStorage.presignPublicGet(key, {
      expiresInSeconds: EXPIRES,
    });
    const internalUrl = await publicStorage.presignInternalGet(key, {
      expiresInSeconds: EXPIRES,
    });
    const partUrl = await publicStorage.presignUploadPart(
      key,
      'upload-id',
      1,
      PART_SIZE,
      EXPIRES,
    );

    expect(new URL(publicUrl).origin).toBe('http://localhost:9000');
    expect(new URL(partUrl).origin).toBe('http://localhost:9000');
    expect(new URL(internalUrl).origin).toBe(new URL(config.endpoint).origin);
    expect(new URL(partUrl).searchParams.get('X-Amz-SignedHeaders')).toBe(
      'content-length;host',
    );
  });
});
