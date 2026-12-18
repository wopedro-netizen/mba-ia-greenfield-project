import {
  ChannelNotFoundException,
  InvalidPartNumberException,
  VideoUploadClosedException,
  VideoUploadExpiredException,
  VideoUploadIncompleteException,
} from '../common/exceptions/domain.exception';
import { UPLOAD_PART_SIZE_BYTES } from './videos.constants';
import { VideoUploadsService } from './video-uploads.service';

function makeDeps() {
  const channelsService = {
    findByUserId: jest.fn().mockResolvedValue({ id: 'channel-id' }),
  };
  const videosService = {
    findOwnedOrFail: jest.fn(),
    markProcessing: jest.fn().mockResolvedValue(true),
    createDraft: jest.fn(
      (draft: {
        id: string;
        sizeBytes: number;
        storageKey: string;
        uploadId: string;
      }) =>
        Promise.resolve({
          id: draft.id,
          public_id: 'public-id',
          title: 'clip',
          status: 'draft',
          size_bytes: draft.sizeBytes,
        }),
    ),
  };
  const storageService = {
    createMultipartUpload: jest.fn().mockResolvedValue('upload-id'),
    abortMultipartUpload: jest.fn().mockResolvedValue(undefined),
    listUploadedParts: jest.fn(),
    completeMultipartUpload: jest.fn().mockResolvedValue(undefined),
    getObjectSize: jest.fn(),
    presignUploadPart: jest.fn(
      (_key: string, _upload: string, partNumber: number) =>
        Promise.resolve(`https://storage/part-${partNumber}`),
    ),
  };
  const producer = { enqueue: jest.fn().mockResolvedValue(undefined) };
  const service = new VideoUploadsService(
    channelsService as any,
    videosService as any,
    storageService as any,
    producer as any,
  );
  return { service, channelsService, videosService, storageService, producer };
}

const DTO = {
  filename: 'clip.mp4',
  content_type: 'video/mp4',
  size_bytes: UPLOAD_PART_SIZE_BYTES * 3 + 1,
};

