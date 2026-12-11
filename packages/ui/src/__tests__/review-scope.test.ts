import { describe, expect, it } from 'vitest';
import { privacyReviewState, reviewScopeKey } from '../review-scope.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

const ALL = { screenshot: true, errors: true, steps: true, files: true };

describe('reviewScopeKey: gizlilik kontrolünün hangi kapsam için yapıldığını tanımlar', () => {
  const base = createSampleEvidenceBundle('data:image/png;base64,AAAA');

  it('aynı paket ve seçim için kararlıdır; kısadır (şemadaki 64 sınırının altında)', () => {
    expect(reviewScopeKey(base, ALL)).toBe(reviewScopeKey(structuredClone(base), { ...ALL }));
    expect(reviewScopeKey(base, ALL).length).toBeLessThanOrEqual(64);
  });

  it('paket kimliği, her kategori seçimi, dosya kümesi ve olay sayıları kapsamı değiştirir', () => {
    const key = reviewScopeKey(base, ALL);
    expect(reviewScopeKey({ ...base, id: 'baska' }, ALL)).not.toBe(key);
    for (const k of ['screenshot', 'errors', 'steps', 'files'] as const) {
      expect(reviewScopeKey(base, { ...ALL, [k]: false }), `${k} seçimi`).not.toBe(key);
    }
    expect(reviewScopeKey({ ...base, files: base.files.slice(1) }, ALL), 'dosya çıkarıldı').not.toBe(key);
    expect(
      reviewScopeKey({ ...base, files: [...base.files, { ...base.files[0]!, id: 'yeni-dosya' }] }, ALL),
      'dosya eklendi',
    ).not.toBe(key);
    expect(reviewScopeKey({ ...base, steps: base.steps.slice(1) }, ALL), 'adım sayısı').not.toBe(key);
    expect(reviewScopeKey({ ...base, networkErrors: [] }, ALL), 'ağ hatası sayısı').not.toBe(key);
    expect(reviewScopeKey({ ...base, consoleErrors: [] }, ALL), 'konsol hatası sayısı').not.toBe(key);
  });
});

describe('reviewScopeKey: not ve maskeleme kuralları', () => {
  const base = { ...createSampleEvidenceBundle('data:image/png;base64,AAAA'), userNote: 'Kupon hata verdi' };
  const ON = { enableBuiltinTckn: true, enableBuiltinIban: true, enableBuiltinCreditCard: true, enableBuiltinJwt: true };
  const key = (note: string | undefined, rules: Parameters<typeof reviewScopeKey>[3] = ON) =>
    reviewScopeKey({ ...base, userNote: note }, ALL, false, rules);

  it('not değişince, eklenince ve silinince kapsam değişir; yalnızca boşluk farkı değiştirmez', () => {
    expect(key('Müşteri Ayşe Yılmaz, oda 412')).not.toBe(key('Kupon hata verdi'));
    expect(key(undefined)).not.toBe(key('Kupon hata verdi'));
    expect(key('  ')).toBe(key(undefined));
    expect(key('Kupon hata verdi ')).toBe(key('Kupon hata verdi'));
  });

  it('herhangi bir kural kapatılınca ya da ekip kuralı değişince kapsam değişir', () => {
    const open = key('not');
    for (const rule of Object.keys(ON)) expect(key('not', { ...ON, [rule]: false }), rule).not.toBe(open);
    expect(key('not', { ...ON, customRules: [{ name: 'Müşteri no', pattern: 'M-\\d+', placeholderPrefix: 'MUSTERI' }] })).not.toBe(open);
    expect(key('not', { ...ON })).toBe(open);
  });

  it('maskelenmiş saklanan not aynı anahtarı verir (panel yeniden açılınca onay düşmez)', () => {
    expect(key('Test: [REDACTED:EMAIL_2] ile denendi')).toBe(key('Test: tester@example.test ile denendi'));
  });
});

describe('privacyReviewState', () => {
  it('kontrol yoksa pending, aynı kapsamsa done, kapsam değiştiyse stale', () => {
    expect(privacyReviewState(null, 'k1')).toBe('pending');
    expect(privacyReviewState(undefined, 'k1')).toBe('pending');
    expect(privacyReviewState('', 'k1')).toBe('pending');
    expect(privacyReviewState('k1', 'k1')).toBe('done');
    expect(privacyReviewState('k0', 'k1')).toBe('stale');
  });
});
