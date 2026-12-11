import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Constants ────────────────────────────────────────────────────

const UUID1 = 'a0000000-0000-4000-8000-000000000001';
const UUID2 = 'a0000000-0000-4000-8000-000000000002';
const USER_ID = 'user-1';
const PROFILE_ID = 'profile-1';

// ── Mocks ────────────────────────────────────────────────────────

// BAL-568 — the seams re-read the LIVE `users` row; this suite is not about that gate.
vi.mock('@/lib/auth/live-user', async () => (await import('@/test/live-user-double')).mock);

vi.mock('server-only', () => ({}));

const mockFindApplicationWithRelations = vi.fn();
const mockSubmitApplication = vi.fn();

vi.mock('@balo/db', () => ({
  expertsRepository: {
    findApplicationWithRelations: (...args: unknown[]) => mockFindApplicationWithRelations(...args),
    submitApplication: (...args: unknown[]) => mockSubmitApplication(...args),
  },
}));

const mockSave = vi.fn();
let mockSessionObj: Record<string, unknown>;

vi.mock('@/lib/auth/session', () => ({
  getSession: vi.fn(() => Promise.resolve(mockSessionObj)),
}));

vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: vi.fn(() => Promise.resolve()),
}));

import { submitApplicationAction } from './submit-application';
import { DECLINED_APPLICATION_ERROR } from './declined-application-copy';
import { log } from '@/lib/logging';

// ── Helpers ──────────────────────────────────────────────────────

interface MockAppOptions {
  profileOverrides?: Record<string, unknown>;
  languages?: Array<{ languageId: string; proficiency: string }>;
  industries?: Array<{ industryId: string }>;
  competencies?: Array<{ productId: string; supportTypeId: string; proficiency: number }>;
  certifications?: unknown[];
  workHistory?: unknown[];
}

const VERTICAL_ID = 'vertical-1';
const AUDIT_EVENT_ID = 'a0000000-0000-4000-8000-00000000AUD1';

function mockApplication(opts: MockAppOptions = {}) {
  return {
    profile: {
      id: PROFILE_ID,
      userId: USER_ID,
      verticalId: VERTICAL_ID,
      agencyId: 'agency-1',
      applicationStatus: 'draft',
      ...opts.profileOverrides,
    },
    languages: opts.languages ?? [{ languageId: UUID1, proficiency: 'native' }],
    industries: opts.industries ?? [{ industryId: UUID1 }],
    competencies: opts.competencies ?? [{ productId: UUID1, supportTypeId: UUID2, proficiency: 5 }],
    certifications: opts.certifications ?? [],
    workHistory: opts.workHistory ?? [],
  };
}

function setupValidApplication(opts: MockAppOptions = {}): void {
  mockFindApplicationWithRelations.mockResolvedValue(mockApplication(opts));
  mockSubmitApplication.mockResolvedValue({
    outcome: 'submitted',
    expertProfileId: PROFILE_ID,
    submittedAt: new Date('2026-01-01T00:00:00.000Z'),
    auditEventId: AUDIT_EVENT_ID,
  });
}

// ── Tests ────────────────────────────────────────────────────────

