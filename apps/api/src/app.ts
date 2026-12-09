import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { sql } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import type { Config } from './config.ts';
import type { Database } from './db/client.ts';
import { TokenService } from './lib/crypto.ts';
import { AppError, isForeignKeyViolation, isUniqueViolation } from './lib/errors.ts';
import { auditRoutes } from './modules/audit/routes.ts';
import { authRoutes } from './modules/auth/routes.ts';
import { cashSessionRoutes } from './modules/cash-sessions/routes.ts';
import { catalogRoutes } from './modules/catalog/routes.ts';
import { customerRoutes } from './modules/customers/routes.ts';
import { deviceRoutes } from './modules/devices/routes.ts';
import { purchaseRoutes } from './modules/purchases/routes.ts';
import { reportRoutes } from './modules/reports/routes.ts';
import { saleRoutes } from './modules/sales/routes.ts';
import { settingsRoutes } from './modules/settings/routes.ts';
import { stockRoutes } from './modules/stock/routes.ts';
import { systemRoutes } from './modules/system/routes.ts';
import { syncRoutes } from './modules/sync/routes.ts';
import { userRoutes } from './modules/users/routes.ts';

export const API_PREFIX = '/api/v1';
export const API_VERSION = '0.1.0';

export interface BuildAppOptions {
  config: Config;
  database: Database;
}

export async function buildApp({ config, database }: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      config.logLevel === 'silent'
        ? false
        : {
            level: config.logLevel,
            redact: ['req.headers.authorization', 'req.headers.cookie'],
          },
    trustProxy: config.trustProxy,
    bodyLimit: 5 * 1024 * 1024,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorate('deps', {
    db: database.db,
    config,
    tokens: new TokenService(config.jwtSecret, config.accessTokenTtlSeconds),
  });
  app.decorateRequest('actor', undefined);
  app.decorateRequest('device', undefined);

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, {
    origin: config.corsOrigins === '*' ? true : config.corsOrigins,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Device-Id'],
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  await app.register(rateLimit, {
    max: config.rateLimitMax,
    timeWindow: '1 minute',
    errorResponseBuilder: (_req, context) =>
      // context.after is English ("34 seconds"): say it in Kreyòl.
      new AppError(429, 'RATE_LIMITED', `Twòp demann; eseye ankò nan ${Math.max(1, Math.ceil(context.ttl / 1000))} segonn`),
  });
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'MD Market POS API',
        description: 'API sistèm kès MD Market. Gade docs/SPEC.md pou règ biznis yo.',
        version: API_VERSION,
      },
      components: {
        securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      },
      security: [{ bearer: [] }],
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  app.setErrorHandler((err, req, reply) => {
    if (hasZodFastifySchemaValidationErrors(err)) {
      return reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Done yo pa valid',
          details: err.validation.map((v) => ({ path: v.instancePath, message: v.message, params: v.params })),
        },
      });
    }
    if (err instanceof AppError) return reply.code(err.status).send(err.toBody());
    if (isResponseSerializationError(err)) {
      req.log.error({ err }, 'response serialization failed');
      return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Erè sèvè' } });
    }
    if (isUniqueViolation(err)) {
      return reply.code(409).send({ error: { code: 'CONFLICT', message: 'Done sa a egziste deja' } });
    }
    if (isForeignKeyViolation(err)) {
      return reply.code(409).send({ error: { code: 'REFERENCE_ERROR', message: 'Done sa a lye ak yon lòt ki pa egziste oswa ki itilize' } });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: { code: (err as { code?: string }).code ?? 'BAD_REQUEST', message: (err as Error).message } });
    }
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Erè sèvè' } });
  });

  app.setNotFoundHandler((req, reply) =>
    reply.code(404).send({ error: { code: 'ROUTE_NOT_FOUND', message: `Wout ${req.method} ${req.url} pa egziste` } }),
  );

  const health = async () => {
    await database.db.execute(sql`select 1`);
    return { status: 'ok', db: 'ok', version: API_VERSION, time: new Date().toISOString() };
  };
  app.get('/health', { schema: { tags: ['health'], security: [] } }, health);

  await app.register(
    async (api) => {
      api.get('/health', { schema: { tags: ['health'], security: [] } }, health);
      await api.register(authRoutes);
      await api.register(userRoutes);
      await api.register(deviceRoutes);
      await api.register(settingsRoutes);
      await api.register(catalogRoutes);
      await api.register(stockRoutes);
      await api.register(purchaseRoutes);
      await api.register(customerRoutes);
      await api.register(cashSessionRoutes);
      await api.register(saleRoutes);
      await api.register(reportRoutes);
      await api.register(auditRoutes);
      await api.register(syncRoutes);
      await api.register(systemRoutes);
    },
    { prefix: API_PREFIX },
  );

  return app;
}
