import { describe, expect, it } from 'vitest';
import { isAutoReply } from './auto-reply.js';

describe('isAutoReply', () => {
  it.each([
    ['Auto-Submitted: auto-replied', { 'Auto-Submitted': 'auto-replied' }, true],
    ['Auto-Submitted: auto-generated', { 'Auto-Submitted': 'auto-generated' }, true],
    ['Auto-Submitted: no', { 'Auto-Submitted': 'no' }, false],
    ['Auto-Submitted: No (case)', { 'Auto-Submitted': ' No ' }, false],
    ['X-Autoreply present', { 'X-Autoreply': 'yes' }, true],
    ['X-Autorespond present', { 'X-Autorespond': '' }, true],
    ['Precedence: bulk', { Precedence: 'bulk' }, true],
    ['Precedence: junk', { Precedence: 'junk' }, true],
    ['Precedence: auto_reply', { Precedence: 'auto_reply' }, true],
    ['Precedence: list', { Precedence: 'list' }, false],
    ['no relevant headers', { Received: 'from x' }, false],
    ['no headers at all', {}, false],
  ])('%s → %s', (_label, headers, expected) => {
    expect(isAutoReply(headers)).toBe(expected);
  });

  it('ignores header-name case', () => {
    expect(isAutoReply({ 'AUTO-SUBMITTED': 'auto-replied' })).toBe(true);
    expect(isAutoReply({ 'x-autoreply': '1' })).toBe(true);
    expect(isAutoReply({ precedence: 'BULK' })).toBe(true);
  });

  it('reads an array-valued header', () => {
    expect(isAutoReply({ 'Auto-Submitted': ['no', 'auto-replied'] })).toBe(true);
    expect(isAutoReply({ 'Auto-Submitted': ['no'] })).toBe(false);
  });
});
