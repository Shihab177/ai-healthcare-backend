import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { env, isProduction } from '../config/env.js';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * The URL is written in Prisma's form (mysql://...?sslaccept=strict) so the
 * Prisma CLI can use it for migrations. The mariadb driver used at runtime
 * does not understand `sslaccept`, so it is turned into driver options here.
 * Cloud databases such as TiDB Cloud need TLS; `strict` verifies the certificate.
 */
function adapterConfig(databaseUrl: string) {
  const url = new URL(databaseUrl);
  const sslaccept = url.searchParams.get('sslaccept');
  const ssl =
    sslaccept === 'strict' ? { rejectUnauthorized: true } : sslaccept === 'accept_invalid_certs' ? { rejectUnauthorized: false } : undefined;
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    connectionLimit: Number(url.searchParams.get('connection_limit') ?? 10),
    ...(ssl ? { ssl } : {}),
  };
}

const adapter = new PrismaMariaDb(adapterConfig(env.DATABASE_URL));

export const prisma = new PrismaClient({
  adapter,
  log: isProduction ? ['error'] : ['warn', 'error'],
});

export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
