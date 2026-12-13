import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetAttachment, mockConstructor } = vi.hoisted(() => ({
  mockGetAttachment: vi.fn(),
  mockConstructor: vi.fn(),
}));

vi.mock('@getbrevo/brevo', () => ({
  BrevoClient: class {
    inboundParsing = { getInboundEmailAttachment: mockGetAttachment };
    constructor(options: unknown) {
      mockConstructor(options);
    }
  },
}));

describe('downloadInboundAttachment', () => {
  const originalKey = process.env.BREVO_API_KEY;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    process.env.BREVO_API_KEY = 'key';
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = originalKey;
  });

  it('returns the response bytes', async () => {
    mockGetAttachment.mockResolvedValue({
      arrayBuffer: () => Promise.resolve(new Uint8Array([1, 2, 3]).buffer),
    });
    const { downloadInboundAttachment } = await import('./brevo-attachments.js');

    const bytes = await downloadInboundAttachment('token-1');

    expect(Array.from(bytes)).toEqual([1, 2, 3]);
    expect(mockGetAttachment).toHaveBeenCalledWith({ downloadToken: 'token-1' });
  });

  it('creates the client once and reuses it', async () => {
    mockGetAttachment.mockResolvedValue({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) });
    const { downloadInboundAttachment } = await import('./brevo-attachments.js');

    await downloadInboundAttachment('a');
    await downloadInboundAttachment('b');

    expect(mockConstructor).toHaveBeenCalledTimes(1);
    expect(mockConstructor).toHaveBeenCalledWith({ apiKey: 'key' });
  });

  it('throws when BREVO_API_KEY is not configured', async () => {
    delete process.env.BREVO_API_KEY;
    const { downloadInboundAttachment } = await import('./brevo-attachments.js');

    await expect(downloadInboundAttachment('a')).rejects.toThrow('BREVO_API_KEY is not configured');
  });

  it('propagates a Brevo failure', async () => {
    mockGetAttachment.mockRejectedValue(Object.assign(new Error('gone'), { statusCode: 404 }));
    const { downloadInboundAttachment } = await import('./brevo-attachments.js');

    await expect(downloadInboundAttachment('a')).rejects.toThrow('gone');
  });
});
