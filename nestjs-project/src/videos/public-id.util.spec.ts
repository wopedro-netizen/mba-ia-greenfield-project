import { PUBLIC_ID_LENGTH } from './videos.constants';
import { generatePublicId } from './public-id.util';

describe('generatePublicId', () => {
  it('produces an id of the public id length', () => {
    expect(generatePublicId()).toHaveLength(PUBLIC_ID_LENGTH);
  });

  it('uses only URL-safe characters', () => {
    for (let i = 0; i < 1000; i++) {
      expect(generatePublicId()).toMatch(/^[A-Za-z0-9_-]{11}$/);
    }
  });

  it('does not repeat ids in a large sample', () => {
    const ids = new Set(Array.from({ length: 10000 }, generatePublicId));
    expect(ids.size).toBe(10000);
  });
});
