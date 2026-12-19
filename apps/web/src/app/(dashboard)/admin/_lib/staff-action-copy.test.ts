import { describe, expect, it } from 'vitest';
import { REASON_REQUIRED_ERROR, SAVE_FAILED_ERROR } from './staff-action-copy';

describe('staff action copy', () => {
  it('pins the reason-required string verbatim', () => {
    expect(REASON_REQUIRED_ERROR).toBe('Add a reason so the audit log shows why this changed.');
  });

  it('pins the save-failed string verbatim', () => {
    expect(SAVE_FAILED_ERROR).toBe("Couldn't save that change. Nothing was changed — try again.");
  });
});
