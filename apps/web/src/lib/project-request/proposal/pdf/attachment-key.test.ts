import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockEnsure, mockFreeze } = vi.hoisted(() => ({
  mockEnsure: vi.fn(),
  mockFreeze: vi.fn(),
}));

vi.mock('./ensure-client-pdf', () => ({
  ensureClientProposalPdf: (...a: unknown[]) => mockEnsure(...a),
  freezeAcceptedProposalPdf: (...a: unknown[]) => mockFreeze(...a),
}));
vi.mock('@/lib/storage/proposal-pdf', () => ({
  proposalPdfKey: (id: string) => `proposals/${id}.pdf`,
}));

import { prepareProposalAttachmentKey } from './attachment-key';
import type { ClientPdfTarget } from './ensure-client-pdf';

function target(status: string): ClientPdfTarget {
  return { proposal: { id: 'p-1', status } } as unknown as ClientPdfTarget;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockEnsure.mockResolvedValue(undefined);
  mockFreeze.mockResolvedValue({ key: 'frozen/p-1.pdf' });
});

describe('prepareProposalAttachmentKey', () => {
  it('force-generates the versioned client PDF for a submitted proposal', async () => {
    const t = target('submitted');
    await expect(prepareProposalAttachmentKey(t)).resolves.toBe('proposals/p-1.pdf');
    expect(mockEnsure).toHaveBeenCalledWith(t);
    expect(mockFreeze).not.toHaveBeenCalled();
  });

  it('returns the frozen copy for an accepted proposal', async () => {
    const t = target('accepted');
    await expect(prepareProposalAttachmentKey(t)).resolves.toBe('frozen/p-1.pdf');
    expect(mockFreeze).toHaveBeenCalledWith(t);
    expect(mockEnsure).not.toHaveBeenCalled();
  });
});
