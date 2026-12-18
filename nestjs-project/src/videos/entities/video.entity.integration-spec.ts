import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { generatePublicId } from '../public-id.util';
import { VIDEO_STATUS } from '../videos.constants';
import { Video } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'video_owner@example.com', password: 'hashed' });
    channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'owner', nickname: 'owner', user_id: user.id });
  });

  function buildVideo(overrides: Partial<Video> = {}): Video {
    return videoRepository.create({
      public_id: generatePublicId(),
      channel_id: channel.id,
      title: 'My video',
      original_filename: 'my video.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
      storage_key: 'videos/key/original',
      ...overrides,
    });
  }

  it('should default to draft with empty processing fields', async () => {
    const saved = await videoRepository.save(buildVideo());

    const found = await videoRepository.findOneByOrFail({ id: saved.id });
    expect(found.status).toBe(VIDEO_STATUS.DRAFT);
    expect(found.thumbnail_key).toBeNull();
    expect(found.upload_id).toBeNull();
    expect(found.duration_seconds).toBeNull();
    expect(found.metadata).toBeNull();
    expect(found.processing_error).toBeNull();
    expect(found.created_at).toBeInstanceOf(Date);
    expect(found.updated_at).toBeInstanceOf(Date);
  });

  it('should enforce a unique public_id', async () => {
    await videoRepository.save(buildVideo({ public_id: 'AAAAAAAAAAA' }));

    await expect(
      videoRepository.save(buildVideo({ public_id: 'AAAAAAAAAAA' })),
    ).rejects.toThrow(QueryFailedError);
  });

  it('should reject a status outside the enum', async () => {
    await expect(
      videoRepository.save(buildVideo({ status: 'published' as never })),
    ).rejects.toThrow(QueryFailedError);
  });

  it('should reject a video for a channel that does not exist', async () => {
    await expect(
      videoRepository.save(
        buildVideo({ channel_id: '00000000-0000-0000-0000-000000000000' }),
      ),
    ).rejects.toThrow(QueryFailedError);
  });

  it('should store sizes above 32 bits as numbers', async () => {
    const tenGiB = 10 * 1024 ** 3;
    const saved = await videoRepository.save(
      buildVideo({ size_bytes: tenGiB }),
    );

    const found = await videoRepository.findOneByOrFail({ id: saved.id });
    expect(found.size_bytes).toBe(tenGiB);
  });

  it('should keep metadata as JSON and load the channel relation', async () => {
    const metadata = {
      container: 'mov,mp4,m4a,3gp,3g2,mj2',
      width: 1920,
      height: 1080,
      frame_rate: 29.97,
      video_codec: 'h264',
      audio_codec: null,
      bit_rate: 5000000,
    };
    const saved = await videoRepository.save(buildVideo({ metadata }));

    const found = await videoRepository.findOneOrFail({
      where: { id: saved.id },
      relations: { channel: true },
    });
    expect(found.metadata).toEqual(metadata);
    expect(found.channel.id).toBe(channel.id);
  });
});
