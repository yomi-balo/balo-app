import { WarningCounter } from './warnings';

export const BBCODE_TAGS = [
  'b',
  'i',
  'u',
  's',
  'sub',
  'sup',
  'code',
  'size',
  'color',
  'highlight',
  'font',
  'center',
  'right',
  'left',
  'justify',
  'indent',
  'h1',
  'h2',
  'h3',
  'h4',
  'ml',
  'ul',
  'ol',
  'li',
  'url',
  'email',
  'youtube',
  'video',
  'quote',
  'blockquote',
  'hr',
  'img',
] as const;

export type BbcodeTag = (typeof BBCODE_TAGS)[number];

const KNOWN_TAGS: ReadonlySet<string> = new Set(BBCODE_TAGS);

function isBbcodeTag(name: string): name is BbcodeTag {
  return KNOWN_TAGS.has(name);
}

/** Real BBCode names the converter does not support; a lone one of these is a stray tag. */
const UNSUPPORTED_BBCODE = new Set([
  'br',
  'table',
  'tr',
  'td',
  'th',
  'list',
  'strike',
  'del',
  'ins',
  'spoiler',
  'noparse',
  'tt',
  'pre',
  'small',
  'big',
  'style',
  'attachment',
  'media',
]);

function loneTagCode(name: string): 'stray_tag' | 'bracketed_text' {
  return UNSUPPORTED_BBCODE.has(name) ? 'stray_tag' : 'bracketed_text';
}

/** Tags whose content is taken verbatim up to the closer. */
const RAW_CLOSERS: Partial<Record<BbcodeTag, RegExp>> = {
  img: /\[\/img\]/gi,
  youtube: /\[\/youtube\]/gi,
  video: /\[\/video\]/gi,
  code: /\[\/code\]/gi,
};

export type Token =
  | { kind: 'text'; value: string }
  | { kind: 'open'; name: BbcodeTag; attr: string }
  | { kind: 'close'; name: BbcodeTag }
  | { kind: 'raw'; name: BbcodeTag; attr: string; value: string };

/**
 * One tag: optional slash, a name, and an attribute of at most 256 characters with no `]`, `[` or
 * newline. Excluding `[` from the attribute keeps a run of unterminated openers linear.
 */
const TAG_RE = /\[(\/)?([A-Za-z][A-Za-z0-9]{0,15})([= ][^\][\n]{0,256})?\]/y;

/** The value after the first `=` of a tag attribute, with one pair of surrounding quotes removed. */
export function attrValue(attr: string): string {
  const eq = attr.indexOf('=');
  if (eq === -1) return '';
  const value = attr.slice(eq + 1).trim();
  const first = value.charAt(0);
  if (value.length >= 2 && (first === '"' || first === "'") && value.endsWith(first)) {
    return value.slice(1, -1);
  }
  return value;
}

/** Index of the first closer at or after `from` (-1 when none), cached so a scan stays linear. */
function nextCloser(
  input: string,
  name: BbcodeTag,
  from: number,
  cache: Map<BbcodeTag, number>
): number {
  const cached = cache.get(name);
  if (cached !== undefined && (cached === -1 || cached >= from)) return cached;
  const closer = RAW_CLOSERS[name];
  if (closer === undefined) return -1;
  closer.lastIndex = from;
  const match = closer.exec(input);
  const index = match === null ? -1 : match.index;
  cache.set(name, index);
  return index;
}

class Tokenizer {
  private readonly tokens: Token[] = [];
  private readonly unknownOpen = new Map<string, number>();
  private readonly closerCache = new Map<BbcodeTag, number>();
  private textStart = 0;
  private scan = 0;

  constructor(
    private readonly input: string,
    private readonly warnings: WarningCounter
  ) {}

  private flushText(end: number): void {
    if (end > this.textStart) {
      this.tokens.push({ kind: 'text', value: this.input.slice(this.textStart, end) });
    }
  }

  /** An unknown tag stays literal text; a matched pair of one is counted. */
  private unknownTag(name: string, closing: boolean, attr: string): void {
    if (!closing) {
      this.unknownOpen.set(name, (this.unknownOpen.get(name) ?? 0) + 1);
      return;
    }
    const open = this.unknownOpen.get(name) ?? 0;
    if (attr === '' && open > 0) {
      this.unknownOpen.set(name, open - 1);
      this.warnings.add('unknown_tag');
    } else {
      this.warnings.add(loneTagCode(name));
    }
  }

  private knownTag(name: BbcodeTag, closing: boolean, attr: string, at: number, end: number): void {
    if (closing && attr !== '') return;
    this.flushText(at);
    this.textStart = end;
    if (closing) {
      if (name !== 'hr') this.tokens.push({ kind: 'close', name });
      return;
    }
    if (name in RAW_CLOSERS) {
      const closerAt = nextCloser(this.input, name, end, this.closerCache);
      if (closerAt !== -1) {
        this.tokens.push({ kind: 'raw', name, attr, value: this.input.slice(end, closerAt) });
        this.scan = closerAt + name.length + 3;
        this.textStart = this.scan;
        return;
      }
    }
    this.tokens.push({ kind: 'open', name, attr });
  }

  run(): Token[] {
    const { input } = this;
    while (this.scan < input.length) {
      const index = input.indexOf('[', this.scan);
      if (index === -1) break;
      TAG_RE.lastIndex = index;
      const match = TAG_RE.exec(input);
      if (match === null) {
        this.scan = index + 1;
        continue;
      }
      const closing = match[1] !== undefined;
      const name = (match[2] ?? '').toLowerCase();
      const attr = match[3] ?? '';
      const end = index + match[0].length;
      this.scan = end;
      if (isBbcodeTag(name)) this.knownTag(name, closing, attr, index, end);
      else this.unknownTag(name, closing, attr);
    }
    this.flushText(input.length);
    for (const [name, open] of this.unknownOpen) this.warnings.add(loneTagCode(name), open);
    return this.tokens;
  }
}

export function tokenize(input: string, warnings: WarningCounter): Token[] {
  return new Tokenizer(input, warnings).run();
}

/** Whether the input holds any known BBCode tag, and how many of each tag it opens. */
export function scanBbcode(input: string): {
  hasBbcode: boolean;
  tags: Partial<Record<BbcodeTag, number>>;
} {
  const tags: Partial<Record<BbcodeTag, number>> = {};
  let hasBbcode = false;
  for (const token of tokenize(input, new WarningCounter())) {
    if (token.kind === 'text') continue;
    hasBbcode = true;
    if (token.kind === 'close') continue;
    tags[token.name] = (tags[token.name] ?? 0) + 1;
  }
  return { hasBbcode, tags };
}
