import { describe, it, expect } from 'vitest';
import { possessive } from './possessive';

describe('possessive', () => {
  it.each([
    ['Cloudline Partners', "Cloudline Partners'"],
    ['Acme', "Acme's"],
    ['your agency', "your agency's"],
    ['ACME SYSTEMS', "ACME SYSTEMS'"],
    ['  Northwind  ', "Northwind's"],
  ])('turns %s into %s', (name, expected) => {
    expect(possessive(name)).toBe(expected);
  });
});
