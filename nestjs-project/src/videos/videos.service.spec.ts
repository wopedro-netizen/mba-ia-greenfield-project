import { QueryFailedError } from 'typeorm';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { defaultTitle, NewDraft, VideosService } from './videos.service';

const DRAFT: NewDraft = {
  id: 'video-id',
  channelId: 'channel-id',
  originalFilename: 'holiday.final.mp4',
  contentType: 'video/mp4',
  sizeBytes: 100,
  storageKey: 'videos/video-id/original',
  uploadId: 'upload-id',
};

function uniqueViolation(column: string): QueryFailedError {
  const err = new QueryFailedError('INSERT', [], new Error()) as any;
  err.code = '23505';
  err.detail = `Key (${column})=(x) already exists.`;
  return err;
}

function makeRepository(save: jest.Mock): any {
  return {
    create: jest.fn((data: object) => data),
    save,
    findOne: jest.fn(),
  };
}

describe('defaultTitle', () => {
  it('removes only the last extension', () => {
    expect(defaultTitle('holiday.final.mp4')).toBe('holiday.final');
  });

  it('keeps names without extension', () => {
    expect(defaultTitle('holiday')).toBe('holiday');
  });

  it('falls back to the file name when nothing is left', () => {
    expect(defaultTitle('.mp4')).toBe('.mp4');
  });
});

describe('VideosService', () => {
  describe('createDraft', () => {
    it('uses the informed title, or the file name without extension', async () => {
      const save = jest.fn((video: object) => Promise.resolve(video));
      const service = new VideosService(makeRepository(save));

      const withTitle = await service.createDraft({ ...DRAFT, title: 'Trip' });
      const withoutTitle = await service.createDraft(DRAFT);

      expect(withTitle.title).toBe('Trip');
      expect(withoutTitle.title).toBe('holiday.final');
      expect(withoutTitle.status).toBe('draft');
    });

    it('retries with a new public id after a collision', async () => {
      const save = jest
        .fn()
        .mockRejectedValueOnce(uniqueViolation('public_id'))
        .mockImplementationOnce((video: object) => Promise.resolve(video));
      const service = new VideosService(makeRepository(save));

      await service.createDraft(DRAFT);

      expect(save).toHaveBeenCalledTimes(2);
      const [first] = save.mock.calls[0] as [{ public_id: string }];
      const [second] = save.mock.calls[1] as [{ public_id: string }];
      expect(first.public_id).not.toBe(second.public_id);
    });

    it('gives up after repeated collisions', async () => {
      const save = jest.fn().mockRejectedValue(uniqueViolation('public_id'));
      const service = new VideosService(makeRepository(save));

      await expect(service.createDraft(DRAFT)).rejects.toThrow(
        QueryFailedError,
      );
      expect(save).toHaveBeenCalledTimes(5);
    });

    it('propagates other database errors at once', async () => {
      const save = jest.fn().mockRejectedValue(uniqueViolation('id'));
      const service = new VideosService(makeRepository(save));

      await expect(service.createDraft(DRAFT)).rejects.toThrow(
        QueryFailedError,
      );
      expect(save).toHaveBeenCalledTimes(1);
    });
  });

  describe('findOwnedOrFail', () => {
    it('throws VIDEO_NOT_FOUND when the user does not own the video', async () => {
      const repository = makeRepository(jest.fn());
      repository.findOne.mockResolvedValue(null);
      const service = new VideosService(repository);

      await expect(
        service.findOwnedOrFail('public-id', 'user-id'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });
  });
});
