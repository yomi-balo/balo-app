import { normalizeLinkUrl } from '@balo/shared/rich-text';
import { attrValue } from './tokenize';
import type { ElementNode, TreeNode } from './tree';

/** A longer href is treated as unsafe: it is repeated into the output once per link run. */
const MAX_HREF_CHARS = 2048;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
/** Whitespace, control characters, quotes and angle brackets never belong in a stored href. */
// eslint-disable-next-line no-control-regex -- control characters are exactly what is being rejected
const UNSAFE_HREF_CHARS = /[\s"<>\u0000-\u001f\u007f]/;

/** The concatenated text of a subtree. */
export function textOf(nodes: readonly TreeNode[]): string {
  let out = '';
  for (const node of nodes) {
    out += node.kind === 'text' ? node.value : textOf(node.children);
  }
  return out;
}

function safeHref(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.startsWith('//') || UNSAFE_HREF_CHARS.test(trimmed)) return null;
  const href = normalizeLinkUrl(trimmed);
  return href === null || href.length > MAX_HREF_CHARS ? null : href;
}

export interface ResolvedLink {
  /** The href, or null when the target is unsafe. */
  href: string | null;
  /** The raw target value, used as the text when the link is dropped. */
  value: string;
}

/** Resolve the target of a link-like element (`url`, `email`, `youtube`, `video`). */
export function resolveLink(node: ElementNode): ResolvedLink {
  const inner = textOf(node.children).trim();
  const fromAttr = attrValue(node.attr);
  switch (node.name) {
    case 'email': {
      const address = (fromAttr || inner).replace(/^mailto:/i, '').trim();
      const href = address === '' ? null : safeHref(`mailto:${address}`);
      return { href, value: address };
    }
    case 'youtube': {
      const value = fromAttr || inner;
      if (YOUTUBE_ID.test(value)) {
        return { href: `https://www.youtube.com/watch?v=${value}`, value };
      }
      return { href: safeHref(value), value };
    }
    default: {
      const value = fromAttr || inner;
      return { href: safeHref(value), value };
    }
  }
}
