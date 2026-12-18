import { randomBytes } from 'crypto';

// 8 random bytes encode to exactly 11 base64url characters (64 bits of entropy)
const PUBLIC_ID_BYTES = 8;

export function generatePublicId(): string {
  return randomBytes(PUBLIC_ID_BYTES).toString('base64url');
}
