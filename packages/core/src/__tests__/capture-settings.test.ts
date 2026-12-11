import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CAPTURE_SETTINGS, resolveCaptureSettings,
} from '../capture-settings.js';
import { DEFAULT_IGNORED_DOMAINS, DEFAULT_IGNORED_EXTENSIONS } from '../noise-filter.js';

describe('resolveCaptureSettings — team-config yakalama ayarlarının güvenli çözümü', () => {
  it('varsayılanlar: undefined/geçersiz kök varsayılan ayarları döndürür (paylaşılmayan kopya)', () => {
    for (const raw of [undefined, null, 'x', 7, []]) {
      const r = resolveCaptureSettings(raw);
      expect(r).toEqual(DEFAULT_CAPTURE_SETTINGS);
      expect(r).not.toBe(DEFAULT_CAPTURE_SETTINGS);
    }
    expect(DEFAULT_CAPTURE_SETTINGS.ringBufferSteps).toBe(50);
    expect(DEFAULT_CAPTURE_SETTINGS.ringBufferErrors).toBe(30);
    expect(DEFAULT_CAPTURE_SETTINGS.ignoredDomains).toEqual(DEFAULT_IGNORED_DOMAINS);
    expect(DEFAULT_CAPTURE_SETTINGS.ignoredExtensions).toEqual(DEFAULT_IGNORED_EXTENSIONS);
  });

  it('pozitif: geçerli ayarlar uygulanır; alan adı küçültülür, uzantılara nokta eklenir', () => {
    const r = resolveCaptureSettings({
      ringBufferSteps: 120,
      ringBufferErrors: 60,
      ignoredDomains: [' Analytics.Kurum.internal ', 'hotjar.com'],
      ignoredExtensions: ['PNG', '.css'],
    });
    expect(r.ringBufferSteps).toBe(120);
    expect(r.ringBufferErrors).toBe(60);
    expect(r.ignoredDomains).toEqual(['analytics.kurum.internal', 'hotjar.com']);
    expect(r.ignoredExtensions).toEqual(['.png', '.css']);
  });

  it('negatif: boş liste bilinçli bir tercihtir (hiçbir alan adı elenmez), varsayılana dönmez', () => {
    const r = resolveCaptureSettings({ ignoredDomains: [], ignoredExtensions: [] });
    expect(r.ignoredDomains).toEqual([]);
    expect(r.ignoredExtensions).toEqual([]);
  });

  it('negatif: sınır dışı sayılar sıkıştırılır, geçersiz türler varsayılana düşer', () => {
    expect(resolveCaptureSettings({ ringBufferSteps: 0 }).ringBufferSteps).toBe(50);
    expect(resolveCaptureSettings({ ringBufferSteps: -5 }).ringBufferSteps).toBe(50);
    expect(resolveCaptureSettings({ ringBufferSteps: 99999 }).ringBufferSteps).toBe(500);
    expect(resolveCaptureSettings({ ringBufferErrors: 99999 }).ringBufferErrors).toBe(200);
    expect(resolveCaptureSettings({ ringBufferSteps: 'çok' }).ringBufferSteps).toBe(50);
    expect(resolveCaptureSettings({ ringBufferErrors: 12.7 }).ringBufferErrors).toBe(12);
  });

  it('negatif: liste elemanlarından metin olmayan, boş ve aşırı uzun olanlar atılır; liste boyutu sınırlanır', () => {
    const r = resolveCaptureSettings({
      ignoredDomains: ['a.test', 42, '', '   ', 'x'.repeat(300), null],
      ignoredExtensions: Array.from({ length: 500 }, (_, i) => `.e${i}`),
    });
    expect(r.ignoredDomains).toEqual(['a.test']);
    expect(r.ignoredExtensions).toHaveLength(200);
  });
});
