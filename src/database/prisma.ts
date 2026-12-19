import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { env, isProduction } from '../config/env.js';
import { PrismaClient } from '../generated/prisma/client.js';

// The mariadb driver (used by Prisma for MySQL) expects a mariadb:// URL.
const connectionString = env.DATABASE_URL.replace(/^mysql:\/\//, 'mariadb://');

const adapter = new PrismaMariaDb(connectionString);

export const prisma = new PrismaClient({
  adapter,
  log: isProduction ? ['error'] : ['warn', 'error'],
});

export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
