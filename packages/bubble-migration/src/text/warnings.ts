import type { TextLimits, TextWarning, TextWarningCode } from './types';

function compareCodes(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Accumulates warning counts and lists them sorted by code, zero counts omitted. */
export class WarningCounter {
  private readonly counts = new Map<TextWarningCode, number>();

  add(code: TextWarningCode, count = 1): void {
    if (count <= 0) return;
    this.counts.set(code, (this.counts.get(code) ?? 0) + count);
  }

  addAll(warnings: readonly TextWarning[]): void {
    for (const warning of warnings) this.add(warning.code, warning.count);
  }

  list(): TextWarning[] {
    return [...this.counts.entries()]
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => compareCodes(a.code, b.code));
  }
}

/** `under_limit` fires only for a non-empty value below the minimum; `over_limit` above the maximum. */
export function checkTextLimits(
  textLength: number,
  limits: TextLimits,
  warnings: WarningCounter
): void {
  const { minTextLength, maxTextLength } = limits;
  if (minTextLength !== undefined && textLength > 0 && textLength < minTextLength) {
    warnings.add('under_limit');
  }
  if (maxTextLength !== undefined && textLength > maxTextLength) {
    warnings.add('over_limit');
  }
}
