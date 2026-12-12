/** The Balo owner as the contact-send surfaces name them. */
export interface OwnerIdentity {
  name: string;
  firstName: string;
}

/**
 * The owner's display and first name from their user row. A row with no name falls back to the
 * local part of their email, so the "{Owner} via Balo" sender line is never blank.
 */
export function ownerIdentityOf(user: {
  firstName: string | null;
  lastName: string | null;
  email: string;
}): OwnerIdentity {
  const first = (user.firstName ?? '').trim();
  const last = (user.lastName ?? '').trim();
  const fallback = user.email.split('@')[0] ?? '';
  const name = [first, last].filter((part) => part.length > 0).join(' ');
  return {
    name: name.length > 0 ? name : fallback,
    firstName: first.length > 0 ? first : fallback,
  };
}
