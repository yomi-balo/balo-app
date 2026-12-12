import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockResolveRequestClientRecipient = vi.fn();
vi.mock('@balo/db', () => ({
  clientPartyRecipientsRepository: {
    resolveRequestClientRecipient: (...args: unknown[]) =>
      mockResolveRequestClientRecipient(...args),
  },
}));

import { resolveRequestClientRecipientId } from './request-client-recipient';
import { log } from '@/lib/logging';

const REQUEST = { id: 'request-1', companyId: 'company-1', createdByUserId: 'creator-1' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('resolveRequestClientRecipientId', () => {
  it('returns the creator when they still participate', async () => {
    mockResolveRequestClientRecipient.mockResolvedValue({ userId: 'creator-1', via: 'creator' });

    await expect(resolveRequestClientRecipientId(REQUEST)).resolves.toBe('creator-1');
    expect(mockResolveRequestClientRecipient).toHaveBeenCalledWith({
      companyId: 'company-1',
      createdByUserId: 'creator-1',
    });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('returns the company owner when the creator no longer participates', async () => {
    mockResolveRequestClientRecipient.mockResolvedValue({ userId: 'owner-1', via: 'owner' });

    await expect(resolveRequestClientRecipientId(REQUEST)).resolves.toBe('owner-1');
  });

  it('returns undefined and warns when the company has no owner', async () => {
    mockResolveRequestClientRecipient.mockResolvedValue(null);

    await expect(resolveRequestClientRecipientId(REQUEST)).resolves.toBeUndefined();
    expect(log.warn).toHaveBeenCalledWith('Request client notice skipped — company has no owner', {
      requestId: 'request-1',
      companyId: 'company-1',
    });
  });

  it('fails open to the creator and warns when the lookup throws', async () => {
    mockResolveRequestClientRecipient.mockRejectedValue(new Error('db down'));

    await expect(resolveRequestClientRecipientId(REQUEST)).resolves.toBe('creator-1');
    expect(log.warn).toHaveBeenCalledWith(
      'Request client recipient lookup failed — notifying the request creator',
      expect.objectContaining({ requestId: 'request-1', error: 'db down' })
    );
  });

  it('never throws on a non-Error rejection', async () => {
    mockResolveRequestClientRecipient.mockRejectedValue('boom');

    await expect(resolveRequestClientRecipientId(REQUEST)).resolves.toBe('creator-1');
    expect(log.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ error: 'boom', stack: undefined })
    );
  });
});
