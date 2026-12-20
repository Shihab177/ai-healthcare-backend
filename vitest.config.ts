import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Windows: started from a lower-case drive path (d:\...), vitest loads two copies of
  // its runner and every suite fails with "Cannot read properties of undefined (reading
  // 'config')". An upper-case drive letter keeps it to one copy.
  root: process.cwd().replace(/^[a-z]:/, (drive) => drive.toUpperCase()),
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    env: {
      NODE_ENV: 'test',
      // Unit tests do not touch the database; these values only satisfy env validation.
      DATABASE_URL: 'mysql://test:test@localhost:3306/test',
      JWT_ACCESS_SECRET: 'test-access-secret-test-access-secret-0000',
      HMAC_SECRET: 'test-hmac-secret-test-hmac-secret-000000000',
      // Fake credentials: only used to check request signing offline.
      CLOUDINARY_CLOUD_NAME: 'demo-cloud',
      CLOUDINARY_API_KEY: '123456789',
      CLOUDINARY_API_SECRET: 'test-cloudinary-secret',
      LOCAL_STORAGE_DIR: 'storage-test',
      AI_PROVIDER: 'fake',
    },
  },
});
