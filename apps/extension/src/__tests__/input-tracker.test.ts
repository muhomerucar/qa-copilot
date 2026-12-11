import { describe, expect, it } from 'vitest';
import { createInputTracker } from '../input-tracker.js';

describe('createInputTracker — alan değişikliği', () => {
  it('pozitif: birçok tuş vuruşu odak çıkınca bir kez kaydedilir', () => {
    const tracker = createInputTracker<object>();
    const field = {};
    tracker.markInput(field);
    tracker.markInput(field);
    expect(tracker.consume(field)).toBe(true);
    expect(tracker.consume(field)).toBe(false);
  });

  it('negatif: change ile kaydedilen alan odak çıkınca yinelenmez', () => {
    const tracker = createInputTracker<object>();
    const field = {};
    tracker.markInput(field);
    tracker.consume(field); // change
    expect(tracker.consume(field)).toBe(false); // focusout
  });

  it('negatif: değer girilmeden odak kaybı adım üretmez; alanlar birbirinden bağımsızdır', () => {
    const tracker = createInputTracker<object>();
    const a = {};
    const b = {};
    expect(tracker.consume(a)).toBe(false);
    tracker.markInput(a);
    tracker.markInput(b);
    expect(tracker.consume(a)).toBe(true);
    expect(tracker.consume(b)).toBe(true);
  });
});
