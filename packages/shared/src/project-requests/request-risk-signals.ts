import { containsEmailAddress } from '../meetings/self-declared-name';
import { htmlToPlainText } from '../rich-text';
import { findPhraseMatches } from './phrase-match';

/**
 * BAL-710 — the pure check a client's project request goes through at submit time. A hit never
 * blocks the client: it only puts the request in front of an admin, who decides.
 *
 * Takes the SANITISED description HTML, not plain text: `htmlToPlainText` drops `href`s, and the
 * sanitiser keeps `http`/`https`/`mailto` links, so a link whose visible text is innocent would
 * otherwise slip through.
 *
 * Deliberately LOOSE — biased toward flagging. Every pass is a bounded linear scan (no regex
 * over user text, SonarCloud S5852). PURE: no I/O, no clock.
 */

export const REQUEST_RISK_SIGNALS = [
  'contact_email',
  'contact_phone',
  'link_shortened',
  'link_ip',
  'link_insecure',
  'payment_offplatform',
] as const;

export type RequestRiskSignal = (typeof REQUEST_RISK_SIGNALS)[number];

/** Reads after "submitted it with …". */
export const REQUEST_RISK_SIGNAL_LABELS: Readonly<Record<RequestRiskSignal, string>> = {
  contact_email: 'an email address',
  contact_phone: 'a phone number',
  link_shortened: 'a shortened link',
  link_ip: 'a link to a raw IP address',
  link_insecure: 'a link without https',
  payment_offplatform: 'off-platform payment wording',
};

const SHORTENER_HOSTS: readonly string[] = [
  'bit.ly',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'ow.ly',
  'is.gd',
  'buff.ly',
  'rebrand.ly',
  'cutt.ly',
  'shorturl.at',
  'rb.gy',
  'tiny.cc',
  't.ly',
  'bl.ink',
  's.id',
];

/** Paying the expert outside Balo, however it is worded — never the bare topic of a payment method. */
const OFFPLATFORM_DIRECT_PHRASES: readonly string[] = [
  'pay directly',
  'pay me directly',
  'pay outside',
  'outside balo',
  'off platform',
  'send me gift cards',
];

const OFFPLATFORM_PAY_VERBS: readonly string[] = ['pay', 'pay me', 'payment'];
const OFFPLATFORM_PAY_PREPOSITIONS: readonly string[] = ['by', 'via', 'with', 'in'];
const OFFPLATFORM_PAY_METHODS: readonly string[] = [
  'bank transfer',
  'wire transfer',
  'gift card',
  'gift cards',
  'crypto',
  'cryptocurrency',
  'bitcoin',
  'usdt',
  'western union',
];

const OFFPLATFORM_PAYMENT_PHRASES: readonly string[] = [
  ...OFFPLATFORM_DIRECT_PHRASES,
  ...OFFPLATFORM_PAY_VERBS.flatMap((verb) =>
    OFFPLATFORM_PAY_PREPOSITIONS.flatMap((preposition) =>
      OFFPLATFORM_PAY_METHODS.map((method) => `${verb} ${preposition} ${method}`)
    )
  ),
];

const PHONE_MIN_DIGITS = 9;
const PHONE_MAX_DIGITS = 15;
const HREF_OPENER = 'href="';
const LEADING_PUNCTUATION = '([{<"\'';
const TRAILING_PUNCTUATION = '.,;:!?)]}>"\'';

export interface RequestRiskInput {
  title: string;
  /** The sanitised description HTML — what is stored, not what the editor emitted. */
  descriptionHtml: string;
}

/** Every double-quoted `href` value, entity-decoded. */
function extractHrefs(html: string): string[] {
  const hrefs: string[] = [];
  let from = 0;
  for (;;) {
    const start = html.indexOf(HREF_OPENER, from);
    if (start === -1) break;
    const valueStart = start + HREF_OPENER.length;
    const end = html.indexOf('"', valueStart);
    if (end === -1) break;
    hrefs.push(html.slice(valueStart, end).replaceAll('&amp;', '&').trim());
    from = end + 1;
  }
  return hrefs;
}

