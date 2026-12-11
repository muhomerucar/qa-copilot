import { describe, expect, it } from 'vitest';
import type { EvidenceBundle } from '@qa-copilot/core';
import {
  FindingReportSchema,
  buildDraftFromBundle,
  formatJiraWikiMarkup,
  formatStandardMarkdown,
  normalizeSummary,
  type FindingReport,
} from '../index.js';

function draft(overrides: Partial<FindingReport> = {}): FindingReport {
  return FindingReportSchema.parse({
    title: '[WEB] POST /api/cart/coupon HTTP 500 hatası',
    severity: 'high',
    suspectedLayer: 'backend',
    triageReasoning: 'POST /api/cart/coupon 500 döndü (n1).',
    environmentSummary: 'Chrome 131, macOS 15',
    preconditions: ['Sepette ürün vardır.'],
    stepsToReproduce: ['Kupon kodunu uygula.'],
    expectedResult: 'İndirim uygulanır.',
    actualResult: '500 hatası alındı.',
    missingInformation: [],
    evidenceRefs: [],
    redactionsApplied: 0,
    ...overrides,
  });
}

/** Kaçışsız (başında \ olmayan) eşleşme sayısı */
const unescaped = (text: string, needle: string) =>
  text.split(needle).length - 1 - text.split(`\\${needle}`).length + 1;

