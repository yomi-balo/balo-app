'use server';
import 'server-only';

import {
  loadDescribeStarters,
  type DescribeStartersResult,
} from '@/lib/project-request/load-describe-starters';

/**
 * Thin Server Action backing the Describe step's starter tiles. NOT gated: signed-out visitors can
 * open the request panel and see the same four starters, which are public copy with no per-user
 * data (precedent: `refetch-project-taxonomies.ts`). `loadDescribeStarters` never throws and
 * degrades to the seed four.
 */
export async function getDescribeStartersAction(): Promise<DescribeStartersResult> {
  return loadDescribeStarters();
}
