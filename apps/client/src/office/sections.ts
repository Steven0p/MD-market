import { can, type Permission, type Role } from '@mdmarket/shared';
import type { MessageKey } from '../i18n/index.ts';
import type { IconName } from '../ui/fa-icons.ts';

export type SectionId = 'products' | 'stock' | 'purchases' | 'customers' | 'reports' | 'users' | 'devices' | 'audit' | 'settings';

/** Back-office sections and the permission that opens each (SPEC §7). */
export const SECTIONS: { id: SectionId; label: MessageKey; icon: IconName; anyOf: Permission[] }[] = [
  { id: 'products', label: 'office.nav.products', icon: 'tags', anyOf: ['product.write'] },
  { id: 'stock', label: 'office.nav.stock', icon: 'boxes-stacked', anyOf: ['stock.manage'] },
  { id: 'purchases', label: 'office.nav.purchases', icon: 'truck', anyOf: ['purchase.manage'] },
  { id: 'customers', label: 'office.nav.customers', icon: 'address-book', anyOf: ['customer.credit'] },
  { id: 'reports', label: 'office.nav.reports', icon: 'chart-column', anyOf: ['report.sales', 'report.profit'] },
  { id: 'users', label: 'office.nav.users', icon: 'users', anyOf: ['user.manage'] },
  { id: 'devices', label: 'office.nav.devices', icon: 'cash-register', anyOf: ['device.manage'] },
  { id: 'audit', label: 'office.nav.audit', icon: 'scroll', anyOf: ['audit.read'] },
  { id: 'settings', label: 'office.nav.settings', icon: 'gear', anyOf: ['settings.write'] },
];

export const sectionsFor = (role: Role) => SECTIONS.filter((s) => s.anyOf.some((p) => can(role, p)));
export const hasOfficeAccess = (role: Role) => sectionsFor(role).length > 0;
