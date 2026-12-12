import { describe, it, expect } from 'vitest';
import { CONTACT_LANDINGS } from '@balo/shared/project-requests';
import { contactLandingPath, isContactLandingPath } from './return-to';
import { isValidReturnTo } from '@/lib/auth/route-config';

const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
const REL_ID = '22222222-2222-4222-8222-222222222222';

describe('contactLandingPath', () => {
  it.each([
    ['accept', `/projects/${REQUEST_ID}/proposal/${REL_ID}?accept=1&from=contact`],
    ['changes', `/projects/${REQUEST_ID}/proposal/${REL_ID}?changes=1`],
    ['share', `/projects/${REQUEST_ID}/proposal/${REL_ID}?share=1`],
    ['message', `/projects/${REQUEST_ID}?thread=${REL_ID}&open=message`],
    ['call', `/projects/${REQUEST_ID}?thread=${REL_ID}&open=call`],
    ['project', `/projects/${REQUEST_ID}?thread=${REL_ID}`],
  ] as const)('builds the %s path', (action, expected) => {
    expect(contactLandingPath(action, REQUEST_ID, REL_ID)).toBe(expected);
  });

  it('builds paths that are accepted by both allowlists for every landing', () => {
    for (const action of CONTACT_LANDINGS) {
      const path = contactLandingPath(action, REQUEST_ID, REL_ID);
      expect(isContactLandingPath(path)).toBe(true);
      expect(isValidReturnTo(path)).toBe(true);
    }
  });
});

describe('isContactLandingPath', () => {
  it('accepts a path with upper-case UUIDs', () => {
    const path = contactLandingPath('accept', REQUEST_ID.toUpperCase(), REL_ID.toUpperCase());
    expect(isContactLandingPath(path)).toBe(true);
  });

  it.each([
    ['a non-UUID request id', `/projects/not-a-uuid/proposal/${REL_ID}?accept=1&from=contact`],
    ['a non-UUID relationship id', `/projects/${REQUEST_ID}/proposal/abc?changes=1`],
    ['an extra segment', `/projects/${REQUEST_ID}/proposal/${REL_ID}/extra?changes=1`],
    ['an extra query parameter', `/projects/${REQUEST_ID}/proposal/${REL_ID}?changes=1&x=1`],
    ['accept without from=contact', `/projects/${REQUEST_ID}/proposal/${REL_ID}?accept=1`],
    [
      'a project path with an extra query parameter',
      `/projects/${REQUEST_ID}?thread=${REL_ID}&x=1`,
    ],
    ['a project path with a non-UUID thread', `/projects/${REQUEST_ID}?thread=abc`],
    ['an unknown open value', `/projects/${REQUEST_ID}?thread=${REL_ID}&open=admin`],
    ['a protocol-relative url', '//evil.example/projects'],
    ['an absolute url', `https://evil.example/projects/${REQUEST_ID}?thread=${REL_ID}&open=call`],
    ['a foreign path', '/dashboard'],
    ['an expert apply path', '/expert/apply'],
    ['a trailing newline', `/projects/${REQUEST_ID}?thread=${REL_ID}&open=call\n`],
    ['an empty string', ''],
  ])('rejects %s', (_label, path) => {
    expect(isContactLandingPath(path)).toBe(false);
  });
});