describe('submitApplicationAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSessionObj = {
      user: { id: USER_ID, onboardingCompleted: true, email: 'test@example.com' },
      save: mockSave,
    };
  });

  describe('authentication', () => {
    it('throws when session has no user', async () => {
      mockSessionObj = { save: mockSave };
      await expect(submitApplicationAction(PROFILE_ID)).rejects.toThrow('Unauthorized');
      expect(mockFindApplicationWithRelations).not.toHaveBeenCalled();
    });

    it('throws when session user has no id', async () => {
      mockSessionObj = { user: {}, save: mockSave };
      await expect(submitApplicationAction(PROFILE_ID)).rejects.toThrow('Unauthorized');
    });
  });

  describe('application lookup', () => {
    it('returns error when application not found', async () => {
      mockFindApplicationWithRelations.mockResolvedValue(null);
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({ success: false, error: 'Application not found' });
    });

    it('returns error when user does not own the application', async () => {
      setupValidApplication({ profileOverrides: { userId: 'other-user' } });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({ success: false, error: 'Unauthorized' });
      expect(mockSubmitApplication).not.toHaveBeenCalled();
    });
  });

  describe('status validation', () => {
    it('returns error when application already submitted', async () => {
      setupValidApplication({ profileOverrides: { applicationStatus: 'submitted' } });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({ success: false, error: 'Application already submitted' });
      expect(mockSubmitApplication).not.toHaveBeenCalled();
    });

    it('returns error when application has approved status', async () => {
      setupValidApplication({ profileOverrides: { applicationStatus: 'approved' } });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({ success: false, error: 'Application already submitted' });
    });

    /**
     * WEB-REVIEW FIX ROUND W1 — A DECLINED APPLICANT GETS AN HONEST ANSWER.
     *
     * One branch used to answer every non-draft status with "Application already submitted",
     * which for a `rejected` profile was simply false: that application was reviewed and
     * declined. The refusal itself is unchanged — `submitApplication` accepts `'draft'` only, and
     * a follow-up ticket owns the `rejected → submitted` transition — but the applicant is now
     * told what actually happened, and where a person can help.
     *
     * The FULL literal is asserted (the exported constant AND its verbatim text), so neither a
     * softened rewrite nor a re-added "you can apply again" slips through unnoticed.
     *
     * MUTATION-PROVEN: delete the `'rejected'` branch and this goes red with "Application
     * already submitted".
     */
    it('answers a DECLINED application honestly, never "already submitted"', async () => {
      setupValidApplication({ profileOverrides: { applicationStatus: 'rejected' } });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({ success: false, error: DECLINED_APPLICATION_ERROR });
      expect(DECLINED_APPLICATION_ERROR).toBe(
        'This application was reviewed and closed. You can start a new application from your ' +
          'apply page once it reopens — your answers will still be there.'
      );
      expect(mockSubmitApplication).not.toHaveBeenCalled();
    });
  });

  describe('server-side validation', () => {
    it('returns error with failingStep=profile when no languages', async () => {
      setupValidApplication({ languages: [] });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({
        success: false,
        error: 'At least one language is required',
        failingStep: 'profile',
      });
      expect(mockSubmitApplication).not.toHaveBeenCalled();
    });

    it('returns error with failingStep=profile when no industries', async () => {
      setupValidApplication({ industries: [] });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({
        success: false,
        error: 'At least one industry is required',
        failingStep: 'profile',
      });
    });

    it('returns failingStep=agency and never submits when the profile has no agency', async () => {
      setupValidApplication({ profileOverrides: { agencyId: null } });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({
        success: false,
        error: 'Finish the Get Started step before you submit.',
        failingStep: 'agency',
      });
      expect(mockSubmitApplication).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(
        'Expert application submission validation failed',
        expect.objectContaining({ failingStep: 'agency', expertProfileId: PROFILE_ID })
      );
    });

    it('reports the profile step before the agency step when both fail (wizard order)', async () => {
      setupValidApplication({ languages: [], profileOverrides: { agencyId: null } });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result.failingStep).toBe('profile');
    });

    it('reports the agency step before the products step when both fail (wizard order)', async () => {
      setupValidApplication({ competencies: [], profileOverrides: { agencyId: null } });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result.failingStep).toBe('agency');
    });

    it('returns error with failingStep=products when no competencies', async () => {
      setupValidApplication({ competencies: [] });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({
        success: false,
        error: 'At least one product is required',
        failingStep: 'products',
      });
    });

    it('returns error with failingStep=assessment when a competency has all-zero proficiencies', async () => {
      setupValidApplication({
        competencies: [
          { productId: UUID1, supportTypeId: UUID2, proficiency: 0 },
          {
            productId: UUID1,
            supportTypeId: 'a0000000-0000-4000-8000-000000000003',
            proficiency: 0,
          },
        ],
      });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({
        success: false,
        error: 'All products must have at least one rated dimension',
        failingStep: 'assessment',
      });
    });

    it('returns error when one competency has all zeros while another is valid', async () => {
      setupValidApplication({
        competencies: [
          { productId: UUID1, supportTypeId: UUID2, proficiency: 8 },
          { productId: UUID2, supportTypeId: UUID2, proficiency: 0 },
          {
            productId: UUID2,
            supportTypeId: 'a0000000-0000-4000-8000-000000000003',
            proficiency: 0,
          },
        ],
      });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({
        success: false,
        error: 'All products must have at least one rated dimension',
        failingStep: 'assessment',
      });
    });

    it('passes when each competency has at least one non-zero proficiency', async () => {
      setupValidApplication({
        competencies: [
          { productId: UUID1, supportTypeId: UUID2, proficiency: 5 },
          {
            productId: UUID1,
            supportTypeId: 'a0000000-0000-4000-8000-000000000003',
            proficiency: 0,
          },
          { productId: UUID2, supportTypeId: UUID2, proficiency: 0 },
          {
            productId: UUID2,
            supportTypeId: 'a0000000-0000-4000-8000-000000000003',
            proficiency: 3,
          },
        ],
      });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({ success: true });
    });

    it('validates in correct order: languages before industries', async () => {
      setupValidApplication({ languages: [], industries: [] });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result.failingStep).toBe('profile');
      expect(result.error).toContain('language');
    });
  });

  describe('successful submission', () => {
    it('calls submitApplication with the applicant id and vertical — never a caller-supplied profile id', async () => {
      setupValidApplication();
      await submitApplicationAction(PROFILE_ID);
      expect(mockSubmitApplication).toHaveBeenCalledWith({
        applicantUserId: USER_ID,
        verticalId: VERTICAL_ID,
        now: expect.any(Date),
      });
    });

    it('patches a session lacking the profile id and saves', async () => {
      setupValidApplication();
      await submitApplicationAction(PROFILE_ID);
      expect((mockSessionObj.user as { expertProfileId?: string }).expertProfileId).toBe(
        PROFILE_ID
      );
      expect(mockSave).toHaveBeenCalledOnce();
    });

    it('does not save when the session already holds the profile id', async () => {
      setupValidApplication();
      (mockSessionObj.user as { expertProfileId?: string }).expertProfileId = PROFILE_ID;
      await submitApplicationAction(PROFILE_ID);
      expect(mockSave).not.toHaveBeenCalled();
    });

    it('returns success true', async () => {
      setupValidApplication();
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({ success: true });
    });

    it('succeeds with optional fields empty', async () => {
      setupValidApplication({ certifications: [], workHistory: [] });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({ success: true });
    });

    /**
     * BAL-557 — THE PUBLISHED `correlationId` IS THE AUDIT ROW ID, NOT THE PROFILE ID.
     * MUTATION-PROVEN: revert to `correlationId: expertProfileId` and this goes red.
     */
    it('publishes expert.application_submitted with correlationId = the audit event id', async () => {
      setupValidApplication();
      const { publishNotificationEvent } = await import('@/lib/notifications/publish');
      await submitApplicationAction(PROFILE_ID);
      expect(publishNotificationEvent).toHaveBeenCalledWith('expert.application_submitted', {
        correlationId: AUDIT_EVENT_ID,
        userId: USER_ID,
        applicationId: PROFILE_ID,
      });
    });

    /**
     * BAL-557 fix round 2 — the payload's `applicationId` is built from the repository's OWN
     * resolved `expertProfileId`, not the caller's argument.
     * MUTATION-PROVEN: revert to `applicationId: expertProfileId` and this goes red.
     */
    it('publishes with the resolved expertProfileId from submitResult, not the caller argument', async () => {
      setupValidApplication();
      const resolvedProfileId = 'profile-resolved-by-repo';
      mockSubmitApplication.mockResolvedValue({
        outcome: 'submitted',
        expertProfileId: resolvedProfileId,
        submittedAt: new Date('2026-01-01T00:00:00.000Z'),
        auditEventId: AUDIT_EVENT_ID,
      });
      const { publishNotificationEvent } = await import('@/lib/notifications/publish');
      await submitApplicationAction(PROFILE_ID);
      expect(publishNotificationEvent).toHaveBeenCalledWith('expert.application_submitted', {
        correlationId: AUDIT_EVENT_ID,
        userId: USER_ID,
        applicationId: resolvedProfileId,
      });
    });

    it('returns not_draft outcome mapped to the honest declined refusal on a race', async () => {
      setupValidApplication();
      mockSubmitApplication.mockResolvedValue({
        outcome: 'not_draft',
        expertProfileId: PROFILE_ID,
        currentStatus: 'rejected',
      });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({ success: false, error: DECLINED_APPLICATION_ERROR });
    });

    it('returns not_found outcome mapped to "Application not found" on a race', async () => {
      setupValidApplication();
      mockSubmitApplication.mockResolvedValue({ outcome: 'not_found' });
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({ success: false, error: 'Application not found' });
    });
  });

  describe('error handling', () => {
    it('returns generic error when repository throws', async () => {
      mockFindApplicationWithRelations.mockRejectedValue(new Error('DB connection failed'));
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({
        success: false,
        error: 'Something went wrong submitting your application. Please try again.',
      });
    });

    it('returns generic error when submitApplication throws', async () => {
      setupValidApplication();
      mockSubmitApplication.mockRejectedValue(new Error('Transaction failed'));
      const result = await submitApplicationAction(PROFILE_ID);
      expect(result).toEqual({
        success: false,
        error: 'Something went wrong submitting your application. Please try again.',
      });
    });
  });
});
