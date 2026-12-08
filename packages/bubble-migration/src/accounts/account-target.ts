import type { bubbleMigrationAccountsRepository } from '@balo/db';

/** The slice of the account-loader repository the apply step uses, so unit tests can fake it. */
export type AccountTarget = Pick<
  typeof bubbleMigrationAccountsRepository,
  | 'ensureIdMap'
  | 'findAnyLiveWorkosId'
  | 'findUsersByLegacyIds'
  | 'findLiveUsersByEmails'
  | 'upsertUser'
  | 'upsertCompanyWithMembers'
>;

export interface AccountTargetHandle {
  target: AccountTarget;
  /** Ends the database connection so the process can exit. */
  close(): Promise<void>;
}

/**
 * Importing `@balo/db` opens a connection when `DATABASE_URL` is set, so this is the only place it
 * is loaded and it runs only once every apply guard has passed. A dry run never calls it.
 */
export async function openAccountTarget(): Promise<AccountTargetHandle> {
  const { bubbleMigrationAccountsRepository: target, closeDb } = await import('@balo/db');
  return { target, close: closeDb };
}
