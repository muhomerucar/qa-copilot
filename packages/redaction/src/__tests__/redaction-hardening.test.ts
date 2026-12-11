import { describe, expect, it } from 'vitest';
import { EvidenceBundleSchema, type EvidenceBundle } from '@qa-copilot/core';
import { redactEvidenceBundle, redactNetworkDetails, redactText } from '../index.js';

function bundleWithUrl(url: string): EvidenceBundle {
  return {
    id: 'b',
    createdAt: '2026-12-03T18:00:00.000Z',
    channel: 'web',
    environment: { platform: 'web', browser: 'Chrome 131', url },
    steps: [],
    networkErrors: [],
    consoleErrors: [],
    files: [],
    noiseFilteredCount: 0,
  };
}

describe('Canlı ağ ayrıntılarının maskelemesi', () => {
  it('kodlanmış hassas form alanlarını maskeler ve yinelenen siparişleri korur', () => {
    const input = new URLSearchParams([
      ['pass', 'sentetik-parola'], ['şifre', 'sentetik-sifre'], ['user[otp]', 'sentetik-kod'],
      ['one-time-code', 'sentetik-tek-kod'], ['order', '12345678901'], ['order', 'gün içi'],
      ['passenger', 'yolcu'], ['display', 'b+1@example.test'],
    ]);
    const { requestBody } = redactNetworkDetails({
      bodyCapture: { request: 'captured', response: 'empty', requestForm: true },
      requestBody: input.toString(),
    });
    const parsed = new URLSearchParams(requestBody);
    for (const name of ['pass', 'şifre', 'user[otp]', 'one-time-code']) {
      expect(parsed.get(name)).toMatch(/^\[REDACTED:JSON_SECRET_\d+\]$/);
    }
    expect(parsed.getAll('order')).toEqual(['12345678901', 'gün içi']);
    expect(parsed.get('passenger')).toBe('yolcu');
    expect(parsed.get('display')).toBe('[REDACTED:EMAIL_1]');
  });

  it('sorgu dizesinde hassas parametreler maskelenir, masum parametreler aynen kalır', () => {
    const { requestQuery } = redactNetworkDetails({
      bodyCapture: { request: 'empty', response: 'empty' },
      requestQuery: new URLSearchParams([['access_token', 'sentetik-erisim'], ['eposta', 'a@example.test'], ['order', '12345678901'], ['tokenCount', '3']]).toString(),
    });
    expect(requestQuery).not.toMatch(/sentetik-erisim|example\.test/);
    expect(new URLSearchParams(requestQuery).get('order')).toBe('12345678901');
    expect(new URLSearchParams(requestQuery).get('tokenCount')).toBe('3');
  });

  it('yeni ekip kuralı boyutu artırınca paket geçerli kalır ve küçük ayrıntılar korunur', () => {
    const bundle: EvidenceBundle = {
      ...bundleWithUrl('https://shop.example.test'),
      networkRequests: [{
        id: 'req1', timestamp: '2026-12-09T11:20:07.000Z', method: 'GET', status: 200, url: 'https://shop.example.test/orders',
        bodyCapture: { request: 'empty', response: 'captured' },
        responseHeaders: { 'x-large': 'R5.'.repeat(120), 'x-request-id': 'test-id-42' },
        responseBody: 'R5.'.repeat(12_000),
      }],
    };
    expect(EvidenceBundleSchema.safeParse(bundle).success).toBe(true);
    const { sanitized } = redactEvidenceBundle(bundle, {
      customRules: [{ name: 'Ekip referansı', pattern: 'R5', placeholderPrefix: 'REF' }],
    });
    expect(EvidenceBundleSchema.safeParse(sanitized).success).toBe(true);
    expect(sanitized.networkRequests?.[0]).toMatchObject({
      responseHeaders: { 'x-request-id': 'test-id-42' }, bodyCapture: { response: 'too-large' },
    });
    expect(sanitized.networkRequests?.[0]).not.toHaveProperty('responseBody');
    expect(sanitized.networkRequests?.[0]?.responseHeaders).not.toHaveProperty('x-large');
  });
});

