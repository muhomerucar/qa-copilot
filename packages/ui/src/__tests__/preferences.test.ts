import { describe, expect, it } from 'vitest';
import { DEFAULT_UI_PREFERENCES, isJiraExportEnabled, sanitizePreferences } from '../host-bridge.js';

describe('sanitizePreferences — saklanan tercihler çalışma zamanında doğrulanır', () => {
  it('varsayılanlar: ilk açılışta Jira aktarımı kapalıdır (adres boş, araç-bağımsız başlangıç)', () => {
    expect(isJiraExportEnabled(DEFAULT_UI_PREFERENCES)).toBe(false);
  });

  it('Jira aktarımı ayrı bir anahtarla değil adresle açılır; boşluktan ibaret adres açmaz', () => {
    expect(isJiraExportEnabled({ jiraBaseUrl: 'https://jira.corp' })).toBe(true);
    expect(isJiraExportEnabled({ jiraBaseUrl: '   ' })).toBe(false);
    // Eski sürümün sakladığı "göster" anahtarı artık tercihlerde tutulmaz
    expect(sanitizePreferences({ showJiraExport: true })).not.toHaveProperty('showJiraExport');
  });

  it('pozitif: geçerli alanlar korunur, eksikler varsayılanla tamamlanır', () => {
    const out = sanitizePreferences({
      theme: 'dark',
      enableTckn: false,
      jiraBaseUrl: 'https://jira.corp',
    });
    expect(out.theme).toBe('dark');
    expect(out.enableTckn).toBe(false);
    expect(out.jiraBaseUrl).toBe('https://jira.corp');
    expect(out.outputFormat).toBe(DEFAULT_UI_PREFERENCES.outputFormat);
  });

  it('negatif: yanlış türdeki ve enum dışı değerler yok sayılır (alan bazında)', () => {
    const out = sanitizePreferences({
      theme: 'neon',
      outputFormat: 5,
      jiraTarget: 'mainframe',
      llmProvider: 'bilinmeyen-saglayici',
      enableIban: 'false',
      jiraBaseUrl: 'https://jira.example.test', // geçerli (varsayılan dışı): korunmalı
    });
    expect(out.theme).toBe(DEFAULT_UI_PREFERENCES.theme);
    expect(out.outputFormat).toBe(DEFAULT_UI_PREFERENCES.outputFormat);
    expect(out.jiraTarget).toBe(DEFAULT_UI_PREFERENCES.jiraTarget);
    expect(out.llmProvider).toBe(DEFAULT_UI_PREFERENCES.llmProvider);
    expect(out.enableIban).toBe(DEFAULT_UI_PREFERENCES.enableIban);
    expect(out.jiraBaseUrl).toBe('https://jira.example.test');
  });

  it('negatif: bilinmeyen anahtarlar atılır, aşırı uzun metin reddedilir', () => {
    const out = sanitizePreferences({ evil: '<script>', jiraBaseUrl: 'x'.repeat(5000) }) as unknown as Record<string, unknown>;
    expect('evil' in out).toBe(false);
    expect(out.jiraBaseUrl).toBe(DEFAULT_UI_PREFERENCES.jiraBaseUrl);
  });

  it('negatif: null, dizi, metin gibi geçersiz kökler varsayılanı döndürür ve varsayılan nesneyi paylaşmaz', () => {
    for (const raw of [null, undefined, [], 'x', 42]) {
      const out = sanitizePreferences(raw);
      expect(out).toEqual(DEFAULT_UI_PREFERENCES);
      expect(out).not.toBe(DEFAULT_UI_PREFERENCES);
    }
  });
});