describe('Jira Wiki Markup — kanıt/LLM metni kaçışlanır (enjeksiyon yok)', () => {
  it('pozitif: {code} makrosu kapanışı, dış resim, kullanıcı etiketi ve bağlantı kaçışlanır', () => {
    const evil = 'x {code} h1. başlık !http://evil.test/p.png! [~admin] [tıkla|http://evil.test]';
    const wiki = formatJiraWikiMarkup(
      draft({ stepsToReproduce: [evil], actualResult: evil, environmentSummary: evil }),
    );

    expect(wiki).not.toMatch(/(?<!\\)!http/);
    expect(wiki).not.toContain('[~admin]');
    expect(wiki).not.toMatch(/(?<!\\)\[tıkla/);
    expect(wiki).not.toMatch(/(?<!\\)\{code\}/); // kanıt yokken hiç kaçışsız {code} kalmamalı
    expect(wiki).toContain('\\!http://evil.test/p.png\\!');
  });

  it('pozitif: teknik kanıt içindeki {code}/{noformat} kod bloğunu erken kapatamaz', () => {
    const wiki = formatJiraWikiMarkup(draft({ technicalEvidenceJson: '{"m":"{code} !x! {noformat}"}' }));
    expect(wiki.match(/\{code[:}]/g)).toHaveLength(2); // yalnızca bizim açılış ve kapanışımız
    expect(wiki.match(/\{noformat/g)).toBeNull();
  });

  it('pozitif: ortam satırında | ve satır sonu madde satırını bozmaz', () => {
    const wiki = formatJiraWikiMarkup(draft({ environmentSummary: 'a|b\nc\r\nd' }));
    const row = wiki.split('\n').find((l) => l.startsWith('* *Tarayıcı ve cihaz:*'));
    expect(row).toBe('* *Tarayıcı ve cihaz:* a\\|b c d');
  });

  it('pozitif: başlıkta satır sonu h2 satırını bölemez', () => {
    const wiki = formatJiraWikiMarkup(draft({ title: 'ilk\nh1. enjekte' }));
    expect(wiki.split('\n')[0]).toBe('h2. ilk h1\\. enjekte'.replace('h1\\.', 'h1.'));
  });

  it('negatif: sıradan Türkçe metin, parantez, tire ve eğik çizgi değişmez', () => {
    const wiki = formatJiraWikiMarkup(draft());
    expect(wiki).toContain('Chrome 131, macOS 15');
    expect(wiki).toContain('POST /api/cart/coupon 500 döndü (n1).');
    expect(wiki).toContain('h2. [WEB] POST /api/cart/coupon HTTP 500 hatası'.replace('[WEB]', '\\[WEB\\]'));
  });
});

describe('Standart Markdown — enjeksiyon ve fence kırma önlenir', () => {
  it('pozitif: içerikteki ``` kanıt çitini kıramaz; çit içerikten uzundur', () => {
    const md = formatStandardMarkdown(draft({ technicalEvidenceJson: '```\n![x](http://evil.test/p.png)\n```' }));
    const lines = md.split('\n');
    const open = lines.findIndex((l) => /^`{4,}json$/.test(l));
    expect(open).toBeGreaterThan(-1);
    const fence = lines[open]!.replace('json', '');
    expect(lines.slice(open + 1).includes(fence)).toBe(true);
  });

  it('pozitif: başlık ve adımlardaki görsel/bağlantı sözdizimi etkisizleşir, < kaçışlanır', () => {
    const md = formatStandardMarkdown(
      draft({ title: '![t](http://evil.test/x.png)', stepsToReproduce: ['[tıkla](http://evil.test) <img src=x>'] }),
    );
    expect(md).not.toContain('![t]');
    expect(md).not.toContain('](');
    expect(md).not.toContain('<img');
  });

  it('negatif: sıradan metin ve (n1) gibi parantezler değişmez', () => {
    const md = formatStandardMarkdown(draft());
    expect(md).toContain('POST /api/cart/coupon 500 döndü (n1).');
    expect(md).toContain('Chrome 131, macOS 15');
  });
});

describe('Özet / başlık normalizasyonu (Jira summary kuralları)', () => {
  it('satır sonlarını boşluğa çevirir, çoklu boşluğu sadeleştirir', () => {
    expect(normalizeSummary('a\r\nb\n\n  c')).toBe('a b c');
  });

  it('255 karakteri aşan başlığı … ile kısaltır', () => {
    const out = normalizeSummary('x'.repeat(400));
    expect(out).toHaveLength(255);
    expect(out.endsWith('…')).toBe(true);
  });

  it('negatif: kısa başlığa dokunmaz', () => {
    expect(normalizeSummary('[WEB] kısa başlık')).toBe('[WEB] kısa başlık');
  });

  it('buildDraftFromBundle: satır sonlu console mesajı ve çok uzun URL yolu tek satırlı ≤255 başlık üretir', () => {
    const base: EvidenceBundle = {
      id: 'b', createdAt: '2026-12-03T18:00:00.000Z', channel: 'web',
      environment: { platform: 'web', browser: 'Chrome 131' },
      steps: [], networkErrors: [], consoleErrors: [], files: [], noiseFilteredCount: 0,
    };
    const withConsole = buildDraftFromBundle(
      { ...base, consoleErrors: [{ id: 'c1', timestamp: '1', level: 'error', message: 'TypeError\n{code} h1. x' }] },
      { totalRedactions: 0, byCategory: {}, findings: [] },
    );
    expect(withConsole.title).not.toMatch(/[\r\n]/);

    const withNet = buildDraftFromBundle(
      { ...base, networkErrors: [{ id: 'n1', timestamp: '1', method: 'GET', url: `https://a.test/${'p'.repeat(600)}`, status: 500 }] },
      { totalRedactions: 0, byCategory: {}, findings: [] },
    );
    expect(withNet.title.length).toBeLessThanOrEqual(255);
  });
});

describe('Taslak metni — yanıt alınamayan istek (status 0)', () => {
  const base: EvidenceBundle = {
    id: 'b', createdAt: '2026-12-03T18:00:00.000Z', channel: 'api',
    environment: { platform: 'api', browser: 'curl' },
    steps: [], networkErrors: [], consoleErrors: [], files: [], noiseFilteredCount: 0,
  };
  const report = { totalRedactions: 0, byCategory: {}, findings: [] };

  it('status 0: başlık ve gerçekleşen sonuçta "HTTP 0" yerine "yanıt alınamadı" yazar', () => {
    const d = buildDraftFromBundle(
      { ...base, networkErrors: [{ id: 'n1', timestamp: '1', method: 'POST', url: 'https://a.test/x', status: 0, errorText: 'cURL isteği: yanıt bilinmiyor' }] },
      report,
    );
    expect(d.title).toBe('[API] POST /x yanıt alınamadı');
    expect(d.actualResult).toContain('yanıt alınamadı');
    expect(`${d.title} ${d.actualResult} ${d.triageReasoning}`).not.toContain('HTTP 0');
  });

  it('negatif: gerçek HTTP durum kodlarında mevcut metin değişmez', () => {
    const d = buildDraftFromBundle(
      { ...base, networkErrors: [{ id: 'n1', timestamp: '1', method: 'POST', url: 'https://a.test/x', status: 500 }] },
      report,
    );
    expect(d.title).toBe('[API] POST /x HTTP 500 hatası');
    expect(d.triageReasoning).toContain('HTTP 500 döndü');
  });
});

describe('Teknik kanıt — izleme kimlikleri', () => {
  const base: EvidenceBundle = {
    id: 'b', createdAt: '2026-12-03T18:00:00.000Z', channel: 'web',
    environment: { platform: 'web', browser: 'Chrome 131' },
    steps: [], networkErrors: [], consoleErrors: [], files: [], noiseFilteredCount: 0,
  };
  const report = { totalRedactions: 0, byCategory: {}, findings: [] };
  const net = { id: 'n1', timestamp: '1', method: 'POST', url: 'https://a.test/pay', status: 500 };

  it('pozitif: ilk ağ hatasındaki kimlikler technicalEvidenceJson içinde ad→değer olarak görünür', () => {
    const d = buildDraftFromBundle(
      { ...base, networkErrors: [{ ...net, responseHeaders: { 'x-request-id': 'req-9', 'x-other': 'yok' } }] },
      report,
    );
    const tech = JSON.parse(d.technicalEvidenceJson ?? '{}') as { networkError: { correlationIds?: Record<string, string> } };
    expect(tech.networkError.correlationIds).toEqual({ 'x-request-id': 'req-9' });
  });

  it('negatif: kimlik yoksa alan hiç yazılmaz', () => {
    const d = buildDraftFromBundle({ ...base, networkErrors: [net] }, report);
    expect(d.technicalEvidenceJson).not.toContain('correlationIds');
  });
});