describe('Özel regex kuralları — ReDoS koruması', () => {
  const evil = 'a'.repeat(40) + '!';

  it('negatif: iç içe niceleyici (a+)+ kuralı atlanır, metin hızlıca ve değişmeden döner', () => {
    const t = Date.now();
    const { sanitized } = redactText(evil, {
      customRules: [{ name: 'EVIL', pattern: '^(a+)+$', placeholderPrefix: 'X' }],
    });
    expect(Date.now() - t).toBeLessThan(500);
    expect(sanitized).toBe(evil);
  });

  it('negatif: (.*)* ve (\\w+\\s?)* gibi desenler de atlanır', () => {
    for (const pattern of ['(.*)*x', '^(\\w+\\s?)*$', '(a{1,5})+$']) {
      const t = Date.now();
      redactText(evil, { customRules: [{ name: 'EVIL', pattern, placeholderPrefix: 'X' }] });
      expect(Date.now() - t).toBeLessThan(500);
    }
  });

  it('negatif: 200 karakterden uzun desen atlanır', () => {
    const { sanitized } = redactText('abc', {
      customRules: [{ name: 'LONG', pattern: 'a'.repeat(201), placeholderPrefix: 'X' }],
    });
    expect(sanitized).toBe('abc');
  });

  it('pozitif: güvenli desen (sabit tekrarlı (\\d{4}-){3} ve karakter sınıflı ([0-9+]){4,}) yanlışlıkla reddedilmez', () => {
    const { sanitized } = redactText('Müşteri M-87654321 Kod 1234-5678-9012-3456 Tel +9055', {
      customRules: [
        { name: 'MUSTERI', pattern: '\\b(?:M|AB)-[0-9]{2,8}\\b', placeholderPrefix: 'CUSTOMER_ID' },
        { name: 'SABIT_KOD', pattern: '\\b(\\d{4}-){3}\\d{4}\\b', placeholderPrefix: 'CODE' },
        { name: 'PLUS_REF', pattern: '([0-9+]){5}', placeholderPrefix: 'PLUS' },
      ],
    });
    expect(sanitized).toBe(
      'Müşteri [REDACTED:CUSTOMER_ID_1] Kod [REDACTED:CODE_1] Tel [REDACTED:PLUS_1]',
    );
  });

  it('negatif: karakter sınıfında parantez hilesi, (a+){10} ve 50+ grup atlatma denemesi reddedilir', () => {
    const fiftyGroupsBypass = `${'(a)'.repeat(50)}(a+)+`;
    for (const pattern of ['([a-z)]+)+', '(a+){10}', fiftyGroupsBypass]) {
      const t = Date.now();
      const { sanitized } = redactText(evil, {
        customRules: [{ name: 'BYPASS', pattern, placeholderPrefix: 'X' }],
      });
      expect(Date.now() - t).toBeLessThan(500);
      expect(sanitized).toBe(evil);
    }
  });
});

describe('URL sorgu maskeleme — yalnızca hassas parametre değişir', () => {
  it('pozitif: token maskelenir; diğer parametrelerin ham kodlaması ve fragment korunur', () => {
    const url = 'https://a.test/x?token=abc999&redirect=a%26b%3Dc&q=%C3%A7ay#bolum-2';
    const { sanitized } = redactEvidenceBundle(bundleWithUrl(url));
    expect(sanitized.environment.url).toBe(
      'https://a.test/x?token=[REDACTED:QUERY_SECRET_1]&redirect=a%26b%3Dc&q=%C3%A7ay#bolum-2',
    );
  });

  it('pozitif: kodlanmış hassas değer çözülüp maskelenir, anahtar büyük/küçük harf duyarsız', () => {
    const { sanitized, report } = redactEvidenceBundle(
      bundleWithUrl('https://a.test/x?API_KEY=s%40cret%2B1&page=2'),
    );
    expect(sanitized.environment.url).not.toContain('cret');
    expect(sanitized.environment.url).toContain('page=2');
    expect(report.totalRedactions).toBe(1);
  });

  it('negatif: hassas parametre yoksa URL birebir aynı kalır', () => {
    const url = 'https://a.test/x?redirect=a%26b%3Dc&q=%C3%A7ay';
    expect(redactEvidenceBundle(bundleWithUrl(url)).sanitized.environment.url).toBe(url);
  });

  it('pozitif: suffix tabanlı query anahtarları (userPassword, client_secret) decode edilip QUERY_SECRET olarak maskelenir', () => {
    const { sanitized, report } = redactEvidenceBundle(
      bundleWithUrl('https://a.test/x?userPassword=p%40ss1&client_secret=sec%2B2&tokenCount=5'),
    );
    expect(sanitized.environment.url).toBe(
      'https://a.test/x?userPassword=[REDACTED:QUERY_SECRET_1]&client_secret=[REDACTED:QUERY_SECRET_2]&tokenCount=5',
    );
    expect(report.totalRedactions).toBe(2);
  });

  it('negatif: boş değerli token= maskelenmez; "tokenizer=fast" korunur', () => {
    const url = 'https://a.test/x?token=&tokenizer=fast';
    expect(redactEvidenceBundle(bundleWithUrl(url)).sanitized.environment.url).toBe(url);
  });
});

describe('TR telefon — prefix’siz yazım kararı', () => {
  it('pozitif: ayraçlı 532 123 45 67 ve 532-123-45-67 maskelenir', () => {
    const { sanitized } = redactText('Tel 532 123 45 67 / 533-765-43-21');
    expect(sanitized).toBe('Tel [REDACTED:PHONE_TR_1] / [REDACTED:PHONE_TR_2]');
  });

  it('negatif: ayraçsız 10 haneli numara (sipariş/takip no olabilir) korunur', () => {
    const input = 'Sipariş 5321234567 ve tarih 2026 12 03';
    expect(redactText(input).sanitized).toBe(input);
  });

  it('negatif: 5 ile başlamayan veya fazladan rakamlı ayraçlı numara korunur', () => {
    const input = 'ref 432 123 45 67 ve 532 123 45 678';
    expect(redactText(input).sanitized).toBe(input);
  });
});
