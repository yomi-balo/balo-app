import { describe, it, expect } from 'vitest';
import { departureRetiresLogin } from './departure';

describe('departureRetiresLogin', () => {
  it('retires a login whose email domain is one of the live domains', () => {
    expect(departureRetiresLogin('dana@cloudpeak.io', ['other.com', 'cloudpeak.io'])).toBe(true);
  });

  it('ignores case and whitespace on both sides', () => {
    expect(departureRetiresLogin('  Dana@CloudPeak.IO ', ['cloudpeak.io'])).toBe(true);
    expect(departureRetiresLogin('dana@cloudpeak.io', ['  @CloudPeak.io. '])).toBe(true);
  });

  it('keeps a login on a subdomain of a live domain', () => {
    expect(departureRetiresLogin('dana@eu.cloudpeak.io', ['cloudpeak.io'])).toBe(false);
  });

  it('keeps a login on a parent of a live domain', () => {
    expect(departureRetiresLogin('dana@cloudpeak.io', ['eu.cloudpeak.io'])).toBe(false);
  });

  it('keeps every login when the agency has no live domains', () => {
    expect(departureRetiresLogin('dana@cloudpeak.io', [])).toBe(false);
  });

  it('keeps a login whose email has no usable domain', () => {
    expect(departureRetiresLogin('not-an-email', ['cloudpeak.io'])).toBe(false);
    expect(departureRetiresLogin('dana@', ['cloudpeak.io'])).toBe(false);
    expect(departureRetiresLogin('@cloudpeak.io', ['cloudpeak.io'])).toBe(false);
  });

  it('keeps a personal login', () => {
    expect(departureRetiresLogin('dana@gmail.com', ['cloudpeak.io'])).toBe(false);
  });
});
