import { describe, expect, it } from 'vitest';
import { REPLY_PROMISE_COPY, expertReplyLine } from './reply-promise';

describe('REPLY_PROMISE_COPY', () => {
  it('promises a two-hour reply window', () => {
    expect(REPLY_PROMISE_COPY.replyWithin).toBe('within 2 hours');
  });
});

describe('expertReplyLine', () => {
  it('names the expert and carries the shared promise', () => {
    expect(expertReplyLine('Priya')).toBe('Priya usually replies within 2 hours');
  });

  it('reads the promise from the constant', () => {
    expect(expertReplyLine('Sam')).toContain(REPLY_PROMISE_COPY.replyWithin);
  });
});
