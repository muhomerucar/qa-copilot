import { describe, expect, it, vi } from 'vitest';
import { redactText } from '@qa-copilot/redaction';
import { clipStepValue, describeFieldStep, isSensitiveInput, type InputFieldMeta } from '../capture-guard.js';

const label = (meta: InputFieldMeta, value: string) => describeFieldStep(meta, () => value).label;

describe('describeFieldStep — girilen değer adımda görünür', () => {
  it('alan adını label > aria-label > placeholder > name > id sırasıyla seçer', () => {
    const all = { type: 'text', labelText: 'E-posta: *', ariaLabel: 'Posta', placeholder: 'ornek', name: 'mail', id: 'f1' };
    expect(label(all, 'ali')).toBe("E-posta alanına 'ali' değeri girildi");
    expect(label({ ...all, labelText: undefined }, 'ali')).toBe("Posta alanına 'ali' değeri girildi");
    expect(label({ ...all, labelText: ' ', ariaLabel: undefined }, 'ali')).toBe("ornek alanına 'ali' değeri girildi");
    expect(label({ type: 'text', name: 'mail', id: 'f1' }, 'ali')).toBe("mail alanına 'ali' değeri girildi");
    expect(label({ type: 'text', id: 'f1' }, 'ali')).toBe("f1 alanına 'ali' değeri girildi");
    expect(label({ type: 'text' }, 'ali')).toBe("Adsız alanına 'ali' değeri girildi");
  });

  it('boşluk, satır sonu ve görünmez karakterleri sadeleştirir; boş değeri temizlendi sayar', () => {
    expect(label({ type: 'text', labelText: 'Ad' }, '  Ayşe \n\t Öz‮gür​ ')).toBe("Ad alanına 'Ayşe Özgür' değeri girildi");
    expect(label({ type: 'text', labelText: 'Ad' }, '   ')).toBe('Ad alanı temizlendi');
  });

  it.each([
    { type: 'password', labelText: 'Şifre' },
    { type: 'text', autocomplete: 'cc-number', labelText: 'Kart' },
    { type: 'text', autocomplete: 'one-time-code', labelText: 'Kod' },
    { type: 'text', labelText: 'CVV' },
    { type: 'text', labelText: 'PIN' },
    { type: 'tel', labelText: 'Onay kodu' },
    { type: 'text', labelText: 'Kod', maxLength: 1 },
    { type: 'text', labelText: 'Ad', dataSensitive: true },
    { type: 'text', labelText: 'f1', sensitiveHints: ['Şifre tekrarı'] },
  ] satisfies InputFieldMeta[])('hassas alanda değer HİÇ okunmaz, yıldız yazılır: %j', (meta) => {
    const readValue = vi.fn(() => 'gizli-deger');
    expect(describeFieldStep(meta, readValue)).toEqual({
      action: 'sensitive-input-blocked', label: `${meta.labelText} alanına '*****' değeri girildi`, masked: true,
    });
    expect(readValue).not.toHaveBeenCalled();
  });

  it.each([
    ['textarea', 'Not alanına değer girildi'],
    ['file', 'Not alanına dosya eklendi'],
  ])('%s içeriği okunmaz', (type, expected) => {
    const readValue = vi.fn(() => 'içerik');
    expect(describeFieldStep({ type, labelText: 'Not' }, readValue)).toEqual({ action: 'input', label: expected });
    expect(readValue).not.toHaveBeenCalled();
  });

  it('negatif: benzer ama masum alanların değeri gizlenmez', () => {
    for (const labelText of ['Kupon kodu', 'Posta kodu', 'Onay', 'Teslimat adresi']) {
      expect(isSensitiveInput({ type: 'text', labelText, maxLength: 20 }), labelText).toBe(false);
    }
  });

  it('aşırı uzun değeri yarım göstermez', () => {
    expect(label({ type: 'text', labelText: 'Ad' }, 'a'.repeat(2001))).toBe('Ad alanına değer girildi');
  });
});

describe('clipStepValue — önce maske, sonra kısaltma', () => {
  it('kısa değere dokunmaz, uzun değeri kısaltıp cümleyi korur', () => {
    const short = "Ad alanına 'Ayşe' değeri girildi";
    expect(clipStepValue(short)).toBe(short);
    const clipped = clipStepValue(`Ad alanına '${'a'.repeat(200)}' değeri girildi`);
    expect(clipped).toBe(`Ad alanına '${'a'.repeat(79)}…' değeri girildi`);
    expect(clipStepValue('"Öde" öğesine tıklandı')).toBe('"Öde" öğesine tıklandı');
  });

  it('kesim noktasına denk gelen hassas veri ne açık ne yarım maskeyle kalır', () => {
    const email = 'musteri@example.test';
    const raw = `Not alanına '${'a '.repeat(37)}${email}' değeri girildi`;
    const step = clipStepValue(redactText(raw).sanitized);
    expect(step).not.toContain('musteri');
    expect(step).not.toContain('[REDACTED');
    expect(step).toMatch(/…' değeri girildi$/);
  });

  it('pozitif: TCKN ve e-posta maskelenir; negatif: 11 haneli sipariş numarası kalır', () => {
    const mask = (value: string) => clipStepValue(redactText(`Arama alanına '${value}' değeri girildi`).sanitized);
    expect(mask('10000000146')).toBe("Arama alanına '[REDACTED:TCKN_1]' değeri girildi");
    expect(mask('musteri@example.test')).toBe("Arama alanına '[REDACTED:EMAIL_1]' değeri girildi");
    expect(mask('10000000147')).toBe("Arama alanına '10000000147' değeri girildi");
  });
});