describe('VideoUploadsService', () => {
  describe('start', () => {
    it('returns the draft with the part plan', async () => {
      const { service, storageService, videosService } = makeDeps();

      const result = await service.start('user-id', DTO);

      expect(result).toEqual({
        public_id: 'public-id',
        title: 'clip',
        status: 'draft',
        upload: { part_size: UPLOAD_PART_SIZE_BYTES, part_count: 4 },
      });
      const [key] = storageService.createMultipartUpload.mock.calls[0] as [
        string,
      ];
      const [draft] = videosService.createDraft.mock.calls[0] as [
        { id: string; storageKey: string; uploadId: string },
      ];
      expect(key).toBe(`videos/${draft.id}/original`);
      expect(draft.storageKey).toBe(key);
      expect(draft.uploadId).toBe('upload-id');
    });

    it('fails without opening an upload when the user has no channel', async () => {
      const { service, channelsService, storageService } = makeDeps();
      channelsService.findByUserId.mockResolvedValue(null);

      await expect(service.start('user-id', DTO)).rejects.toBeInstanceOf(
        ChannelNotFoundException,
      );
      expect(storageService.createMultipartUpload).not.toHaveBeenCalled();
    });

    it('aborts the upload when the draft cannot be saved', async () => {
      const { service, videosService, storageService } = makeDeps();
      const failure = new Error('database down');
      videosService.createDraft.mockRejectedValue(failure);

      await expect(service.start('user-id', DTO)).rejects.toBe(failure);
      expect(storageService.abortMultipartUpload).toHaveBeenCalledWith(
        expect.stringMatching(/^videos\/.+\/original$/),
        'upload-id',
      );
    });
  });

  const SIZE = UPLOAD_PART_SIZE_BYTES * 2 + 10;

  function existingVideo(overrides: object = {}) {
    return {
      id: 'video-id',
      public_id: 'public-id',
      status: 'draft',
      size_bytes: SIZE,
      storage_key: 'videos/video-id/original',
      upload_id: 'upload-id',
      ...overrides,
    };
  }

  function storedParts(sizes: number[]) {
    return sizes.map((sizeBytes, index) => ({
      partNumber: index + 1,
      sizeBytes,
      etag: `etag-${index + 1}`,
    }));
  }

  describe('createPartUrls', () => {
    it('signs each part with its exact size', async () => {
      const { service, videosService, storageService } = makeDeps();
      videosService.findOwnedOrFail.mockResolvedValue(existingVideo());

      const result = await service.createPartUrls(
        'user-id',
        'public-id',
        [1, 3],
      );

      expect(result.expires_in).toBe(3600);
      expect(result.parts).toEqual([
        {
          part_number: 1,
          size_bytes: UPLOAD_PART_SIZE_BYTES,
          url: 'https://storage/part-1',
        },
        { part_number: 3, size_bytes: 10, url: 'https://storage/part-3' },
      ]);
      expect(storageService.presignUploadPart).toHaveBeenCalledWith(
        'videos/video-id/original',
        'upload-id',
        3,
        10,
        3600,
      );
    });

    it('refuses a part number above the part count', async () => {
      const { service, videosService } = makeDeps();
      videosService.findOwnedOrFail.mockResolvedValue(existingVideo());

      await expect(
        service.createPartUrls('user-id', 'public-id', [4]),
      ).rejects.toBeInstanceOf(InvalidPartNumberException);
    });

    it('refuses a video that is no longer a draft', async () => {
      const { service, videosService } = makeDeps();
      videosService.findOwnedOrFail.mockResolvedValue(
        existingVideo({ status: 'processing', upload_id: null }),
      );

      await expect(
        service.createPartUrls('user-id', 'public-id', [1]),
      ).rejects.toBeInstanceOf(VideoUploadClosedException);
    });
  });

  describe('getState', () => {
    it('reports an upload the storage discarded as expired', async () => {
      const { service, videosService, storageService } = makeDeps();
      videosService.findOwnedOrFail.mockResolvedValue(existingVideo());
      storageService.listUploadedParts.mockResolvedValue(null);

      await expect(
        service.getState('user-id', 'public-id'),
      ).rejects.toBeInstanceOf(VideoUploadExpiredException);
    });
  });

  describe('complete', () => {
    it('joins the parts, moves to processing and enqueues', async () => {
      const { service, videosService, storageService, producer } = makeDeps();
      videosService.findOwnedOrFail.mockResolvedValue(existingVideo());
      const parts = storedParts([
        UPLOAD_PART_SIZE_BYTES,
        UPLOAD_PART_SIZE_BYTES,
        10,
      ]);
      storageService.listUploadedParts.mockResolvedValue(parts);

      const result = await service.complete('user-id', 'public-id');

      expect(result).toEqual({ public_id: 'public-id', status: 'processing' });
      expect(storageService.completeMultipartUpload).toHaveBeenCalledWith(
        'videos/video-id/original',
        'upload-id',
        parts,
      );
      expect(videosService.markProcessing).toHaveBeenCalledWith('video-id');
      expect(producer.enqueue).toHaveBeenCalledWith('video-id');
    });

    it('refuses to complete with a missing part', async () => {
      const { service, videosService, storageService, producer } = makeDeps();
      videosService.findOwnedOrFail.mockResolvedValue(existingVideo());
      storageService.listUploadedParts.mockResolvedValue(
        storedParts([UPLOAD_PART_SIZE_BYTES, UPLOAD_PART_SIZE_BYTES]),
      );

      await expect(
        service.complete('user-id', 'public-id'),
      ).rejects.toBeInstanceOf(VideoUploadIncompleteException);
      expect(videosService.markProcessing).not.toHaveBeenCalled();
      expect(producer.enqueue).not.toHaveBeenCalled();
    });

    it('continues when a previous call already joined the parts', async () => {
      const { service, videosService, storageService, producer } = makeDeps();
      videosService.findOwnedOrFail.mockResolvedValue(existingVideo());
      storageService.listUploadedParts.mockResolvedValue(null);
      storageService.getObjectSize.mockResolvedValue(SIZE);

      await service.complete('user-id', 'public-id');

      expect(storageService.completeMultipartUpload).not.toHaveBeenCalled();
      expect(videosService.markProcessing).toHaveBeenCalled();
      expect(producer.enqueue).toHaveBeenCalled();
    });

    it('reports an upload that expired before completion', async () => {
      const { service, videosService, storageService } = makeDeps();
      videosService.findOwnedOrFail.mockResolvedValue(existingVideo());
      storageService.listUploadedParts.mockResolvedValue(null);
      storageService.getObjectSize.mockResolvedValue(null);

      await expect(
        service.complete('user-id', 'public-id'),
      ).rejects.toBeInstanceOf(VideoUploadExpiredException);
    });

    it('only enqueues again when the video is already processing', async () => {
      const { service, videosService, storageService, producer } = makeDeps();
      videosService.findOwnedOrFail.mockResolvedValue(
        existingVideo({ status: 'processing', upload_id: null }),
      );

      await service.complete('user-id', 'public-id');

      expect(storageService.listUploadedParts).not.toHaveBeenCalled();
      expect(videosService.markProcessing).not.toHaveBeenCalled();
      expect(producer.enqueue).toHaveBeenCalledWith('video-id');
    });

    it.each(['ready', 'error'])(
      'refuses a video in status %s',
      async (status) => {
        const { service, videosService, producer } = makeDeps();
        videosService.findOwnedOrFail.mockResolvedValue(
          existingVideo({ status, upload_id: null }),
        );

        await expect(
          service.complete('user-id', 'public-id'),
        ).rejects.toBeInstanceOf(VideoUploadClosedException);
        expect(producer.enqueue).not.toHaveBeenCalled();
      },
    );
  });
});
