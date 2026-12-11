// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { EvidenceBundle, JiraProjectProfile } from '@qa-copilot/core';
import {
  buildDraftFromBundle,
  type JiraCreateMetaSnapshot,
  type JiraIssueTypeSummary,
  type JiraProjectSummary,
  type JiraSubmissionResult,
} from '@qa-copilot/jira-kit';
import { redactEvidenceBundle } from '@qa-copilot/redaction';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JiraExportView } from '../components/JiraExportView.js';
import { DEFAULT_UI_PREFERENCES, type HostBridge, type UiPreferences } from '../host-bridge.js';

afterEach(cleanup);

const BUNDLE: EvidenceBundle = {
  id: 'bundle-ui-1',
  createdAt: '2026-12-03T18:30:00.000Z',
  channel: 'web',
  environment: { platform: 'web', browser: 'Chrome 131', os: 'macOS 15', url: 'https://shop.test.internal/checkout' },
  userNote: 'Kupon uygulanınca toplam değişmedi',
  steps: [{ id: 's1', timestamp: '14:20:03', action: 'click', label: 'Kuponu Uygula tıklandı' }],
  networkErrors: [],
  consoleErrors: [],
  files: [],
  noiseFilteredCount: 0,
};

/** Zorunlu alanı ve zorunlu bağlantısı olmayan sade profil: gönderim doğrulamasını geçer. */
const SIMPLE_PROJECT: JiraProjectProfile = {
  projectKey: 'SIM',
  displayName: 'Sade Proje',
  defaultIssueType: 'Bug',
  defaultFindingRuleId: 'sim-any',
  fieldCatalog: [],
  conditionalRules: [],
  findingTypeRules: [
    {
      id: 'sim-any',
      label: 'Genel Bulgu',
      findingCategory: 'functional',
      requiredFields: [],
      optionalFields: [],
      hiddenFields: [],
      conditionalRules: [],
      suggestedLinks: [],
    },
  ],
};

interface BridgeOpts {
  hasPat?: boolean;
  submit?: JiraSubmissionResult | Error;
  copy?: boolean;
  /** Verilirse köprü projeleri Jira'dan listeler (Error: liste alınamaz). */
  projects?: JiraProjectSummary[] | Error;
  issueTypes?: JiraIssueTypeSummary[];
  createMeta?: JiraCreateMetaSnapshot;
}

function makeBridge(opts: BridgeOpts = {}) {
  const submitIssue = vi.fn().mockImplementation(async () => {
    if (opts.submit instanceof Error) throw opts.submit;
    return opts.submit ?? { status: 'created', issueKey: 'SIM-1', issueUrl: 'https://jira.test/browse/SIM-1', attachmentResults: [], linkResults: [] };
  });
  const jira = {
    hasSessionPat: vi.fn().mockResolvedValue(opts.hasPat ?? false),
    fetchCreateMeta: opts.createMeta
      ? vi.fn().mockResolvedValue(opts.createMeta)
      : vi.fn().mockRejectedValue(new Error('yok')),
    ...(opts.projects
      ? {
          listProjects: vi.fn().mockImplementation(async () => {
            if (opts.projects instanceof Error) throw opts.projects;
            return opts.projects;
          }),
          listIssueTypes: vi.fn().mockResolvedValue(opts.issueTypes ?? [{ id: '1', name: 'Bug', subtask: false }]),
        }
      : {}),
    submitIssue,
    retryArtifacts: vi.fn(),
    setSessionPat: vi.fn(),
    clearSessionPat: vi.fn(),
    testConnection: vi.fn(),
  };
  const bridge = {
    mode: 'web',
    copyText: vi.fn().mockResolvedValue(opts.copy ?? true),
    jira,
  } as unknown as HostBridge;
  return { bridge, jira };
}

function setup(
  bridgeOpts: Parameters<typeof makeBridge>[0] = {},
  prefs: Partial<UiPreferences> = {},
  projects?: JiraProjectProfile[],
) {
  const { bridge, jira } = makeBridge(bridgeOpts);
  const { sanitized, report } = redactEvidenceBundle(BUNDLE);
  const draft = buildDraftFromBundle(sanitized, report);
  const props = {
    bridge,
    prefs: { ...DEFAULT_UI_PREFERENCES, jiraBaseUrl: 'https://jira.test', ...prefs },
    sanitizedBundle: sanitized,
    redactionReport: report,
    draft,
    projects,
    onBack: vi.fn(),
    onOpenSettings: vi.fn(),
    onStartNew: vi.fn(),
    onNotify: vi.fn(),
    onRememberJiraTarget: vi.fn(),
  };
  render(<JiraExportView {...props} />);
  return { ...props, jira };
}

