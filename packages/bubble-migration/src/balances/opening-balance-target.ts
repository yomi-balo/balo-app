import type {
  LedgerIdempotencyConflictError,
  applyLedgerEntry,
  bubbleMigrationAccountsRepository,
  creditWalletsRepository,
  db,
  deriveIdempotencyKey,
} from '@balo/db';
import type { OpeningLoad } from './plan-opening-balances';

/**
 * `created`: a new wallet entry. `deduped`: the same entry was already posted. `conflict`: the
 * wallet was already opened with a different amount, and nothing was written.
 */
export type OpeningOutcome = 'created' | 'deduped' | 'conflict';

export interface BalanceTarget {
  /** Bubble company id to Balo company id, for the companies that landed. Read-only. */
  readCompanyIdMap(bubbleIds: readonly string[]): Promise<Map<string, string>>;
  postOpeningBalance(load: OpeningLoad): Promise<OpeningOutcome>;
}

export interface BalanceTargetHandle {
  target: BalanceTarget;
  /** Ends the database connection so the process can exit. */
  close(): Promise<void>;
}

/** The `@balo/db` exports the target uses, injected so a unit test can fake them. */
export interface BalanceDb {
  db: Pick<typeof db, 'transaction'>;
  bubbleMigrationAccountsRepository: Pick<
    typeof bubbleMigrationAccountsRepository,
    'readCompanyIdMap'
  >;
  creditWalletsRepository: Pick<typeof creditWalletsRepository, 'ensureForCompany'>;
  applyLedgerEntry: typeof applyLedgerEntry;
  deriveIdempotencyKey: typeof deriveIdempotencyKey;
  LedgerIdempotencyConflictError: typeof LedgerIdempotencyConflictError;
}

/**
 * Each wallet is one transaction: make sure the company has a wallet, then post one `adjustment`
 * entry keyed by the company's Bubble id, so a re-run is a no-op and a changed amount is a
 * conflict rather than a second credit. Wallets are posted one at a time by the caller.
 */
export function createBalanceTarget(deps: BalanceDb): BalanceTarget {
  return {
    readCompanyIdMap: (bubbleIds) =>
      deps.bubbleMigrationAccountsRepository.readCompanyIdMap(bubbleIds),
    postOpeningBalance: async (load) => {
      try {
        return await deps.db.transaction(async (tx) => {
          const wallet = await deps.creditWalletsRepository.ensureForCompany(tx, load.companyId);
          const result = await deps.applyLedgerEntry(tx, {
            walletId: wallet.id,
            entryType: 'adjustment',
            reason: 'adjustment',
            memberId: null,
            amountMinor: load.amountMinor,
            idempotencyKey: deps.deriveIdempotencyKey({
              reason: 'adjustment',
              token: `bubble-opening:${load.bubbleCompanyId}`,
            }),
          });
          return result.deduped ? 'deduped' : 'created';
        });
      } catch (error) {
        if (error instanceof deps.LedgerIdempotencyConflictError) return 'conflict';
        throw error;
      }
    },
  };
}

/**
 * Importing `@balo/db` opens a connection when `DATABASE_URL` is set, so it is loaded here, on
 * first use, and by name only.
 */
export async function openBalanceTarget(): Promise<BalanceTargetHandle> {
  const {
    db: database,
    bubbleMigrationAccountsRepository: accounts,
    creditWalletsRepository: wallets,
    applyLedgerEntry: apply,
    deriveIdempotencyKey: deriveKey,
    LedgerIdempotencyConflictError: ConflictError,
    closeDb,
  } = await import('@balo/db');
  return {
    target: createBalanceTarget({
      db: database,
      bubbleMigrationAccountsRepository: accounts,
      creditWalletsRepository: wallets,
      applyLedgerEntry: apply,
      deriveIdempotencyKey: deriveKey,
      LedgerIdempotencyConflictError: ConflictError,
    }),
    close: closeDb,
  };
}
