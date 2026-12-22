import { describe, it, expect } from 'vitest';
import { publishBodySchema } from './schema.js';
import { EXPERT_CHECKLIST_ITEM_KEYS } from '@balo/shared/experts';
import { isInviteEmailAddress } from '@balo/shared/parties';
import { CONTACT_INBOX_EMAIL } from '@balo/shared/contact';
import { buildContactMessageSubmittedPayload } from '@balo/shared/notifications';

describe('publishBodySchema — BAL-684 party member role change', () => {
  const payload = {
    correlationId: '550e8400-e29b-41d4-a716-446655440000',
    partyType: 'agency',
    partyId: '550e8400-e29b-41d4-a716-446655440001',
    partyName: 'CloudPeak',
    userId: '550e8400-e29b-41d4-a716-446655440002',
    actorUserId: '550e8400-e29b-41d4-a716-446655440003',
    change: 'made_admin',
  };
  const parse = (p: Record<string, unknown>): boolean =>
    publishBodySchema.safeParse({ event: 'party.member_role_changed', payload: p }).success;

  it('accepts both changes, with or without ownerUserId', () => {
    expect(parse(payload)).toBe(true);
    expect(parse({ ...payload, change: 'made_base' })).toBe(true);
    expect(parse({ ...payload, ownerUserId: '550e8400-e29b-41d4-a716-446655440004' })).toBe(true);
  });

  it('rejects an unknown change, a non-uuid owner, an extra key and a missing actor', () => {
    expect(parse({ ...payload, change: 'removed' })).toBe(false);
    expect(parse({ ...payload, ownerUserId: 'owner' })).toBe(false);
    expect(parse({ ...payload, role: 'admin' })).toBe(false);
    expect(parse({ ...payload, actorUserId: undefined })).toBe(false);
  });
});

describe('publishBodySchema — BAL-690 party member removed', () => {
  const payload = {
    correlationId: '550e8400-e29b-41d4-a716-446655440000',
    partyType: 'company',
    partyId: '550e8400-e29b-41d4-a716-446655440001',
    partyName: 'Northwind Industrial',
    userId: '550e8400-e29b-41d4-a716-446655440002',
    actorUserId: '550e8400-e29b-41d4-a716-446655440003',
    removedName: 'Sam Lee',
    actorName: 'Dana Okoro',
  };
  const parse = (p: Record<string, unknown>): boolean =>
    publishBodySchema.safeParse({ event: 'party.member_removed', payload: p }).success;

  it('accepts a valid payload', () => {
    expect(parse(payload)).toBe(true);
    expect(parse({ ...payload, partyType: 'agency' })).toBe(true);
  });

  it('rejects an extra key, a non-uuid id, an unknown party type and an empty name', () => {
    expect(parse({ ...payload, role: 'admin' })).toBe(false);
    expect(parse({ ...payload, userId: 'sam' })).toBe(false);
    expect(parse({ ...payload, partyType: 'team' })).toBe(false);
    expect(parse({ ...payload, removedName: '' })).toBe(false);
    expect(parse({ ...payload, actorUserId: undefined })).toBe(false);
  });

  it('accepts an agency removal with the departure fields and rejects bad ones', () => {
    const agency = {
      ...payload,
      partyType: 'agency',
      liveWorkCount: 3,
      loginRetired: true,
      hadExpertProfile: false,
      continuesSolo: false,
    };
    expect(parse(agency)).toBe(true);
    expect(parse({ ...agency, liveWorkCount: -1 })).toBe(false);
    expect(parse({ ...agency, liveWorkCount: 1.5 })).toBe(false);
    expect(parse({ ...agency, loginRetired: 'yes' })).toBe(false);
  });
});

describe('publishBodySchema — BAL-691 party ownership transferred', () => {
  const payload = {
    correlationId: '550e8400-e29b-41d4-a716-446655440000',
    partyType: 'company',
    partyId: '550e8400-e29b-41d4-a716-446655440001',
    partyName: 'Northwind Industrial',
    userId: '550e8400-e29b-41d4-a716-446655440002',
    previousOwnerUserId: '550e8400-e29b-41d4-a716-446655440003',
    newOwnerName: 'Sam Lee',
    previousOwnerName: 'Dana Okoro',
    newOwnerWasAdmin: true,
  };
  const parse = (p: Record<string, unknown>): boolean =>
    publishBodySchema.safeParse({ event: 'party.ownership_transferred', payload: p }).success;

  it('accepts a valid company and agency payload', () => {
    expect(parse(payload)).toBe(true);
    expect(parse({ ...payload, partyType: 'agency', newOwnerWasAdmin: false })).toBe(true);
  });

  it('rejects an extra key, a non-uuid id, an unknown party type, an empty name and a missing flag', () => {
    expect(parse({ ...payload, actorUserId: payload.userId })).toBe(false);
    expect(parse({ ...payload, previousOwnerUserId: 'dana' })).toBe(false);
    expect(parse({ ...payload, partyType: 'team' })).toBe(false);
    expect(parse({ ...payload, newOwnerName: '' })).toBe(false);
    expect(parse({ ...payload, previousOwnerName: 'x'.repeat(201) })).toBe(false);
    expect(parse({ ...payload, newOwnerWasAdmin: undefined })).toBe(false);
    expect(parse({ ...payload, newOwnerWasAdmin: 'yes' })).toBe(false);
  });
});

describe('publishBodySchema — BAL-703 party owner assigned', () => {
  const payload = {
    correlationId: '550e8400-e29b-41d4-a716-446655440000',
    partyType: 'company',
    partyId: '550e8400-e29b-41d4-a716-446655440001',
    partyName: 'Northwind Industrial',
    userId: '550e8400-e29b-41d4-a716-446655440002',
    newOwnerName: 'Sam Lee',
    newOwnerWasAdmin: true,
  };
  const parse = (p: Record<string, unknown>): boolean =>
    publishBodySchema.safeParse({ event: 'party.owner_assigned', payload: p }).success;

  it('accepts a valid company payload', () => {
    expect(parse(payload)).toBe(true);
    expect(parse({ ...payload, newOwnerWasAdmin: false })).toBe(true);
  });

  it('rejects a previous-owner key, an agency party type, a bad id, an empty name and a missing flag', () => {
    expect(parse({ ...payload, previousOwnerUserId: payload.userId })).toBe(false);
    expect(parse({ ...payload, partyType: 'agency' })).toBe(false);
    expect(parse({ ...payload, userId: 'sam' })).toBe(false);
    expect(parse({ ...payload, newOwnerName: '' })).toBe(false);
    expect(parse({ ...payload, newOwnerWasAdmin: undefined })).toBe(false);
  });
});

describe('publishBodySchema — BAL-692 party member restored', () => {
  const payload = {
    correlationId: '550e8400-e29b-41d4-a716-446655440000',
    partyType: 'agency',
    partyId: '550e8400-e29b-41d4-a716-446655440001',
    partyName: 'CloudPeak',
    userId: '550e8400-e29b-41d4-a716-446655440002',
    memberName: 'Sam Lee',
    approved: true,
  };
  const parse = (p: Record<string, unknown>): boolean =>
    publishBodySchema.safeParse({ event: 'party.member_restored', payload: p }).success;

  it('accepts a valid agency payload, approved or not', () => {
    expect(parse(payload)).toBe(true);
    expect(parse({ ...payload, approved: false })).toBe(true);
  });

  it('rejects a company party, an extra key, a non-uuid id and an empty or long name', () => {
    expect(parse({ ...payload, partyType: 'company' })).toBe(false);
    expect(parse({ ...payload, actorUserId: payload.userId })).toBe(false);
    expect(parse({ ...payload, userId: 'sam' })).toBe(false);
    expect(parse({ ...payload, memberName: '' })).toBe(false);
    expect(parse({ ...payload, partyName: 'x'.repeat(201) })).toBe(false);
    expect(parse({ ...payload, memberName: undefined })).toBe(false);
  });

  it('requires approved as a boolean', () => {
    expect(parse({ ...payload, approved: undefined })).toBe(false);
    expect(parse({ ...payload, approved: 'true' })).toBe(false);
  });
});

describe('publishBodySchema — BAL-692 expert profile reattached', () => {
  const payload = {
    correlationId: '550e8400-e29b-41d4-a716-446655440000',
    userId: '550e8400-e29b-41d4-a716-446655440002',
    expertProfileId: '550e8400-e29b-41d4-a716-446655440006',
  };
  const parse = (p: Record<string, unknown>): boolean =>
    publishBodySchema.safeParse({ event: 'expert.profile_reattached', payload: p }).success;

  it('accepts a valid payload', () => {
    expect(parse(payload)).toBe(true);
  });

  it('rejects an extra key, a non-uuid id and a missing field', () => {
    expect(parse({ ...payload, email: 'sam@example.com' })).toBe(false);
    expect(parse({ ...payload, expertProfileId: 'profile' })).toBe(false);
    expect(parse({ ...payload, correlationId: undefined })).toBe(false);
  });
});

describe('publishBodySchema — BAL-685 party member left', () => {
  const payload = {
    correlationId: '550e8400-e29b-41d4-a716-446655440000',
    partyType: 'agency',
    partyId: '550e8400-e29b-41d4-a716-446655440001',
    partyName: 'CloudPeak',
    userId: '550e8400-e29b-41d4-a716-446655440002',
    leaverName: 'Sam Lee',
    liveWorkCount: 2,
  };
  const parse = (p: Record<string, unknown>): boolean =>
    publishBodySchema.safeParse({ event: 'party.member_left', payload: p }).success;

  it('accepts a valid agency payload', () => {
    expect(parse(payload)).toBe(true);
    expect(parse({ ...payload, liveWorkCount: 0 })).toBe(true);
  });

  it('rejects a company party, a missing count, an extra key and an empty name', () => {
    expect(parse({ ...payload, partyType: 'company' })).toBe(false);
    expect(parse({ ...payload, liveWorkCount: undefined })).toBe(false);
    expect(parse({ ...payload, actorUserId: payload.userId })).toBe(false);
    expect(parse({ ...payload, leaverName: '' })).toBe(false);
  });
});

describe('publishBodySchema — engagement.expert_reassigned', () => {
  const payload = {
    correlationId: '550e8400-e29b-41d4-a716-446655440000',
    engagementId: '550e8400-e29b-41d4-a716-446655440001',
    engagementType: 'case',
    title: 'Sales Cloud rollout',
    agencyName: 'CloudPeak',
    clientCompanyName: 'Northwind Industrial',
    expertProfileId: '550e8400-e29b-41d4-a716-446655440002',
    expertName: 'Priya Nair',
    recipientUserIds: ['550e8400-e29b-41d4-a716-446655440003'],
    assignedToSelf: false,
    hoursToNextConsultation: 1.5,
    actorUserId: '550e8400-e29b-41d4-a716-446655440004',
  };
  const parse = (p: Record<string, unknown>): boolean =>
    publishBodySchema.safeParse({ event: 'engagement.expert_reassigned', payload: p }).success;

  it('accepts a valid payload, an empty recipient list and no hours', () => {
    expect(parse(payload)).toBe(true);
    expect(parse({ ...payload, recipientUserIds: [] })).toBe(true);
    expect(parse({ ...payload, hoursToNextConsultation: undefined })).toBe(true);
  });

  it('accepts a positive integer client rate and rejects zero, a fraction or a string', () => {
    expect(parse({ ...payload, clientRatePerMinuteMinor: 1250 })).toBe(true);
    expect(parse({ ...payload, clientRatePerMinuteMinor: 0 })).toBe(false);
    expect(parse({ ...payload, clientRatePerMinuteMinor: 12.5 })).toBe(false);
    expect(parse({ ...payload, clientRatePerMinuteMinor: '1250' })).toBe(false);
  });

  it('bounds the recipient list at 100', () => {
    const ids = (n: number): string[] =>
      Array.from({ length: n }, (_, i) => `550e8400-e29b-41d4-a716-${String(i).padStart(12, '0')}`);
    expect(parse({ ...payload, recipientUserIds: ids(100) })).toBe(true);
    expect(parse({ ...payload, recipientUserIds: ids(101) })).toBe(false);
  });

  it('rejects a bad type, a non-UUID recipient, a missing flag and an extra key', () => {
    expect(parse({ ...payload, engagementType: 'proposal' })).toBe(false);
    expect(parse({ ...payload, recipientUserIds: ['nope'] })).toBe(false);
    expect(parse({ ...payload, assignedToSelf: undefined })).toBe(false);
    expect(parse({ ...payload, extra: true })).toBe(false);
  });
});