const footer = () => screen.getByRole('region', { name: 'Jira aktarım işlemleri' });

describe('JiraExportView — bağlantısız (PAT yok) akış', () => {
  it('footer: tek birincil eylem (kopyala) + geri; Bağlan bağlantısı üstteki cümlede', async () => {
    const { onOpenSettings } = setup();
    const buttons = within(footer()).getAllByRole('button');
    expect(buttons).toHaveLength(2);
    const primaries = buttons.filter((b) => b.className.includes('qc-btn-primary'));
    expect(primaries).toHaveLength(1);
    expect(primaries[0]).toHaveTextContent('Jira Wiki kopyala');

    await userEvent.click(screen.getByRole('button', { name: /Ayarlar’dan bağlan/ }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('Cloud hedefinde kopyalama etiketi Markdown olur', () => {
    setup({}, { jiraTarget: 'cloud', outputFormat: 'markdown' });
    expect(within(footer()).getByRole('button', { name: /Jira Markdown kopyala/ })).toBeInTheDocument();
  });

  it('kopyalama başarısızsa hata gösterir ve metni elle kopyalamak için önizlemeyi açar', async () => {
    const { onNotify } = setup({ copy: false });
    await userEvent.click(within(footer()).getByRole('button', { name: /Jira Wiki kopyala/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Panoya kopyalanamadı');
    // Uyarı zaten okunur; aynı metin bildirimle ikinci kez duyurulmaz
    expect(onNotify).not.toHaveBeenCalled();
  });
});

describe('JiraExportView — bağlı (PAT var) gönderim', () => {
  it('footer: Geri + ikincil kopyala + TEK birincil gönder', async () => {
    setup({ hasPat: true });
    const send = await within(footer()).findByRole('button', { name: /Jira kaydı oluştur/ });
    const primaries = within(footer())
      .getAllByRole('button')
      .filter((b) => b.className.includes('qc-btn-primary'));
    expect(primaries).toEqual([send]);
  });

  it('örnek/sabit proje yok: proje seçilmeden gönderim köprüye gitmez ve nedeni söylenir', async () => {
    const { jira } = setup({ hasPat: true });
    expect(await screen.findByLabelText('Jira projesi')).toHaveValue('');
    expect(screen.queryByText(/PAY|Ödeme Sistemleri/)).toBeNull();
    await userEvent.click(await within(footer()).findByRole('button', { name: /Jira kaydı oluştur/ }));
    expect(jira.submitIssue).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent('Önce kaydın açılacağı Jira projesini seç');
  });

  it('Cloud ve e-posta boşken gönderim engellenir', async () => {
    const { jira } = setup({ hasPat: true }, { jiraTarget: 'cloud', jiraEmail: '' }, [SIMPLE_PROJECT]);
    await userEvent.click(await within(footer()).findByRole('button', { name: /Jira kaydı oluştur/ }));
    expect(jira.submitIssue).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent('e-posta adresi girilmelidir');
  });

  it('gönderimde idempotencyKey olarak paket kimliği gider (çift tıklama mükerrer kayıt açmaz)', async () => {
    const { jira } = setup({ hasPat: true }, {}, [SIMPLE_PROJECT]);
    await userEvent.click(await within(footer()).findByRole('button', { name: /Jira kaydı oluştur/ }));
    await waitFor(() => expect(jira.submitIssue).toHaveBeenCalledTimes(1));
    const payload = jira.submitIssue.mock.calls[0]![1];
    expect(JSON.stringify(payload)).toContain('bundle-ui-1');
  });

  it('başarılı sonuç: kayıt anahtarı ve Jira bağlantısı gösterilir', async () => {
    setup({ hasPat: true }, {}, [SIMPLE_PROJECT]);
    await userEvent.click(await within(footer()).findByRole('button', { name: /Jira kaydı oluştur/ }));
    expect(await screen.findByText('SIM-1 Jira kaydı oluşturuldu.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Jira'da aç/ })).toHaveAttribute(
      'href',
      'https://jira.test/browse/SIM-1',
    );
  });

  it('http(s) olmayan issueUrl (javascript:) asla bağlantıya dönüşmez', async () => {
    setup(
      {
        hasPat: true,
        submit: {
          status: 'created',
          issueKey: 'SIM-2',
          issueUrl: 'javascript:alert(1)',
          attachmentResults: [],
          linkResults: [],
        },
      },
      {},
      [SIMPLE_PROJECT],
    );
    await userEvent.click(await within(footer()).findByRole('button', { name: /Jira kaydı oluştur/ }));
    await screen.findByText('SIM-2 Jira kaydı oluşturuldu.');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it("'unknown' sonuç: mükerrer kayıt uyarısı gösterilir, başarı gösterilmez; forma dönülebilir", async () => {
    setup(
      {
        hasPat: true,
        submit: { status: 'unknown', attachmentResults: [], linkResults: [] },
      },
      {},
      [SIMPLE_PROJECT],
    );
    await userEvent.click(await within(footer()).findByRole('button', { name: /Jira kaydı oluştur/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('kayıt oluşmuş olabilir');
    expect(screen.queryByText(/Jira kaydı oluşturuldu/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /forma dön/ }));
    expect(await screen.findByRole('button', { name: /Jira kaydı oluştur/ })).toBeInTheDocument();
  });

  it('kısmi sonuç: başarısız ek görünür ve tekrar deneme düğmesi sunulur', async () => {
    setup(
      {
        hasPat: true,
        submit: {
          status: 'partial',
          issueKey: 'SIM-3',
          attachmentResults: [{ filename: 'evidence.zip', ok: false, error: 'Çok büyük' }],
          linkResults: [],
        },
      },
      {},
      [SIMPLE_PROJECT],
    );
    await userEvent.click(await within(footer()).findByRole('button', { name: /Jira kaydı oluştur/ }));
    expect(await screen.findByText(/SIM-3 oluşturuldu; bazı ek/)).toBeInTheDocument();
    expect(screen.getByText('Çok büyük')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Eksik ekleri tekrar dene' })).toBeInTheDocument();
  });

  it('köprü kesintisinde sonucu belirsiz sayar ve açık onay ister', async () => {
    setup({ hasPat: true, submit: new Error('Ağ koptu') }, {}, [SIMPLE_PROJECT]);
    await userEvent.click(await within(footer()).findByRole('button', { name: /Jira kaydı oluştur/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('kayıt oluşmuş olabilir');
    expect(screen.getByRole('button', { name: /forma dön/ })).toBeEnabled();
  });
});

const ISSUE_TYPES: JiraIssueTypeSummary[] = [
  { id: '1', name: 'Görev', subtask: false },
  { id: '2', name: 'Hata', subtask: false },
  { id: '3', name: 'Alt Görev', subtask: true },
];

function meta(fields: JiraCreateMetaSnapshot['fields']): JiraCreateMetaSnapshot {
  return { fetchedAt: '2026-12-04T12:00:00.000Z', apiFlavor: 'dc-9x', projectKey: 'QA', issueTypeId: '2', issueTypeName: 'Hata', fields };
}

describe('JiraExportView — proje ve kayıt tipi Jira’dan gelir', () => {
  it('projeler Jira’dan listelenir; seçilen projenin adı görünür ve kayıt tipi Hata seçilir (alt görev listelenmez)', async () => {
    const { jira } = setup({ hasPat: true, projects: [{ key: 'QA', name: 'Kalite Ekibi' }], issueTypes: ISSUE_TYPES });
    await waitFor(() => expect(jira.listProjects).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Erişebildiğin 1 projeden birini seç.')).toBeInTheDocument();

    await userEvent.type(await screen.findByLabelText('Jira projesi'), 'qa');
    expect(await screen.findByText('Kalite Ekibi', { selector: 'p' })).toBeInTheDocument();
    await waitFor(() => expect(jira.listIssueTypes).toHaveBeenCalledWith(expect.anything(), 'QA'));
    const type = await screen.findByRole('combobox', { name: 'Kayıt tipi' });
    await waitFor(() => expect(type).toHaveValue('Hata'));
    expect(within(type).getAllByRole('option').map((o) => o.textContent)).toEqual(['Görev', 'Hata']);
    await waitFor(() => expect(jira.fetchCreateMeta).toHaveBeenCalledWith(expect.anything(), 'QA', 'Hata'));
  });

  it('listede olmayan proje anahtarı gönderilmez; "Jira’da anahtarı kontrol et" ile doğrulanırsa açılır', async () => {
    const { jira } = setup({ hasPat: true, projects: [{ key: 'QA', name: 'Kalite' }], issueTypes: ISSUE_TYPES, createMeta: meta([]) });
    await userEvent.type(await screen.findByLabelText('Jira projesi'), 'XYZ');
    expect(await screen.findByText('"XYZ" bu hesabın projeleri arasında yok.')).toBeInTheDocument();
    await userEvent.click(within(footer()).getByRole('button', { name: /Jira kaydı oluştur/ }));
    expect(jira.submitIssue).not.toHaveBeenCalled();

    // Kullanıcı büyük kurulumdaki listede görünmeyen geçerli anahtarı (ör. DEMO2371) doğrudan doğrulayabilir
    const input = screen.getByLabelText('Jira projesi');
    await userEvent.clear(input);
    await userEvent.type(input, 'DEMO2371');
    await userEvent.click(screen.getByRole('button', { name: 'Jira’da anahtarı kontrol et' }));
    await waitFor(() => expect(jira.listIssueTypes).toHaveBeenCalledWith(expect.anything(), 'DEMO2371'));
    expect(await screen.findByText('Jira ek alan istemiyor; başlık ve açıklama hazır.')).toBeInTheDocument();
  });

  it('Y1/O5: küçük harfle "dpi" araması büyük I içeren adı bulur; ok tuşu + Enter seçer, Esc listeyi kapatır', async () => {
    const { jira } = setup({
      hasPat: true,
      projects: [
        { key: 'QA', name: 'Kalite Ekibi' },
        { key: 'DEMO2371', name: 'DPI - Inventory Demo' },
        { key: 'TIX', name: 'Ticketing' },
      ],
      issueTypes: ISSUE_TYPES,
      createMeta: meta([]),
    });
    const input = await screen.findByRole('combobox', { name: 'Jira projesi' });
    await userEvent.clear(input);
    await userEvent.type(input, 'inventory');
    expect(await screen.findByRole('option', { name: /DEMO2371/ })).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-expanded', 'true');

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input).toHaveAttribute('aria-expanded', 'false');

    await userEvent.clear(input);
    await userEvent.type(input, 'dpi');
    await screen.findByRole('option', { name: /DEMO2371/ });
    await userEvent.keyboard('{ArrowDown}');
    expect(input).toHaveAttribute('aria-activedescendant', 'jira-project-option-0');
    expect(screen.getByRole('option', { name: /DEMO2371/ })).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Enter}');
    expect(input).toHaveValue('DEMO2371');
    expect(input).toHaveFocus();
    await waitFor(() => expect(jira.listIssueTypes).toHaveBeenCalledWith(expect.anything(), 'DEMO2371'));
  });

  it('proje adıyla arama ("DPI - Inventory") öneri listeler ve seçince anahtarı uygular; tam ad da doğrudan eşleşir', async () => {
    const { jira } = setup({
      hasPat: true,
      projects: [
        { key: 'QA', name: 'Kalite Ekibi' },
        { key: 'DEMO2371', name: 'DPI - Inventory Demo' },
      ],
      issueTypes: ISSUE_TYPES,
      createMeta: meta([]),
    });
    const input = await screen.findByLabelText('Jira projesi');
    await userEvent.type(input, 'Inventory');
    const option = await screen.findByRole('option', { name: /DEMO2371.*DPI - Inventory Demo/ });
    await userEvent.click(option);
    expect(input).toHaveValue('DEMO2371');
    await waitFor(() => expect(jira.listIssueTypes).toHaveBeenCalledWith(expect.anything(), 'DEMO2371'));

    // Tam proje adı yapıştırıldığında da öneriye tıklamadan eşleşir
    await userEvent.clear(input);
    await userEvent.type(input, 'DPI - Inventory Demo');
    expect(await screen.findByText('DEMO2371 (DPI - Inventory Demo)', { selector: 'p' })).toBeInTheDocument();
  });

  it('proje listesi alınamazsa nedeni gösterilir ve anahtar elle yazılabilir', async () => {
    setup({ hasPat: true, projects: new Error('HTTP 403') });
    expect(await screen.findByText(/Proje listesi alınamadı \(HTTP 403\)/)).toBeInTheDocument();
  });

  it('kayıt türü elle yazılırken yer tutucu örnek değer değil, boşken gönderilecek türü söyler', async () => {
    setup({ hasPat: true });
    expect(await screen.findByPlaceholderText('Boş bırakırsan: Bug')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Bug')).not.toBeInTheDocument();
  });

  it('açıklamalı Jira hatası ikinci kez sarmalanmadan gösterilir', async () => {
    const message = 'Jira proje listesi alınamadı: bu hesabın bu işlem için izni yok (HTTP 403). Jira yöneticinden projeye erişim izni iste.';
    setup({ hasPat: true, projects: new Error(message) });
    expect(await screen.findByText(`${message} Proje anahtarını elle yazabilirsin.`)).toBeInTheDocument();
    expect(screen.queryByText(/Proje listesi alınamadı \(Jira/)).not.toBeInTheDocument();
  });

  it('son kullanılan proje hazır gelir; başarılı gönderimde proje ve tip hatırlanır, doğru proje/tip gider', async () => {
    const { jira, onRememberJiraTarget } = setup(
      { hasPat: true, projects: [{ key: 'QA', name: 'Kalite' }], issueTypes: ISSUE_TYPES, createMeta: meta([]) },
      { jiraProjectKey: 'QA' },
    );
    expect(await screen.findByLabelText('Jira projesi')).toHaveValue('QA');
    expect(await screen.findByText('Jira ek alan istemiyor; başlık ve açıklama hazır.')).toBeInTheDocument();
    await userEvent.click(within(footer()).getByRole('button', { name: /Jira kaydı oluştur/ }));
    await waitFor(() => expect(jira.submitIssue).toHaveBeenCalledTimes(1));
    const payload = jira.submitIssue.mock.calls[0]![1];
    expect(payload.projectKey).toBe('QA');
    expect(payload.issueBody.fields.issuetype).toEqual({ name: 'Hata' });
    expect(onRememberJiraTarget).toHaveBeenCalledWith('QA', 'Hata');
  });
});

describe('JiraExportView — zorunluluğu yalnızca Jira belirler', () => {
  const PROFILE: JiraProjectProfile = {
    ...SIMPLE_PROJECT,
    projectKey: 'QA',
    fieldCatalog: [
      { id: 'customfield_9', label: 'Ekip Notu', type: 'text', required: true, visibility: 'always', order: 1, defaultValue: 'Takım A' },
    ],
  };

  it('ekip profilinin "zorunlu" alanı gönderimi engellemez ve Jira şemasında yoksa gönderilmez', async () => {
    const { jira } = setup(
      { hasPat: true, projects: [{ key: 'QA', name: 'Kalite' }], issueTypes: ISSUE_TYPES, createMeta: meta([]) },
      { jiraProjectKey: 'QA' },
      [PROFILE],
    );
    await screen.findByText('Jira ek alan istemiyor; başlık ve açıklama hazır.');
    await userEvent.click(within(footer()).getByRole('button', { name: /Jira kaydı oluştur/ }));
    await waitFor(() => expect(jira.submitIssue).toHaveBeenCalledTimes(1));
    expect(jira.submitIssue.mock.calls[0]![1].issueBody.fields).not.toHaveProperty('customfield_9');
  });

  it('Jira’nın zorunlu tuttuğu boş alan gönderimi durdurur ve alan formda gösterilir', async () => {
    const { jira, onNotify } = setup(
      {
        hasPat: true,
        projects: [{ key: 'QA', name: 'Kalite' }],
        issueTypes: ISSUE_TYPES,
        createMeta: meta([{ id: 'customfield_7', label: 'Sorumlu Ekip', type: 'text', required: true, visibility: 'always', order: 1 }]),
      },
      { jiraProjectKey: 'QA' },
    );
    expect(await screen.findByRole('heading', { name: 'Jira’nın istediği alanlar' })).toBeInTheDocument();
    await userEvent.click(within(footer()).getByRole('button', { name: /Jira kaydı oluştur/ }));
    expect(jira.submitIssue).not.toHaveBeenCalled();
    expect(onNotify).toHaveBeenCalledWith('Jira 1 alanın doldurulmasını istiyor');
    expect(await screen.findByText('Jira bu alanı zorunlu tutuyor.')).toBeInTheDocument();
  });

  it('Jira 400 dönerse "HTTP 400" değil, alan adı ve Jira’nın gerekçesi gösterilir', async () => {
    setup(
      {
        hasPat: true,
        projects: [{ key: 'QA', name: 'Kalite' }],
        issueTypes: ISSUE_TYPES,
        createMeta: meta([{ id: 'priority', label: 'Öncelik', type: 'select', required: false, visibility: 'optional', order: 1, options: [{ value: 'High' }] }]),
        submit: {
          status: 'failed',
          attachmentResults: [],
          linkResults: [],
          fieldErrors: { priority: 'Öncelik geçersiz.' },
          errorMessage: 'Jira kayıt oluşturma hatası (HTTP 400)',
        },
      },
      { jiraProjectKey: 'QA' },
    );
    await screen.findByText(/Jira ek alan istemiyor/);
    await userEvent.click(within(footer()).getByRole('button', { name: /Jira kaydı oluştur/ }));
    expect(await screen.findByText(/Öncelik \(priority\): Öncelik geçersiz\./, { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByText(/HTTP 400/)).toBeNull();
  });

  it('çoklu ekran görüntüsünü benzersiz adlarla Jira eklerine ekler', async () => {
    const IMG =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const multiBundle: EvidenceBundle = {
      ...BUNDLE,
      files: [
        { id: 's1', name: 'ekran.png', mimeType: 'image/png', sizeBytes: 68, kind: 'screenshot', dataUrl: IMG, blurredAreasCount: 0 },
        { id: 's2', name: 'ekran.png', mimeType: 'image/png', sizeBytes: 68, kind: 'screenshot', dataUrl: IMG, blurredAreasCount: 1 },
      ],
    };
    const { bridge, jira } = makeBridge({
      hasPat: true,
      projects: [{ key: 'QA', name: 'Kalite' }],
      issueTypes: ISSUE_TYPES,
      createMeta: meta([]),
    });
    const { sanitized, report } = redactEvidenceBundle(multiBundle);
    const draft = buildDraftFromBundle(sanitized, report);
    render(
      <JiraExportView
        bridge={bridge}
        prefs={{ ...DEFAULT_UI_PREFERENCES, jiraBaseUrl: 'https://jira.test', jiraProjectKey: 'QA' }}
        sanitizedBundle={sanitized}
        redactionReport={report}
        draft={draft}
        onBack={vi.fn()}
        onOpenSettings={vi.fn()}
        onStartNew={vi.fn()}
        onNotify={vi.fn()}
      />,
    );
    expect(await screen.findByLabelText('Tüm ekran görüntüleri (2 adet)')).toBeChecked();
    await screen.findByText(/Jira ek alan istemiyor/);
    await userEvent.click(within(footer()).getByRole('button', { name: /Jira kaydı oluştur/ }));
    await waitFor(() => expect(jira.submitIssue).toHaveBeenCalledTimes(1));
    const attachments = jira.submitIssue.mock.calls[0]![1].attachments as Array<{ filename: string }>;
    expect(attachments.map((a) => a.filename)).toContain('ekran.png');
    expect(attachments.map((a) => a.filename)).toContain('ekran-2.png');
  });
});

/**
 * Manuel test bulgusu: Jira'ya gönderirken başlık görünmüyor ve düzenlenemiyordu. Başlık, Adım 3'tekiyle AYNI
 * değerdir (AppShell'in `customTitle` durumu); burada AppShell gibi davranan küçük bir sarmalayıcıyla sınanır.
 */
describe('JiraExportView — kayıt başlığı Jira ekranında düzenlenir', () => {
  function TitleHarness(props: { bridge: HostBridge; projects?: JiraProjectProfile[] }) {
    const { sanitized, report } = redactEvidenceBundle(BUNDLE);
    const base = buildDraftFromBundle(sanitized, report);
    const [custom, setCustom] = useState<string | null>(null);
    const draft = custom?.trim() ? { ...base, title: custom.trim() } : base;
    return (
      <JiraExportView
        bridge={props.bridge}
        prefs={{ ...DEFAULT_UI_PREFERENCES, jiraBaseUrl: 'https://jira.test' }}
        sanitizedBundle={sanitized}
        redactionReport={report}
        draft={draft}
        projects={props.projects}
        titleInput={custom ?? base.title}
        titleEdited={custom !== null}
        onTitleChange={setCustom}
        onTitleReset={() => setCustom(null)}
        onBack={vi.fn()}
        onOpenSettings={vi.fn()}
        onStartNew={vi.fn()}
        onNotify={vi.fn()}
      />
    );
  }

  it('başlık görünür, otomatik olduğu yazar ve Jira sınırı (255) sayacı vardır', async () => {
    const { bridge } = makeBridge({ hasPat: true });
    render(<TitleHarness bridge={bridge} projects={[SIMPLE_PROJECT]} />);
    const input = await screen.findByLabelText('Kayıt başlığı');
    expect((input as HTMLInputElement).value.length).toBeGreaterThan(0);
    expect(document.getElementById(input.getAttribute('aria-describedby')!)).toHaveTextContent('Kanıttan dolduruldu');
    await userEvent.clear(input);
    await userEvent.type(input, 'x'.repeat(240));
    expect(document.getElementById(input.getAttribute('aria-describedby')!)).toHaveTextContent('240/255');
  });

  it('başlık 255 karakterde durur; boşaltılıp çıkılınca otomatik metne döner', async () => {
    const { bridge } = makeBridge({ hasPat: true });
    render(<TitleHarness bridge={bridge} projects={[SIMPLE_PROJECT]} />);
    const input = (await screen.findByLabelText('Kayıt başlığı')) as HTMLInputElement;
    const auto = input.value;
    await userEvent.clear(input);
    await userEvent.type(input, 'x'.repeat(260));
    expect(input.value).toHaveLength(255);
    await userEvent.clear(input);
    await userEvent.type(input, '  ');
    await userEvent.tab();
    expect(input).toHaveValue(auto);
  });

  it('düzenlenen başlık Jira kaydının özetine (summary) gider; "Otomatik metne dön" geri alır', async () => {
    const { bridge, jira } = makeBridge({ hasPat: true });
    render(<TitleHarness bridge={bridge} projects={[SIMPLE_PROJECT]} />);
    const input = await screen.findByLabelText('Kayıt başlığı');
    const auto = (input as HTMLInputElement).value;
    await userEvent.clear(input);
    await userEvent.type(input, 'geçici');
    await userEvent.click(screen.getByRole('button', { name: 'Kayıt başlığı: otomatik metne dön' }));
    expect(screen.getByLabelText('Kayıt başlığı')).toHaveValue(auto);

    await userEvent.clear(input);
    await userEvent.type(input, 'Kupon uygulanınca sepet toplamı güncellenmiyor');
    await userEvent.click(within(footer()).getByRole('button', { name: /Jira kaydı oluştur/ }));
    await waitFor(() => expect(jira.submitIssue).toHaveBeenCalledTimes(1));
    expect(jira.submitIssue.mock.calls[0]![1].issueBody.fields.summary).toBe('Kupon uygulanınca sepet toplamı güncellenmiyor');
  });

  it('bağlantı yokken de başlık düzenlenir ve kopyalanan Jira metnine girer', async () => {
    const { bridge } = makeBridge({ hasPat: false });
    render(<TitleHarness bridge={bridge} />);
    const input = await screen.findByLabelText('Kayıt başlığı');
    await userEvent.clear(input);
    await userEvent.type(input, 'Elle yazılan başlık');
    await userEvent.click(within(footer()).getByRole('button', { name: /Jira Wiki kopyala/ }));
    await waitFor(() => expect(bridge.copyText).toHaveBeenCalled());
    expect(vi.mocked(bridge.copyText).mock.calls[0]![0]).toContain('Elle yazılan başlık');
  });
});
