import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listByProposal: vi.fn(),
  addDocument: vi.fn(),
  copyObject: vi.fn(),
  generateKey: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@balo/db', () => ({
  proposalDocumentsRepository: {
    listByProposal: (...a: unknown[]) => mocks.listByProposal(...a),
    addDocument: (...a: unknown[]) => mocks.addDocument(...a),
  },
}));
vi.mock('@/lib/storage/proposal-document', () => ({
  copyProposalDocumentObject: (...a: unknown[]) => mocks.copyObject(...a),
  generateProposalDocumentKey: (...a: unknown[]) => mocks.generateKey(...a),
}));
vi.mock('@/lib/logging', () => ({ log: { error: mocks.logError } }));

import { carryOverProposalDocuments } from './carry-over-proposal-documents';

function doc(id: string, kind: 'ref' | 'deliverable' | 'attachment') {
  return {
    id,
    r2Key: `proposal-documents/old/${id}`,
    fileName: `${id}.pdf`,
    contentType: 'application/pdf',
    sizeBytes: 100,
    kind,
    uploadedByUserId: 'uploader',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.generateKey.mockImplementation(
    (proposalId: string) => `proposal-documents/${proposalId}/new`
  );
  mocks.copyObject.mockResolvedValue(undefined);
  mocks.addDocument.mockResolvedValue(undefined);
});

describe('carryOverProposalDocuments', () => {
  it('copies each object to a fresh key and registers it with the chosen kind', async () => {
    mocks.listByProposal.mockResolvedValue([doc('d-1', 'attachment')]);

    await carryOverProposalDocuments('from-1', 'to-1', (d) => d.kind);

    expect(mocks.generateKey).toHaveBeenCalledWith('to-1', 'uploader');
    expect(mocks.copyObject).toHaveBeenCalledWith(
      'proposal-documents/old/d-1',
      'proposal-documents/to-1/new'
    );
    expect(mocks.addDocument).toHaveBeenCalledWith({
      proposalId: 'to-1',
      r2Key: 'proposal-documents/to-1/new',
      fileName: 'd-1.pdf',
      contentType: 'application/pdf',
      sizeBytes: 100,
      kind: 'attachment',
      uploadedByUserId: 'uploader',
    });
  });

  it('forces the kind a resubmit passes', async () => {
    mocks.listByProposal.mockResolvedValue([doc('d-1', 'deliverable')]);

    await carryOverProposalDocuments('from-1', 'to-1', () => 'ref');

    expect(mocks.addDocument).toHaveBeenCalledWith(expect.objectContaining({ kind: 'ref' }));
  });

  it('keeps the source order', async () => {
    mocks.listByProposal.mockResolvedValue([doc('d-1', 'ref'), doc('d-2', 'ref')]);

    await carryOverProposalDocuments('from-1', 'to-1', (d) => d.kind);

    expect(
      mocks.addDocument.mock.calls.map(([arg]) => (arg as { fileName: string }).fileName)
    ).toEqual(['d-1.pdf', 'd-2.pdf']);
  });

  it('error-logs and skips a document that fails, carrying on with the rest', async () => {
    mocks.listByProposal.mockResolvedValue([doc('d-1', 'ref'), doc('d-2', 'ref')]);
    mocks.copyObject.mockRejectedValueOnce(new Error('r2 down'));

    await expect(
      carryOverProposalDocuments('from-1', 'to-1', (d) => d.kind)
    ).resolves.toBeUndefined();

    expect(mocks.logError).toHaveBeenCalledWith(
      'Proposal document carryover failed (skipped)',
      expect.objectContaining({
        sourceDocumentId: 'd-1',
        error: 'r2 down',
        stack: expect.any(String),
      })
    );
    expect(mocks.addDocument).toHaveBeenCalledTimes(1);
  });

  it('does nothing when there are no documents', async () => {
    mocks.listByProposal.mockResolvedValue([]);

    await carryOverProposalDocuments('from-1', 'to-1', (d) => d.kind);

    expect(mocks.copyObject).not.toHaveBeenCalled();
  });
});
