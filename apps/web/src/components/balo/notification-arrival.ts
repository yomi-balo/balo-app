import { isCallToastEvent } from '@balo/shared/notifications';
import type { NOTIFICATION_EVENTS, NotificationEventMap } from '@/lib/analytics';

/**
 * The call-toast fields of a `call.ringing` / `call.no_answer` row, read from its metadata. Every
 * field is `null` when the row predates it, so a legacy row never groups and falls back to its title.
 */
export interface BellCallMeta {
  ringId: string | null;
  callerUserId: string | null;
  callerLabel: string | null;
  startedAt: string | null;
  /** The caller's side of the ring; the row's recipient is on the other side. */
  callerSide: 'client' | 'expert' | null;
}

export interface BellNotification {
  id: string;
  event: string;
  title: string;
  body: string | null;
  actionUrl: string | null;
  readAt: string | null;
  createdAt: string;
  /** Present only on call-toast events. Optional so rows without it still type-check. */
  call?: BellCallMeta | null;
}

/** The events the call toast owns: the arrival toast never announces or counts them. */
export { CALL_TOAST_EVENTS, isCallToastEvent } from '@balo/shared/notifications';

export interface NotificationsResponse {
  notifications: BellNotification[];
  unreadCount: number;
  lastSeenAt: string | null;
  unseenCount: number;
  /** True when staff is viewing as this user; the feed stays passive. */
  impersonating: boolean;
}

export interface ArrivalToastState {
  ids: readonly string[];
  count: number;
  trigger: ArrivalToastTrigger;
  key: number;
}

export type ArrivalToastTrigger =
  NotificationEventMap[typeof NOTIFICATION_EVENTS.TOAST_SHOWN]['trigger'];
export type ArrivalToastDismissReason =
  NotificationEventMap[typeof NOTIFICATION_EVENTS.TOAST_DISMISSED]['reason'];
export type ArrivalSource = NotificationEventMap[typeof NOTIFICATION_EVENTS.CLICKED]['source'];
export type PanelOpenSource =
  NotificationEventMap[typeof NOTIFICATION_EVENTS.PANEL_OPENED]['source'];

export const POLL_VISIBLE_MS = 30_000;
export const POLL_HIDDEN_MS = 60_000;
/**
 * Safety-net poll cadence while the push connection is live; a ping, not the poll, is the signal.
 * ⚠ The visible cadence stays at {@link POLL_VISIBLE_MS}: a connection can read as live and still
 * drop pings, and a Call now ring in the app lasts 45 s, so a visible tab's poll must land inside
 * one ring on its own.
 */
export const POLL_PUSH_VISIBLE_MS = POLL_VISIBLE_MS;
export const POLL_PUSH_HIDDEN_MS = 300_000;
/** Trailing window that collapses a burst of pings into one feed refetch. */
export const PUSH_REFETCH_DEBOUNCE_MS = 500;
export const LOAD_TOAST_DELAY_MS = 700;
export const ITEM_TOAST_MS = 8_000;
export const COLLAPSED_TOAST_MS = 10_000;
export const ROW_HIGHLIGHT_MS = 2_400;

/** Every user-facing string of the arrival surface; the one place copy is edited. */
export const NOTIFICATION_ARRIVAL_COPY = {
  panelTitle: 'Notifications',
  openNotifications: 'Open notifications',
  dismiss: 'Dismiss',
  groupNew: 'New',
  groupEarlier: 'Earlier',
  allCaughtUp: 'You’re all caught up.',
  markAllRead: 'Mark all read',
  unread: 'Unread',
  loadFailed: 'Failed to load notifications',
  retry: 'Retry',
  loadHeading: (count: number): string => `${count} updates since your last visit`,
  liveHeading: (count: number): string => `${count} new updates`,
} as const;

export type NotificationKindIcon =
  | 'CalendarCheck'
  | 'Video'
  | 'Briefcase'
  | 'MessageSquare'
  | 'FolderKanban'
  | 'Sparkles'
  | 'Wallet'
  | 'Link2'
  | 'UserRound'
  | 'Users'
  | 'Star'
  | 'Phone'
  | 'Bell';

export type NotificationKindTone = 'primary' | 'info' | 'success' | 'muted';

export interface NotificationKind {
  icon: NotificationKindIcon;
  tone: NotificationKindTone;
}

const FALLBACK_KIND: NotificationKind = { icon: 'Bell', tone: 'muted' };

const KIND_GROUPS: ReadonlyArray<{ namespaces: readonly string[]; kind: NotificationKind }> = [
  {
    namespaces: ['booking', 'reschedule_proposal'],
    kind: { icon: 'CalendarCheck', tone: 'primary' },
  },
  { namespaces: ['meeting', 'recap', 'session'], kind: { icon: 'Video', tone: 'primary' } },
  { namespaces: ['engagement', 'action_item'], kind: { icon: 'Briefcase', tone: 'primary' } },
  { namespaces: ['conversation'], kind: { icon: 'MessageSquare', tone: 'info' } },
  { namespaces: ['project', 'request_file'], kind: { icon: 'FolderKanban', tone: 'info' } },
  { namespaces: ['proposal'], kind: { icon: 'Sparkles', tone: 'info' } },
  {
    namespaces: ['credit', 'billing', 'payment', 'promo', 'payout'],
    kind: { icon: 'Wallet', tone: 'success' },
  },
  { namespaces: ['calendar'], kind: { icon: 'Link2', tone: 'muted' } },
  { namespaces: ['expert', 'onboarding', 'user'], kind: { icon: 'UserRound', tone: 'muted' } },
  { namespaces: ['party', 'company', 'agency'], kind: { icon: 'Users', tone: 'muted' } },
  { namespaces: ['review'], kind: { icon: 'Star', tone: 'muted' } },
  { namespaces: ['call'], kind: { icon: 'Phone', tone: 'primary' } },
];

