import type { MigratedExpertInput } from '@balo/db';
import { RESPONSIBILITIES_MAX_TEXT } from '@balo/shared/rich-text';
import type { LandedRecord } from '../contract';
import { instant } from '../instant';
import { toHtml } from '../text';

export function profileLink(value: unknown, network: 'linkedin' | 'trailhead'): string | null {
  if (typeof value !== 'string') return null;
  const pattern =
    network === 'linkedin'
      ? /^https:\/\/(?:www\.)?linkedin\.com\/in\/[a-z0-9-]+\/?$/i
      : /^https:\/\/trailblazer\.me\/id\/[a-z0-9-]+\/?$/i;
  return pattern.test(value.trim()) ? value.trim() : null;
}

type Job = MigratedExpertInput['history'][number];
function job({ bubbleId, payload: p }: LandedRecord): Job | null {
  const company = typeof p.Company === 'string' ? p.Company.trim() : '';
  const role = typeof p.Role === 'string' ? p.Role.trim() : '';
  const startedAt = instant(p['Date: From']);
  const endedAt = instant(p['Date: To']);
  const isCurrent = p['Current Role?'];
  if (
    !company ||
    !role ||
    !startedAt ||
    typeof isCurrent !== 'boolean' ||
    (p['Date: To'] != null && !endedAt) ||
    (endedAt && (isCurrent || endedAt <= startedAt))
  )
    return null;
  if (p.Description != null && typeof p.Description !== 'string') return null;
  const converted = toHtml(p.Description ?? '', 'work-history', {
    maxTextLength: RESPONSIBILITIES_MAX_TEXT,
  });
  if (converted.warnings.length || converted.images.length) return null;
  return {
    bubbleId,
    company,
    role,
    startedAt,
    endedAt,
    isCurrent,
    responsibilities: converted.textLength ? converted.html : null,
  };
}

/** Keep display order only when the profile list and every reverse link agree. */
export function historyIndex(
  rows: readonly LandedRecord[]
): (profile: LandedRecord) => Job[] | null {
  const byProfile = new Map<string, Map<string, LandedRecord>>();
  for (const row of rows) {
    const owner = row.payload['Profile: Expert'];
    if (typeof owner !== 'string') continue;
    const group = byProfile.get(owner) ?? new Map<string, LandedRecord>();
    group.set(row.bubbleId, row);
    byProfile.set(owner, group);
  }
  return (profile) => {
    const ids: unknown = profile.payload['Work Experience'] ?? [];
    const group = byProfile.get(profile.bubbleId);
    if (
      !Array.isArray(ids) ||
      ids.length > 50 ||
      new Set(ids).size !== ids.length ||
      ids.length !== (group?.size ?? 0)
    )
      return null;
    const result: Job[] = [];
    for (const id of ids) {
      const row = typeof id === 'string' ? group?.get(id) : undefined;
      const entry = row ? job(row) : null;
      if (!entry) return null;
      result.push(entry);
    }
    return result;
  };
}
