export const ROLES = ['cashier', 'manager', 'owner', 'admin'] as const;
export type Role = (typeof ROLES)[number];

const SELLERS: readonly Role[] = ['cashier', 'manager', 'owner'];
const MANAGERS: readonly Role[] = ['manager', 'owner'];

/**
 * Permission matrix (SPEC §7). The server checks every route against it;
 * the client uses it only to hide buttons.
 */
export const PERMISSIONS = {
  'sale.create': SELLERS,
  'sale.discount.unlimited': MANAGERS,
  'sale.void': MANAGERS,
  'sale.refund': MANAGERS,
  'sale.read.all': MANAGERS,
  'cash.session.manage': MANAGERS,
  'product.write': MANAGERS,
  'price.change': MANAGERS,
  'stock.manage': MANAGERS,
  'purchase.manage': MANAGERS,
  'supplier.manage': MANAGERS,
  'customer.write': SELLERS,
  'customer.credit': MANAGERS,
  'report.sales': MANAGERS,
  'report.profit': ['owner'],
  'user.manage': ['admin'],
  'device.manage': ['admin'],
  'settings.write': ['admin'],
  'audit.read': ['owner', 'admin'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

export function permissionsFor(role: Role): Permission[] {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(role, p));
}