describe('publishBodySchema — proposal.expert_reassigned', () => {
  const payload = {
    correlationId: '550e8400-e29b-41d4-a716-446655440000',
    projectRequestId: '550e8400-e29b-41d4-a716-446655440001',
    relationshipId: '550e8400-e29b-41d4-a716-446655440005',
    title: 'Sales Cloud rollout',
    agencyName: 'CloudPeak',
    companyId: '550e8400-e29b-41d4-a716-446655440007',
    clientCompanyName: 'Northwind Industrial',
    expertProfileId: '550e8400-e29b-41d4-a716-446655440002',
    expertName: 'Priya Nair',
    formerExpertName: 'Sam Okafor',
    proposalStatus: 'submitted',
    cancelledCallStartsIso: ['2030-01-01T09:00:00.000Z'],
    shareLinksRevoked: true,
    revokedStaffLinks: [{ recipientEmail: 'dana@northwind.example', recipientFirstName: 'Dana' }],
    baloOwnerUserId: '550e8400-e29b-41d4-a716-446655440006',
    recipientUserIds: ['550e8400-e29b-41d4-a716-446655440003'],
    assignedToSelf: false,
    actorUserId: '550e8400-e29b-41d4-a716-446655440004',
  };
  const parse = (p: Record<string, unknown>): boolean =>
    publishBodySchema.safeParse({ event: 'proposal.expert_reassigned', payload: p }).success;

  it('accepts a valid payload, an empty recipient list and no cancelled calls', () => {
    expect(parse(payload)).toBe(true);
    expect(parse({ ...payload, recipientUserIds: [] })).toBe(true);
    expect(parse({ ...payload, cancelledCallStartsIso: [] })).toBe(true);
  });

  it('requires the client company id, as a uuid', () => {
    expect(parse({ ...payload, companyId: undefined })).toBe(false);
    expect(parse({ ...payload, companyId: 'company-1' })).toBe(false);
  });

  it.each(['draft', 'submitted', 'changes_requested'])('accepts the %s status', (status) => {
    expect(parse({ ...payload, proposalStatus: status })).toBe(true);
  });

  it('rejects an unknown status', () => {
    expect(parse({ ...payload, proposalStatus: 'accepted' })).toBe(false);
  });

  it('accepts no owner and no staff links, and bounds the staff links at 5', () => {
    const link = { recipientEmail: 'dana@northwind.example', recipientFirstName: null };
    expect(parse({ ...payload, baloOwnerUserId: null, revokedStaffLinks: [] })).toBe(true);
    expect(parse({ ...payload, revokedStaffLinks: Array.from({ length: 5 }, () => link) })).toBe(
      true
    );
    expect(parse({ ...payload, revokedStaffLinks: Array.from({ length: 6 }, () => link) })).toBe(
      false
    );
  });

  it('rejects a malformed staff link or owner id', () => {
    expect(
      parse({
        ...payload,
        revokedStaffLinks: [{ recipientEmail: 'nope', recipientFirstName: null }],
      })
    ).toBe(false);
    expect(parse({ ...payload, baloOwnerUserId: 'nope' })).toBe(false);
  });

  it('bounds the recipient list at 100 and the cancelled calls at 25', () => {
    const ids = (n: number): string[] =>
      Array.from({ length: n }, (_, i) => `550e8400-e29b-41d4-a716-${String(i).padStart(12, '0')}`);
    const starts = (n: number): string[] =>
      Array.from({ length: n }, () => '2030-01-01T09:00:00.000Z');
    expect(parse({ ...payload, recipientUserIds: ids(100) })).toBe(true);
    expect(parse({ ...payload, recipientUserIds: ids(101) })).toBe(false);
    expect(parse({ ...payload, cancelledCallStartsIso: starts(25) })).toBe(true);
    expect(parse({ ...payload, cancelledCallStartsIso: starts(26) })).toBe(false);
  });

  it('rejects a non-ISO call start, a non-UUID id, a missing flag and an extra key', () => {
    expect(parse({ ...payload, cancelledCallStartsIso: ['tomorrow'] })).toBe(false);
    expect(parse({ ...payload, relationshipId: 'nope' })).toBe(false);
    expect(parse({ ...payload, recipientUserIds: ['nope'] })).toBe(false);
    expect(parse({ ...payload, shareLinksRevoked: undefined })).toBe(false);
    expect(parse({ ...payload, assignedToSelf: undefined })).toBe(false);
    expect(parse({ ...payload, extra: true })).toBe(false);
  });

  it('rejects a missing former expert name', () => {
    expect(parse({ ...payload, formerExpertName: undefined })).toBe(false);
  });
});

describe('publishBodySchema — BAL-689 party invites', () => {
  const invited = {
    correlationId: '550e8400-e29b-41d4-a716-446655440000',
    inviteId: '550e8400-e29b-41d4-a716-446655440005',
    partyType: 'company',
    partyId: '550e8400-e29b-41d4-a716-446655440001',
    partyName: 'Northwind Industrial',
    recipientEmail: 'avery@northwind.com',
    inviterName: 'Dana Okoro',
    expiresAt: '2030-01-01T00:00:00.000Z',
  };
  const accepted = {
    correlationId: '550e8400-e29b-41d4-a716-446655440000',
    partyType: 'company',
    partyId: '550e8400-e29b-41d4-a716-446655440001',
    partyName: 'Northwind Industrial',
    userId: '550e8400-e29b-41d4-a716-446655440002',
    inviterName: 'Dana Okoro',
  };
  const parseInvited = (p: Record<string, unknown>): boolean =>
    publishBodySchema.safeParse({ event: 'party.member_invited', payload: p }).success;
  const parseAccepted = (p: Record<string, unknown>): boolean =>
    publishBodySchema.safeParse({ event: 'party.invite_accepted', payload: p }).success;

  it.each([
    'john..smith@acme.com',
    'john.@acme.com',
    '.john@acme.com',
    'jo!e@acme.com',
    'a@b.co',
    'first.last+tag@sub.acme.com',
    "o'brien@acme.com",
    'a@b',
    'plainaddress',
    `${'a'.repeat(250)}@acme.com`,
  ])('member_invited recipientEmail agrees with the web invite check for %s', (email) => {
    expect(parseInvited({ ...invited, recipientEmail: email })).toBe(isInviteEmailAddress(email));
  });

  it('member_invited accepts both party types, with or without userId', () => {
    expect(parseInvited(invited)).toBe(true);
    expect(parseInvited({ ...invited, partyType: 'agency' })).toBe(true);
    expect(parseInvited({ ...invited, userId: '550e8400-e29b-41d4-a716-446655440002' })).toBe(true);
  });

  it('member_invited rejects an extra key, a non-uuid, a bad email and a bad expiry', () => {
    expect(parseInvited({ ...invited, role: 'admin' })).toBe(false);
    expect(parseInvited({ ...invited, inviteId: 'invite-1' })).toBe(false);
    expect(parseInvited({ ...invited, correlationId: 'audit' })).toBe(false);
    expect(parseInvited({ ...invited, userId: 'user' })).toBe(false);
    expect(parseInvited({ ...invited, recipientEmail: 'not-an-email' })).toBe(false);
    expect(parseInvited({ ...invited, expiresAt: 'next week' })).toBe(false);
    expect(parseInvited({ ...invited, partyName: '' })).toBe(false);
    expect(parseInvited({ ...invited, inviterName: undefined })).toBe(false);
  });

  it('invite_accepted accepts a company payload', () => {
    expect(parseAccepted(accepted)).toBe(true);
  });

  it('invite_accepted rejects an agency, an extra key, a non-uuid and a missing joiner', () => {
    expect(parseAccepted({ ...accepted, partyType: 'agency' })).toBe(false);
    expect(parseAccepted({ ...accepted, recipientEmail: 'avery@northwind.com' })).toBe(false);
    expect(parseAccepted({ ...accepted, userId: 'joiner' })).toBe(false);
    expect(parseAccepted({ ...accepted, userId: undefined })).toBe(false);
  });
});

describe('publishBodySchema — BAL-594 party domain events', () => {
  const payload = {
    correlationId: '550e8400-e29b-41d4-a716-446655440000',
    partyType: 'company',
    partyId: '550e8400-e29b-41d4-a716-446655440001',
    partyName: 'Northwind Industrial',
    domain: 'northwind.co.nz',
  };

  it.each(['party.domain_added', 'party.domain_removed'] as const)(
    '%s accepts a valid payload and rejects an extra key',
    (event) => {
      expect(publishBodySchema.safeParse({ event, payload }).success).toBe(true);
      expect(
        publishBodySchema.safeParse({
          event,
          payload: { ...payload, userId: '550e8400-e29b-41d4-a716-446655440002' },
        }).success
      ).toBe(false);
    }
  );

  it('rejects a non-uuid correlationId and an unknown party type', () => {
    expect(
      publishBodySchema.safeParse({
        event: 'party.domain_added',
        payload: { ...payload, correlationId: 'northwind.co.nz' },
      }).success
    ).toBe(false);
    expect(
      publishBodySchema.safeParse({
        event: 'party.domain_added',
        payload: { ...payload, partyType: 'expert' },
      }).success
    ).toBe(false);
  });
});

