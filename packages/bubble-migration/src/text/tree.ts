import { type BbcodeTag, type Token } from './tokenize';
import { WarningCounter } from './warnings';

export interface ElementNode {
  kind: 'el';
  name: BbcodeTag;
  attr: string;
  children: TreeNode[];
}
export interface TextNode {
  kind: 'text';
  value: string;
}
export type TreeNode = ElementNode | TextNode;

const MAX_DEPTH = 32;

type RawToken = Extract<Token, { kind: 'raw' }>;
type OpenToken = Extract<Token, { kind: 'open' }>;

class TreeBuilder {
  private readonly root: TreeNode[] = [];
  private readonly stack: ElementNode[] = [];
  private readonly skippedOpens = new Map<BbcodeTag, number>();

  constructor(
    private readonly warnings: WarningCounter,
    private readonly images: string[]
  ) {}

  private children(): TreeNode[] {
    return this.stack[this.stack.length - 1]?.children ?? this.root;
  }

  text(value: string): void {
    this.children().push({ kind: 'text', value });
  }

  raw(token: RawToken): void {
    if (token.name === 'img') {
      const url = token.value.trim();
      if (url !== '') this.images.push(url);
    } else if (token.name === 'code') {
      this.text(token.value);
    } else {
      this.children().push({
        kind: 'el',
        name: token.name,
        attr: token.attr,
        children: [{ kind: 'text', value: token.value }],
      });
    }
  }

  open(token: OpenToken): void {
    if (token.name === 'hr') {
      this.children().push({ kind: 'el', name: 'hr', attr: '', children: [] });
      return;
    }
    if (token.name === 'li' && this.stack[this.stack.length - 1]?.name === 'li') this.stack.pop();
    if (this.stack.length >= MAX_DEPTH) {
      this.warnings.add('too_deep');
      this.skippedOpens.set(token.name, (this.skippedOpens.get(token.name) ?? 0) + 1);
      return;
    }
    const node: ElementNode = { kind: 'el', name: token.name, attr: token.attr, children: [] };
    this.children().push(node);
    this.stack.push(node);
  }

  private lastOpenIndex(name: BbcodeTag): number {
    for (let i = this.stack.length - 1; i >= 0; i--) {
      if (this.stack[i]?.name === name) return i;
    }
    return -1;
  }

  close(name: BbcodeTag): void {
    const match = this.lastOpenIndex(name);
    if (match !== -1) {
      this.warnings.add('unbalanced_tag', this.stack.length - 1 - match);
      this.stack.length = match;
      return;
    }
    const skipped = this.skippedOpens.get(name) ?? 0;
    if (skipped > 0) this.skippedOpens.set(name, skipped - 1);
    else this.warnings.add('unbalanced_tag');
  }

  /** Unwrap every element still open: its children move up into its parent. */
  finish(): TreeNode[] {
    this.warnings.add('unbalanced_tag', this.stack.length);
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const node = this.stack[i];
      if (node === undefined) continue;
      const siblings = i > 0 ? (this.stack[i - 1]?.children ?? this.root) : this.root;
      siblings.pop();
      for (const child of node.children) siblings.push(child);
    }
    return this.root;
  }
}

/**
 * Build the tree from tokens, tolerating bad nesting (it never throws):
 * a close pops to its matching open and the opens it skipped count `unbalanced_tag`; a stray close
 * is dropped; an open never closed is unwrapped at the end; opens past the depth cap are unwrapped.
 * A closed `[img]` leaves the tree and its trimmed content goes to `images`.
 */
export function buildTree(
  tokens: readonly Token[],
  warnings: WarningCounter,
  images: string[]
): TreeNode[] {
  const builder = new TreeBuilder(warnings, images);
  for (const token of tokens) {
    if (token.kind === 'text') builder.text(token.value);
    else if (token.kind === 'raw') builder.raw(token);
    else if (token.kind === 'open') builder.open(token);
    else builder.close(token.name);
  }
  return builder.finish();
}