const KIND_BY_NAMESPACE: ReadonlyMap<string, NotificationKind> = new Map(
  KIND_GROUPS.flatMap(({ namespaces, kind }) =>
    namespaces.map((namespace): [string, NotificationKind] => [namespace, kind])
  )
);

export function notificationKindOf(event: string): NotificationKind {
  const [namespace = ''] = event.split('.');
  return KIND_BY_NAMESPACE.get(namespace) ?? FALLBACK_KIND;
}

export function formatRelativeTime(dateStr: string): string {
  const now = Date.now();
  const date = new Date(dateStr).getTime();
  const diffMs = now - date;
  const diffMin = Math.floor(diffMs / 60_000);

  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(dateStr).toLocaleDateString();
}

/** The `actionUrl` text before the first `?`, mirroring the repository's `split_part`. */
export function notificationActionPath(actionUrl: string | null): string | null {
  if (actionUrl === null) return null;
  const queryStart = actionUrl.indexOf('?');
  return queryStart === -1 ? actionUrl : actionUrl.slice(0, queryStart);
}

const ACTION_LABELS: ReadonlyArray<{ matches: (path: string) => boolean; label: string }> = [
  { matches: (path) => /^\/meetings\/[^/]+\/call$/.test(path), label: 'Join call' },
  { matches: (path) => path.startsWith('/meetings/'), label: 'View recap' },
  { matches: (path) => path.startsWith('/cases/'), label: 'Open case' },
  { matches: (path) => path.startsWith('/projects/'), label: 'View project' },
  { matches: (path) => path.startsWith('/engagements/'), label: 'Open workspace' },
  {
    matches: (path) => path === '/billing/top-up' || path.startsWith('/billing/top-up/'),
    label: 'Top up',
  },
  { matches: (path) => path.startsWith('/settings/billing'), label: 'Open billing' },
];

export function notificationActionLabel(actionUrl: string | null): string | null {
  const path = notificationActionPath(actionUrl);
  if (path === null) return null;
  return ACTION_LABELS.find((row) => row.matches(path))?.label ?? 'View';
}

/** Unread, created strictly after `since`, not yet announced in this mount; newest first. */
export function selectUnseenNotifications(
  list: readonly BellNotification[],
  since: Date,
  announcedIds: ReadonlySet<string>
): BellNotification[] {
  const sinceMs = since.getTime();
  return list
    .filter(
      (n) =>
        n.readAt === null &&
        Date.parse(n.createdAt) > sinceMs &&
        !announcedIds.has(n.id) &&
        !isCallToastEvent(n.event)
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** "A and B", "A, B and N more" or "A and N more" from the two newest distinct titles. */
export function summariseNotificationTitles(titles: readonly string[], total: number): string {
  const shown = [...new Set(titles)].slice(0, 2);
  const rest = total - shown.length;
  const [first, second] = shown;
  if (first === undefined) return '';
  if (second === undefined) return rest > 0 ? `${first} and ${rest} more` : first;
  return rest > 0 ? `${first}, ${second} and ${rest} more` : `${first} and ${second}`;
}

const TAB_TITLE_PREFIX = /^\((?:\d+|9\+)\) /;

export function stripUnreadTabTitle(title: string): string {
  return title.replace(TAB_TITLE_PREFIX, '');
}

export function formatUnreadTabTitle(title: string, unread: number): string {
  const bare = stripUnreadTabTitle(title);
  if (unread <= 0) return bare;
  return `(${unread > 9 ? '9+' : unread}) ${bare}`;
}

const POLL_DELAY_MS = {
  poll: { visible: POLL_VISIBLE_MS, hidden: POLL_HIDDEN_MS },
  push: { visible: POLL_PUSH_VISIBLE_MS, hidden: POLL_PUSH_HIDDEN_MS },
} as const;

/** The gap before the next feed poll: slower while the push connection is live and carrying pings. */
export function pollDelayMs({ hidden, pushLive }: { hidden: boolean; pushLive: boolean }): number {
  return POLL_DELAY_MS[pushLive ? 'push' : 'poll'][hidden ? 'hidden' : 'visible'];
}

/** Worst-case arrival latency of one toast: now minus the OLDEST newly-arrived `createdAt`, clamped at 0. */
export function liveLatencyMs(unseen: readonly BellNotification[], nowMs: number): number {
  const oldest = unseen.reduce((min, n) => Math.min(min, Date.parse(n.createdAt)), Infinity);
  return Math.max(0, Math.round(nowMs - oldest));
}

/** Everything cached counts as seen: the later of the newest server `createdAt` and now. */
export function seenThroughNow(list: readonly BellNotification[]): Date {
  const newest = list.reduce((max, n) => Math.max(max, Date.parse(n.createdAt)), 0);
  return new Date(Math.max(newest, Date.now()));
}
