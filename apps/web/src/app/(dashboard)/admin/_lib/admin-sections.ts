import type { LucideIcon } from 'lucide-react';
import {
  Inbox,
  Layers,
  ScanSearch,
  ShieldCheck,
  UserPlus,
  Activity,
  FilePlus2,
  Star,
} from 'lucide-react';

/**
 * BAL-548 (folded from the BAL-534 / PR #285 review, item 1) — the `/admin/*` chip sub-nav's
 * ordered section vocabulary. PURE, no `@balo/db`, no `server-only` — safe to import from both
 * the server `layout.tsx` and the client `admin-section-nav.tsx`. Mirrors
 * `settings/_lib/settings-sections.ts`'s shape verbatim (BAL-503).
 *
 * ⚠ EIGHT CHIPS, AND THE SET IS "ROUTES NESTED UNDER `(dashboard)/admin`" — NOT "the Balo admin
 * nav group". `Engagements` and `Promo codes` ARE `admin`-section NAV_ENTRIES but live at
 * `/engagements` and `/promo-codes`, OUTSIDE `/admin/*`, so they are not chips here.
 * BAL-551 shipped `/admin/lookup` WITHOUT a chip — a one-line gap BAL-549 closed alongside its
 * own `applications` chip — BAL-550 added `health` (`/admin/health/capture`), and BAL-561 added
 * `staff-access` (`/admin/staff-access`), so the rule and the list finally agree. BAL-693 added
 * `requests` (`/admin/requests`), the one chip a staff member may not hold: the layout hides it
 * from anyone without the capability (`AdminSectionNav`'s `hiddenKeys`).
 */
export interface AdminSectionMeta {
  readonly key:
    | 'home'
    | 'requests'
    | 'applications'
    | 'lookup'
    | 'catalogue'
    | 'featured-experts'
    | 'health'
    | 'staff-access';
  readonly label: string;
  readonly href: string;
  readonly icon: LucideIcon;
}

export type AdminSectionKey = AdminSectionMeta['key'];

/** Design-reference order (`admin-home.jsx`'s `ADMIN_NAV`). Home first; config last. */
export const ADMIN_SECTION_ORDER: readonly AdminSectionMeta[] = [
  { key: 'home', label: 'Home', href: '/admin', icon: Inbox },
  { key: 'requests', label: 'Requests', href: '/admin/requests', icon: FilePlus2 },
  { key: 'applications', label: 'Applications', href: '/admin/applications', icon: UserPlus },
  { key: 'lookup', label: 'Lookup', href: '/admin/lookup', icon: ScanSearch },
  { key: 'catalogue', label: 'Config & catalogue', href: '/admin/catalogue', icon: Layers },
  {
    key: 'featured-experts',
    label: 'Home page experts',
    href: '/admin/featured-experts',
    icon: Star,
  },
  { key: 'health', label: 'Capture health', href: '/admin/health/capture', icon: Activity },
  {
    key: 'staff-access',
    label: 'Staff access',
    href: '/admin/staff-access',
    icon: ShieldCheck,
  },
];

const SECTION_KEYS = new Set<string>(ADMIN_SECTION_ORDER.map((section) => section.key));

/**
 * `/admin` → `'home'`; `/admin/catalogue` → `'catalogue'`; `/admin/applications/{id}` →
 * `'applications'` (segment index 2 only — the detail route's id is never inspected), and by the
 * same rule `/admin/health/capture` → `'health'`; `/admin/config/tax` → `'catalogue'` (no chip of
 * its own); anything else (including `/admin/__proto__`, `/settings/admin`) → `null`. Segment
 * index 2 tested against a `Set` — never a regex (SonarCloud S5852) and never a bare object index (the
 * `__proto__` / `constructor` prototype-pollution class `nav-registry.ts:317-322` documents).
 */
export function resolveActiveAdminSection(pathname: string): AdminSectionKey | null {
  const parts = pathname.split('/');
  const [, root, segment] = parts;
  if (root !== 'admin') return null;
  if (segment === undefined) return 'home';
  // `/admin/config/*` (Tax and billing, BAL-711) lives under the "Config & catalogue" chip.
  if (segment === 'config') return 'catalogue';
  return SECTION_KEYS.has(segment) ? (segment as AdminSectionKey) : null;
}
