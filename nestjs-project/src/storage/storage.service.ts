import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import storageConfig from '../config/storage.config';

export interface UploadedPart {
  partNumber: number;
  sizeBytes: number;
  etag: string;
}

export interface PresignGetOptions {
  expiresInSeconds: number;
  /** Header value the storage returns as `Content-Disposition`. */
  contentDisposition?: string;
}

const NOT_FOUND_ERRORS = new Set(['NoSuchUpload', 'NoSuchKey', 'NotFound']);

function isNotFound(err: unknown): boolean {
  return (
    err instanceof S3ServiceException &&
    (NOT_FOUND_ERRORS.has(err.name) || err.$metadata.httpStatusCode === 404)
  );
}

@Injectable()
export class StorageService {
  /** Talks to the storage from inside the Compose network. */
  private readonly internalClient: S3Client;
  /** Only signs URLs for clients outside the network; never sends requests. */
  private readonly publicClient: S3Client;
  private readonly bucket: string;

  constructor(
    @Inject(storageConfig.KEY)
    config: ConfigType<typeof storageConfig>,
  ) {
    this.bucket = config.bucket;
    this.internalClient = this.createClient(config, config.endpoint);
    this.publicClient = this.createClient(config, config.publicEndpoint);
  }

  async createMultipartUpload(
    key: string,
    contentType: string,
  ): Promise<string> {
    const { UploadId } = await this.internalClient.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: contentType,
      }),
    );
    if (!UploadId) {
      throw new Error(`Storage returned no upload id for ${key}`);
    }
    return UploadId;
  }

  /** The signature covers the length: a body of any other size is refused. */
  async presignUploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    sizeBytes: number,
    expiresInSeconds: number,
  ): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new UploadPartCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
        ContentLength: sizeBytes,
      }),
      { expiresIn: expiresInSeconds },
    );
  }

  /** Returns `null` when the upload no longer exists (completed or expired). */
  async listUploadedParts(
    key: string,
    uploadId: string,
  ): Promise<UploadedPart[] | null> {
    const parts: UploadedPart[] = [];
    let marker: string | undefined;
    try {
      do {
        const page = await this.internalClient.send(
          new ListPartsCommand({
            Bucket: this.bucket,
            Key: key,
            UploadId: uploadId,
            PartNumberMarker: marker,
          }),
        );
        for (const part of page.Parts ?? []) {
          parts.push({
            partNumber: part.PartNumber ?? 0,
            sizeBytes: part.Size ?? 0,
            etag: part.ETag ?? '',
          });
        }
        marker = page.IsTruncated ? page.NextPartNumberMarker : undefined;
      } while (marker);
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
    return parts.sort((a, b) => a.partNumber - b.partNumber);
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: UploadedPart[],
  ): Promise<void> {
    await this.internalClient.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: parts.map((part) => ({
            PartNumber: part.partNumber,
            ETag: part.etag,
          })),
        },
      }),
    );
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    await this.internalClient.send(
      new AbortMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
      }),
    );
  }

  /** Returns `null` when the object does not exist. */
  async getObjectSize(key: string): Promise<number | null> {
    try {
      const head = await this.internalClient.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return head.ContentLength ?? 0;
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async putObject(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.internalClient.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  /** URL for browsers and other clients outside the Compose network. */
  async presignPublicGet(
    key: string,
    options: PresignGetOptions,
  ): Promise<string> {
    return this.presignGet(this.publicClient, key, options);
  }

  /** URL for services inside the Compose network, such as FFmpeg in the worker. */
  async presignInternalGet(
    key: string,
    options: PresignGetOptions,
  ): Promise<string> {
    return this.presignGet(this.internalClient, key, options);
  }

  private async presignGet(
    client: S3Client,
    key: string,
    { expiresInSeconds, contentDisposition }: PresignGetOptions,
  ): Promise<string> {
    return getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: contentDisposition,
      }),
      { expiresIn: expiresInSeconds },
    );
  }

  private createClient(
    config: ConfigType<typeof storageConfig>,
    endpoint: string,
  ): S3Client {
    return new S3Client({
      endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.accessKey,
        secretAccessKey: config.secretKey,
      },
      // Default checksums would sign a CRC32 of an empty body into part URLs
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }
}
