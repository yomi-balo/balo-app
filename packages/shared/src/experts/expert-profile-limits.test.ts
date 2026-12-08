import { describe, it, expect } from 'vitest';
import {
  EXPERT_BIO_MAX,
  EXPERT_HEADLINE_MAX,
  EXPERT_INDUSTRIES_MAX,
  EXPERT_LANGUAGES_MAX,
} from './expert-profile-limits';

/**
 * Pins the language/industry caps, so a change to either constant is a deliberate one.
 */
describe('expert profile limits', () => {
  it('caps languages at 10', () => {
    expect(EXPERT_LANGUAGES_MAX).toBe(10);
  });

  it('caps the headline at 100 and the bio at 1000', () => {
    expect(EXPERT_HEADLINE_MAX).toBe(100);
    expect(EXPERT_BIO_MAX).toBe(1000);
  });

  it('caps industries at 20', () => {
    expect(EXPERT_INDUSTRIES_MAX).toBe(20);
  });
});
