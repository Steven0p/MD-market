import type { Permission } from '@mdmarket/shared';
import { uuidSchema } from '@mdmarket/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Config } from '../config.ts';
import type { DB } from '../db/client.ts';
import { devices } from '../db/schema.ts';
import { type Actor, assertCan, loadActiveActor, type ServiceContext } from './context.ts';
import type { TokenService } from './crypto.ts';
import { AppError, badRequest, unauthorized } from './errors.ts';

export interface Deps {
  db: DB;
  config: Config;
  tokens: TokenService;
}

export interface DeviceInfo {
  id: string;
  name: string;
  prefix: string;
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: Deps;
  }
  interface FastifyRequest {
    actor?: Actor;
    device?: DeviceInfo;
  }
}

export type App = FastifyInstance;
export const zod = (app: FastifyInstance) => app.withTypeProvider<ZodTypeProvider>();

function bearer(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : null;
}

async function loadDevice(db: DB, id: string): Promise<DeviceInfo | undefined> {
  const [row] = await db
    .select({ id: devices.id, name: devices.name, prefix: devices.prefix })
    .from(devices)
    .where(and(eq(devices.id, id), eq(devices.active, true)));
  return row;
}

/** Requires a user access token; optionally checks permissions (all must pass). */
export function userAuth(...permissions: Permission[]): preHandlerAsyncHookHandler {
  return async function (req: FastifyRequest) {
    const token = bearer(req);
    if (!token) throw unauthorized();
    const subject = await req.server.deps.tokens.verify(token);
    if (!subject || subject.kind !== 'user') throw unauthorized();
    const actor = await loadActiveActor(req.server.deps.db, subject.sub);
    if (!actor) throw unauthorized('Kont lan pa aktif ankò', 'ACCOUNT_DISABLED');
    for (const p of permissions) assertCan(actor, p);
    req.actor = actor;
  };
}

/** Requires a device access token (used by /sync). */
export function deviceAuth(): preHandlerAsyncHookHandler {
  return async function (req: FastifyRequest) {
    const token = bearer(req);
    if (!token) throw unauthorized();
    const subject = await req.server.deps.tokens.verify(token);
    if (!subject || subject.kind !== 'device') throw unauthorized('Token aparèy obligatwa', 'DEVICE_TOKEN_REQUIRED');
    const device = await loadDevice(req.server.deps.db, subject.sub);
    if (!device) throw unauthorized('Aparèy la pa aktif', 'DEVICE_DISABLED');
    req.device = device;
  };
}

/** Reads `X-Device-Id` for register-bound routes (sales, cash sessions). */
export function deviceHeader(required = true): preHandlerAsyncHookHandler {
  return async function (req: FastifyRequest) {
    const raw = req.headers['x-device-id'];
    if (!raw) {
      if (required) throw badRequest('DEVICE_REQUIRED', 'Header X-Device-Id obligatwa pou aksyon sa a');
      return;
    }
    const parsed = uuidSchema.safeParse(Array.isArray(raw) ? raw[0] : raw);
    if (!parsed.success) throw badRequest('DEVICE_REQUIRED', 'X-Device-Id envalid');
    const device = await loadDevice(req.server.deps.db, parsed.data);
    if (!device) throw new AppError(403, 'DEVICE_DISABLED', 'Aparèy la pa anrejistre oswa li pa aktif');
    req.device = device;
  };
}

export function ctx(req: FastifyRequest): ServiceContext {
  if (!req.actor) throw unauthorized();
  return { actor: req.actor, deviceId: req.device?.id ?? null, ip: req.ip ?? null };
}

export function created<T>(reply: FastifyReply, body: T): T {
  reply.code(201);
  return body;
}
