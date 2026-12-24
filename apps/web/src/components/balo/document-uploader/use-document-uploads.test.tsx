import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const { mockRequest, mockConfirm, mockRemove } = vi.hoisted(() => ({
  mockRequest: vi.fn(),
  mockConfirm: vi.fn(),
  mockRemove: vi.fn(),
}));
vi.mock('@/lib/project-request/actions/request-project-document-upload', () => ({
  requestProjectDocumentUploadAction: mockRequest,
}));
vi.mock('@/lib/project-request/actions/confirm-project-document-upload', () => ({
  confirmProjectDocumentUploadAction: mockConfirm,
}));
vi.mock('@/lib/project-request/actions/remove-project-document', () => ({
  removeProjectDocumentAction: mockRemove,
}));

import { rejectionKey, useDocumentUploads } from './use-document-uploads';
import type { ProjectDocumentRef } from '@/lib/project-request/actions/schemas';

class MockXhr {
  upload = { onprogress: null as ((e: ProgressEvent) => void) | null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 200;
  open = vi.fn();
  setRequestHeader = vi.fn();
  abort = vi.fn();
  send = vi.fn(() => {
    this.onload?.();
  });
}

const SEEDED: ProjectDocumentRef = {
  r2Key: 'project-documents/c/u/seed',
  fileName: 'seed.pdf',
  contentType: 'application/pdf',
  sizeBytes: 100,
};

function pdf(name: string): File {
  return new File(['x'], name, { type: 'application/pdf' });
}

describe('useDocumentUploads', () => {
  let originalXhr: typeof XMLHttpRequest;

  beforeEach(() => {
    vi.clearAllMocks();
    originalXhr = globalThis.XMLHttpRequest;
    globalThis.XMLHttpRequest = MockXhr as unknown as typeof XMLHttpRequest;
    mockRequest.mockResolvedValue({
      success: true,
      presignedUrl: 'https://r2/put',
      key: 'project-documents/c/u/k',
    });
    mockConfirm.mockResolvedValue({
      success: true,
      document: {
        r2Key: 'project-documents/c/u/k',
        fileName: 'spec.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1000,
      },
    });
    mockRemove.mockResolvedValue({ success: true });
  });

  afterEach(() => {
    globalThis.XMLHttpRequest = originalXhr;
  });

  it('seeds success rows from initialDocuments without publishing them back', () => {
    const onDocumentsChange = vi.fn();
    const { result } = renderHook(() =>
      useDocumentUploads({ initialDocuments: [SEEDED], onDocumentsChange })
    );

    expect(result.current.rows).toHaveLength(1);
    expect(result.current.rows[0]?.status).toBe('success');
    expect(result.current.rows[0]?.file).toBeNull();
    expect(onDocumentsChange).not.toHaveBeenCalled();
  });

  it('uploads an added file and publishes the confirmed ref', async () => {
    const onDocumentsChange = vi.fn();
    const onUploadingChange = vi.fn();
    const { result } = renderHook(() =>
      useDocumentUploads({ onDocumentsChange, onUploadingChange })
    );

    act(() => result.current.addFiles([pdf('spec.pdf')]));

    await waitFor(() => expect(result.current.rows[0]?.status).toBe('success'));
    expect(onDocumentsChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ r2Key: 'project-documents/c/u/k' }),
    ]);
    expect(onUploadingChange).toHaveBeenLastCalledWith(false);
  });

  it('marks a row failed when the presign fails and retries it', async () => {
    mockRequest.mockResolvedValueOnce({ success: false, error: 'nope' });
    const { result } = renderHook(() => useDocumentUploads({ onDocumentsChange: vi.fn() }));

    act(() => result.current.addFiles([pdf('spec.pdf')]));
    await waitFor(() => expect(result.current.rows[0]?.status).toBe('failed'));

    const id = result.current.rows[0]?.id ?? '';
    act(() => result.current.retryRow(id));
    await waitFor(() => expect(result.current.rows[0]?.status).toBe('success'));
  });

  it('removes a confirmed row and deletes its object', () => {
    const onDocumentsChange = vi.fn();
    const { result } = renderHook(() =>
      useDocumentUploads({ initialDocuments: [SEEDED], onDocumentsChange })
    );

    act(() => result.current.removeRow(result.current.rows[0]?.id ?? ''));

    expect(result.current.rows).toHaveLength(0);
    expect(mockRemove).toHaveBeenCalledWith({ key: SEEDED.r2Key });
    expect(onDocumentsChange).toHaveBeenLastCalledWith([]);
  });

  it('reports atCap against the instance cap and rejects files past it', () => {
    const { result } = renderHook(() =>
      useDocumentUploads({
        initialDocuments: [SEEDED],
        onDocumentsChange: vi.fn(),
        maxDocuments: 1,
      })
    );

    expect(result.current.atCap).toBe(true);
    expect(result.current.maxDocuments).toBe(1);

    act(() => result.current.addFiles([pdf('extra.pdf')]));

    expect(result.current.rows).toHaveLength(1);
    expect(result.current.rejections.length).toBeGreaterThan(0);
  });

  it('dismisses a rejection by its key', () => {
    const { result } = renderHook(() =>
      useDocumentUploads({
        initialDocuments: [SEEDED],
        onDocumentsChange: vi.fn(),
        maxDocuments: 1,
      })
    );
    act(() => result.current.addFiles([pdf('extra.pdf')]));
    const [rejection] = result.current.rejections;
    expect(rejection).toBeDefined();
    if (rejection === undefined) return;

    act(() => result.current.dismissRejection(rejectionKey(rejection)));

    expect(result.current.rejections).toHaveLength(0);
  });
});
