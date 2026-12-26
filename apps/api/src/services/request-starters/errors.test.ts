import { describe, it, expect } from 'vitest';
import {
  InvalidStarterMatchOutputError,
  RequestStarterMatchError,
  StaleStarterCandidatesError,
} from './errors.js';

describe('request starter match errors', () => {
  it('carries the classified reason and cause', () => {
    const cause = new Error('inner');
    const error = new RequestStarterMatchError('truncated', 'cut off', cause);
    expect(error.reason).toBe('truncated');
    expect(error.cause).toBe(cause);
    expect(error.name).toBe('RequestStarterMatchError');
  });

  it('names the request on a stale run without any model text', () => {
    const error = new StaleStarterCandidatesError('req-1');
    expect(error.name).toBe('StaleStarterCandidatesError');
    expect(error.message).toContain('req-1');
  });

  it('names the request on an invalid output', () => {
    const error = new InvalidStarterMatchOutputError('req-2');
    expect(error.name).toBe('InvalidStarterMatchOutputError');
    expect(error.message).toContain('req-2');
  });
});
