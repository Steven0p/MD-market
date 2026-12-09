import { asc, eq } from 'drizzle-orm';
import type { DB } from '../../db/client.ts';
import { devices } from '../../db/schema.ts';
import { audit, type ServiceContext } from '../../lib/context.ts';
import { hashSecret, newId, randomToken } from '../../lib/crypto.ts';
import { conflict, isUniqueViolation, notFound } from '../../lib/errors.ts';

const publicColumns = {
  id: devices.id,
  name: devices.name,
  prefix: devices.prefix,
  active: devices.active,
  lastSeenAt: devices.lastSeenAt,
  createdAt: devices.createdAt,
  updatedAt: devices.updatedAt,
};

const PREFIX_TAKEN = () => conflict('PREFIX_TAKEN', 'Gen yon lòt aparèy ki gen prefiks sa a deja');

export function listDevices(db: DB) {
  return db.select(publicColumns).from(devices).orderBy(asc(devices.name));
}

export async function getDevice(db: DB, id: string) {
  const [row] = await db.select(publicColumns).from(devices).where(eq(devices.id, id));
  if (!row) throw notFound('Aparèy la', 'DEVICE_NOT_FOUND');
  return row;
}

/** Returns the device with its secret. The secret is never shown again. */
export async function createDevice(db: DB, input: { name: string; prefix: string }, ctx: ServiceContext) {
  const id = newId();
  const secret = randomToken(32);
  try {
    await db.insert(devices).values({ id, name: input.name, prefix: input.prefix, secretHash: await hashSecret(secret) });
  } catch (err) {
    if (isUniqueViolation(err)) throw PREFIX_TAKEN();
    throw err;
  }
  await audit(db, ctx, { action: 'device.create', entity: 'device', entityId: id, detail: { prefix: input.prefix } });
  return { device: await getDevice(db, id), secret };
}

export async function updateDevice(
  db: DB,
  id: string,
  input: { name?: string; prefix?: string; active?: boolean },
  ctx: ServiceContext,
) {
  await getDevice(db, id);
  if (Object.keys(input).length > 0) {
    try {
      await db.update(devices).set(input).where(eq(devices.id, id));
    } catch (err) {
      if (isUniqueViolation(err)) throw PREFIX_TAKEN();
      throw err;
    }
  }
  await audit(db, ctx, { action: 'device.update', entity: 'device', entityId: id, detail: input });
  return getDevice(db, id);
}

export async function rotateDeviceSecret(db: DB, id: string, ctx: ServiceContext) {
  await getDevice(db, id);
  const secret = randomToken(32);
  await db.update(devices).set({ secretHash: await hashSecret(secret) }).where(eq(devices.id, id));
  await audit(db, ctx, { action: 'device.rotate_secret', entity: 'device', entityId: id });
  return { device: await getDevice(db, id), secret };
}
