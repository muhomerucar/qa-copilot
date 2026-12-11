import { describe, expect, it } from 'vitest';
import { redactText } from '@qa-copilot/redaction';
import { MAX_RETEST_COMMENT_CHARS, formatRetestComment } from '../index.js';

describe('formatRetestComment', () => {
  const baseInput = {
    retestId: 'a1b2c3',
    outcome: 'fixed' as const,
    environment: 'Chrome 143, macOS 26',
    testedAt: '2026-12-11T13:40:00.000Z',
    note: 'Kupon kodu artık indirimi uyguluyor.',
    screenshots: [
      { filename: 'yeniden-test-a1b2c3-1.png' },
      { filename: 'yeniden-test-a1b2c3-2.png' },
    ],
  };

  it('aynı girdiyle her seferinde birebir aynı Wiki Markup yorumunu üretir', () => {
    const first = formatRetestComment(baseInput);
    const second = formatRetestComment(baseInput);
    expect(first).toBe(second);
    expect(first).toContain('*Yeniden test: Düzelmiş*');
    expect(first).toContain('*Ortam:* Chrome 143, macOS 26');
    expect(first).toContain('*Zaman:*');
    expect(first).toContain('*Not:* Kupon kodu artık indirimi uyguluyor.');
    expect(first).toContain('!yeniden-test-a1b2c3-1.png|thumbnail!');
    expect(first).toContain('!yeniden-test-a1b2c3-2.png|thumbnail!');
    expect(first).toContain('_Test kimliği: yeniden-test-a1b2c3_');
  });

  it('Düzelmemiş sonucunu ve görüntüsüz durumu kimliğiyle yazar', () => {
    const out = formatRetestComment({
      retestId: 'deadbe',
      outcome: 'not-fixed',
      testedAt: '2026-12-11T13:40:00.000Z',
    });
    expect(out).toContain('*Yeniden test: Düzelmemiş*');
    expect(out).toContain('_Test kimliği: yeniden-test-deadbe_');
    expect(out).not.toContain('|thumbnail!');
  });

  it('not içindeki TCKN, e-posta ve ekip kuralını maskeler; 11 haneli sipariş numarasını korur', () => {
    const tckn = '10000000146';
    const orderNumber = '10000000147';
    const email = 'tester@example.test';
    const out = formatRetestComment({
      ...baseInput,
      note: `Müşteri ${email}, TCKN ${tckn}, sipariş ${orderNumber}, kod SIP-987654.`,
      redactionOptions: {
        customRules: [{ name: 'Sipariş', pattern: 'SIP-\\d{6}', placeholderPrefix: 'SIPARIS' }],
      },
    });
    expect(out).not.toContain(tckn);
    expect(out).not.toContain(email);
    expect(out).not.toContain('SIP-987654');
    expect(out).toContain(orderNumber);
    expect(out).toContain('\\[REDACTED:TCKN_1\\]');
    expect(out).toContain('\\[REDACTED:EMAIL_1\\]');
    expect(out).toContain('\\[REDACTED:SIPARIS_1\\]');
    expect(redactText(out).sanitized).toBe(out);
  });

  it('uzunluk sınırında bölünen kişisel veriyi ham bırakmaz', () => {
    const out = formatRetestComment({ ...baseInput, note: `${'a'.repeat(1_990)} tester@example.test` });
    expect(out).not.toContain('tester@');
  });

  it('not içindeki Jira Wiki Markup enjeksiyonunu (makro, dış görsel, kullanıcı etiketi, bağlantı, başlık) kaçışlar', () => {
    const evil = 'Deneme {code} !http://evil.test/x.png! [~admin] [tıkla|http://evil.test]\nh1. Sahte başlık\n----';
    const out = formatRetestComment({
      ...baseInput,
      screenshots: [],
      note: evil,
    });
    expect(out).not.toMatch(/(?<!\\)!http/);
    expect(out).not.toContain('[~admin]');
    expect(out).not.toMatch(/(?<!\\)\{code\}/);
    expect(out).not.toMatch(/(?<!\\)\[tıkla/);
    expect(out).toContain('\n\\h1. Sahte başlık');
    expect(out).toContain('\n\\----');
  });

  it('uzun yorumu satır sınırında keser ama ek göndermelerini ve test kimliğini korur', () => {
    const steps = Array.from({ length: 80 }, (_, idx) => `Adım ${idx + 1} ${'uzun tekrar '.repeat(15)}`);
    const out = formatRetestComment({
      ...baseInput,
      steps,
      requests: ['POST /api/kupon: 200'],
      zipFilename: 'yeniden-test-a1b2c3.zip',
    });
    expect(out.length).toBeLessThanOrEqual(MAX_RETEST_COMMENT_CHARS);
    expect(out).toContain('_Test kimliği: yeniden-test-a1b2c3_');
    expect(out.endsWith([
      '\n…\n',
      '!yeniden-test-a1b2c3-1.png|thumbnail!',
      '!yeniden-test-a1b2c3-2.png|thumbnail!',
      'Günlükler: [^yeniden-test-a1b2c3.zip]',
      '_Test kimliği: yeniden-test-a1b2c3_',
    ].join('\n'))).toBe(true);
  });
});
