import { registerAs } from '@nestjs/config';

export default registerAs('storage', () => {
  const endpoint = process.env.STORAGE_ENDPOINT || 'http://minio:9000';
  return {
    endpoint,
    // Host signed into the URLs handed to clients outside the Compose network
    publicEndpoint: process.env.STORAGE_PUBLIC_ENDPOINT || endpoint,
    region: process.env.STORAGE_REGION || 'us-east-1',
    accessKey: process.env.STORAGE_ACCESS_KEY ?? '',
    secretKey: process.env.STORAGE_SECRET_KEY ?? '',
    bucket: process.env.STORAGE_BUCKET ?? '',
  };
});
