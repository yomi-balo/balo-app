'use server';
import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { withAuth } from '@/lib/auth/with-auth';
import { resolveApprovedExpert, APPROVED_EXPERT_REQUIRED_ERROR } from '@/lib/auth/approved-expert';
import { expertsRepository } from '@balo/db';
import {
  EXPERT_BIO_MAX,
  EXPERT_HEADLINE_MAX,
  EXPERT_LANGUAGES_MAX,
  EXPERT_INDUSTRIES_MAX,
} from '@balo/shared/experts';
import { log } from '@/lib/logging';
import { USERNAME_REGEX, RESERVED_USERNAMES, USERNAME_MIN, USERNAME_MAX } from './username-rules';

const saveProfileSchema = z.object({
  headline: z.string().max(EXPERT_HEADLINE_MAX).optional(),
  bio: z.string().max(EXPERT_BIO_MAX).optional(),
  username: z
    .string()
    .min(USERNAME_MIN)
    .max(USERNAME_MAX)
    .regex(USERNAME_REGEX, 'Username must be lowercase letters, numbers, and hyphens')
    .optional()
    .nullable()
    .or(z.literal('')),
  industryIds: z.array(z.string().uuid()).max(EXPERT_INDUSTRIES_MAX).optional(),
  languages: z
    .array(
      z.object({
        languageId: z.string().uuid(),
        proficiency: z.enum(['beginner', 'intermediate', 'advanced', 'native']),
      })
    )
    .max(EXPERT_LANGUAGES_MAX)
    .optional(),
});

export interface SaveProfileInput {
  headline?: string;
  bio?: string;
  username?: string | null;
  industryIds?: string[];
  languages?: Array<{
    languageId: string;
    proficiency: 'beginner' | 'intermediate' | 'advanced' | 'native';
  }>;
}

export interface SaveProfileResult {
  success: boolean;
  error?: string;
}

export const saveProfileAction = withAuth(
  async (session, input: SaveProfileInput): Promise<SaveProfileResult> => {
    try {
      const validated = saveProfileSchema.parse(input);

      const gate = await resolveApprovedExpert(session.user);
      if (!gate.ok) {
        return { success: false, error: APPROVED_EXPERT_REQUIRED_ERROR };
      }

      const expertProfileId = gate.expertProfileId;

      // Check username availability if provided
      const usernameToSave = validated.username || null;
      if (usernameToSave) {
        if (RESERVED_USERNAMES.has(usernameToSave)) {
          return { success: false, error: 'This username is reserved' };
        }
        const isAvailable = await expertsRepository.checkUsernameAvailability(
          usernameToSave,
          expertProfileId
        );
        if (!isAvailable) {
          return { success: false, error: 'Username already taken' };
        }
      }

      // BAL-557 — one transaction under the profile row lock, so this save and a staff edit
      // serialise instead of deadlocking.
      const saveResult = await expertsRepository.saveSettingsProfile(expertProfileId, {
        headline: validated.headline ?? null,
        bio: validated.bio ?? null,
        username: usernameToSave,
        industryIds: validated.industryIds,
        languages: validated.languages,
      });

      if (saveResult.outcome === 'not_found') {
        return { success: false, error: 'Expert profile required' };
      }

      log.info('Expert profile saved', {
        expertProfileId,
        userId: session.user.id,
        hasHeadline: !!validated.headline,
        hasBio: !!validated.bio,
        hasUsername: !!usernameToSave,
      });

      revalidatePath('/expert/settings');

      return { success: true };
    } catch (error) {
      log.error('Failed to save expert profile', {
        userId: session.user.id,
        expertProfileId: session.user.expertProfileId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });

      if (error instanceof z.ZodError) {
        return { success: false, error: error.issues[0]?.message ?? 'Invalid input' };
      }

      return { success: false, error: 'Failed to save profile. Please try again.' };
    }
  }
);