function trimPunctuation(token: string): string {
  let start = 0;
  let end = token.length;
  while (start < end && LEADING_PUNCTUATION.includes(token.charAt(start))) start += 1;
  while (end > start && TRAILING_PUNCTUATION.includes(token.charAt(end - 1))) end -= 1;
  return token.slice(start, end);
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function isPhoneSeparator(ch: string): boolean {
  return ch === ' ' || ch === '-' || ch === '.' || ch === '(' || ch === ')';
}

function isPhoneRunOpener(ch: string): boolean {
  return ch === '+' || ch === '(' || isDigit(ch);
}

interface PhoneRun {
  opener: string;
  digits: number;
  dotted: boolean;
}

function startPhoneRun(opener: string): PhoneRun {
  return { opener, digits: isDigit(opener) ? 1 : 0, dotted: false };
}

function isPhoneRun(run: PhoneRun): boolean {
  const opensLikeAPhone = run.opener === '+' || run.opener === '(' || run.opener === '0';
  return (
    opensLikeAPhone &&
    !run.dotted &&
    run.digits >= PHONE_MIN_DIGITS &&
    run.digits <= PHONE_MAX_DIGITS
  );
}

/** Whether `ch` belongs to the run; a digit or a dot also updates it. */
function extendPhoneRun(run: PhoneRun, ch: string): boolean {
  if (isDigit(ch)) {
    run.digits += 1;
    return true;
  }
  if (ch === '.') {
    run.dotted = true;
    return true;
  }
  return isPhoneSeparator(ch);
}

/**
 * A run of 9–15 digits and separators (space, `-`, `.`, `(`, `)`) that opens with `+`, `(` or a
 * leading `0` and holds no `.`. A run that opens with any other digit (an ABN, a record count) or
 * is dotted (a date) is not a phone number. Any other character, a comma included, ends the run,
 * and a `+` always opens a new one.
 */
function containsPhoneNumber(text: string): boolean {
  let run: PhoneRun | null = null;
  for (const ch of text) {
    if (run === null) {
      if (isPhoneRunOpener(ch)) run = startPhoneRun(ch);
      continue;
    }
    if (extendPhoneRun(run, ch)) continue;
    if (isPhoneRun(run)) return true;
    run = isPhoneRunOpener(ch) ? startPhoneRun(ch) : null;
  }
  return run !== null && isPhoneRun(run);
}

function hasScheme(token: string): boolean {
  const lower = token.toLowerCase();
  return lower.startsWith('http://') || lower.startsWith('https://');
}

/** The authority of a token, exactly as written: no scheme, userinfo, port, path, query or hash. */
function rawHost(token: string): string {
  let rest = token;
  const schemeEnd = rest.indexOf('://');
  if (schemeEnd !== -1) rest = rest.slice(schemeEnd + 3);
  let end = rest.length;
  for (const stop of ['/', '?', '#']) {
    const at = rest.indexOf(stop);
    if (at !== -1 && at < end) end = at;
  }
  const authority = rest.slice(0, end);
  const host = authority.slice(authority.lastIndexOf('@') + 1);
  if (host.startsWith('[')) return host;
  const colon = host.indexOf(':');
  return colon === -1 ? host : host.slice(0, colon);
}

function isDottedQuad(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (part === '' || part.length > 3) return false;
    return [...part].every(isDigit) && Number(part) <= 255;
  });
}

function parseHostname(token: string): string | null {
  try {
    return new URL(hasScheme(token) ? token : `https://${token}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isShortenerHost(hostname: string): boolean {
  return SHORTENER_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
}

interface LinkFacts {
  shortened: boolean;
  ip: boolean;
  insecure: boolean;
}

/** What one candidate says about itself. `null` when it is not a link at all. */
function inspectLinkCandidate(candidate: string): LinkFacts | null {
  const token = trimPunctuation(candidate);
  if (token === '' || token.toLowerCase().startsWith('mailto:')) return null;

  const schemed = hasScheme(token);
  const hostname = parseHostname(token);
  if (hostname === null) return null;

  const shortened =
    isShortenerHost(hostname) &&
    (schemed || token.toLowerCase().startsWith('www.') || token.includes('/'));
  const looksLikeLink = schemed || token.toLowerCase().startsWith('www.') || shortened;
  const host = rawHost(token);
  const ip = (schemed || token.includes('/')) && (isDottedQuad(host) || host.startsWith('['));
  if (!looksLikeLink && !ip) return null;

  return { shortened, ip, insecure: token.toLowerCase().startsWith('http://') };
}

function collectLinkFacts(text: string, hrefs: readonly string[]): LinkFacts[] {
  const candidates = [...hrefs, ...text.split(/\s+/)];
  const facts: LinkFacts[] = [];
  for (const candidate of candidates) {
    const fact = inspectLinkCandidate(candidate);
    if (fact !== null) facts.push(fact);
  }
  return facts;
}

function hasEmailContact(text: string, hrefs: readonly string[]): boolean {
  return (
    containsEmailAddress(text) ||
    hrefs.some((href) => href.toLowerCase().startsWith('mailto:') || containsEmailAddress(href))
  );
}

/** The risk signals a submitted request trips, in vocabulary order. Empty for a clean request. */
export function detectRequestRiskSignals(input: RequestRiskInput): RequestRiskSignal[] {
  const text = `${input.title} ${htmlToPlainText(input.descriptionHtml)}`;
  const hrefs = extractHrefs(input.descriptionHtml);
  const links = collectLinkFacts(text, hrefs);

  const hits: Readonly<Record<RequestRiskSignal, boolean>> = {
    contact_email: hasEmailContact(text, hrefs),
    contact_phone: containsPhoneNumber(text),
    link_shortened: links.some((link) => link.shortened),
    link_ip: links.some((link) => link.ip),
    link_insecure: links.some((link) => link.insecure),
    payment_offplatform: findPhraseMatches(text, OFFPLATFORM_PAYMENT_PHRASES).length > 0,
  };
  return REQUEST_RISK_SIGNALS.filter((signal) => hits[signal]);
}
