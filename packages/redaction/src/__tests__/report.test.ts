import { describe, expect, it } from 'vitest';
import { countMaskedValues, groupRedactionFindings, redactObject } from '../index.js';

describe('countMaskedValues: geçiş değil farklı veri sayılır', () => {
  it('aynı TCKN üç yerde geçse de bir veridir', () => {
    const { report } = redactObject({ a: 'TCKN 10000000146', b: 'TCKN 10000000146', c: ['TCKN 10000000146'] });
    expect(report.totalRedactions).toBe(3);
    expect(countMaskedValues(report)).toBe(1);
    expect(groupRedactionFindings(report.findings)[0]).toMatchObject({ count: 3 });
  });

  it('negatif: iki farklı e-posta iki veridir', () => {
    const { report } = redactObject({ a: 'ali@test.internal', b: 'veli@test.internal' });
    expect(countMaskedValues(report)).toBe(2);
  });

  it('bulgu listesi taşımayan raporda toplam sayı kullanılır', () => {
    expect(countMaskedValues({ totalRedactions: 7, byCategory: { EMAIL: 7 }, findings: [] })).toBe(7);
  });
});
