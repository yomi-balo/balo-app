import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockResolve, mockBytes, mockCheckLimit, mockTrack, mockLog, mockHeaders } = vi.hoisted(
  () => ({
    mockResolve: vi.fn(),
    mockBytes: vi.fn(),
    mockCheckLimit: vi.fn(),
    mockTrack: vi.fn(),
    mockLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    mockHeaders: vi.fn(),
  })
);

vi.mock('next/headers', () => ({ headers: () => mockHeaders() }));
vi.mock('@/lib/logging', () => ({ log: mockLog }));
vi.mock('@/lib/rate-limit/memory-window', () => ({
  checkMemoryLimit: (...a: unknown[]) => mockCheckLimit(...a),
}));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
  PROJECT_SERVER_EVENTS: { PROJECT_PROPOSAL_PDF_DOWNLOADED: 'project_proposal_pdf_downloaded' },
}));
vi.mock('@/lib/proposal-contact/resolve-contact-link', () => ({
  resolveLiveContactLink: (...a: unknown[]) => mockResolve(...a),
  contactRequestIp: (h: Headers) => h.get('x-forwarded-for') ?? 'unknown',
}));
vi.mock('@/lib/project-request/proposal/pdf/client-pdf-response', () => ({
  clientProposalPdfBytes: (...a: unknown[]) => mockBytes(...a),
  pdfResponse: (bytes: Uint8Array, title: string, version: number) =>
    new Response(new Uint8Array(bytes), {
      status: 200,
      headers: { 'X-Test': `${title}-v${version}` },
    }),
}));

import { GET } from './route';

const TOKEN = 't'.repeat(43);
const RESOLVED = {
  link: { id: 'link-1' },
  request: { id: 'req-1', title: 'CRM' },
  relationship: { id: 'rel-1' },
  proposal: { id: 'prop-1', version: 4, status: 'submitted' },
};

function call(token = TOKEN): Promise<Response> {
  return GET(new Request('http://localhost/x'), { params: Promise.resolve({ token }) });
}

describe('GET /shared/proposals/[token]/pdf', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHeaders.mockResolvedValue(new Headers({ 'x-forwarded-for': '1.2.3.4' }));
    mockCheckLimit.mockReturnValue(true);
    mockResolve.mockResolvedValue(RESOLVED);
    mockBytes.mockResolvedValue({ bytes: new Uint8Array([1]), acceptedCopy: false });
  });

  it('streams the PDF for a live contact link and tracks the download against the link', async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get('X-Test')).toBe('CRM-v4');
    expect(mockBytes).toHaveBeenCalledWith(
      {
        request: RESOLVED.request,
        relationship: RESOLVED.relationship,
        proposal: RESOLVED.proposal,
      },
      null
    );
    expect(mockTrack).toHaveBeenCalledWith('project_proposal_pdf_downloaded', {
      proposal_id: 'prop-1',
      version: 4,
      audience: 'client',
      accepted_copy: false,
      distinct_id: 'share_link-1',
    });
  });

  it('answers an empty 404 for a malformed token without a lookup', async () => {
    const response = await call('short');
    expect(response.status).toBe(404);
    expect(response.body).toBeNull();
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('answers an empty 404 when throttled, without a lookup', async () => {
    mockCheckLimit.mockReturnValue(false);
    const response = await call();
    expect(response.status).toBe(404);
    expect(response.body).toBeNull();
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('answers an empty 404 for a link that is not a live contact link', async () => {
    mockResolve.mockResolvedValue(null);
    const response = await call();
    expect(response.status).toBe(404);
    expect(response.body).toBeNull();
    expect(mockBytes).not.toHaveBeenCalled();
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('answers 500 and logs when the link lookup throws', async () => {
    mockResolve.mockRejectedValue(new Error('db down'));
    const response = await call();
    expect(response.status).toBe(500);
    expect(mockLog.error).toHaveBeenCalledWith(
      'Contact proposal PDF link resolution failed',
      expect.objectContaining({ error: 'db down' })
    );
  });

  it('answers 500 and logs without tracking when the render throws', async () => {
    mockBytes.mockRejectedValue('render failed');
    const response = await call();
    expect(response.status).toBe(500);
    expect(mockLog.error).toHaveBeenCalledWith(
      'Contact proposal PDF generation failed',
      expect.objectContaining({
        proposalId: 'prop-1',
        shareLinkId: 'link-1',
        error: 'render failed',
      })
    );
    expect(mockTrack).not.toHaveBeenCalled();
  });
});
