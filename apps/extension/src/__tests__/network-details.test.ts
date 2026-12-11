import { describe, expect, it } from 'vitest';
import { CAPTURED_BODY_LIMIT_CHARS, MAX_NETWORK_DETAIL_BODY_BYTES } from '@qa-copilot/core';
import { captureRequestBody, captureXhrResponse, collectNetworkDetails, readNetworkText } from '../network-details.js';

describe('ayrıntılı ağ yakalaması', () => {
  it('JSON gövdesini ve başlık sırlarını maskeler, sipariş numarasını korur', () => {
    const result = collectNetworkDetails(
      'https://api.example.test/orders',
      { authorization: ['Bearer', 'sample', 'secret'].join(' '), 'x-request-id': 'req-test-42' },
      { state: 'captured', text: JSON.stringify({ password: 'demo-password', order: '12345678901' }) },
      { 'set-cookie': 'session=sample-value', 'content-type': 'application/json' },
      { state: 'captured', text: '{"email":"tester@example.test"}' },
    );
    expect(result.requestHeaders?.authorization).toContain('[REDACTED:');
    expect(result.requestHeaders?.['x-request-id']).toBe('req-test-42');
    expect(result.responseHeaders?.['set-cookie']).toContain('[REDACTED:');
    expect(result.requestBody).toContain('12345678901');
    expect(JSON.stringify(result)).not.toMatch(/demo-password|sample-value|tester@example\.test/);
  });

  it('boş, erişilemeyen ve büyük gövdeleri ayrı döndürür', async () => {
    await expect(readNetworkText(new Response(null))).resolves.toEqual({ state: 'empty' });
    await expect(readNetworkText(new Response('data: stream', { headers: { 'content-type': 'text/event-stream' } })))
      .resolves.toEqual({ state: 'unavailable' });
    const wide = new Response('ş'.repeat(MAX_NETWORK_DETAIL_BODY_BYTES));
    await expect(readNetworkText(wide)).resolves.toEqual({ state: 'too-large' });
  });

  it.each([
    ['application/xml; charset=utf-8', '<durum>Hazır</durum>'],
    ['application/soap+xml', '<durum>Hazır</durum>'],
    ['text/html', '<h1>Sunucu hatası</h1>'],
    ['text/json', '{"durum":"Hazır"}'],
    ['application/problem+json', '{"title":"Hata"}'],
    [null, '{"durum":"Hazır"}'],
  ])('metin gövdesi okunur: %s', async (type, text) => {
    const body = new TextEncoder().encode(text);
    const response = new Response(body, { status: 500, headers: type ? { 'content-type': type } : {} });
    await expect(readNetworkText(response)).resolves.toEqual({ state: 'captured', text });
    const xhr = { status: 500, responseType: '', responseText: text, getResponseHeader: (name: string) => name === 'content-type' ? type : null };
    expect(captureXhrResponse(xhr as unknown as XMLHttpRequest)).toEqual({ state: 'captured', text });
  });

  it('giriş servisinin kimlik bilgileri sayfadan çıkmadan maskelenir; kullanıcının diğer alanları okunur', () => {
    const result = collectNetworkDetails(
      'https://auth.example.test/login?access_token=demo-sorgu-sirri&kaynak=web',
      { 'x-auth-token': 'demo-baslik-sirri', accept: 'application/json' },
      { state: 'captured', text: JSON.stringify({ kullanici: 'demo', password: 'demo-parola', otp: '482913' }) },
      {},
      { state: 'captured', text: JSON.stringify({ access_token: 'demo-erisim', refresh_token: 'demo-yenileme', rol: 'testci' }) },
    );
    expect(JSON.stringify(result)).not.toMatch(/demo-(?:sorgu-sirri|baslik-sirri|parola|erisim|yenileme)|482913/);
    expect(result.requestBody).toContain('"kullanici":"demo"');
    expect(result.responseBody).toContain('"rol":"testci"');
    expect(result.requestQuery).toContain('kaynak=web');
    expect(result.requestHeaders?.accept).toBe('application/json');
  });

  it('sınırı aşan hata yanıtının yalnız başı saklanır; başarılı yanıt bütün bırakılır', async () => {
    const huge = `<h1>Bad Gateway</h1>${'x'.repeat(MAX_NETWORK_DETAIL_BODY_BYTES)}`;
    const body = await readNetworkText(new Response(huge, { status: 502 }), { keepStart: true });
    expect(body).toEqual({ state: 'too-large', text: huge.slice(0, CAPTURED_BODY_LIMIT_CHARS) });
    const xhr = (status: number) => ({ status, responseType: '', responseText: huge, getResponseHeader: () => null }) as unknown as XMLHttpRequest;
    expect(captureXhrResponse(xhr(502))).toEqual(body);
    expect(captureXhrResponse(xhr(200))).toEqual({ state: 'too-large' });
  });

  it('ikili istek gövdesi okunmaz, yalnız boyutu yazılır; gövdesiz istek boştur', () => {
    expect(captureRequestBody(new Uint8Array(10))).toEqual({ state: 'unavailable', text: '[ikili gövde: 10 bayt]' });
    expect(captureRequestBody(new Blob(['abc']))).toEqual({ state: 'unavailable', text: '[ikili gövde: 3 bayt]' });
    expect(captureRequestBody(undefined)).toEqual({ state: 'empty' });
  });

  it('yanıtın karakter kümesi korunur; tanınmayan küme UTF-8 okunur', async () => {
    const latin5 = new Response(new Uint8Array([0xde, 0x69, 0xfe, 0x6c, 0x69]), { headers: { 'content-type': 'text/plain; charset=iso-8859-9' } });
    await expect(readNetworkText(latin5)).resolves.toEqual({ state: 'captured', text: 'Şişli' });
    const unknown = new Response('Şişli', { headers: { 'content-type': 'text/plain; charset=yok-boyle' } });
    await expect(readNetworkText(unknown)).resolves.toEqual({ state: 'captured', text: 'Şişli' });
  });

  it('negatif: ikili içerik türü bildirilse de bildirilmese de saklanmaz; boş yanıt boş sayılır', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]);
    const unavailable = { state: 'unavailable' };
    await expect(readNetworkText(new Response(png, { headers: { 'content-type': 'image/png' } }))).resolves.toEqual(unavailable);
    await expect(readNetworkText(new Response(png))).resolves.toEqual(unavailable);
    await expect(readNetworkText(new Response(new Uint8Array([0x61, 0, 0x62])))).resolves.toEqual(unavailable);
    await expect(readNetworkText(new Response(new Uint8Array()))).resolves.toEqual({ state: 'empty' });
  });

  it('formun biçimi ne olursa olsun maskeli alanları taşır', async () => {
    const fields = new URLSearchParams([['pass', 'test-pass-value'], ['siparis', '12345678901']]);
    const form = new FormData();
    form.append('otp', 'test-otp-value');
    form.append('siparis', '12345678901');
    for (const request of [
      captureRequestBody(fields), captureRequestBody(form),
      captureRequestBody(fields.toString(), 'application/x-www-form-urlencoded;charset=UTF-8'),
      await readNetworkText(new Request('https://shop.example.test/orders', { method: 'POST', body: fields })),
    ]) {
      const response = await readNetworkText(new Response(fields));
      const result = collectNetworkDetails('https://shop.example.test/orders', {}, request, {}, response);
      expect(result.bodyCapture).toMatchObject({ requestForm: true, responseForm: true });
      expect(JSON.stringify(result)).not.toMatch(/test-pass-value|test-otp-value/);
      expect(result.requestBody).toContain('siparis=12345678901');
      expect(result.responseBody).toContain('siparis=12345678901');
    }
  });
});
