/**
 * home-page-experts.jsx — Balo admin · Home page experts (redesign)
 *
 * Design reference for /admin/featured-experts. Ticket: BAL-718.
 * Destination: .claude/design-references/home-page-experts.jsx
 * Replaces the current page body (featured-experts-workspace.tsx), which lists every approved
 * expert with a switch. That list grows with the expert base and hides the featured ones among
 * everyone else.
 *
 * WHAT THIS SETTLES
 *   1. The page shows the FEATURED list, not the expert base. The list is what staff manage, so
 *      it is the main thing on the page. Featured experts are listed most recently added first
 *      (the order listPool reads them in).
 *   2. Adding is a SEARCH. A combobox at the top of the card searches approved, public experts
 *      by name, username or headline. Each result row says Add, or Remove if that expert is
 *      already featured. The dropdown stays open after Add so staff can add several in a row.
 *   3. The list is capped at FEATURED_EXPERT_POOL_MAX (12). listPool already reads only the 12
 *      most recently featured, so today a 13th silently pushes the oldest off the home page.
 *      Here the count reads "N of 12", Add is disabled at 12 with the reason, and the Server
 *      Action refuses a 13th (pool_full). The cap counts every flagged expert, public or not,
 *      so a paused expert coming back can never push the pool past 12.
 *   4. Remove is a quiet text button, never a red solid one, and every Remove shows a toast with
 *      Undo. Removing is always allowed, also for an expert who is no longer public.
 *   5. A featured expert who has left search, lost approval or been suspended stays in the list,
 *      dimmed, tagged "Not public right now". They are not shown on the home page; they come
 *      back on their own if they become public again. Staff can see them and remove them.
 *   6. Country coverage. The home puts experts from the visitor's country first, so the card
 *      ends with how many featured experts each prerendered country bucket has
 *      (HOME_COUNTRY_BUCKETS: AU NZ US GB CA IN SG) and how many have no country set.
 *   7. Fewer than 3 featured gets a warning: the home row has room for 3 (FEATURED_EXPERT_LIMIT).
 *   8. The consent line moves from a large banner to one line under the card title.
 *   9. Photos: featuring puts the photo on the home page, so rows show the avatar (users.avatarUrl,
 *      initials fallback) and an expert with no photo gets a "No photo" tag.
 *  10. Read-only (VIEW_PLATFORM_ADMIN without MANAGE_HOME_FEATURED_EXPERTS): no search, no Remove,
 *      same lock note as today.
 *
 * PROTOTYPE NOTES
 *   - Avatars are initials circles here; the real page renders the photo.
 *   - Search is filtered in memory here. The real page searches on the server (debounced), at most
 *     8 results, through a staff Server Action, so the page never loads the whole expert base.
 *   - Build the combobox on the repo's Command + Popover (components/ui/command.tsx, popover.tsx).
 *
 * COLOURS are placeholders mapped to shadcn token names; swap for the real values in
 * apps/web/src/app/globals.css at implementation. Font is Geist (repo font). Cards are flat.
 */

import { useEffect, useMemo, useRef, useState } from 'react';

const POOL_MAX = 12; // FEATURED_EXPERT_POOL_MAX
const SHOWN = 3; // FEATURED_EXPERT_LIMIT
const BUCKETS = ['AU', 'NZ', 'US', 'GB', 'CA', 'IN', 'SG']; // HOME_COUNTRY_BUCKETS, upper-cased
const SEARCH_LIMIT = 8;

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap');

.fe-root {
  --background: #FFFFFF;
  --card: #FFFFFF;
  --border: #E4E7EC;
  --border-strong: #D0D5DD;
  --foreground: #101828;
  --muted: #667085;
  --muted-2: #98A2B3;
  --surface: #F9FAFB;
  --hover: #F2F4F7;
  --primary: #2563EB;
  --primary-tint: #EFF4FF;
  --primary-ink: #1D4ED8;
  --warn-tint: #FFFAEB;
  --warn-ink: #B54708;
  --warn-border: #FEDF89;
  --ok: #067647;

  font-family: 'Geist', -apple-system, BlinkMacSystemFont, sans-serif;
  color: var(--foreground);
  background: var(--background);
  min-height: 100vh;
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
.fe-root *, .fe-root *::before, .fe-root *::after { box-sizing: border-box; }
.fe-root button { font-family: inherit; font-size: inherit; cursor: pointer; }
.fe-root button:disabled { cursor: not-allowed; }
.fe-root :focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; border-radius: 6px; }
@media (prefers-reduced-motion: reduce) {
  .fe-root *, .fe-root *::before, .fe-root *::after { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; }
}

