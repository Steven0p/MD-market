import { DEFAULT_SETTINGS, type Role } from '@mdmarket/shared';
import type { DeviceConfig, LocalProduct } from '../src/db/local.ts';
import { LocalDb } from '../src/db/local.ts';
import type { Actor } from '../src/pos/operations.ts';

export const uuid = () => crypto.randomUUID();

export const product = (over: Partial<LocalProduct> = {}): LocalProduct => ({
  id: uuid(),
  sku: null,
  barcode: null,
  name: 'Diri 1 mamit',
  categoryId: null,
  salePrice: 11_000,
  costPrice: 7_000,
  taxRate: 1000,
  minStock: 0,
  quickKey: false,
  active: true,
  version: 1,
  ...over,
});

export const actor = (role: Role = 'cashier', name: string = role): Actor => ({ id: uuid(), name, role });

export const device: DeviceConfig = { serverUrl: '', deviceId: uuid(), secret: 'secret', name: 'Kès 1', prefix: 'K1' };

export const settings = DEFAULT_SETTINGS;

/** A fresh IndexedDB database per test. */
export const freshDb = () => new LocalDb(`test-${uuid()}`);
