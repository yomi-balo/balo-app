/**
 * The strict zod schema for `briefFacts` at the submit boundary. Lives in the web app, not in
 * `@balo/shared/project-requests`: the bubble-migration invariant bans third-party imports
 * (zod) from everything that subpath reaches.
 */
import { z } from 'zod';
import {
  PROJECT_BRIEF_FACT_CHOICES,
  type ProjectBriefChoiceFactKey,
} from '@balo/shared/project-requests';

type ChoiceValue<K extends ProjectBriefChoiceFactKey> =
  (typeof PROJECT_BRIEF_FACT_CHOICES)[K][number]['value'];

function choiceValues<K extends ProjectBriefChoiceFactKey>(key: K): z.ZodLiteral<ChoiceValue<K>> {
  return z.literal(PROJECT_BRIEF_FACT_CHOICES[key].map((choice) => choice.value));
}

/**
 * The strict schema the submit action parses `briefFacts` with. Refuses an unknown key, an
 * unknown value, and an `assumed` basis on user_count or records_to_move (only the deadline
 * and Salesforce status may be assumed).
 */
export const projectBriefFactsSchema = z.strictObject({
  deadline: z.strictObject({ basis: z.enum(['stated', 'assumed', 'confirmed']) }).optional(),
  salesforce_status: z
    .strictObject({
      value: choiceValues('salesforce_status'),
      basis: z.enum(['stated', 'assumed', 'confirmed']),
    })
    .optional(),
  user_count: z
    .strictObject({
      value: choiceValues('user_count'),
      basis: z.enum(['stated', 'confirmed']),
    })
    .optional(),
  records_to_move: z
    .strictObject({
      value: choiceValues('records_to_move'),
      basis: z.enum(['stated', 'confirmed']),
    })
    .optional(),
});
