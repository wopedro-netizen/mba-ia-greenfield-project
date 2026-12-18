import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { generatePublicId } from '../videos/public-id.util';
import { videoStorageKeys } from '../videos/videos.constants';

export async function createUserWithChannel(
  dataSource: DataSource,
): Promise<{ user: User; channel: Channel }> {
  const suffix = randomUUID().slice(0, 8);
  const user = await dataSource
    .getRepository(User)
    .save({ email: `owner_${suffix}@example.com`, password: 'hashed' });
  const channel = await dataSource.getRepository(Channel).save({
    name: `owner_${suffix}`,
    nickname: `owner_${suffix}`,
    user_id: user.id,
  });
  return { user, channel };
}

export async function createVideo(
  dataSource: DataSource,
  channel: Channel,
  overrides: Partial<Video> = {},
): Promise<Video> {
  const id = overrides.id ?? randomUUID();
  const repository = dataSource.getRepository(Video);
  return repository.save(
    repository.create({
      id,
      public_id: generatePublicId(),
      channel_id: channel.id,
      title: 'clip',
      original_filename: 'clip.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
      storage_key: videoStorageKeys(id).original,
      ...overrides,
    }),
  );
}
