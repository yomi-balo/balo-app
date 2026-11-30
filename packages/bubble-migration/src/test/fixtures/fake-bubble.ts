import { BUBBLE_SEARCH_LIMIT } from '../../data-client';

export interface FakeRow {
  _id: string;
  'Created Date': string;
  'Modified Date'?: string;
  [key: string]: unknown;
}

interface FakeType {
  rows: FakeRow[];
  /** Overrides the status returned for every request of this type. */
  status?: number;
  /** The last page reports this many rows more than it serves, so the reported total exceeds what is landed. */
  hideRows?: number;
}

export interface FakeRequest {
  url: string;
  typeKey: string;
  cursor: number;
  limit: number;
  authorization: string | undefined;
}

interface Constraint {
  key: string;
  constraint_type: string;
  value: string;
}

export interface FakeBubble {
  fetchImpl: typeof fetch;
  requests: FakeRequest[];
  /** Extra behaviour per request; return a Response to short-circuit the fake. */
  intercept?: (request: FakeRequest) => Response | undefined;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function parseConstraints(raw: string | null): Constraint[] {
  return raw === null ? [] : (JSON.parse(raw) as Constraint[]);
}

interface IndexedType {
  rows: FakeRow[];
  times: number[];
}

/** First index in `times` for which `before(time)` is false; `times` is ascending. */
function partitionPoint(times: readonly number[], before: (time: number) => boolean): number {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const time = times[mid];
    if (time !== undefined && before(time)) low = mid + 1;
    else high = mid;
  }
  return low;
}

function sliceByConstraints(indexed: IndexedType, constraints: readonly Constraint[]): FakeRow[] {
  let start = 0;
  let end = indexed.rows.length;
  for (const c of constraints) {
    const bound = Date.parse(c.value);
    if (c.constraint_type === 'less than') {
      end = Math.min(
        end,
        partitionPoint(indexed.times, (t) => t < bound)
      );
    } else {
      start = Math.max(
        start,
        partitionPoint(indexed.times, (t) => t <= bound)
      );
    }
  }
  return indexed.rows.slice(start, Math.max(start, end));
}

function indexType(rows: readonly FakeRow[]): IndexedType {
  const sorted = [...rows].sort(
    (a, b) => Date.parse(a['Created Date']) - Date.parse(b['Created Date'])
  );
  return { rows: sorted, times: sorted.map((row) => Date.parse(row['Created Date'])) };
}

/** A fake of the Bubble Data API: sorted paging, `Created Date` constraints and the 50,000 cursor ceiling. */
export function createFakeBubble(types: Record<string, FakeType>): FakeBubble {
  const requests: FakeRequest[] = [];
  const indexes = new Map<string, IndexedType>();
  const fake: FakeBubble = {
    requests,
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      const typeKey = decodeURIComponent(url.pathname.split('/obj/')[1] ?? '');
      const cursor = Number(url.searchParams.get('cursor'));
      const limit = Number(url.searchParams.get('limit'));
      const headers = new Headers(init?.headers);
      const request: FakeRequest = {
        url: String(input),
        typeKey,
        cursor,
        limit,
        authorization: headers.get('Authorization') ?? undefined,
      };
      requests.push(request);
      const intercepted = fake.intercept?.(request);
      if (intercepted) return intercepted;
      const type = types[typeKey];
      if (!type) return jsonResponse({}, 404);
      if (type.status !== undefined) return jsonResponse({}, type.status);
      if (cursor + limit > BUBBLE_SEARCH_LIMIT) return jsonResponse({}, 400);
      const constraints = parseConstraints(url.searchParams.get('constraints'));
      const indexed = indexes.get(typeKey) ?? indexType(type.rows);
      indexes.set(typeKey, indexed);
      const matching = sliceByConstraints(indexed, constraints);
      const results = matching.slice(cursor, cursor + limit);
      const remaining = Math.max(0, matching.length - cursor - results.length);
      const phantom = remaining === 0 ? (type.hideRows ?? 0) : 0;
      return jsonResponse({
        response: { cursor, results, count: results.length + phantom, remaining },
      });
    },
  };
  return fake;
}

/** `count` rows, one per `stepMs`, starting at `startMs`. */
export function makeRows(count: number, startMs = Date.UTC(2020, 0, 1), stepMs = 1_000): FakeRow[] {
  return Array.from({ length: count }, (_, i) => ({
    _id: `row-${i}`,
    'Created Date': new Date(startMs + i * stepMs).toISOString(),
  }));
}
