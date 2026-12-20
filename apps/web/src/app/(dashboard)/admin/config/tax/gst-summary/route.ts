import { z } from 'zod';
import { billingConfigRepository, taxDocumentsRepository } from '@balo/db';
import { BILLING_ENTITY_CODES, BILLING_ENTITY_HOME } from '@balo/shared/tax';
import { getCurrentUser } from '@/lib/auth/session';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { actorHoldsPlatformCapability } from '@/lib/authz/live-platform-capability';
import { log } from '@/lib/logging';
import { buildGstSummaryCsv } from '../_lib/gst-summary-csv';
import { gstSummaryRange, isGstSummaryMonth } from '../_lib/gst-summary-period';

export const runtime = 'nodejs';
// Staff-only, per-viewer content — never statically cached.
export const dynamic = 'force-dynamic';

const querySchema = z.object({
  entity: z.enum(BILLING_ENTITY_CODES),
  month: z.string().refine(isGstSummaryMonth),
});

/**
 * BAL-714 — the GST summary for one billing company and month, as a CSV staff hand to the
 * accountant: every tax invoice and adjustment note issued in the month, with totals.
 *
 * Gated on the platform capability `MANAGE_BILLING_CONFIG` (the same one that edits the tax
 * rules), checked against the sealed session and then the live user row; anyone else gets a
 * 404, so the route's existence is not disclosed. `401` for no
 * session, since a download link must not receive a login page.
 */
export async function GET(request: Request): Promise<Response> {
  const user = await getCurrentUser();
  if (!user) {
    return new Response(null, { status: 401 });
  }
  if (!hasPlatformCapability(user, PLATFORM_CAPABILITIES.MANAGE_BILLING_CONFIG)) {
    return new Response(null, { status: 404 });
  }
  // The sealed session can be days stale and a route handler never passes through a page
  // render's drift check, so re-read the live row before serving the books.
  if (!(await actorHoldsPlatformCapability(user.id, PLATFORM_CAPABILITIES.MANAGE_BILLING_CONFIG))) {
    return new Response(null, { status: 404 });
  }

  const { searchParams } = new URL(request.url);
  const parsed = querySchema.safeParse({
    entity: searchParams.get('entity'),
    month: searchParams.get('month'),
  });
  if (!parsed.success) {
    return new Response('Choose a billing company and a month (YYYY-MM).', { status: 400 });
  }
  const { entity: entityCode, month } = parsed.data;
  const { timeZone } = BILLING_ENTITY_HOME[entityCode];
  const range = gstSummaryRange(month, timeZone);

  try {
    const config = await billingConfigRepository.loadConfig();
    const entity = config.entities.find((candidate) => candidate.code === entityCode);
    if (entity === undefined || range === null) {
      return new Response(null, { status: 404 });
    }
    const rows = await taxDocumentsRepository.listIssuedForEntityBetween({
      billingEntityId: entity.id,
      from: range.from,
      to: range.to,
    });
    const csv = buildGstSummaryCsv(rows, timeZone);

    log.info('GST summary downloaded', {
      userId: user.id,
      entity: entityCode,
      month,
      documents: rows.length,
    });
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="gst-summary-${entityCode}-${month}.csv"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    log.error('GST summary failed', {
      userId: user.id,
      entity: entityCode,
      month,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return new Response(null, { status: 500 });
  }
}