describe('sanitizePreferences — AI zaman aşımı (llmTimeoutSec)', () => {
  it('varsayılan 0 (otomatik); geçerli saniye değeri korunur', () => {
    expect(DEFAULT_UI_PREFERENCES.llmTimeoutSec).toBe(0);
    expect(sanitizePreferences({ llmTimeoutSec: 90 }).llmTimeoutSec).toBe(90);
    expect(sanitizePreferences({ llmTimeoutSec: 600 }).llmTimeoutSec).toBe(600);
  });

  it('negatif: aralık dışı, kesirli, negatif ve NaN değerler otomatiğe (0) döner', () => {
    for (const bad of [-1, 601, 4, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(sanitizePreferences({ llmTimeoutSec: bad }).llmTimeoutSec, String(bad)).toBe(0);
    }
  });

  it('eski sürümden kalan şablon AI adresi (https://<kaynak>…) boşaltılır; gerçek adres korunur', () => {
    expect(sanitizePreferences({ llmEndpoint: 'https://<kaynak>.openai.azure.com' }).llmEndpoint).toBe('');
    expect(sanitizePreferences({ llmEndpoint: 'https://ekip.openai.azure.com' }).llmEndpoint).toBe('https://ekip.openai.azure.com');
  });

  it('eski sürümün önceden doldurduğu Claude varsayılanları güncel Sonnet 5.5 kimliğine taşınır', () => {
    expect(sanitizePreferences({ llmProvider: 'azure-claude', llmModel: 'claude-sonnet-4-5' }).llmModel).toBe('claude-sonnet-5-5');
    expect(sanitizePreferences({ llmProvider: 'openai-compatible', llmModel: 'anthropic/claude-3.7-sonnet' }).llmModel).toBe(
      'anthropic/claude-sonnet-5.5',
    );
  });

  it('negatif: başka dağıtım adı ya da başka sağlayıcıdaki aynı ad değiştirilmez', () => {
    expect(sanitizePreferences({ llmProvider: 'azure-claude', llmModel: 'ekip-claude' }).llmModel).toBe('ekip-claude');
    expect(sanitizePreferences({ llmProvider: 'azure-claude', llmModel: 'claude-sonnet-4-5-ekip' }).llmModel).toBe(
      'claude-sonnet-4-5-ekip',
    );
    expect(sanitizePreferences({ llmProvider: 'anthropic', llmModel: 'claude-sonnet-4-5' }).llmModel).toBe('claude-sonnet-4-5');
    expect(sanitizePreferences({ llmProvider: 'openai-compatible', llmModel: 'anthropic/claude-3.7-sonnet:beta' }).llmModel).toBe(
      'anthropic/claude-3.7-sonnet:beta',
    );
  });
});

describe('sanitizePreferences — llmProfiles (sağlayıcı başına sırsız adres/model)', () => {
  it('pozitif: geçerli profiller korunur, eski kayıtta alan yoksa boş harita gelir', () => {
    const profile = { endpoint: 'https://kurum.openai.azure.com', model: 'qa-prod' };
    expect(sanitizePreferences({ llmProfiles: { 'azure-openai': profile } }).llmProfiles).toEqual({ 'azure-openai': profile });
    expect(sanitizePreferences({ theme: 'dark' }).llmProfiles).toEqual({});
  });

  it('negatif: bilinmeyen sağlayıcı, yanlış tür, şablon adres ve fazladan alan (ör. anahtar) atılır', () => {
    const out = sanitizePreferences({
      theme: 'dark',
      llmProfiles: {
        'bilinmeyen-saglayici': { endpoint: 'https://x.test', model: 'm' },
        openai: { endpoint: 5, model: 'gpt' },
        'azure-openai': { endpoint: 'https://<kaynak>.openai.azure.com', model: 'qa' },
        anthropic: { endpoint: 'https://vekil.test', model: 'claude', apiKey: 'sk-ant-gizli' },
        ollama: { endpoint: 'x'.repeat(2001), model: 'qwen' },
      },
    });
    expect(out.theme).toBe('dark');
    expect(out.llmProfiles).toEqual({ anthropic: { endpoint: 'https://vekil.test', model: 'claude' } });
    expect(JSON.stringify(out)).not.toContain('sk-ant-gizli');
  });

  it('negatif: dizi ya da düz değer olan llmProfiles boş haritaya döner, diğer tercihleri bozmaz', () => {
    expect(sanitizePreferences({ llmProfiles: ['x'], theme: 'dark' })).toMatchObject({ llmProfiles: {}, theme: 'dark' });
    expect(sanitizePreferences({ llmProfiles: 'x' }).llmProfiles).toEqual({});
  });
});

describe('sanitizePreferences — adreste anahtar (v0.4.1 G5)', () => {
  const KEYED = 'https://generativelanguage.googleapis.com/v1beta/models/x:generateContent?key=AIzaUnitTestValue';
  it('pozitif: sorgusunda anahtar olan adres ve profil saklanmaz', () => {
    const out = sanitizePreferences({
      ...DEFAULT_UI_PREFERENCES,
      llmProvider: 'gemini-api',
      llmEndpoint: KEYED,
      llmProfiles: { 'gemini-api': { endpoint: KEYED, model: 'gemini-2.5-flash' } },
    });
    expect(out.llmEndpoint).toBe('');
    expect(JSON.stringify(out)).not.toContain('AIzaUnitTestValue');
  });

  it('negatif: Azure api-version adresi korunur', () => {
    const url = 'https://r.openai.azure.com/openai/deployments/qa/chat/completions?api-version=2024-10-21';
    const out = sanitizePreferences({ ...DEFAULT_UI_PREFERENCES, llmProvider: 'azure-openai', llmEndpoint: url });
    expect(out.llmEndpoint).toBe(url);
  });
});

describe('sanitizePreferences — açık rapor bölümleri', () => {
  it('pozitif: bilinen bölüm kimlikleri tekilleştirilerek korunur', () => {
    const out = sanitizePreferences({ ...DEFAULT_UI_PREFERENCES, openReportSections: ['triage', 'tech', 'triage'] });
    expect(out.openReportSections).toEqual(['triage', 'tech']);
  });

  it('negatif: bilinmeyen kimlik, dizi olmayan değer ve eski kayıt varsayılana (hepsi kapalı) döner', () => {
    expect(sanitizePreferences({ ...DEFAULT_UI_PREFERENCES, openReportSections: ['triage', 'x', 3] }).openReportSections).toEqual(['triage']);
    expect(sanitizePreferences({ ...DEFAULT_UI_PREFERENCES, openReportSections: { triage: true } }).openReportSections).toEqual([]);
    const { openReportSections: _omit, ...legacy } = DEFAULT_UI_PREFERENCES;
    expect(sanitizePreferences(legacy).openReportSections).toEqual([]);
  });
});

describe('sanitizePreferences — koşum yorumu bilgileri', () => {
  it('seçimi korur; tekrarı ve bilinmeyen adı atar, boş seçime izin verir', () => {
    const fields = (value: unknown) => sanitizePreferences({ ...DEFAULT_UI_PREFERENCES, executionCommentFields: value }).executionCommentFields;
    expect(fields(['console', 'steps', 'steps', 'x', 3])).toEqual(['steps', 'console']);
    expect(fields([])).toEqual([]);
  });

  it('negatif: eski kayıt ve dizi olmayan değer varsayılana (hepsi açık) döner', () => {
    const { executionCommentFields: all, ...legacy } = DEFAULT_UI_PREFERENCES;
    expect(sanitizePreferences(legacy).executionCommentFields).toEqual(all);
    expect(sanitizePreferences({ ...legacy, executionCommentFields: 'steps' }).executionCommentFields).toEqual(all);
  });
});

describe('sanitizePreferences — yeniden test seçimleri', () => {
  it('geçerli proje ve sayısal durum/kayıt tipi kimliklerini korur', () => {
    const out = sanitizePreferences({
      retestProjectKey: ' qa ',
      retestStatusId: '10100',
      retestStatusName: 'Test Aşaması',
      retestIssueTypeId: '10004',
      retestOnlyMine: true,
    });
    expect(out.retestProjectKey).toBe('QA');
    expect(out.retestStatusId).toBe('10100');
    expect(out.retestStatusName).toBe('Test Aşaması');
    expect(out.retestIssueTypeId).toBe('10004');
    expect(out.retestOnlyMine).toBe(true);
  });

  it('negatif: enjeksiyon adayı proje anahtarı veya sayısal olmayan kimlik reddedilir', () => {
    const out = sanitizePreferences({
      retestProjectKey: 'QA" OR 1=1',
      retestStatusId: 'Test',
      retestIssueTypeId: '../1',
      retestOnlyMine: 'evet',
    });
    expect(out.retestProjectKey).toBe('');
    expect(out.retestStatusId).toBe('');
    expect(out.retestIssueTypeId).toBe('');
    expect(out.retestOnlyMine).toBe(false);
  });
});
