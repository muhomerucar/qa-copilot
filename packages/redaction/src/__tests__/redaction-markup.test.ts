import { describe, expect, it } from 'vitest';
import { redactText } from '../engine.js';

const mask = (text: string) => redactText(text).sanitized;

describe('XML ve HTML gövdesindeki sırlar', () => {
  it.each([
    ['öğe metni', '<login><password>gizli-deger</password><user>ayse</user></login>', '<user>ayse</user>'],
    ['ad alanı ve öznitelik', '<ws:AccessToken type="x">gizli-deger</ws:AccessToken>', '</ws:AccessToken>'],
    ['CDATA', '<sifre><![CDATA[gizli-deger]]></sifre>', ']]></sifre>'],
    ['kesik gövde', '<soap><parola>gizli-deger', '<soap><parola>'],
    ['parola kutusu', '<input class="a" type="password" value="gizli-deger">', 'class="a"'],
    ['öznitelik sırası', "<input value='gizli-deger' name='csrf_token' type='hidden'/>", "name='csrf_token'"],
    ['tırnaksız değer', '<input name=otp value=gizli-deger>', 'name=otp'],
    ['sayfa belirteci', '<meta name="csrf-token" content="gizli-deger" />', 'name="csrf-token"'],
  ])('%s maskelenir', (_name, body, kept) => {
    const masked = mask(body);
    expect(masked).not.toContain('gizli-deger');
    expect(masked).toContain('[REDACTED:JSON_SECRET_1]');
    expect(masked).toContain(kept);
  });

  it.each([
    '<tokenCount>12</tokenCount><passenger>Deneme</passenger>',
    '<orderId>12345678901</orderId>',
    '<token>\n  <id>7</id>\n</token>',
    '<input type="text" name="sehir" value="Ankara"><meta name="description" content="Ödeme sayfası">',
    'a < b ve şifre alanı > c',
  ])('negatif: %s olduğu gibi kalır', (body) => {
    expect(mask(body)).toBe(body);
  });

  it('kötü niyetli uzun metinde takılmaz', () => {
    const start = performance.now();
    for (const part of ['<password ', '<input name=', '<a:', '<sifre>', '<input value="']) mask(part.repeat(6000));
    mask(`<${'a'.repeat(60_000)}`);
    mask(`<input ${' '.repeat(60_000)}`);
    expect(performance.now() - start).toBeLessThan(2500);
  });
});
