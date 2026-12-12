import { describe, it, expect } from 'vitest';
import { ownerIdentityOf } from './owner-identity';

describe('ownerIdentityOf', () => {
  it('joins the first and last name', () => {
    expect(
      ownerIdentityOf({ firstName: 'Sam', lastName: 'Lee', email: 'sam@balo.expert' })
    ).toEqual({
      name: 'Sam Lee',
      firstName: 'Sam',
    });
  });

  it('copes with a missing last name', () => {
    expect(
      ownerIdentityOf({ firstName: ' Sam ', lastName: null, email: 'sam@balo.expert' })
    ).toEqual({
      name: 'Sam',
      firstName: 'Sam',
    });
  });

  it('falls back to the email local part when there is no name', () => {
    expect(
      ownerIdentityOf({ firstName: null, lastName: ' ', email: 'sam.lee@balo.expert' })
    ).toEqual({
      name: 'sam.lee',
      firstName: 'sam.lee',
    });
  });
});
