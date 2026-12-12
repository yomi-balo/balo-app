import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockGet, mockPut, mockFreeze, mockGenerate, mockLog } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockPut: vi.fn(),
  mockFreeze: vi.fn(),
  mockGenerate: vi.fn(),
  mockLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/logging', () => ({ log: mockLog }));
vi.mock('@/lib/storage/proposal-pdf', () => ({
  proposalPdfKey: (id: string) => `proposals/${id}/client.pdf`,
  getProposalPdfFromR2: (...a: unknown[]) => mockGet(...a),
  putProposalPdfToR2: (...a: unknown[]) => mockPut(...a),
}));
vi.mock('@/lib/project-request/proposal/pdf/ensure-client-pdf', () => ({
  freezeAcceptedProposalPdf: (...a: unknown[]) => mockFreeze(...a),
  generateClientProposalPdf: (...a: unknown[]) => mockGenerate(...a),
  proposalPdfFileName: (title: string, version: number) => `${title}-v${version}.pdf`,
}));

import { clientProposalPdfBytes, pdfResponse } from './client-pdf-response';

type Target = Parameters<typeof clientProposalPdfBytes>[0];

function targetWith(status: string): Target {
  return {
    request: { id: 'req-1' },
    relationship: { id: 'rel-1' },
    proposal: { id: 'prop-1', status, version: 2 },
  } as unknown as Target;
}

const BYTES = new Uint8Array([1, 2, 3]);

describe('clientProposalPdfBytes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPut.mockResolvedValue(undefined);
  });

  it('serves the frozen copy of an accepted proposal without touching the cache', async () => {
    mockFreeze.mockResolvedValue({ key: 'k', bytes: BYTES });
    const result = await clientProposalPdfBytes(targetWith('accepted'), null);
    expect(result).toEqual({ bytes: BYTES, acceptedCopy: true });
    expect(mockGet).not.toHaveBeenCalled();
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('returns the cached bytes on a hit', async () => {
    mockGet.mockResolvedValue(BYTES);
    const result = await clientProposalPdfBytes(targetWith('submitted'), 'user-1');
    expect(result).toEqual({ bytes: BYTES, acceptedCopy: false });
    expect(mockGet).toHaveBeenCalledWith('proposals/prop-1/client.pdf');
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('generates, stores and returns on a miss, logging the actor', async () => {
    mockGet.mockResolvedValue(null);
    mockGenerate.mockResolvedValue(BYTES);
    const result = await clientProposalPdfBytes(targetWith('submitted'), 'user-1');
    expect(result.bytes).toBe(BYTES);
    expect(mockPut).toHaveBeenCalledWith('proposals/prop-1/client.pdf', BYTES);
    expect(mockLog.info).toHaveBeenCalledWith(
      'Proposal client PDF generated',
      expect.objectContaining({ userId: 'user-1', audience: 'client' })
    );
  });

  it('labels a contact read with a null actor', async () => {
    mockGet.mockResolvedValue(null);
    mockGenerate.mockResolvedValue(BYTES);
    await clientProposalPdfBytes(targetWith('submitted'), null);
    expect(mockLog.info).toHaveBeenCalledWith(
      'Proposal client PDF generated',
      expect.objectContaining({ userId: null })
    );
  });

  it('regenerates when the cache read fails', async () => {
    mockGet.mockRejectedValue(new Error('r2 blip'));
    mockGenerate.mockResolvedValue(BYTES);
    const result = await clientProposalPdfBytes(targetWith('submitted'), null);
    expect(result.bytes).toBe(BYTES);
    expect(mockLog.warn).toHaveBeenCalledWith(
      'Proposal client PDF cache read failed; regenerating',
      expect.objectContaining({ proposalId: 'prop-1', error: 'r2 blip' })
    );
  });

  it('still returns the bytes when the upload fails', async () => {
    mockGet.mockResolvedValue(null);
    mockGenerate.mockResolvedValue(BYTES);
    mockPut.mockRejectedValue(new Error('upload failed'));
    const result = await clientProposalPdfBytes(targetWith('submitted'), null);
    expect(result.bytes).toBe(BYTES);
    expect(mockLog.error).toHaveBeenCalledWith(
      'Proposal client PDF upload to R2 failed',
      expect.objectContaining({ error: 'upload failed' })
    );
  });

  it('logs a non-Error rejection as a string', async () => {
    mockGet.mockRejectedValue('plain');
    mockGenerate.mockResolvedValue(BYTES);
    await clientProposalPdfBytes(targetWith('submitted'), null);
    expect(mockLog.warn).toHaveBeenCalledWith(
      'Proposal client PDF cache read failed; regenerating',
      expect.objectContaining({ error: 'plain', stack: undefined })
    );
  });
});

describe('pdfResponse', () => {
  it('is a private, no-store PDF attachment with the file name and length', async () => {
    const response = pdfResponse(BYTES, 'CRM', 3);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
    expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="CRM-v3.pdf"');
    expect(response.headers.get('Content-Length')).toBe('3');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(BYTES);
  });
});