/* ---------- prototype controls (NOT part of the design) ---------- */
.proto-bar { background: #1D2939; color: #EAECF0; padding: 10px 20px; display: flex; gap: 14px; align-items: center; flex-wrap: wrap; font-size: 12px; }
.proto-bar b { font-weight: 600; color: #F9FAFB; }
.proto-seg { display: inline-flex; background: #344054; border-radius: 6px; padding: 2px; flex-wrap: wrap; }
.proto-seg button { border: 0; background: transparent; color: #D0D5DD; padding: 4px 10px; border-radius: 4px; font-size: 12px; }
.proto-seg button[data-on='true'] { background: #F9FAFB; color: #1D2939; font-weight: 600; }

/* ---------- page ---------- */
.page { max-width: 768px; margin: 0 auto; padding: 32px 24px 96px; }
.h1 { font-size: 20px; font-weight: 600; letter-spacing: -0.015em; margin: 0; }
.sub { color: var(--muted); margin: 4px 0 20px; font-size: 14px; }

.card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; }
.card-head { padding: 18px 20px 0; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.card-title { font-size: 15px; font-weight: 600; margin: 0; display: flex; align-items: center; gap: 8px; }
.card-note { font-size: 13px; color: var(--muted); margin: 2px 0 0; }
.count { font-size: 12px; font-weight: 500; color: var(--muted); background: var(--surface); border: 1px solid var(--border); border-radius: 999px; padding: 1px 8px; }
.count[data-full='true'] { color: var(--warn-ink); background: var(--warn-tint); border-color: var(--warn-border); }

/* ---------- search ---------- */
.search-wrap { position: relative; padding: 14px 20px 4px; }
.search-box { position: relative; }
.search-icon { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); color: var(--muted-2); pointer-events: none; }
.search-input {
  width: 100%; border: 1px solid var(--border-strong); border-radius: 8px;
  padding: 9px 12px 9px 34px; font-size: 14px; font-family: inherit; color: var(--foreground); background: var(--card);
}
.search-input::placeholder { color: var(--muted-2); }
.search-input:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 3px var(--primary-tint); }

.dropdown {
  position: absolute; left: 20px; right: 20px; top: calc(100% - 2px); z-index: 20;
  background: var(--card); border: 1px solid var(--border); border-radius: 10px;
  box-shadow: 0 12px 24px -6px rgba(16,24,40,0.12), 0 4px 8px -4px rgba(16,24,40,0.06);
  padding: 4px; max-height: 380px; overflow-y: auto;
}
.dd-note { padding: 10px 12px; font-size: 13px; color: var(--muted); }
.dd-full { margin: 4px 4px 6px; padding: 8px 10px; border-radius: 8px; font-size: 13px; background: var(--warn-tint); color: #93370D; border: 1px solid var(--warn-border); }
.opt { display: flex; align-items: center; gap: 12px; padding: 8px 10px; border-radius: 8px; cursor: default; }
.opt[data-active='true'] { background: var(--hover); }
.opt-body { min-width: 0; flex: 1; }
.opt-name { font-size: 14px; font-weight: 500; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.opt-head { font-size: 13px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
mark { background: #FEF0C7; color: inherit; border-radius: 2px; padding: 0; }
.featured-mark { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 500; color: var(--ok); }

/* ---------- buttons ---------- */
.btn { display: inline-flex; align-items: center; gap: 6px; border-radius: 8px; font-weight: 500; font-size: 13px; padding: 6px 12px; border: 1px solid transparent; white-space: nowrap; }
.btn-add { background: var(--card); border-color: var(--border-strong); color: var(--foreground); }
.btn-add:hover:not(:disabled) { background: var(--surface); }
.btn-add:disabled { color: var(--muted-2); background: var(--surface); }
.btn-text { background: transparent; color: var(--muted); padding: 6px 8px; }
.btn-text:hover:not(:disabled) { color: var(--foreground); background: var(--hover); }
.link { color: var(--primary); font-size: 12px; font-weight: 500; text-decoration: none; }
.link:hover { text-decoration: underline; }

/* ---------- badges ---------- */
.badge { display: inline-flex; align-items: center; padding: 0 6px; border-radius: 6px; font-size: 11px; font-weight: 600; border: 1px solid var(--border); color: #344054; line-height: 18px; letter-spacing: 0.02em; }
.badge-warn { background: var(--warn-tint); border-color: var(--warn-border); color: var(--warn-ink); letter-spacing: 0; font-weight: 500; }
.badge-off { background: var(--surface); color: var(--muted); letter-spacing: 0; font-weight: 500; }

/* ---------- avatar ---------- */
.avatar { width: 36px; height: 36px; border-radius: 50%; flex: 0 0 auto; display: grid; place-items: center; font-size: 12px; font-weight: 600; color: #fff; }
.avatar-sm { width: 30px; height: 30px; font-size: 11px; }
.avatar-none { background: #E9EAEB !important; color: #667085; }

/* ---------- warnings ---------- */
.warn { margin: 10px 20px 0; display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border-radius: 8px; font-size: 13px; background: var(--warn-tint); border: 1px solid var(--warn-border); color: #93370D; }

/* ---------- featured list ---------- */
.list { list-style: none; margin: 8px 0 0; padding: 0 20px; }
.row { display: flex; align-items: center; gap: 14px; padding: 14px 0; border-top: 1px solid var(--border); }
.row:first-child { border-top: 0; }
.row[data-hidden='true'] .avatar, .row[data-hidden='true'] .row-text { opacity: 0.55; }
.row-text { min-width: 0; flex: 1; }
.row-name { font-size: 14px; font-weight: 500; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.row-head { font-size: 13px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row-flash { animation: flash 1.2s ease-out; }
@keyframes flash { from { background: var(--primary-tint); } to { background: transparent; } }

.empty { padding: 28px 20px 24px; text-align: center; }
.empty-title { font-size: 14px; font-weight: 600; margin: 0 0 4px; }
.empty-body { font-size: 13px; color: var(--muted); margin: 0 auto; max-width: 46ch; }

/* ---------- coverage ---------- */
.coverage { margin-top: 8px; padding: 14px 20px 16px; border-top: 1px solid var(--border); background: var(--surface); border-radius: 0 0 12px 12px; }
.cov-label { font-size: 12px; color: var(--muted); margin: 0 0 8px; }
.cov-chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.chip { display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px; border-radius: 999px; font-size: 12px; background: var(--card); border: 1px solid var(--border); color: var(--muted-2); }
.chip b { font-weight: 600; color: var(--muted-2); }
.chip[data-has='true'] { color: #344054; border-color: var(--border-strong); }
.chip[data-has='true'] b { color: var(--foreground); }
.cov-none { font-size: 12px; color: var(--muted); margin-left: 4px; }

/* ---------- lock note ---------- */
.note { margin-top: 14px; display: flex; gap: 10px; align-items: flex-start; padding: 11px 14px; border-radius: 9px; font-size: 13px; background: #F8F9FC; border: 1px solid var(--border); color: #475467; }

/* ---------- toast (sonner) ---------- */
.toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 50; background: #101828; color: #F9FAFB; border-radius: 10px; padding: 10px 12px 10px 16px; display: flex; align-items: center; gap: 14px; font-size: 13px; box-shadow: 0 12px 24px -6px rgba(16,24,40,0.3); max-width: calc(100vw - 32px); }
.toast button { background: transparent; border: 0; color: #93C5FD; font-weight: 600; padding: 4px 6px; border-radius: 6px; }
.toast button:hover { background: rgba(255,255,255,0.08); }
`;

/* ---------------------------------------------------------------------------------------------
 * Sample data. Names and headlines of the first six match balo-dev's seed as seen on the current
 * page; the rest are invented. `public: false` = flagged but no longer publicly visible.
 * ------------------------------------------------------------------------------------------- */
const EXPERTS = [
  {
    id: 'e01',
    name: 'Della Beatty',
    username: 'della-beatty',
    headline: '14 years of Nonprofit Cloud across education',
    country: null,
  },
  {
    id: 'e02',
    name: 'Arjun Schowalter',
    username: 'arjun-schowalter',
    headline: 'Net Zero Cloud migrations & optimisation for healthcare & life sciences',
    country: null,
  },
  {
    id: 'e03',
    name: 'Amari Becker',
    username: 'amari-becker',
    headline: 'Pragmatic CPQ delivery for automotive',
    country: null,
  },
  {
    id: 'e04',
    name: 'Alessandro Corwin',
    username: 'alessandro-corwin',
    headline: 'End-to-end Government Cloud for manufacturing, 7+ yrs',
    country: null,
  },
  {
    id: 'e05',
    name: 'Adeeb Khan',
    username: 'adeeb-khan',
    headline: "Salesforce 'Jack of All Trades' Expert",
    country: 'AU',
  },
  {
    id: 'e06',
    name: 'Adolphus Bergnaum',
    username: 'adolphus-bergnaum',
    headline: '12 years delivering Agentforce for financial services',
    country: null,
  },
  {
    id: 'e07',
    name: 'Priya Raman',
    username: 'priya-raman',
    headline: 'Service Cloud and Field Service for utilities',
    country: 'IN',
  },
  {
    id: 'e08',
    name: 'Hannah Whitfield',
    username: 'hannah-whitfield',
    headline: 'Marketing Cloud Engagement for retail brands',
    country: 'NZ',
  },
  {
    id: 'e09',
    name: 'Marcus Oyelaran',
    username: 'marcus-oyelaran',
    headline: 'Data Cloud architecture for multi-org enterprises',
    country: 'GB',
  },
  {
    id: 'e10',
    name: 'Chloe Tan',
    username: 'chloe-tan',
    headline: 'Experience Cloud portals for B2B distributors',
    country: 'SG',
  },
  {
    id: 'e11',
    name: "Liam O'Connor",
    username: 'liam-oconnor',
    headline: 'Sales Cloud rescues for scale-ups',
    country: 'AU',
  },
  {
    id: 'e12',
    name: 'Sofia Marquez',
    username: 'sofia-marquez',
    headline: 'MuleSoft integrations for healthcare',
    country: 'US',
  },
  {
    id: 'e13',
    name: 'Ethan Brooks',
    username: 'ethan-brooks',
    headline: 'CPQ and Revenue Cloud for SaaS',
    country: 'CA',
  },
  {
    id: 'e14',
    name: 'Grace Liu',
    username: 'grace-liu',
    headline: 'CRM Analytics dashboards that people actually open',
    country: 'AU',
  },
  {
    id: 'e15',
    name: 'Noah Fischer',
    username: 'noah-fischer',
    headline: 'Apex and LWC development, test-first',
    country: null,
  },
  {
    id: 'e16',
    name: 'Aisha Bello',
    username: 'aisha-bello',
    headline: 'Nonprofit Cloud for charities and foundations',
    country: 'GB',
  },
  {
    id: 'e17',
    name: 'Tom Kowalski',
    username: 'tom-kowalski',
    headline: 'Admin-as-a-service for small Salesforce teams',
    country: 'US',
  },
  {
    id: 'e18',
    name: 'Mei Ito',
    username: 'mei-ito',
    headline: 'Financial Services Cloud for wealth managers',
    country: 'AU',
  },
  {
    id: 'e19',
    name: 'Ravi Shah',
    username: 'ravi-shah',
    headline: 'Salesforce DevOps with Copado and Gearset',
    country: 'IN',
  },
  {
    id: 'e20',
    name: 'Olivia Grant',
    username: 'olivia-grant',
    headline: 'Health Cloud for private hospitals',
    country: 'NZ',
  },
  {
    id: 'e21',
    name: 'Jack Morrison',
    username: 'jack-morrison',
    headline: 'Pardot to Account Engagement migrations',
    country: 'AU',
    noPhoto: true,
  },
  {
    id: 'e22',
    name: 'Ben Carter',
    username: 'ben-carter',
    headline: 'Field Service for trades and facilities',
    country: 'AU',
    public: false,
  },
];
const BY_ID = Object.fromEntries(EXPERTS.map((e) => [e.id, e]));

const STATES = {
  normal: { label: 'As today (4)', featured: ['e04', 'e03', 'e02', 'e01'], canManage: true },
  few: { label: 'Under 3', featured: ['e05', 'e01'], canManage: true },
  full: {
    label: 'Full (12)',
    featured: ['e22', 'e14', 'e12', 'e11', 'e10', 'e09', 'e08', 'e07', 'e04', 'e03', 'e02', 'e01'],
    canManage: true,
  },
  empty: { label: 'Empty', featured: [], canManage: true },
  readonly: { label: 'Read-only', featured: ['e04', 'e03', 'e02', 'e01'], canManage: false },
};

const AVATAR_COLOURS = [
  '#7C3AED',
  '#0E9384',
  '#DD2590',
  '#2563EB',
  '#C4320A',
  '#4E5BA6',
  '#067647',
  '#B54708',
];
function initials(name) {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}
function colourFor(id) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLOURS[h % AVATAR_COLOURS.length];
}
function isPublic(e) {
  return e.public !== false;
}

/* ---------- icons (lucide shapes) ---------- */
const Icon = {
  search: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  ),
  plus: (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  ),
  check: (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  ),
  alert: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flex: '0 0 auto', marginTop: 1 }}
    >
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
      <path d="M12 9v4M12 17h.01" />
    </svg>
  ),
  lock: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flex: '0 0 auto', marginTop: 1 }}
    >
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  ),
};

function Avatar({ expert, small }) {
  const cls = `avatar${small ? ' avatar-sm' : ''}${expert.noPhoto ? ' avatar-none' : ''}`;
  return (
    <span className={cls} style={{ background: colourFor(expert.id) }} aria-hidden="true">
      {initials(expert.name)}
    </span>
  );
}

function Highlight({ text, query }) {
  const q = query.trim();
  if (q === '') return text;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Search combobox. Real build: Command + Popover, results from a debounced staff Server Action.
 * Results are approved, public experts with a username. Featured ones appear too, with Remove.
 * ------------------------------------------------------------------------------------------- */
function ExpertSearch({ featuredIds, onAdd, onRemove }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrapRef = useRef(null);
  const inputRef = useRef(null);

  const full = featuredIds.length >= POOL_MAX;
  const q = query.trim().toLowerCase();

  const results = useMemo(() => {
    if (q === '') return [];
    return EXPERTS.filter(isPublic)
      .filter((e) => `${e.name} ${e.username} ${e.headline}`.toLowerCase().includes(q))
      .sort((a, b) => {
        const an = a.name.toLowerCase().startsWith(q) ? 0 : 1;
        const bn = b.name.toLowerCase().startsWith(q) ? 0 : 1;
        return an - bn || a.name.localeCompare(b.name);
      })
      .slice(0, SEARCH_LIMIT);
  }, [q]);

  useEffect(() => setActive(0), [q]);

  useEffect(() => {
    function onDoc(ev) {
      if (wrapRef.current && !wrapRef.current.contains(ev.target)) setOpen(false);
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  function toggle(expert) {
    if (featuredIds.includes(expert.id)) onRemove(expert, 'search');
    else if (!full) onAdd(expert);
  }

  function onKeyDown(ev) {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, Math.max(results.length - 1, 0)));
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (ev.key === 'Enter') {
      const expert = results[active];
      if (expert) {
        ev.preventDefault();
        toggle(expert);
      }
    } else if (ev.key === 'Escape') {
      if (query !== '') setQuery('');
      else setOpen(false);
    }
  }

  const showDropdown = open && q !== '';
  const listId = 'fe-search-results';

  return (
    <div className="search-wrap" ref={wrapRef}>
      <div className="search-box">
        <span className="search-icon">{Icon.search}</span>
        <input
          ref={inputRef}
          className="search-input"
          type="text"
          role="combobox"
          aria-expanded={showDropdown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            showDropdown && results[active] ? `opt-${results[active].id}` : undefined
          }
          aria-label="Search approved experts to feature"
          placeholder="Search approved experts by name or headline"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
      </div>

      {showDropdown && (
        <div className="dropdown" id={listId} role="listbox" aria-label="Experts">
          {full && (
            <div className="dd-full">
              {POOL_MAX} of {POOL_MAX} featured, which is the most the home page draws from. Remove
              someone to add another.
            </div>
          )}
          {results.length === 0 ? (
            <div className="dd-note">
              No approved expert matches “{query.trim()}”. Experts appear here once they are
              approved and visible in search.
            </div>
          ) : (
            results.map((expert, i) => {
              const featured = featuredIds.includes(expert.id);
              return (
                <div
                  key={expert.id}
                  id={`opt-${expert.id}`}
                  className="opt"
                  role="option"
                  aria-selected={featured}
                  data-active={i === active}
                  onMouseEnter={() => setActive(i)}
                >
                  <Avatar expert={expert} small />
                  <div className="opt-body">
                    <div className="opt-name">
                      <span>
                        <Highlight text={expert.name} query={query} />
                      </span>
                      {expert.country && <span className="badge">{expert.country}</span>}
                      {expert.noPhoto && <span className="badge badge-warn">No photo</span>}
                      {featured && <span className="featured-mark">{Icon.check} Featured</span>}
                    </div>
                    <div className="opt-head">
                      <Highlight text={expert.headline} query={query} />
                    </div>
                  </div>
                  {featured ? (
                    <button
                      type="button"
                      className="btn btn-text"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => toggle(expert)}
                      aria-label={`Remove ${expert.name} from the home page`}
                    >
                      Remove
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-add"
                      tabIndex={-1}
                      disabled={full}
                      title={
                        full ? `The list is full (${POOL_MAX}). Remove someone first.` : undefined
                      }
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => toggle(expert)}
                      aria-label={`Add ${expert.name} to the home page`}
                    >
                      {Icon.plus} Add
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Coverage: featured, PUBLIC experts per prerendered country bucket.
 * ------------------------------------------------------------------------------------------- */
function Coverage({ featured }) {
  const live = featured.filter(isPublic);
  const counts = Object.fromEntries(BUCKETS.map((b) => [b, 0]));
  let noCountry = 0;
  for (const e of live) {
    if (e.country === null) noCountry += 1;
    else if (e.country in counts) counts[e.country] += 1;
  }
  return (
    <div className="coverage">
      <p className="cov-label">
        Shown first to visitors from their own country. Anyone else sees a random 3.
      </p>
      <div className="cov-chips">
        {BUCKETS.map((b) => (
          <span key={b} className="chip" data-has={counts[b] > 0}>
            {b} <b>{counts[b]}</b>
          </span>
        ))}
        {noCountry > 0 && <span className="cov-none">· {noCountry} with no country set</span>}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Page
 * ------------------------------------------------------------------------------------------- */
export default function HomePageExperts() {
  const [stateKey, setStateKey] = useState('normal');
  const [featuredIds, setFeaturedIds] = useState(STATES.normal.featured);
  const [toast, setToast] = useState(null);
  const [flashId, setFlashId] = useState(null);
  const toastTimer = useRef(null);

  const canManage = STATES[stateKey].canManage;
  const featured = featuredIds.map((id) => BY_ID[id]);
  const liveCount = featured.filter(isPublic).length;
  const full = featuredIds.length >= POOL_MAX;

  function pickState(key) {
    setStateKey(key);
    setFeaturedIds(STATES[key].featured);
    setToast(null);
  }

  function showToast(next) {
    clearTimeout(toastTimer.current);
    setToast(next);
    toastTimer.current = setTimeout(() => setToast(null), 5000);
  }

  function add(expert) {
    setFeaturedIds((ids) =>
      ids.includes(expert.id) || ids.length >= POOL_MAX ? ids : [expert.id, ...ids]
    );
    setFlashId(expert.id);
    showToast({ message: `Added ${expert.name}. They can now appear on the home page.` });
  }

  function remove(expert) {
    const index = featuredIds.indexOf(expert.id);
    setFeaturedIds((ids) => ids.filter((id) => id !== expert.id));
    showToast({
      message: `Removed ${expert.name} from the home page.`,
      undo: () => {
        setFeaturedIds((ids) => {
          if (ids.includes(expert.id)) return ids;
          const next = [...ids];
          next.splice(Math.min(index, next.length), 0, expert.id);
          return next;
        });
        setToast(null);
      },
    });
  }

  return (
    <div className="fe-root">
      <style>{CSS}</style>

      <div className="proto-bar">
        <b>Prototype state</b>
        <div className="proto-seg">
          {Object.entries(STATES).map(([key, s]) => (
            <button
              key={key}
              type="button"
              data-on={stateKey === key}
              onClick={() => pickState(key)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <span>Try searching “a”, “au” or “cloud”.</span>
      </div>

      <main className="page">
        <header>
          <h1 className="h1">Home page experts</h1>
          <p className="sub">
            The home page shows {SHOWN} of these at a time, drawn at random, with experts from the
            visitor’s country first.
          </p>
        </header>

        <section className="card" aria-labelledby="fe-featured-title">
          <div className="card-head">
            <div>
              <h2 className="card-title" id="fe-featured-title">
                Featured
                <span className="count" data-full={full}>
                  {featuredIds.length} of {POOL_MAX}
                </span>
              </h2>
              <p className="card-note">
                Only add experts who have agreed to appear on the home page. Their photo, headline
                and rate are shown publicly.
              </p>
            </div>
          </div>

          {canManage && <ExpertSearch featuredIds={featuredIds} onAdd={add} onRemove={remove} />}

          {featuredIds.length > 0 && liveCount < SHOWN && (
            <div className="warn" role="status">
              {Icon.alert}
              <span>
                The home page has room for {SHOWN}. With {liveCount} featured{' '}
                {liveCount === 1 ? 'expert' : 'experts'} on show, it shows{' '}
                {liveCount === 1 ? 'one card' : `${liveCount} cards`}.
              </span>
            </div>
          )}

          {featured.length === 0 ? (
            <div className="empty">
              <p className="empty-title">No one is featured yet</p>
              <p className="empty-body">
                Until you add someone, the home page invites visitors to browse every expert.
                {canManage ? ' Search above to add the first.' : ''}
              </p>
            </div>
          ) : (
            <ul className="list" aria-label="Featured experts">
              {featured.map((expert) => {
                const hidden = !isPublic(expert);
                return (
                  <li
                    key={expert.id}
                    className={`row${flashId === expert.id ? ' row-flash' : ''}`}
                    data-hidden={hidden}
                    onAnimationEnd={() => setFlashId(null)}
                  >
                    <Avatar expert={expert} />
                    <div className="row-text">
                      <div className="row-name">
                        {expert.name}
                        {expert.country && <span className="badge">{expert.country}</span>}
                        {expert.noPhoto && <span className="badge badge-warn">No photo</span>}
                        {hidden && <span className="badge badge-off">Not public right now</span>}
                      </div>
                      <div className="row-head">
                        {hidden
                          ? 'Not shown on the home page. They come back on their own if they become public again.'
                          : expert.headline}
                      </div>
                      <a
                        className="link"
                        href={`/experts/${expert.username}`}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.preventDefault()}
                      >
                        View profile
                      </a>
                    </div>
                    {canManage && (
                      <button
                        type="button"
                        className="btn btn-text"
                        onClick={() => remove(expert)}
                        aria-label={`Remove ${expert.name} from the home page`}
                      >
                        Remove
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          <Coverage featured={featured} />
        </section>

        {!canManage && (
          <div className="note">
            {Icon.lock}
            <span>
              You can see this list but not change it. Changing it needs the Choose which experts
              appear on the home page permission.
            </span>
          </div>
        )}
      </main>

      {toast && (
        <div className="toast" role="status">
          <span>{toast.message}</span>
          {toast.undo && (
            <button type="button" onClick={toast.undo}>
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
