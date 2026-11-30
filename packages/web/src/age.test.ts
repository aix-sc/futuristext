import { describe, expect, it } from 'vitest';
import { ageOn } from './age';

describe('ageOn', () => {
  const now = new Date(2026, 10, 30);
  it('counts the birthday itself', () => expect(ageOn('2008-11-30', now)).toBe(18));
  it('is one less the day before', () => expect(ageOn('2008-12-01', now)).toBe(17));
  it('rejects bad input', () => expect(ageOn('2008/11/30', now)).toBeNull());
});