describe('publishBodySchema', () => {
  describe('user.welcome', () => {
    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'user.welcome',
        payload: {
          correlationId: '550e8400-e29b-41d4-a716-446655440000',
          userId: '550e8400-e29b-41d4-a716-446655440000',
          role: 'client',
        },
      });
      expect(result.success).toBe(true);
    });

    it('accepts expert role', () => {
      const result = publishBodySchema.safeParse({
        event: 'user.welcome',
        payload: {
          correlationId: '550e8400-e29b-41d4-a716-446655440000',
          userId: '550e8400-e29b-41d4-a716-446655440000',
          role: 'expert',
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects missing role', () => {
      const result = publishBodySchema.safeParse({
        event: 'user.welcome',
        payload: {
          correlationId: '550e8400-e29b-41d4-a716-446655440000',
          userId: '550e8400-e29b-41d4-a716-446655440000',
        },
      });
      expect(result.success).toBe(false);
    });

    it('rejects invalid role value', () => {
      const result = publishBodySchema.safeParse({
        event: 'user.welcome',
        payload: {
          correlationId: '550e8400-e29b-41d4-a716-446655440000',
          userId: '550e8400-e29b-41d4-a716-446655440000',
          role: 'admin',
        },
      });
      expect(result.success).toBe(false);
    });

    it('rejects non-UUID correlationId', () => {
      const result = publishBodySchema.safeParse({
        event: 'user.welcome',
        payload: {
          correlationId: 'not-a-uuid',
          userId: '550e8400-e29b-41d4-a716-446655440000',
          role: 'client',
        },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('expert.application_submitted', () => {
    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.application_submitted',
        payload: {
          correlationId: '550e8400-e29b-41d4-a716-446655440000',
          userId: '550e8400-e29b-41d4-a716-446655440001',
          applicationId: '550e8400-e29b-41d4-a716-446655440000',
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects missing applicationId', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.application_submitted',
        payload: {
          correlationId: '550e8400-e29b-41d4-a716-446655440000',
          userId: '550e8400-e29b-41d4-a716-446655440001',
        },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('expert.approved', () => {
    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.approved',
        payload: {
          correlationId: '550e8400-e29b-41d4-a716-446655440000',
          userId: '550e8400-e29b-41d4-a716-446655440001',
          expertProfileId: '550e8400-e29b-41d4-a716-446655440000',
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects missing expertProfileId', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.approved',
        payload: {
          correlationId: '550e8400-e29b-41d4-a716-446655440000',
          userId: '550e8400-e29b-41d4-a716-446655440001',
        },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('expert.application_declined (BAL-549)', () => {
    it('accepts a compound, colon-free correlationId (D5)', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.application_declined',
        payload: {
          correlationId:
            'expert-application-declined.550e8400-e29b-41d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001',
          userId: '550e8400-e29b-41d4-a716-446655440002',
          expertProfileId: '550e8400-e29b-41d4-a716-446655440000',
          reason: 'not_a_fit',
          reapplyAvailableDate: '9 Dec 2026',
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects an invented reason', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.application_declined',
        payload: {
          correlationId: 'expert-application-declined.a.b',
          userId: '550e8400-e29b-41d4-a716-446655440002',
          expertProfileId: '550e8400-e29b-41d4-a716-446655440000',
          reason: 'not-a-real-reason',
          reapplyAvailableDate: '9 Dec 2026',
        },
      });
      expect(result.success).toBe(false);
    });

    it('rejects a bare-uuid correlationId with no expertProfileId', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.application_declined',
        payload: {
          correlationId: 'expert-application-declined.a.b',
          userId: '550e8400-e29b-41d4-a716-446655440002',
          reason: 'not_a_fit',
          reapplyAvailableDate: '9 Dec 2026',
        },
      });
      expect(result.success).toBe(false);
    });

    // `reapplyAvailableDate` is optional: a retained BullMQ job from before this field existed
    // carries no value, and the template renders the undated variant for a missing one.
    it('accepts a missing reapplyAvailableDate', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.application_declined',
        payload: {
          correlationId:
            'expert-application-declined.550e8400-e29b-41d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001',
          userId: '550e8400-e29b-41d4-a716-446655440002',
          expertProfileId: '550e8400-e29b-41d4-a716-446655440000',
          reason: 'not_a_fit',
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects an empty-string reapplyAvailableDate', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.application_declined',
        payload: {
          correlationId:
            'expert-application-declined.550e8400-e29b-41d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001',
          userId: '550e8400-e29b-41d4-a716-446655440002',
          expertProfileId: '550e8400-e29b-41d4-a716-446655440000',
          reason: 'not_a_fit',
          reapplyAvailableDate: '',
        },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('expert.application_edited (BAL-593)', () => {
    it('accepts a compound, colon-free correlationId', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.application_edited',
        payload: {
          correlationId:
            'expert-application-edited.550e8400-e29b-41d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001',
          userId: '550e8400-e29b-41d4-a716-446655440002',
          expertProfileId: '550e8400-e29b-41d4-a716-446655440000',
          sections: ['ratings'],
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects an empty sections array', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.application_edited',
        payload: {
          correlationId: 'expert-application-edited.a.b',
          userId: '550e8400-e29b-41d4-a716-446655440002',
          expertProfileId: '550e8400-e29b-41d4-a716-446655440000',
          sections: [],
        },
      });
      expect(result.success).toBe(false);
    });

    it('rejects an unknown section', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.application_edited',
        payload: {
          correlationId: 'expert-application-edited.a.b',
          userId: '550e8400-e29b-41d4-a716-446655440002',
          expertProfileId: '550e8400-e29b-41d4-a716-446655440000',
          sections: ['not-a-real-section'],
        },
      });
      expect(result.success).toBe(false);
    });

    it('rejects a non-uuid userId', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.application_edited',
        payload: {
          correlationId: 'expert-application-edited.a.b',
          userId: 'not-a-uuid',
          expertProfileId: '550e8400-e29b-41d4-a716-446655440000',
          sections: ['ratings'],
        },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('expert.referral_invited', () => {
    const validPayload = {
      correlationId: '550e8400-e29b-41d4-a716-446655440090',
      recipientEmail: 'colleague@example.com',
      inviterName: 'Ada Lovelace',
    };

    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.referral_invited',
        payload: validPayload,
      });
      expect(result.success).toBe(true);
    });

    it('rejects a missing recipientEmail', () => {
      const { recipientEmail: _recipientEmail, ...rest } = validPayload;
      const result = publishBodySchema.safeParse({
        event: 'expert.referral_invited',
        payload: rest,
      });
      expect(result.success).toBe(false);
    });

    it('rejects an invalid recipientEmail', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.referral_invited',
        payload: { ...validPayload, recipientEmail: 'not-an-email' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects a recipientEmail over 254 chars', () => {
      const longEmail = `${'a'.repeat(250)}@example.com`;
      const result = publishBodySchema.safeParse({
        event: 'expert.referral_invited',
        payload: { ...validPayload, recipientEmail: longEmail },
      });
      expect(result.success).toBe(false);
    });

    it('rejects a non-UUID correlationId', () => {
      const result = publishBodySchema.safeParse({
        event: 'expert.referral_invited',
        payload: { ...validPayload, correlationId: 'not-a-uuid' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects an empty inviterName and one over 120 chars', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'expert.referral_invited',
          payload: { ...validPayload, inviterName: '' },
        }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'expert.referral_invited',
          payload: { ...validPayload, inviterName: 'a'.repeat(121) },
        }).success
      ).toBe(false);
    });
  });

  describe('project.proposal_requested', () => {
    const validPayload = {
      correlationId: '550e8400-e29b-41d4-a716-446655440002',
      projectRequestId: '550e8400-e29b-41d4-a716-446655440001',
      relationshipId: '550e8400-e29b-41d4-a716-446655440002',
      expertProfileId: '550e8400-e29b-41d4-a716-446655440003',
      title: 'CPQ implementation',
      initiatedBy: 'client' as const,
    };

    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_requested',
        payload: validPayload,
      });
      expect(result.success).toBe(true);
    });

    it('accepts the admin-on-behalf variant with initiatedBy:admin + recipientId (BAL-315)', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_requested',
        payload: {
          ...validPayload,
          initiatedBy: 'admin',
          recipientId: '550e8400-e29b-41d4-a716-446655440004',
        },
      });
      expect(result.success).toBe(true);
    });

    it('accepts and keeps invitedToPropose:true (BAL-720)', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_requested',
        payload: { ...validPayload, initiatedBy: 'admin', invitedToPropose: true },
      });
      expect(result.success && result.data.payload).toMatchObject({ invitedToPropose: true });
    });

    it('rejects invitedToPropose:false (the flag is true-or-absent)', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_requested',
        payload: { ...validPayload, initiatedBy: 'admin', invitedToPropose: false },
      });
      expect(result.success).toBe(false);
    });

    it('rejects a missing initiatedBy (BAL-315 required discriminant)', () => {
      const { initiatedBy: _initiatedBy, ...rest } = validPayload;
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_requested',
        payload: rest,
      });
      expect(result.success).toBe(false);
    });

    it('rejects an invalid initiatedBy value', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_requested',
        payload: { ...validPayload, initiatedBy: 'expert' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects a non-UUID recipientId', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_requested',
        payload: { ...validPayload, initiatedBy: 'admin', recipientId: 'not-a-uuid' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects a missing relationshipId', () => {
      const { relationshipId: _relationshipId, ...rest } = validPayload;
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_requested',
        payload: rest,
      });
      expect(result.success).toBe(false);
    });

    it('rejects an empty title and a title over 200 chars', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'project.proposal_requested',
          payload: { ...validPayload, title: '' },
        }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'project.proposal_requested',
          payload: { ...validPayload, title: 'a'.repeat(201) },
        }).success
      ).toBe(false);
    });
  });

  describe('project.proposal_submitted', () => {
    const validPayload = {
      correlationId: '550e8400-e29b-41d4-a716-446655440010',
      projectRequestId: '550e8400-e29b-41d4-a716-446655440011',
      relationshipId: '550e8400-e29b-41d4-a716-446655440012',
      recipientId: '550e8400-e29b-41d4-a716-446655440013',
      expertName: 'Ada Lovelace',
      title: 'CPQ implementation',
      companyId: '550e8400-e29b-41d4-a716-446655440014',
      baloOwnerUserId: '550e8400-e29b-41d4-a716-446655440015' as string | null,
      clientCompanyName: 'Northwind',
      submitterLabel: 'Ada @ CloudPeak',
    };

    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_submitted',
        payload: validPayload,
      });
      expect(result.success).toBe(true);
    });

    it('accepts a missing recipientId (nobody has joined the company)', () => {
      const { recipientId: _recipientId, ...rest } = validPayload;
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_submitted',
        payload: rest,
      });
      expect(result.success).toBe(true);
    });

    it('accepts a null baloOwnerUserId', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_submitted',
        payload: { ...validPayload, baloOwnerUserId: null },
      });
      expect(result.success).toBe(true);
    });

    it.each(['companyId', 'baloOwnerUserId', 'clientCompanyName', 'submitterLabel'] as const)(
      'accepts a missing %s (payload from a web build that predates BAL-720)',
      (key) => {
        const { [key]: _omitted, ...rest } = validPayload;
        const result = publishBodySchema.safeParse({
          event: 'project.proposal_submitted',
          payload: rest,
        });
        expect(result.success).toBe(true);
      }
    );

    it('accepts the pre-BAL-720 payload shape with none of the four fields', () => {
      const {
        companyId: _companyId,
        baloOwnerUserId: _baloOwnerUserId,
        clientCompanyName: _clientCompanyName,
        submitterLabel: _submitterLabel,
        ...legacy
      } = validPayload;
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_submitted',
        payload: legacy,
      });
      expect(result.success).toBe(true);
    });

    it('rejects a malformed companyId when present', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_submitted',
        payload: { ...validPayload, companyId: 'not-a-uuid' },
      });
      expect(result.success).toBe(false);
    });

    it('keeps the BAL-720 fields instead of stripping them', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_submitted',
        payload: validPayload,
      });
      expect(result.success && result.data.payload).toMatchObject({
        companyId: validPayload.companyId,
        baloOwnerUserId: validPayload.baloOwnerUserId,
        clientCompanyName: 'Northwind',
        submitterLabel: 'Ada @ CloudPeak',
      });
    });

    it('rejects an empty expertName and a title over 200 chars', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'project.proposal_submitted',
          payload: { ...validPayload, expertName: '' },
        }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'project.proposal_submitted',
          payload: { ...validPayload, title: 'a'.repeat(201) },
        }).success
      ).toBe(false);
    });

    it('rejects a non-UUID correlationId', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_submitted',
        payload: { ...validPayload, correlationId: 'not-a-uuid' },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('project.kickoff_approved', () => {
    const validPayload = {
      correlationId: '550e8400-e29b-41d4-a716-446655440040',
      projectRequestId: '550e8400-e29b-41d4-a716-446655440041',
      relationshipId: '550e8400-e29b-41d4-a716-446655440042',
      expertProfileId: '550e8400-e29b-41d4-a716-446655440043',
      recipientId: '550e8400-e29b-41d4-a716-446655440044',
      title: 'CPQ implementation',
      expertName: 'Priya Nair',
      clientName: 'Dana Whitfield',
      clientCompanyName: 'Acme Corp',
    };

    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.kickoff_approved',
        payload: validPayload,
      });
      expect(result.success).toBe(true);
    });

    it('rejects a missing recipientId', () => {
      const { recipientId: _recipientId, ...rest } = validPayload;
      const result = publishBodySchema.safeParse({
        event: 'project.kickoff_approved',
        payload: rest,
      });
      expect(result.success).toBe(false);
    });

    it('accepts an engagementId, and rejects a non-UUID one', () => {
      const parse = (engagementId: string): boolean =>
        publishBodySchema.safeParse({
          event: 'project.kickoff_approved',
          payload: { ...validPayload, engagementId },
        }).success;
      expect(parse('550e8400-e29b-41d4-a716-446655440045')).toBe(true);
      expect(parse('not-a-uuid')).toBe(false);
    });

    it('rejects a non-UUID expertProfileId', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.kickoff_approved',
        payload: { ...validPayload, expertProfileId: 'not-a-uuid' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects an empty clientName and a title over 200 chars', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'project.kickoff_approved',
          payload: { ...validPayload, clientName: '' },
        }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'project.kickoff_approved',
          payload: { ...validPayload, title: 'a'.repeat(201) },
        }).success
      ).toBe(false);
    });
  });

  describe('project.changes_requested', () => {
    const validPayload = {
      correlationId: '550e8400-e29b-41d4-a716-446655440020',
      projectRequestId: '550e8400-e29b-41d4-a716-446655440021',
      relationshipId: '550e8400-e29b-41d4-a716-446655440022',
      expertProfileId: '550e8400-e29b-41d4-a716-446655440023',
      clientName: 'Grace Hopper',
      projectTitle: 'CPQ implementation',
      section: 'pricing',
      note: 'Please reduce the deposit to 30%.',
    };

    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.changes_requested',
        payload: validPayload,
      });
      expect(result.success).toBe(true);
    });

    it.each(['client', 'balo'] as const)('accepts requestedBy %s and keeps it', (requestedBy) => {
      const result = publishBodySchema.safeParse({
        event: 'project.changes_requested',
        payload: { ...validPayload, requestedBy },
      });
      expect(result.success && result.data.payload).toMatchObject({ requestedBy });
    });

    it('rejects an unknown requestedBy', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.changes_requested',
        payload: { ...validPayload, requestedBy: 'expert' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects an invalid section', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.changes_requested',
        payload: { ...validPayload, section: 'overview' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects an empty note', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.changes_requested',
        payload: { ...validPayload, note: '' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects a non-UUID correlationId', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.changes_requested',
        payload: { ...validPayload, correlationId: 'not-a-uuid' },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('project.proposal_resubmitted', () => {
    const validPayload = {
      correlationId: '550e8400-e29b-41d4-a716-446655440030--v2',
      projectRequestId: '550e8400-e29b-41d4-a716-446655440031',
      relationshipId: '550e8400-e29b-41d4-a716-446655440032',
      recipientId: '550e8400-e29b-41d4-a716-446655440033',
      expertName: 'Ada Lovelace',
      projectTitle: 'CPQ implementation',
      version: 2,
      priceCents: 120000,
      currency: 'aud',
      companyId: '550e8400-e29b-41d4-a716-446655440034',
      baloOwnerUserId: '550e8400-e29b-41d4-a716-446655440035' as string | null,
      clientCompanyName: 'Northwind',
      submitterLabel: 'Ada @ CloudPeak',
    };

    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_resubmitted',
        payload: validPayload,
      });
      expect(result.success).toBe(true);
    });

    it('accepts a "<uuid>--v2" suffixed correlationId (z.string, not z.uuid)', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_resubmitted',
        payload: {
          ...validPayload,
          correlationId: '550e8400-e29b-41d4-a716-446655440099--v3',
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects a non-positive version', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_resubmitted',
        payload: { ...validPayload, version: 0 },
      });
      expect(result.success).toBe(false);
    });

    it('accepts a missing recipientId (nobody has joined the company)', () => {
      const { recipientId: _recipientId, ...rest } = validPayload;
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_resubmitted',
        payload: rest,
      });
      expect(result.success).toBe(true);
    });

    it('accepts a null baloOwnerUserId and keeps the BAL-720 fields', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_resubmitted',
        payload: { ...validPayload, baloOwnerUserId: null },
      });
      expect(result.success && result.data.payload).toMatchObject({
        companyId: validPayload.companyId,
        baloOwnerUserId: null,
        clientCompanyName: 'Northwind',
        submitterLabel: 'Ada @ CloudPeak',
      });
    });

    it.each(['companyId', 'baloOwnerUserId', 'clientCompanyName', 'submitterLabel'] as const)(
      'accepts a missing %s (payload from a web build that predates BAL-720)',
      (key) => {
        const { [key]: _omitted, ...rest } = validPayload;
        const result = publishBodySchema.safeParse({
          event: 'project.proposal_resubmitted',
          payload: rest,
        });
        expect(result.success).toBe(true);
      }
    );

    it('accepts the pre-BAL-720 payload shape with none of the four fields', () => {
      const {
        companyId: _companyId,
        baloOwnerUserId: _baloOwnerUserId,
        clientCompanyName: _clientCompanyName,
        submitterLabel: _submitterLabel,
        ...legacy
      } = validPayload;
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_resubmitted',
        payload: legacy,
      });
      expect(result.success).toBe(true);
    });

    it('rejects a malformed companyId when present', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.proposal_resubmitted',
        payload: { ...validPayload, companyId: 'not-a-uuid' },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('project.exploratory_requested', () => {
    const validPayload = {
      correlationId: '550e8400-e29b-41d4-a716-446655440050',
      recipientId: '550e8400-e29b-41d4-a716-446655440051',
      projectRequestId: '550e8400-e29b-41d4-a716-446655440050',
      title: 'CPQ implementation',
    };

    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.exploratory_requested',
        payload: validPayload,
      });
      expect(result.success).toBe(true);
    });

    it('rejects a missing recipientId', () => {
      const { recipientId: _recipientId, ...rest } = validPayload;
      const result = publishBodySchema.safeParse({
        event: 'project.exploratory_requested',
        payload: rest,
      });
      expect(result.success).toBe(false);
    });

    it('rejects a non-UUID recipientId', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.exploratory_requested',
        payload: { ...validPayload, recipientId: 'not-a-uuid' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects an empty title and a title over 200 chars', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'project.exploratory_requested',
          payload: { ...validPayload, title: '' },
        }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'project.exploratory_requested',
          payload: { ...validPayload, title: 'a'.repeat(201) },
        }).success
      ).toBe(false);
    });
  });

  describe('project.expert_invited', () => {
    const validPayload = {
      correlationId: '550e8400-e29b-41d4-a716-446655440060',
      projectRequestId: '550e8400-e29b-41d4-a716-446655440061',
      expertProfileId: '550e8400-e29b-41d4-a716-446655440062',
      title: 'CPQ implementation',
    };

    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.expert_invited',
        payload: validPayload,
      });
      expect(result.success).toBe(true);
    });

    it('rejects a missing expertProfileId', () => {
      const { expertProfileId: _expertProfileId, ...rest } = validPayload;
      const result = publishBodySchema.safeParse({
        event: 'project.expert_invited',
        payload: rest,
      });
      expect(result.success).toBe(false);
    });

    it('rejects a non-UUID correlationId', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.expert_invited',
        payload: { ...validPayload, correlationId: 'not-a-uuid' },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('project.eoi_submitted', () => {
    const validPayload = {
      correlationId: '550e8400-e29b-41d4-a716-446655440070',
      recipientId: '550e8400-e29b-41d4-a716-446655440071',
      projectRequestId: '550e8400-e29b-41d4-a716-446655440072',
      title: 'CPQ implementation',
      expertName: 'Ada Lovelace',
    };

    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.eoi_submitted',
        payload: validPayload,
      });
      expect(result.success).toBe(true);
    });

    it('rejects a missing expertName', () => {
      const { expertName: _expertName, ...rest } = validPayload;
      const result = publishBodySchema.safeParse({
        event: 'project.eoi_submitted',
        payload: rest,
      });
      expect(result.success).toBe(false);
    });

    it('rejects an empty expertName and an expertName over 120 chars', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'project.eoi_submitted',
          payload: { ...validPayload, expertName: '' },
        }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'project.eoi_submitted',
          payload: { ...validPayload, expertName: 'a'.repeat(121) },
        }).success
      ).toBe(false);
    });

    it('rejects a non-UUID recipientId', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.eoi_submitted',
        payload: { ...validPayload, recipientId: 'not-a-uuid' },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('project.track_passed (BAL-604)', () => {
    const validPayload = {
      correlationId: '550e8400-e29b-41d4-a716-446655440090',
      projectRequestId: '550e8400-e29b-41d4-a716-446655440091',
      relationshipId: '550e8400-e29b-41d4-a716-446655440092',
      title: 'CPQ implementation',
      clientCompanyName: 'Acme Corp',
      expertName: 'Ada Lovelace',
      fromStatus: 'eoi_submitted',
      onDirectLeg: false,
      clientSawTrack: true,
      recipientId: '550e8400-e29b-41d4-a716-446655440093',
      baloOwnerUserId: '550e8400-e29b-41d4-a716-446655440094',
    };
    const parse = (payload: Record<string, unknown>) =>
      publishBodySchema.safeParse({ event: 'project.track_passed', payload });

    it('requires onDirectLeg as a boolean', () => {
      expect(parse({ ...validPayload, onDirectLeg: true }).success).toBe(true);
      const { onDirectLeg: _direct, ...rest } = validPayload;
      expect(parse(rest).success).toBe(false);
      expect(parse({ ...validPayload, onDirectLeg: 'true' }).success).toBe(false);
    });

    it('accepts a valid payload, with or without a Balo owner', () => {
      expect(parse(validPayload).success).toBe(true);
      expect(parse({ ...validPayload, baloOwnerUserId: null }).success).toBe(true);
    });

    it.each(['invited', 'eoi_submitted', 'proposal_requested'])('accepts fromStatus %s', (s) => {
      expect(parse({ ...validPayload, fromStatus: s }).success).toBe(true);
    });

    it.each(['proposal_submitted', 'accepted', 'declined'])('rejects fromStatus %s', (s) => {
      expect(parse({ ...validPayload, fromStatus: s }).success).toBe(false);
    });

    it('requires clientSawTrack as a boolean', () => {
      expect(parse({ ...validPayload, clientSawTrack: false }).success).toBe(true);
      const { clientSawTrack: _saw, ...rest } = validPayload;
      expect(parse(rest).success).toBe(false);
      expect(parse({ ...validPayload, clientSawTrack: 'true' }).success).toBe(false);
    });

    it('rejects an unknown key (strict payload)', () => {
      expect(
        parse({ ...validPayload, userId: '550e8400-e29b-41d4-a716-446655440095' }).success
      ).toBe(false);
    });

    it('rejects a missing baloOwnerUserId and a non-UUID recipientId', () => {
      const { baloOwnerUserId: _owner, ...rest } = validPayload;
      expect(parse(rest).success).toBe(false);
      expect(parse({ ...validPayload, recipientId: 'not-a-uuid' }).success).toBe(false);
    });
  });

  it('rejects calendar.auth_error — a server-only event with no publish arm by design', () => {
    // calendar.auth_error is published only from within the API (never via the
    // /notifications/publish route), so it is intentionally absent from the union.
    const result = publishBodySchema.safeParse({
      event: 'calendar.auth_error',
      payload: {
        correlationId: '550e8400-e29b-41d4-a716-446655440080',
        expertProfileId: '550e8400-e29b-41d4-a716-446655440081',
      },
    });
    expect(result.success).toBe(false);
  });

  describe('billing.details_confirmed (BAL-323)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440000',
      companyId: '550e8400-e29b-41d4-a716-446655440001',
      companyName: 'Acme Pty Ltd',
      projectRequestId: '550e8400-e29b-41d4-a716-446655440002',
    };

    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'billing.details_confirmed',
        payload: valid,
      });
      expect(result.success).toBe(true);
    });

    it('rejects a non-UUID companyId', () => {
      const result = publishBodySchema.safeParse({
        event: 'billing.details_confirmed',
        payload: { ...valid, companyId: 'not-a-uuid' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects an empty companyName', () => {
      const result = publishBodySchema.safeParse({
        event: 'billing.details_confirmed',
        payload: { ...valid, companyName: '' },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('engagement.milestone_estimate_exceeded (BAL-624)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440002:estimate_exceeded:480',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      milestoneId: '550e8400-e29b-41d4-a716-446655440002',
      recipientId: '550e8400-e29b-41d4-a716-446655440003',
      expertPartyLabel: 'CloudPeak Consulting',
      actorExpertLabel: 'Priya @ CloudPeak',
      projectTitle: 'CPQ implementation',
      milestoneTitle: 'Discovery',
      loggedHoursLabel: '8.5 hrs',
      estimatedHoursLabel: '8 hrs',
    };

    it('accepts a valid payload, with or without recipientId', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.milestone_estimate_exceeded',
          payload: valid,
        }).success
      ).toBe(true);
      const { recipientId: _r, ...rest } = valid;
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.milestone_estimate_exceeded',
          payload: rest,
        }).success
      ).toBe(true);
    });

    it('rejects a non-uuid milestoneId and a missing hours label', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.milestone_estimate_exceeded',
          payload: { ...valid, milestoneId: 'not-a-uuid' },
        }).success
      ).toBe(false);
      const { loggedHoursLabel: _l, ...rest } = valid;
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.milestone_estimate_exceeded',
          payload: rest,
        }).success
      ).toBe(false);
    });
  });

  describe('engagement.time_entry_changed (BAL-626)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440002:edited:1719705600000',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      timeEntryId: '550e8400-e29b-41d4-a716-446655440002',
      userId: '550e8400-e29b-41d4-a716-446655440003',
      actorUserId: '550e8400-e29b-41d4-a716-446655440004',
      change: 'edited',
      actorExpertLabel: 'Priya @ CloudPeak',
      projectTitle: 'CPQ implementation',
      workedOnLabel: '14 Oct',
      hoursLabel: '2.5 hrs',
    };
    const parse = (payload: unknown) =>
      publishBodySchema.safeParse({ event: 'engagement.time_entry_changed', payload }).success;

    it('accepts a valid payload for both changes', () => {
      expect(parse(valid)).toBe(true);
      expect(parse({ ...valid, change: 'removed' })).toBe(true);
    });

    it('rejects a bad change and a missing userId', () => {
      expect(parse({ ...valid, change: 'deleted' })).toBe(false);
      const { userId: _u, ...rest } = valid;
      expect(parse(rest)).toBe(false);
    });
  });

  describe('engagement.milestone_completed (BAL-332)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440002:1719705600000',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      milestoneId: '550e8400-e29b-41d4-a716-446655440002',
      recipientId: '550e8400-e29b-41d4-a716-446655440003',
      expertPartyLabel: 'CloudPeak Consulting',
      actorExpertLabel: 'Priya @ CloudPeak',
      projectTitle: 'CPQ implementation',
      milestoneTitle: 'Discovery',
      completedOn: '30 Jun 2026',
      completionNote: 'Shipped the deck.',
      completedCount: 2,
      totalCount: 3,
    };

    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'engagement.milestone_completed',
        payload: valid,
      });
      expect(result.success).toBe(true);
    });

    it('accepts the payload without the optional recipientId + completionNote', () => {
      const { recipientId: _r, completionNote: _n, ...rest } = valid;
      const result = publishBodySchema.safeParse({
        event: 'engagement.milestone_completed',
        payload: rest,
      });
      expect(result.success).toBe(true);
    });

    it('accepts a non-uuid (epoch-suffixed) correlationId but rejects one over 120 chars', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.milestone_completed',
          payload: { ...valid, correlationId: 'a'.repeat(121) },
        }).success
      ).toBe(false);
    });

    it('rejects a non-uuid milestoneId and a negative completedCount', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.milestone_completed',
          payload: { ...valid, milestoneId: 'not-a-uuid' },
        }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.milestone_completed',
          payload: { ...valid, completedCount: -1 },
        }).success
      ).toBe(false);
    });
  });

  describe('engagement.milestone_reverted (BAL-332)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440002:reverted:1719705600000',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      milestoneId: '550e8400-e29b-41d4-a716-446655440002',
      recipientId: '550e8400-e29b-41d4-a716-446655440003',
      actorExpertLabel: 'Priya @ CloudPeak',
      milestoneTitle: 'Discovery',
    };

    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'engagement.milestone_reverted',
        payload: valid,
      });
      expect(result.success).toBe(true);
    });

    it('accepts the payload without the optional recipientId', () => {
      const { recipientId: _r, ...rest } = valid;
      const result = publishBodySchema.safeParse({
        event: 'engagement.milestone_reverted',
        payload: rest,
      });
      expect(result.success).toBe(true);
    });

    it('rejects a missing actorExpertLabel and a non-uuid engagementId', () => {
      const { actorExpertLabel: _a, ...rest } = valid;
      expect(
        publishBodySchema.safeParse({ event: 'engagement.milestone_reverted', payload: rest })
          .success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.milestone_reverted',
          payload: { ...valid, engagementId: 'not-a-uuid' },
        }).success
      ).toBe(false);
    });
  });

  describe('engagement.scope_changed (BAL-333)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440002:added',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      milestoneId: '550e8400-e29b-41d4-a716-446655440002',
      recipientId: '550e8400-e29b-41d4-a716-446655440003',
      actorExpertLabel: 'Priya @ CloudPeak',
      projectTitle: 'CPQ implementation',
      changeKind: 'added' as const,
      changeSummary: "added 'Data migration dry-run'",
    };

    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'engagement.scope_changed',
        payload: valid,
      });
      expect(result.success).toBe(true);
    });

    it('accepts changeDetail up to 320 chars and rejects longer or empty', () => {
      const parse = (changeDetail: string) =>
        publishBodySchema.safeParse({
          event: 'engagement.scope_changed',
          payload: { ...valid, changeDetail },
        }).success;
      expect(parse('Title: “A” → “B”')).toBe(true);
      expect(parse('x'.repeat(320))).toBe(true);
      expect(parse('x'.repeat(321))).toBe(false);
      expect(parse('')).toBe(false);
    });

    it('accepts the payload without the optional recipientId + milestoneId', () => {
      const { recipientId: _r, milestoneId: _m, ...rest } = valid;
      const result = publishBodySchema.safeParse({
        event: 'engagement.scope_changed',
        payload: rest,
      });
      expect(result.success).toBe(true);
    });

    it('accepts an edited (epoch-suffixed) correlationId but rejects one over 120 chars', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.scope_changed',
          payload: { ...valid, correlationId: `${valid.milestoneId}:edited:1719705600000` },
        }).success
      ).toBe(true);
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.scope_changed',
          payload: { ...valid, correlationId: 'a'.repeat(121) },
        }).success
      ).toBe(false);
    });

    it('rejects an invalid changeKind, an empty changeSummary, and a non-uuid engagementId', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.scope_changed',
          payload: { ...valid, changeKind: 'reordered' },
        }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.scope_changed',
          payload: { ...valid, changeSummary: '' },
        }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.scope_changed',
          payload: { ...valid, engagementId: 'not-a-uuid' },
        }).success
      ).toBe(false);
    });
  });

  describe('engagement.completion_requested (BAL-334)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440001:completion_requested:1719705600000',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      recipientId: '550e8400-e29b-41d4-a716-446655440003',
      clientCompanyName: 'Northwind Industrial',
      expertPartyLabel: 'CloudPeak Consulting',
      actorExpertLabel: 'Priya @ CloudPeak',
      projectTitle: 'CPQ implementation',
      milestonesTotal: 4,
      requestedDate: '4 Jul',
      autoDate: '11 Jul',
      reviewDays: 7,
    };

    it('accepts a valid payload', () => {
      expect(
        publishBodySchema.safeParse({ event: 'engagement.completion_requested', payload: valid })
          .success
      ).toBe(true);
    });

    it('accepts the payload without the optional recipientId (retainer / no-owner)', () => {
      const { recipientId: _r, ...rest } = valid;
      expect(
        publishBodySchema.safeParse({ event: 'engagement.completion_requested', payload: rest })
          .success
      ).toBe(true);
    });

    it('accepts a suffixed correlationId but rejects one over 120 chars', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.completion_requested',
          payload: { ...valid, correlationId: 'a'.repeat(121) },
        }).success
      ).toBe(false);
    });

    it('rejects a non-uuid engagementId and a negative milestonesTotal', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.completion_requested',
          payload: { ...valid, engagementId: 'not-a-uuid' },
        }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.completion_requested',
          payload: { ...valid, milestonesTotal: -1 },
        }).success
      ).toBe(false);
    });
  });

  describe('engagement.completion_requested resubmission fields', () => {
    const base = {
      correlationId: '550e8400-e29b-41d4-a716-446655440001:completion_requested:1719705600000',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      clientCompanyName: 'Northwind Industrial',
      expertPartyLabel: 'CloudPeak Consulting',
      actorExpertLabel: 'Priya @ CloudPeak',
      projectTitle: 'CPQ implementation',
      milestonesTotal: 4,
      requestedDate: '4 Jul',
      autoDate: '11 Jul',
      reviewDays: 7,
    };
    const parse = (payload: Record<string, unknown>) =>
      publishBodySchema.safeParse({ event: 'engagement.completion_requested', payload }).success;

    it('accepts the payload with and without isResubmission / priorChangeRounds', () => {
      expect(parse(base)).toBe(true);
      expect(parse({ ...base, isResubmission: true, priorChangeRounds: 2 })).toBe(true);
      expect(parse({ ...base, isResubmission: false, priorChangeRounds: 0 })).toBe(true);
    });

    it('rejects a non-boolean isResubmission and a negative priorChangeRounds', () => {
      expect(parse({ ...base, isResubmission: 'yes' })).toBe(false);
      expect(parse({ ...base, priorChangeRounds: -1 })).toBe(false);
    });
  });

  describe('engagement.changes_requested round fields', () => {
    const base = {
      correlationId: '550e8400-e29b-41d4-a716-446655440001:changes_requested:1719705600000',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      expertProfileId: '550e8400-e29b-41d4-a716-446655440004',
      actorClientLabel: 'Dana @ Northwind Industrial',
      projectTitle: 'CPQ implementation',
      note: 'The report export is missing the Q3 totals.',
      reviewDays: 7,
      reviewCycle: 1,
    };
    const parse = (payload: Record<string, unknown>) =>
      publishBodySchema.safeParse({ event: 'engagement.changes_requested', payload }).success;

    it('accepts the payload with and without roundNumber / taggedMilestoneTitles', () => {
      expect(parse(base)).toBe(true);
      expect(
        parse({ ...base, roundNumber: 2, taggedMilestoneTitles: ['Discovery', 'Build'] })
      ).toBe(true);
      expect(parse({ ...base, roundNumber: 1, taggedMilestoneTitles: [] })).toBe(true);
    });

    it('rejects a non-positive roundNumber and malformed title lists', () => {
      expect(parse({ ...base, roundNumber: 0 })).toBe(false);
      expect(parse({ ...base, taggedMilestoneTitles: [''] })).toBe(false);
      expect(parse({ ...base, taggedMilestoneTitles: ['x'.repeat(201)] })).toBe(false);
      expect(parse({ ...base, taggedMilestoneTitles: Array(101).fill('A') })).toBe(false);
    });
  });

  describe('engagement.completion_withdrawn (BAL-334)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440001:completion_withdrawn:1719705600000',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      recipientId: '550e8400-e29b-41d4-a716-446655440003',
      actorExpertLabel: 'Priya @ CloudPeak',
      projectTitle: 'CPQ implementation',
    };

    it('accepts a valid payload (and without the optional recipientId)', () => {
      expect(
        publishBodySchema.safeParse({ event: 'engagement.completion_withdrawn', payload: valid })
          .success
      ).toBe(true);
      const { recipientId: _r, ...rest } = valid;
      expect(
        publishBodySchema.safeParse({ event: 'engagement.completion_withdrawn', payload: rest })
          .success
      ).toBe(true);
    });

    it('rejects a missing actorExpertLabel and a non-uuid engagementId', () => {
      const { actorExpertLabel: _a, ...rest } = valid;
      expect(
        publishBodySchema.safeParse({ event: 'engagement.completion_withdrawn', payload: rest })
          .success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.completion_withdrawn',
          payload: { ...valid, engagementId: 'not-a-uuid' },
        }).success
      ).toBe(false);
    });
  });

  describe('engagement.cancelled (BAL-334)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440001:cancelled',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      recipientId: '550e8400-e29b-41d4-a716-446655440003',
      expertProfileId: '550e8400-e29b-41d4-a716-446655440004',
      projectTitle: 'CPQ implementation',
      cancelledOn: '9 Jul 2026',
      reason: 'Client changed direction.',
    };

    it('accepts a valid payload (and without the optional recipientId)', () => {
      expect(
        publishBodySchema.safeParse({ event: 'engagement.cancelled', payload: valid }).success
      ).toBe(true);
      const { recipientId: _r, ...rest } = valid;
      expect(
        publishBodySchema.safeParse({ event: 'engagement.cancelled', payload: rest }).success
      ).toBe(true);
    });

    it('rejects a missing expertProfileId and an empty reason', () => {
      const { expertProfileId: _expertProfileId, ...rest } = valid;
      expect(
        publishBodySchema.safeParse({ event: 'engagement.cancelled', payload: rest }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'engagement.cancelled',
          payload: { ...valid, reason: '' },
        }).success
      ).toBe(false);
    });
  });

  describe('agency.provisioned (BAL-348)', () => {
    // This is the EXACT shape apps/web publishes (link-expert-agency.ts):
    // { correlationId: agencyId, agencyId, ownerUserId }. Asserting it here doubles as
    // the web ↔ API ↔ Zod three-way contract check across the string-keyed boundary.
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440000',
      agencyId: '550e8400-e29b-41d4-a716-446655440000',
      ownerUserId: '550e8400-e29b-41d4-a716-446655440001',
    };

    it('accepts the canonical { correlationId, agencyId, ownerUserId } payload', () => {
      const result = publishBodySchema.safeParse({ event: 'agency.provisioned', payload: valid });
      expect(result.success).toBe(true);
    });

    it('accepts correlationId === agencyId (the stable dedup key the emit site uses)', () => {
      const result = publishBodySchema.safeParse({ event: 'agency.provisioned', payload: valid });
      expect(result.success).toBe(true);
      expect(valid.correlationId).toBe(valid.agencyId);
    });

    it.each(['correlationId', 'agencyId', 'ownerUserId'] as const)(
      'rejects a non-UUID %s',
      (field) => {
        const result = publishBodySchema.safeParse({
          event: 'agency.provisioned',
          payload: { ...valid, [field]: 'not-a-uuid' },
        });
        expect(result.success).toBe(false);
      }
    );

    it.each(['correlationId', 'agencyId', 'ownerUserId'] as const)(
      'rejects a missing %s',
      (field) => {
        const { [field]: _omitted, ...rest } = valid;
        const result = publishBodySchema.safeParse({ event: 'agency.provisioned', payload: rest });
        expect(result.success).toBe(false);
      }
    );
  });

  describe('agency.payout_details_needed (BAL-688)', () => {
    // The shape the web approval action publishes: the approval's audit event id as the
    // correlationId, the agency, the approved profile, and the approved member.
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440010',
      agencyId: '550e8400-e29b-41d4-a716-446655440011',
      expertProfileId: '550e8400-e29b-41d4-a716-446655440012',
      memberUserId: '550e8400-e29b-41d4-a716-446655440013',
    };

    it('accepts the canonical payload', () => {
      const result = publishBodySchema.safeParse({
        event: 'agency.payout_details_needed',
        payload: valid,
      });
      expect(result.success).toBe(true);
    });

    it.each(['correlationId', 'agencyId', 'expertProfileId', 'memberUserId'] as const)(
      'rejects a non-UUID %s',
      (field) => {
        const result = publishBodySchema.safeParse({
          event: 'agency.payout_details_needed',
          payload: { ...valid, [field]: 'not-a-uuid' },
        });
        expect(result.success).toBe(false);
      }
    );

    it.each(['correlationId', 'agencyId', 'expertProfileId', 'memberUserId'] as const)(
      'rejects a missing %s',
      (field) => {
        const { [field]: _omitted, ...rest } = valid;
        const result = publishBodySchema.safeParse({
          event: 'agency.payout_details_needed',
          payload: rest,
        });
        expect(result.success).toBe(false);
      }
    );
  });

  describe('company.provisioned (BAL-369)', () => {
    // This is the EXACT shape apps/web publishes (name-workspace-and-complete.ts):
    // { correlationId: companyId, companyId, ownerUserId }. Asserting it here doubles
    // as the web ↔ API ↔ Zod three-way contract check across the string-keyed boundary.
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440000',
      companyId: '550e8400-e29b-41d4-a716-446655440000',
      ownerUserId: '550e8400-e29b-41d4-a716-446655440001',
    };

    it('accepts the canonical { correlationId, companyId, ownerUserId } payload', () => {
      const result = publishBodySchema.safeParse({ event: 'company.provisioned', payload: valid });
      expect(result.success).toBe(true);
    });

    it('accepts correlationId === companyId (the stable dedup key the emit site uses)', () => {
      const result = publishBodySchema.safeParse({ event: 'company.provisioned', payload: valid });
      expect(result.success).toBe(true);
      expect(valid.correlationId).toBe(valid.companyId);
    });

    it.each(['correlationId', 'companyId', 'ownerUserId'] as const)(
      'rejects a non-UUID %s',
      (field) => {
        const result = publishBodySchema.safeParse({
          event: 'company.provisioned',
          payload: { ...valid, [field]: 'not-a-uuid' },
        });
        expect(result.success).toBe(false);
      }
    );

    it.each(['correlationId', 'companyId', 'ownerUserId'] as const)(
      'rejects a missing %s',
      (field) => {
        const { [field]: _omitted, ...rest } = valid;
        const result = publishBodySchema.safeParse({
          event: 'company.provisioned',
          payload: rest,
        });
        expect(result.success).toBe(false);
      }
    );
  });

  describe('proposal.shared (BAL-386)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440000',
      recipientEmail: 'colleague@northwind.com',
      shareToken: 'raw-token-abcdef0123456789',
      sharerName: 'Dana Okafor',
      sharerOrgLabel: 'Acme Industrial',
      proposalTitle: 'CPQ implementation',
      note: 'Take a look when you have a moment.',
      expiresOn: '13 August 2026',
      attachments: [{ source: 'r2', key: 'proposals/p1/client.pdf', filename: 'proposal.pdf' }],
    };

    it('accepts a valid payload', () => {
      const result = publishBodySchema.safeParse({ event: 'proposal.shared', payload: valid });
      expect(result.success).toBe(true);
    });

    it('accepts the payload without the optional note', () => {
      const { note: _note, ...rest } = valid;
      const result = publishBodySchema.safeParse({ event: 'proposal.shared', payload: rest });
      expect(result.success).toBe(true);
    });

    it('rejects a non-UUID correlationId', () => {
      const result = publishBodySchema.safeParse({
        event: 'proposal.shared',
        payload: { ...valid, correlationId: 'not-a-uuid' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects an invalid recipientEmail', () => {
      const result = publishBodySchema.safeParse({
        event: 'proposal.shared',
        payload: { ...valid, recipientEmail: 'not-an-email' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects a too-short shareToken', () => {
      const result = publishBodySchema.safeParse({
        event: 'proposal.shared',
        payload: { ...valid, shareToken: 'short' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects an attachment with a non-r2 source', () => {
      const result = publishBodySchema.safeParse({
        event: 'proposal.shared',
        payload: {
          ...valid,
          attachments: [{ source: 'http', key: 'x', filename: 'y.pdf' }],
        },
      });
      expect(result.success).toBe(false);
    });

    it('rejects more than 3 attachments', () => {
      const one = { source: 'r2', key: 'proposals/p1/client.pdf', filename: 'proposal.pdf' };
      const result = publishBodySchema.safeParse({
        event: 'proposal.shared',
        payload: { ...valid, attachments: [one, one, one, one] },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('contact.message_submitted (BAL-717)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440000',
      recipientEmail: CONTACT_INBOX_EMAIL,
      senderIdentity: { displayName: 'Casey Nguyen', replyToAddress: 'casey@northwind.com' },
      topic: 'help',
      senderName: 'Casey Nguyen',
      senderEmail: 'casey@northwind.com',
      company: 'Northwind',
      message: 'We need help with a CPQ rollout.',
    };

    function parse(payload: unknown): boolean {
      return publishBodySchema.safeParse({ event: 'contact.message_submitted', payload }).success;
    }

    it('accepts a valid payload, with or without a company', () => {
      expect(parse(valid)).toBe(true);
      expect(parse({ ...valid, company: null })).toBe(true);
    });

    it('accepts the payload the shared builder produces', () => {
      expect(
        parse(
          buildContactMessageSubmittedPayload({
            contactMessageId: valid.correlationId,
            topic: 'ae',
            name: valid.senderName,
            email: valid.senderEmail,
            company: null,
            message: valid.message,
          })
        )
      ).toBe(true);
    });

    it.each([
      ['another recipientEmail', { recipientEmail: 'someone@else.com' }],
      ['a non-UUID correlationId', { correlationId: 'nope' }],
      ['a message under the minimum length', { message: 'too short' }],
      ['a message over the maximum length', { message: 'x'.repeat(4001) }],
      ['an unknown topic', { topic: 'sales' }],
      ['an invalid senderEmail', { senderEmail: 'nope' }],
      ['an empty company', { company: '' }],
      [
        'a replyToUserId identity',
        { senderIdentity: { displayName: 'Casey', replyToUserId: valid.correlationId } },
      ],
      [
        'a display name with a control character',
        { senderIdentity: { ...valid.senderIdentity, displayName: 'Casey\nNguyen' } },
      ],
      [
        'an over-long display name',
        { senderIdentity: { ...valid.senderIdentity, displayName: 'x'.repeat(121) } },
      ],
    ])('rejects %s', (_label, override) => {
      expect(parse({ ...valid, ...override })).toBe(false);
    });
  });

  describe('proposal.sent_to_contact (BAL-694)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440000',
      recipientEmail: 'contact@northwind.com',
      shareToken: 'raw-token-abcdef0123456789',
      contactFirstName: 'Casey',
      ownerName: 'Jordan Lee',
      ownerFirstName: 'Jordan',
      senderIdentity: {
        displayName: 'Jordan Lee via Balo',
        replyToUserId: '550e8400-e29b-41d4-a716-446655440001',
      },
      proposalTitle: 'CPQ implementation',
      expertName: 'Dana Okafor',
      expertOrgName: null,
      summary: { total: '$10,000, fixed price', timeline: 'About 4 weeks', payment: 'Due in full' },
      noteHtml: '<p>Take a <strong>look</strong>.</p>',
      attachments: [{ source: 'r2', key: 'proposals/p1/client.pdf', filename: 'proposal.pdf' }],
    };

    function parse(payload: unknown): boolean {
      return publishBodySchema.safeParse({ event: 'proposal.sent_to_contact', payload }).success;
    }

    it('accepts a valid payload, with or without a note and with an org name', () => {
      expect(parse(valid)).toBe(true);
      const { noteHtml: _noteHtml, ...withoutNote } = valid;
      expect(parse(withoutNote)).toBe(true);
      expect(parse({ ...valid, expertOrgName: 'CloudPeak' })).toBe(true);
      expect(parse({ ...valid, attachments: [] })).toBe(true);
    });

    it.each([
      ['a non-UUID correlationId', { correlationId: 'nope' }],
      ['an invalid recipientEmail', { recipientEmail: 'nope' }],
      ['a too-short shareToken', { shareToken: 'short' }],
      ['an over-long noteHtml', { noteHtml: 'x'.repeat(20001) }],
      ['an over-long summary string', { summary: { ...valid.summary, total: 'x'.repeat(201) } }],
      ['more than one attachment', { attachments: [valid.attachments[0], valid.attachments[0]] }],
      [
        'a display name with a control character',
        { senderIdentity: { ...valid.senderIdentity, displayName: 'Jordan\nLee via Balo' } },
      ],
      [
        'a display name with an invisible format character',
        { senderIdentity: { ...valid.senderIdentity, displayName: 'Jordan\u202ELee via Balo' } },
      ],
      [
        'an over-long display name',
        { senderIdentity: { ...valid.senderIdentity, displayName: 'x'.repeat(121) } },
      ],
      [
        'a non-UUID replyToUserId',
        { senderIdentity: { ...valid.senderIdentity, replyToUserId: 'nope' } },
      ],
      [
        'both replyToUserId and replyToAddress',
        { senderIdentity: { ...valid.senderIdentity, replyToAddress: 'r+abc@reply.balo.expert' } },
      ],
      ['neither replyToUserId nor replyToAddress', { senderIdentity: { displayName: 'Jordan' } }],
      [
        'an invalid replyToAddress',
        { senderIdentity: { displayName: 'Jordan Lee via Balo', replyToAddress: 'not-an-email' } },
      ],
      [
        'an over-long replyToAddress',
        {
          senderIdentity: {
            displayName: 'Jordan Lee via Balo',
            replyToAddress: `${'a'.repeat(250)}@balo.expert`,
          },
        },
      ],
      ['a non-boolean repliesFiled', { repliesFiled: 'yes' }],
    ])('rejects %s', (_label, override) => {
      expect(parse({ ...valid, ...override })).toBe(false);
    });

    it('accepts the reply-address identity arm, with repliesFiled true or false', () => {
      const senderIdentity = {
        displayName: 'Jordan Lee via Balo',
        replyToAddress: 'r+abcdefghijklmnopqrstuvwxyz234567abcdefghijklmnopqrst@reply.balo.expert',
      };
      expect(parse({ ...valid, senderIdentity, repliesFiled: true })).toBe(true);
      expect(parse({ ...valid, senderIdentity, repliesFiled: false })).toBe(true);
      expect(parse({ ...valid, senderIdentity })).toBe(true);
    });
  });

  describe('proposal.contact_opened (BAL-694)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440000',
      recipientUserId: '550e8400-e29b-41d4-a716-446655440001',
      contactFirstName: 'Casey',
      proposalTitle: 'CPQ implementation',
      projectRequestId: '550e8400-e29b-41d4-a716-446655440002',
      relationshipId: '550e8400-e29b-41d4-a716-446655440003',
    };

    function parse(payload: unknown): boolean {
      return publishBodySchema.safeParse({ event: 'proposal.contact_opened', payload }).success;
    }

    it('accepts a valid payload', () => {
      expect(parse(valid)).toBe(true);
    });

    it.each(['correlationId', 'recipientUserId', 'projectRequestId', 'relationshipId'] as const)(
      'rejects a non-UUID %s',
      (field) => {
        expect(parse({ ...valid, [field]: 'nope' })).toBe(false);
      }
    );

    it('rejects an empty contact first name', () => {
      expect(parse({ ...valid, contactFirstName: '' })).toBe(false);
    });
  });

  describe('proposal.accepted_by_colleague (BAL-696)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440000',
      projectRequestId: '550e8400-e29b-41d4-a716-446655440002',
      relationshipId: '550e8400-e29b-41d4-a716-446655440003',
      proposalTitle: 'CPQ implementation',
      companyName: 'Northwind Industrial',
      expertName: 'Priya Nair',
      acceptorName: 'Dana Okafor',
      contactFirstName: 'Casey',
    };

    function parse(payload: unknown): boolean {
      return publishBodySchema.safeParse({ event: 'proposal.accepted_by_colleague', payload })
        .success;
    }

    it('accepts a payload with none of the three optional recipient fields', () => {
      expect(parse(valid)).toBe(true);
    });

    it('accepts each recipient field', () => {
      expect(parse({ ...valid, recipientEmail: 'casey@northwind.example' })).toBe(true);
      expect(parse({ ...valid, ownerUserId: '550e8400-e29b-41d4-a716-446655440004' })).toBe(true);
      expect(parse({ ...valid, recipientUserId: '550e8400-e29b-41d4-a716-446655440005' })).toBe(
        true
      );
    });

    it.each(['correlationId', 'projectRequestId', 'relationshipId'] as const)(
      'rejects a non-UUID %s',
      (field) => {
        expect(parse({ ...valid, [field]: 'nope' })).toBe(false);
      }
    );

    it.each(['ownerUserId', 'recipientUserId'] as const)('rejects a non-UUID %s', (field) => {
      expect(parse({ ...valid, [field]: 'nope' })).toBe(false);
    });

    it('rejects a malformed recipient email and an over-long one', () => {
      expect(parse({ ...valid, recipientEmail: 'not-an-email' })).toBe(false);
      expect(parse({ ...valid, recipientEmail: `${'a'.repeat(250)}@x.example` })).toBe(false);
    });

    it('rejects an empty or over-long name', () => {
      expect(parse({ ...valid, acceptorName: '' })).toBe(false);
      expect(parse({ ...valid, acceptorName: 'a'.repeat(161) })).toBe(false);
    });
  });

  it('has no publish arm for the server-only contact reminder', () => {
    const result = publishBodySchema.safeParse({
      event: 'proposal.contact_unopened_reminder',
      payload: {},
    });
    expect(result.success).toBe(false);
  });

  describe('credit.topup.requested (BAL-377 / BAL-381)', () => {
    const valid = {
      // Hour-bucketed anti-abuse key — NOT a uuid. The schema MUST accept this exact shape
      // (the web nudge action mints it); a `z.uuid()` bound here would 400 every real nudge.
      correlationId:
        'topup-nudge:550e8400-e29b-41d4-a716-446655440000:550e8400-e29b-41d4-a716-446655440001:471234',
      companyId: '550e8400-e29b-41d4-a716-446655440000',
      requestedByUserId: '550e8400-e29b-41d4-a716-446655440001',
    };

    it('accepts the hour-bucketed (non-uuid) correlationId the nudge action mints', () => {
      const result = publishBodySchema.safeParse({
        event: 'credit.topup.requested',
        payload: valid,
      });
      expect(result.success).toBe(true);
    });

    it('also accepts a bare uuid correlationId (backward compatible)', () => {
      const result = publishBodySchema.safeParse({
        event: 'credit.topup.requested',
        payload: { ...valid, correlationId: '550e8400-e29b-41d4-a716-446655440099' },
      });
      expect(result.success).toBe(true);
    });

    it('rejects an empty or over-long (>200) correlationId', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'credit.topup.requested',
          payload: { ...valid, correlationId: '' },
        }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'credit.topup.requested',
          payload: { ...valid, correlationId: 'a'.repeat(201) },
        }).success
      ).toBe(false);
    });

    it('rejects a non-UUID companyId', () => {
      const result = publishBodySchema.safeParse({
        event: 'credit.topup.requested',
        payload: { ...valid, companyId: 'not-a-uuid' },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('action_item.assigned (BAL-391)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440002:assigned:1719705600000',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      actionItemId: '550e8400-e29b-41d4-a716-446655440002',
      assigneeParty: 'client' as const,
      recipientId: '550e8400-e29b-41d4-a716-446655440003',
      actorLabel: 'Dana @ Northwind Industrial',
      projectTitle: 'CPQ implementation',
      actionItemBody: 'Send the migration plan to the client',
      dueOn: '9 Jul 2026',
    };

    it('accepts a valid client-party payload', () => {
      expect(
        publishBodySchema.safeParse({ event: 'action_item.assigned', payload: valid }).success
      ).toBe(true);
    });

    it('accepts an expert-party payload with expertProfileId (and no recipientId/dueOn)', () => {
      const { recipientId: _r, dueOn: _d, ...rest } = valid;
      expect(
        publishBodySchema.safeParse({
          event: 'action_item.assigned',
          payload: {
            ...rest,
            assigneeParty: 'expert',
            expertProfileId: '550e8400-e29b-41d4-a716-446655440004',
          },
        }).success
      ).toBe(true);
    });

    it('accepts the epoch-suffixed correlationId but rejects one over 120 chars', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'action_item.assigned',
          payload: { ...valid, correlationId: 'a'.repeat(121) },
        }).success
      ).toBe(false);
    });

    it('rejects an invalid assigneeParty, a non-uuid engagementId, and an empty body', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'action_item.assigned',
          payload: { ...valid, assigneeParty: 'unassigned' },
        }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'action_item.assigned',
          payload: { ...valid, engagementId: 'not-a-uuid' },
        }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'action_item.assigned',
          payload: { ...valid, actionItemBody: '' },
        }).success
      ).toBe(false);
    });
  });

  describe('expert.searchability_lost (BAL-414)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440000',
      expertProfileId: '550e8400-e29b-41d4-a716-446655440001',
      failingItems: ['calendar', 'payouts'],
    };

    it('accepts a valid payload', () => {
      expect(
        publishBodySchema.safeParse({ event: 'expert.searchability_lost', payload: valid }).success
      ).toBe(true);
    });

    it('accepts an empty failingItems array', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'expert.searchability_lost',
          payload: { ...valid, failingItems: [] },
        }).success
      ).toBe(true);
    });

    it('rejects an unknown failingItems member', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'expert.searchability_lost',
          payload: { ...valid, failingItems: ['not_a_checklist_item'] },
        }).success
      ).toBe(false);
    });

    it('rejects a non-uuid correlationId or expertProfileId', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'expert.searchability_lost',
          payload: { ...valid, correlationId: 'not-a-uuid' },
        }).success
      ).toBe(false);
      expect(
        publishBodySchema.safeParse({
          event: 'expert.searchability_lost',
          payload: { ...valid, expertProfileId: 'not-a-uuid' },
        }).success
      ).toBe(false);
    });

    // S3 (fix round 1) — the enum bounds the VALUES but not the LENGTH; without `.max()` a
    // caller holding INTERNAL_API_SECRET could post ~100k repeated valid keys within Fastify's
    // 1MB default body limit, flowing into an O(n) email body and in-app count.
    describe('S3 — failingItems length bound', () => {
      it('accepts exactly the full six-item vocabulary', () => {
        expect(
          publishBodySchema.safeParse({
            event: 'expert.searchability_lost',
            payload: { ...valid, failingItems: [...EXPERT_CHECKLIST_ITEM_KEYS] },
          }).success
        ).toBe(true);
      });

      it('rejects a failingItems array longer than the real vocabulary size, even with only valid keys repeated', () => {
        const tooMany = Array.from(
          { length: EXPERT_CHECKLIST_ITEM_KEYS.length + 1 },
          () => 'calendar'
        );
        expect(
          publishBodySchema.safeParse({
            event: 'expert.searchability_lost',
            payload: { ...valid, failingItems: tooMany },
          }).success
        ).toBe(false);
      });
    });
  });

  describe('expert.searchability_restored (BAL-414)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440000',
      expertProfileId: '550e8400-e29b-41d4-a716-446655440001',
    };

    it('accepts a valid payload', () => {
      expect(
        publishBodySchema.safeParse({ event: 'expert.searchability_restored', payload: valid })
          .success
      ).toBe(true);
    });

    it('rejects a missing expertProfileId', () => {
      const { expertProfileId: _expertProfileId, ...rest } = valid;
      expect(
        publishBodySchema.safeParse({ event: 'expert.searchability_restored', payload: rest })
          .success
      ).toBe(false);
    });
  });

  // N3 — a focused block, NOT a full accept/reject suite (see the comment on `booking.
  // rescheduled` below on why `booking.confirmed` otherwise ships with none): `joinPath` IS
  // rendered as `${BASE_URL}${joinPath}` in this event's own template, so it must be pinned
  // here too.
  describe('booking.confirmed — joinPath (N3)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440099',
      meetingId: '550e8400-e29b-41d4-a716-446655440000',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      expertProfileId: '550e8400-e29b-41d4-a716-446655440002',
      clientCompanyName: 'Northwind Industrial',
      expertPartyLabel: 'CloudPeak',
      caseTitle: 'Salesforce integration',
      isNewCase: true,
      priorConsultationCount: 0,
      scheduledStartIso: '2026-09-01T10:00:00.000Z',
      durationMinutes: 30,
      joinPath: '/meetings/550e8400-e29b-41d4-a716-446655440000/call',
      provisioned: true,
      guestCount: 0,
    };

    it('accepts a valid payload', () => {
      // ⚠ BAL-567 — the accepted shape is the MEMBER CALL route, pinned as an exact literal.
      // This regex is enforced at PUBLISH time, so it is the last thing standing between a
      // malformed link and a customer's inbox; a `.success` assertion alone would stay green
      // against a regex loosened to `z.string()`.
      expect(valid.joinPath).toBe('/meetings/550e8400-e29b-41d4-a716-446655440000/call');
      expect(
        publishBodySchema.safeParse({ event: 'booking.confirmed', payload: valid }).success
      ).toBe(true);
    });

    it('rejects an absolute URL smuggled through joinPath', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'booking.confirmed',
          payload: { ...valid, joinPath: 'https://evil.com/phish' },
        }).success
      ).toBe(false);
    });

    it('rejects a joinPath outside the /meetings/{uuid}/call shape', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'booking.confirmed',
          payload: { ...valid, joinPath: '/meetings/not-a-uuid/call' },
        }).success
      ).toBe(false);
    });

    /**
     * ⚠⚠ BAL-567 review item 3 — THE OLD LOBBY PATH IS ACCEPTED FOR EXACTLY ONE RELEASE, AND
     * THIS CASE IS THE REMINDER TO TAKE IT BACK OUT. `apps/web` (Vercel) and `apps/api`
     * (Railway) deploy independently and publishing is fire-and-forget, so in the deploy gap —
     * in EITHER order, and after a web-only rollback — a rejected publish silently drops the
     * booking confirmation with nothing surfaced to the customer. The union removes that window.
     *
     * ⚠ THIS DOES NOT WEAKEN THE SHAPE CHECK. Both arms stay anchored front and back, so N3's
     * actual guarantee — `joinPath` is a same-origin ROUTE, never an absolute phishing URL
     * rendered into `${BASE_URL}${joinPath}` — is untouched. The malformed cases above still
     * fail.
     *
     * ⚠ WHEN BOTH APPS ARE ON THIS RELEASE: delete `legacyLobbyPathSchema`, point `joinPath`
     * back at `memberCallPathSchema`, and INVERT this case to `toBe(false)`.
     */
    it('TRANSITIONALLY accepts the anonymous lobby path (delete with the union)', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'booking.confirmed',
          payload: { ...valid, joinPath: '/join/m/550e8400-e29b-41d4-a716-446655440000' },
        }).success
      ).toBe(true);
    });

    /** Neither arm of the union admits an off-origin or otherwise unshaped value. */
    it.each([
      ['an absolute URL', 'https://evil.com/meetings/550e8400-e29b-41d4-a716-446655440000/call'],
      ['a protocol-relative URL', '//evil.com/join/m/550e8400-e29b-41d4-a716-446655440000'],
      ['a malformed lobby id', '/join/m/not-a-uuid'],
      ['a near-miss member route', '/meetings/550e8400-e29b-41d4-a716-446655440000/call/extra'],
    ])('rejects %s on either arm', (_label, joinPath) => {
      expect(
        publishBodySchema.safeParse({
          event: 'booking.confirmed',
          payload: { ...valid, joinPath },
        }).success
      ).toBe(false);
    });
  });

  // BAL-409 — unlike `booking.confirmed` (which shipped with no accept/reject block; do not
  // copy that gap), this event gets one.
  describe('booking.rescheduled', () => {
    const valid = {
      correlationId: 'meeting-id:2026-09-01T10:00:00.000Z',
      meetingId: '550e8400-e29b-41d4-a716-446655440000',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      expertProfileId: '550e8400-e29b-41d4-a716-446655440002',
      clientCompanyName: 'Northwind Industrial',
      expertPartyLabel: 'CloudPeak',
      caseTitle: 'Salesforce integration',
      previousScheduledStartIso: '2026-09-01T09:00:00.000Z',
      scheduledStartIso: '2026-09-01T10:00:00.000Z',
      durationMinutes: 30,
      joinPath: '/meetings/550e8400-e29b-41d4-a716-446655440000/call',
      initiatedBy: 'client',
    };

    it('accepts a valid payload', () => {
      expect(
        publishBodySchema.safeParse({ event: 'booking.rescheduled', payload: valid }).success
      ).toBe(true);
    });

    it('accepts without recipientId (the client rule skips gracefully)', () => {
      expect(
        publishBodySchema.safeParse({ event: 'booking.rescheduled', payload: valid }).success
      ).toBe(true);
    });

    // BAL-411 — `initiatedBy` widened from `z.literal('client')` to `z.enum(['client', 'expert'])`:
    // 'expert' records that the client ACCEPTED a reschedule PROPOSAL, not that they initiated
    // the move themselves.
    it('accepts initiatedBy: "expert" (BAL-411 — accepting a reschedule proposal)', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'booking.rescheduled',
          payload: { ...valid, initiatedBy: 'expert' },
        }).success
      ).toBe(true);
    });

    it('rejects an initiatedBy outside the two-member enum', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'booking.rescheduled',
          payload: { ...valid, initiatedBy: 'admin' },
        }).success
      ).toBe(false);
    });

    it('rejects a non-datetime scheduledStartIso', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'booking.rescheduled',
          payload: { ...valid, scheduledStartIso: 'not-a-date' },
        }).success
      ).toBe(false);
    });

    it('rejects a missing expertProfileId', () => {
      const { expertProfileId: _expertProfileId, ...rest } = valid;
      expect(
        publishBodySchema.safeParse({ event: 'booking.rescheduled', payload: rest }).success
      ).toBe(false);
    });

    /**
     * ⚠ `booking.rescheduled` CARRIES NO `joinPath` AT ALL, and that is deliberate — see
     * `BookingRescheduledPayload`. A reschedule reuses the same room, so the link is unchanged;
     * both templates say "same link" and link the CASE.
     *
     * ⚠ `bookingRescheduledPayload` is a PLAIN `z.object`, NOT `.strict()` — nothing in this
     * file is — so a smuggled `joinPath` is STRIPPED, not rejected, and the parse SUCCEEDS.
     * What the assertion below pins is the property that actually matters: the field cannot
     * reach a template, because it is absent from the parsed output.
     *
     * The `/meetings/{uuid}/call` shape itself is still pinned — on `booking.confirmed`, the arm
     * that actually renders `${BASE_URL}${joinPath}` (see the "booking.confirmed — joinPath (N3)"
     * block above). Duplicating those cases here would test a field that does not exist.
     */
    it('carries no joinPath — a supplied one is STRIPPED, never forwarded', () => {
      const result = publishBodySchema.safeParse({
        event: 'booking.rescheduled',
        payload: { ...valid, joinPath: '/meetings/550e8400-e29b-41d4-a716-446655440000/call' },
      });

      // ⚠ Zod STRIPS unknown keys by default — these payload schemas are not `.strict()`, so
      // the parse SUCCEEDS. What matters is that the field cannot reach a template: it is
      // absent from the parsed output, so no downstream renderer can ever read it.
      expect(result.success).toBe(true);
      expect(result.success && 'joinPath' in result.data.payload).toBe(false);
    });
  });

  it('rejects meeting.guest_rescheduled — a server-only event with no publish arm by design', () => {
    const result = publishBodySchema.safeParse({
      event: 'meeting.guest_rescheduled',
      payload: {
        correlationId: 'guest-id:2026-09-01T10:00:00.000Z',
        recipientEmail: 'guest@example.com',
        meetingTitle: 'Salesforce integration',
        previousScheduledStartIso: '2026-09-01T09:00:00.000Z',
        scheduledStartIso: '2026-09-01T10:00:00.000Z',
        scheduledEndIso: '2026-09-01T10:30:00.000Z',
        expiresOn: '8 September 2026',
      },
    });
    expect(result.success).toBe(false);
  });

  it('rejects meeting.calendar_invite — a server-only event with no publish arm by design (BAL-475)', () => {
    const result = publishBodySchema.safeParse({
      event: 'meeting.calendar_invite',
      payload: {
        correlationId: 'booked:row-1:0:client:user:user-1',
        calendarInvite: {
          meetingId: '550e8400-e29b-41d4-a716-446655440000',
          party: 'client',
          calendarEventId: '550e8400-e29b-41d4-a716-446655440001',
          method: 'REQUEST',
          transition: 'booked',
          recipient: { kind: 'user', userId: '550e8400-e29b-41d4-a716-446655440002' },
        },
      },
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing event field', () => {
    const result = publishBodySchema.safeParse({
      payload: {
        correlationId: '550e8400-e29b-41d4-a716-446655440000',
        userId: '550e8400-e29b-41d4-a716-446655440000',
        role: 'client',
      },
    });
    expect(result.success).toBe(false);
  });

  it('rejects unknown event name', () => {
    const result = publishBodySchema.safeParse({
      event: 'unknown.event',
      payload: {
        correlationId: '550e8400-e29b-41d4-a716-446655440000',
        userId: '550e8400-e29b-41d4-a716-446655440000',
      },
    });
    expect(result.success).toBe(false);
  });

  describe('engagement.case_closed — the HTTP arm accepts resolved only', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440001:case_closed',
      engagementId: '550e8400-e29b-41d4-a716-446655440001',
      recipientId: '550e8400-e29b-41d4-a716-446655440003',
      expertProfileId: '550e8400-e29b-41d4-a716-446655440004',
      clientCompanyName: 'Northwind Industrial',
      expertPartyLabel: 'CloudPeak Consulting',
      caseTitle: 'Flow interview loop',
      closedDate: '9 Jul 2026',
      closeReason: 'resolved',
    };

    it('accepts closeReason "resolved" — the only shape web ever publishes', () => {
      expect(
        publishBodySchema.safeParse({ event: 'engagement.case_closed', payload: valid }).success
      ).toBe(true);
    });

    it('rejects closeReason "auto_inactive" — server-published only, by the case-inactivity sweep, in-process', () => {
      const result = publishBodySchema.safeParse({
        event: 'engagement.case_closed',
        payload: { ...valid, closeReason: 'auto_inactive' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects an unrecognised closeReason value entirely', () => {
      const result = publishBodySchema.safeParse({
        event: 'engagement.case_closed',
        payload: { ...valid, closeReason: 'withdrawn' },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('project.request_submitted', () => {
    const validPayload = {
      correlationId: '550e8400-e29b-41d4-a716-446655440010',
      projectRequestId: '550e8400-e29b-41d4-a716-446655440010',
      expertProfileId: '550e8400-e29b-41d4-a716-446655440011',
      companyId: '550e8400-e29b-41d4-a716-446655440012',
      title: 'CPQ implementation',
      sendTo: 'direct' as const,
      tagIds: [],
      productIds: [],
      documentCount: 0,
    };

    it('accepts a valid payload without sourceCase', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.request_submitted',
        payload: validPayload,
      });
      expect(result.success).toBe(true);
    });

    it('accepts the BAL-589 sourceCase arm', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.request_submitted',
        payload: {
          ...validPayload,
          sourceCase: {
            id: '550e8400-e29b-41d4-a716-446655440013',
            title: 'Flow interview loop',
          },
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects a sourceCase with a non-uuid id', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.request_submitted',
        payload: {
          ...validPayload,
          sourceCase: { id: 'not-a-uuid', title: 'Flow interview loop' },
        },
      });
      expect(result.success).toBe(false);
    });

    it('rejects a sourceCase with an empty title', () => {
      const result = publishBodySchema.safeParse({
        event: 'project.request_submitted',
        payload: {
          ...validPayload,
          sourceCase: { id: '550e8400-e29b-41d4-a716-446655440013', title: '' },
        },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('conversation.intro_call_booked callKind (BAL-616)', () => {
    const valid = {
      correlationId: '550e8400-e29b-41d4-a716-446655440000',
      meetingId: '550e8400-e29b-41d4-a716-446655440001',
      requestId: '550e8400-e29b-41d4-a716-446655440002',
      requestTitle: 'Salesforce CPQ rollout',
      relationshipId: '550e8400-e29b-41d4-a716-446655440003',
      recipientId: '550e8400-e29b-41d4-a716-446655440004',
      expertProfileId: '550e8400-e29b-41d4-a716-446655440005',
      clientPersonName: 'Sam Reilly',
      clientCompanyName: 'Northwind Industrial',
      expertPartyLabel: 'CloudPeak',
      scheduledStartIso: '2026-09-01T04:00:00.000Z',
      durationMinutes: 30,
      joinPath: '/meetings/550e8400-e29b-41d4-a716-446655440001/call',
      provisioned: true,
      guestCount: 0,
    };

    it('a payload WITHOUT callKind still parses (deploy skew)', () => {
      expect(
        publishBodySchema.safeParse({ event: 'conversation.intro_call_booked', payload: valid })
          .success
      ).toBe(true);
    });

    it.each(['intro', 'call'] as const)('accepts callKind %s', (callKind) => {
      expect(
        publishBodySchema.safeParse({
          event: 'conversation.intro_call_booked',
          payload: { ...valid, callKind },
        }).success
      ).toBe(true);
    });

    it('rejects an unknown callKind', () => {
      expect(
        publishBodySchema.safeParse({
          event: 'conversation.intro_call_booked',
          payload: { ...valid, callKind: 'other' },
        }).success
      ).toBe(false);
    });
  });
});

describe('publishBodySchema — BAL-622 change orders', () => {
  const ids = {
    engagementId: '550e8400-e29b-41d4-a716-446655440001',
    changeOrderId: '550e8400-e29b-41d4-a716-446655440005',
    expertProfileId: '550e8400-e29b-41d4-a716-446655440004',
  };
  const base = (event: string): Record<string, unknown> => ({
    correlationId: `${ids.changeOrderId}:${event}`,
    engagementId: ids.engagementId,
    changeOrderId: ids.changeOrderId,
    projectTitle: 'CPQ implementation',
  });

  const minimal: Record<string, Record<string, unknown>> = {
    'change_order.requested': {
      expertProfileId: ids.expertProfileId,
      actorClientLabel: 'Dana @ Northwind',
      note: 'Can we add a Q4 report?',
    },
    'change_order.sent': {
      actorExpertLabel: 'Charles @ CloudPeak',
      clientCompanyName: 'Northwind',
      summary: 'Adds a Q4 report',
      pricingMethod: 'fixed',
      linesAdded: 1,
      linesEdited: 0,
      linesRemoved: 0,
    },
    'change_order.approved': {
      expertProfileId: ids.expertProfileId,
      actorClientLabel: 'Dana @ Northwind',
      clientCompanyName: 'Northwind',
      pricingMethod: 'tm',
      approvedOn: '15 Oct',
    },
    'change_order.declined': {
      expertProfileId: ids.expertProfileId,
      actorClientLabel: 'Dana @ Northwind',
      reason: 'Out of budget this quarter.',
    },
    'change_order.answered': {
      actorExpertLabel: 'Charles @ CloudPeak',
      answer: 'Already covered in milestone two.',
    },
    'change_order.withdrawn': { actorExpertLabel: 'Charles @ CloudPeak' },
  };

  const parse = (event: string, extra: Record<string, unknown> = {}): boolean =>
    publishBodySchema.safeParse({
      event,
      payload: { ...base(event), ...minimal[event], ...extra },
    }).success;

  it.each(Object.keys(minimal))('%s parses a minimal payload', (event) => {
    expect(parse(event)).toBe(true);
  });

  it('accepts the optional recipient and label keys', () => {
    const recipientId = '550e8400-e29b-41d4-a716-446655440003';
    expect(
      parse('change_order.sent', {
        recipientId,
        clientPriceChangeLabel: 'A$15,625 → A$18,125 (+A$2,500)',
        estimateChangeLabel: '56 hrs → 66 hrs (+10 hrs)',
      })
    ).toBe(true);
    expect(parse('change_order.answered', { recipientId })).toBe(true);
    expect(parse('change_order.approved', { expertPriceChangeLabel: 'A$12,500 → A$14,000' })).toBe(
      true
    );
  });

  it.each(['change_order.sent', 'change_order.answered', 'change_order.withdrawn'])(
    '%s accepts an optional requestedByUserId and rejects one that is not a uuid',
    (event) => {
      expect(parse(event)).toBe(true);
      expect(parse(event, { requestedByUserId: '550e8400-e29b-41d4-a716-446655440006' })).toBe(
        true
      );
      expect(parse(event, { requestedByUserId: 'dana' })).toBe(false);
    }
  );

  it('rejects an empty note, reason and answer, a negative line count and a bad pricing method', () => {
    expect(parse('change_order.requested', { note: '' })).toBe(false);
    expect(parse('change_order.declined', { reason: '' })).toBe(false);
    expect(parse('change_order.answered', { answer: '' })).toBe(false);
    expect(parse('change_order.sent', { linesAdded: -1 })).toBe(false);
    expect(parse('change_order.sent', { pricingMethod: 'hourly' })).toBe(false);
    expect(parse('change_order.withdrawn', { changeOrderId: 'not-a-uuid' })).toBe(false);
  });

  describe('fee concealment', () => {
    const shapeKeys = (event: string): string[] => {
      const arm = publishBodySchema.options.find((option) => option.shape.event.value === event);
      if (arm === undefined) throw new Error(`no schema arm for ${event}`);
      const payload = arm.shape.payload;
      return 'shape' in payload ? Object.keys(payload.shape as Record<string, unknown>) : [];
    };

    it('the sent payload (read by the client) has no expert-price key', () => {
      const keys = shapeKeys('change_order.sent');
      expect(keys).toContain('clientPriceChangeLabel');
      expect(keys.filter((k) => /^expert/i.test(k) && /price/i.test(k))).toEqual([]);
    });

    it('the approved payload (read by the expert) has no client-price key', () => {
      const keys = shapeKeys('change_order.approved');
      expect(keys).toContain('expertPriceChangeLabel');
      expect(keys.filter((k) => /^client/i.test(k) && /price/i.test(k))).toEqual([]);
    });
  });
});

describe('BAL-631 optional agency-notice fields', () => {
  const ENG = '550e8400-e29b-41d4-a716-446655440001';
  const USER = '550e8400-e29b-41d4-a716-446655440005';
  const PROFILE = '550e8400-e29b-41d4-a716-446655440004';
  const parse = (event: string, payload: Record<string, unknown>) =>
    publishBodySchema.safeParse({ event, payload });

  const changesRequested = {
    correlationId: `${ENG}:changes_requested:1719705600000`,
    engagementId: ENG,
    expertProfileId: PROFILE,
    actorClientLabel: 'Dana @ Northwind Industrial',
    projectTitle: 'CPQ implementation',
    note: 'Please fix the quote template.',
    reviewDays: 7,
    reviewCycle: 1,
  };
  const overEstimate = {
    correlationId: `${ENG}:milestone_estimate_exceeded:1`,
    engagementId: ENG,
    milestoneId: '550e8400-e29b-41d4-a716-446655440006',
    expertPartyLabel: 'CloudPeak',
    actorExpertLabel: 'Priya @ CloudPeak',
    projectTitle: 'CPQ implementation',
    milestoneTitle: 'Data migration',
    loggedHoursLabel: '14 hrs',
    estimatedHoursLabel: '10 hrs',
  };
  const cancelled = {
    correlationId: `${ENG}:cancelled`,
    engagementId: ENG,
    expertProfileId: PROFILE,
    projectTitle: 'CPQ implementation',
    cancelledOn: '9 Jul 2026',
    reason: 'Client changed direction.',
  };

  it.each([
    ['engagement.changes_requested', changesRequested],
    ['engagement.milestone_estimate_exceeded', overEstimate],
    ['engagement.cancelled', cancelled],
  ])('%s parses without any of the new keys', (event, payload) => {
    expect(parse(event, payload).success).toBe(true);
  });

  it.each([
    [
      'engagement.changes_requested',
      changesRequested,
      { actorUserId: USER, deliveringExpertName: 'Priya Shah' },
    ],
    [
      'engagement.milestone_estimate_exceeded',
      overEstimate,
      { expertProfileId: PROFILE, actorUserId: USER, deliveringExpertName: 'Priya Shah' },
    ],
    [
      'engagement.cancelled',
      cancelled,
      {
        actorUserId: USER,
        deliveringExpertName: 'Priya Shah',
        clientCompanyName: 'Northwind Industrial',
        actorLabel: 'MJ Okonkwo @ Balo',
      },
    ],
  ])('%s parses with the new keys and keeps them', (event, base, extra) => {
    const result = parse(event, { ...base, ...extra });
    expect(result.success).toBe(true);
    expect(result.data?.payload).toMatchObject(extra);
  });

  it('rejects a non-uuid actorUserId and an empty name', () => {
    expect(parse('engagement.cancelled', { ...cancelled, actorUserId: 'not-a-uuid' }).success).toBe(
      false
    );
    expect(
      parse('engagement.changes_requested', { ...changesRequested, deliveringExpertName: '' })
        .success
    ).toBe(false);
  });
});

describe('publishBodySchema — BAL-705 case.opened_by_message', () => {
  const payload = {
    correlationId: '550e8400-e29b-41d4-a716-446655440001',
    engagementId: '550e8400-e29b-41d4-a716-446655440001',
    expertProfileId: '550e8400-e29b-41d4-a716-446655440002',
    companyId: '550e8400-e29b-41d4-a716-446655440003',
    clientUserId: '550e8400-e29b-41d4-a716-446655440004',
    clientName: 'Dana Whitfield',
    clientCompanyName: 'Northwind Industrial',
    expertName: 'Priya Nair',
    expertAgencyName: 'CloudPeak Consulting',
    caseTitle: 'Flow interview loop',
    messagePreview: 'We are rebuilding our intake flow and would love your view on the approach.',
    expertSignedIn: false,
    expertHasCalendar: true,
  };
  const parse = (p: Record<string, unknown>): boolean =>
    publishBodySchema.safeParse({ event: 'case.opened_by_message', payload: p }).success;

  it('accepts a full payload, with and without an agency', () => {
    expect(parse(payload)).toBe(true);
    expect(parse({ ...payload, expertAgencyName: null })).toBe(true);
  });

  it('accepts a null client company for a personal workspace, but not an empty or missing one', () => {
    expect(parse({ ...payload, clientCompanyName: null })).toBe(true);
    expect(parse({ ...payload, clientCompanyName: '' })).toBe(false);
    expect(parse({ ...payload, clientCompanyName: undefined })).toBe(false);
  });

  it('rejects a preview over 160 characters and a title over 120', () => {
    expect(parse({ ...payload, messagePreview: 'x'.repeat(161) })).toBe(false);
    expect(parse({ ...payload, caseTitle: 'x'.repeat(121) })).toBe(false);
  });

  it('rejects an empty preview, a non-uuid id and a missing flag', () => {
    expect(parse({ ...payload, messagePreview: '' })).toBe(false);
    expect(parse({ ...payload, engagementId: 'not-a-uuid' })).toBe(false);
    expect(parse({ ...payload, expertSignedIn: undefined })).toBe(false);
  });
});

describe('publishBodySchema — BAL-707 expert.bookable_on_case', () => {
  const payload = {
    correlationId: '550e8400-e29b-41d4-a716-446655440001',
    engagementId: '550e8400-e29b-41d4-a716-446655440002',
    recipientId: '550e8400-e29b-41d4-a716-446655440003',
    expertFirstName: 'Priya',
    caseTitle: 'Flow interview loop',
    reason: 'missed_call',
  };
  const parse = (p: Record<string, unknown>): boolean =>
    publishBodySchema.safeParse({ event: 'expert.bookable_on_case', payload: p }).success;

  it('accepts both reasons', () => {
    expect(parse(payload)).toBe(true);
    expect(parse({ ...payload, reason: 'opened_by_message' })).toBe(true);
  });

  it.each([
    ['an unknown reason', { reason: 'other' }],
    ['an empty expert name', { expertFirstName: '' }],
    ['an empty case title', { caseTitle: '' }],
    ['a missing recipient', { recipientId: undefined }],
    ['a non-uuid engagement', { engagementId: 'nope' }],
  ])('rejects %s', (_label, override) => {
    expect(parse({ ...payload, ...override })).toBe(false);
  });
});

describe('publishBodySchema — BAL-707 conversation.message_posted missedCallRingId', () => {
  const payload = {
    correlationId: '550e8400-e29b-41d4-a716-446655440001',
    conversationId: '550e8400-e29b-41d4-a716-446655440002',
    contextType: 'engagement',
    contextId: '550e8400-e29b-41d4-a716-446655440003',
    title: 'Flow interview loop',
    senderName: 'Dana',
    recipientRole: 'expert',
    expertProfileId: '550e8400-e29b-41d4-a716-446655440004',
    preview: 'hello',
    sentDuringMeeting: false,
  };
  const parse = (p: Record<string, unknown>): boolean =>
    publishBodySchema.safeParse({ event: 'conversation.message_posted', payload: p }).success;

  it('accepts the flag as a uuid, or absent, and rejects anything else', () => {
    expect(parse(payload)).toBe(true);
    expect(parse({ ...payload, missedCallRingId: '550e8400-e29b-41d4-a716-446655440005' })).toBe(
      true
    );
    expect(parse({ ...payload, missedCallRingId: 'not-a-uuid' })).toBe(false);
  });
});
