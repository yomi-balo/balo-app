import { createHash, randomBytes } from 'node:crypto';

/**
 * The per-send Reply-To address on a proposal email: `r+{token}@{inbound domain}`. The token is
 * the whole credential for filing a reply on a request, so the raw value never leaves the email
 * and the database keeps only its hash.
 *
 * ⚠ SERVER-ONLY (`node:crypto`) — a subpath of its own, never re-exported from a barrel that
 * client components import.
 *
 * The token is lowercase base32 on purpose: some relays fold the case of a local part, and a
 * mixed-case token would stop resolving.
 */

export const REPLY_ADDRESS_PREFIX = 'r+';

const TOKEN_BYTES = 32;
const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const BITS_PER_CHAR = 5;

/** 256 bits at 5 bits a character, rounded up. */
export const REPLY_ROUTE_TOKEN_LENGTH = Math.ceil((TOKEN_BYTES * 8) / BITS_PER_CHAR);

const TOKEN_PATTERN = new RegExp(`^[a-z2-7]{${REPLY_ROUTE_TOKEN_LENGTH}}$`);

function encodeBase32(bytes: Uint8Array): string {
  let output = '';
  let buffer = 0;
  let bufferedBits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bufferedBits += 8;
    while (bufferedBits >= BITS_PER_CHAR) {
      bufferedBits -= BITS_PER_CHAR;
      output += BASE32_ALPHABET.charAt((buffer >> bufferedBits) & 31);
      buffer &= (1 << bufferedBits) - 1;
    }
  }
  if (bufferedBits > 0) {
    output += BASE32_ALPHABET.charAt((buffer << (BITS_PER_CHAR - bufferedBits)) & 31);
  }
  return output;
}

/** A fresh 256-bit token: 52 lowercase base32 characters (`[a-z2-7]`). */
export function generateReplyRouteToken(): string {
  return encodeBase32(randomBytes(TOKEN_BYTES));
}

/** SHA-256 hex of the lowercased token — the only form that is stored. */
export function hashReplyRouteToken(token: string): string {
  return createHash('sha256').update(token.toLowerCase()).digest('hex');
}

export function formatReplyAddress(token: string, domain: string): string {
  return `${REPLY_ADDRESS_PREFIX}${token}@${domain}`;
}

/**
 * The route token inside `address`, or null when the address is not a reply address on `domain`.
 * The domain and the prefix match case-insensitively; the token must be exactly
 * `REPLY_ROUTE_TOKEN_LENGTH` base32 characters. The returned token is lowercased.
 */
export function extractReplyRouteToken(address: string, domain: string): string | null {
  const trimmed = address.trim().toLowerCase();
  const atIndex = trimmed.lastIndexOf('@');
  if (atIndex === -1 || trimmed.slice(atIndex + 1) !== domain.trim().toLowerCase()) {
    return null;
  }
  const localPart = trimmed.slice(0, atIndex);
  if (!localPart.startsWith(REPLY_ADDRESS_PREFIX)) {
    return null;
  }
  const token = localPart.slice(REPLY_ADDRESS_PREFIX.length);
  return TOKEN_PATTERN.test(token) ? token : null;
}
