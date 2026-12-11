// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsView } from '../components/SettingsView.js';
import { DEFAULT_UI_PREFERENCES, type HostBridge, type LlmTestConnectionResponse, type UiPreferences } from '../host-bridge.js';

afterEach(cleanup);

function makeBridge(hasPat = false) {
  const jira = {
    hasSessionPat: vi.fn().mockResolvedValue(hasPat),
    setSessionPat: vi.fn().mockResolvedValue(undefined),
    clearSessionPat: vi.fn().mockResolvedValue(undefined),
    testConnection: vi.fn().mockResolvedValue({ displayName: 'Test Kullanıcı' }),
  };
  const bridge = { mode: 'web', jira } as unknown as HostBridge;
  return { bridge, jira };
}

function setup(over: Partial<UiPreferences> = {}, hasPat = false, llm?: HostBridge['llm'], customBridge?: HostBridge) {
  const { bridge: defaultBridge, jira } = makeBridge(hasPat);
  const bridge = customBridge ?? defaultBridge;
  if (llm) bridge.llm = llm;
  const prefs: UiPreferences = { ...DEFAULT_UI_PREFERENCES, ...over };
  const props = {
    bridge,
    prefs,
    onChangePrefs: vi.fn(),
    onBack: vi.fn(),
    onNotify: vi.fn(),
    onDownloadConfig: vi.fn(),
    onImportConfig: vi.fn(),
  };
  const utils = render(<SettingsView {...props} />);
  return { ...props, jira, ...utils };
}

describe('SettingsView — Switch ve Checkbox ayrımı (AGENTS.md §4 kural 4)', () => {
  it('anında değişen tüm tercihler role=switch; ayarlarda hiç checkbox yok', () => {
    setup();
    const switches = screen.getAllByRole('switch');
    expect(switches.length).toBeGreaterThanOrEqual(5); // tema + 4 maske (Jira için anahtar yok, adresle açılır)
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    for (const s of switches) expect(s).toHaveAccessibleName();
  });

  it('Koyu tema anahtarı aria-checked yansıtır ve tıklamada tercihi tersler', async () => {
    const { onChangePrefs } = setup({ theme: 'dark' });
    const sw = screen.getByRole('switch', { name: 'Koyu tema' });
    expect(sw).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(sw);
    expect(onChangePrefs).toHaveBeenCalledWith(expect.objectContaining({ theme: 'light' }));
  });

  it('maske anahtarı kapalıyken uyarı gösterir, açıkken göstermez', () => {
    setup({ enableTckn: false });
    expect(screen.getAllByText(/maskelenmeden kalabilir/)).toHaveLength(1);
    cleanup();
    setup();
    expect(screen.queryByText(/maskelenmeden kalabilir/)).toBeNull();
  });
});

describe('SettingsView — Jira bölümü', () => {
  it('adres yokken Jira kartı tek satırdır; "Jira\'yı bağla" alanları açar ve adrese odaklanır', async () => {
    setup({});
    expect(screen.getByRole('heading', { name: 'Jira bağlantısı' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Jira adresi')).toBeNull();
    expect(screen.queryByRole('switch', { name: /Jira/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: "Jira'yı bağla" }));
    expect(screen.getByLabelText('Jira adresi')).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    expect(screen.queryByLabelText('Jira adresi')).toBeNull();
  });

  it('koşum yorumu bilgileri anahtarla seçilir; yalnız Data Center bağlı eklentide görünür', async () => {
    const { bridge } = makeBridge();
    const extension = {
      ...bridge, mode: 'extension', captureExecutionScreenshot: vi.fn(), jira: { ...bridge.jira, saveExecutionEvidence: vi.fn() },
    } as unknown as HostBridge;
    const jiraBaseUrl = 'https://jira.example.test';
    const { onChangePrefs } = setup({ jiraBaseUrl, executionCommentFields: ['summary', 'console'] }, false, undefined, extension);
    const group = screen.getByRole('group', { name: 'Koşum yorumu' });
    expect(within(group).getAllByRole('switch').map((item) => [item.getAttribute('aria-label'), item.getAttribute('aria-checked')])).toEqual([
      ['Bulgu özeti', 'true'], ['Ortam ve tarayıcı', 'false'], ['Zaman damgası', 'false'],
      ['Test adımları', 'false'], ['Ağ hataları', 'false'], ['Konsol hataları', 'true'],
    ]);
    await userEvent.click(within(group).getByRole('switch', { name: 'Test adımları' }));
    expect(onChangePrefs).toHaveBeenLastCalledWith(expect.objectContaining({ executionCommentFields: ['summary', 'steps', 'console'] }));
    await userEvent.click(within(group).getByRole('switch', { name: 'Konsol hataları' }));
    expect(onChangePrefs).toHaveBeenLastCalledWith(expect.objectContaining({ executionCommentFields: ['summary'] }));
    cleanup();

    for (const [over, host] of [[{}, extension], [{ jiraBaseUrl, jiraTarget: 'cloud' }, extension], [{ jiraBaseUrl }, undefined]] as const) {
      setup(over, false, undefined, host);
      expect(screen.queryByRole('group', { name: 'Koşum yorumu' })).toBeNull();
      cleanup();
    }
  });

  it('"Jira bağlantısını kaldır" adresi ve bağlantı bilgilerini siler, oturum anahtarını temizler', async () => {
    const { jira, onChangePrefs } = setup(
      { jiraBaseUrl: 'https://jira.example.test', jiraEmail: 'qa@kurum.test', jiraProjectKey: 'PAY', jiraIssueType: 'Bug' },
      true,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Jira bağlantısını kaldır' }));
    await waitFor(() => expect(jira.clearSessionPat).toHaveBeenCalled());
    expect(onChangePrefs).toHaveBeenLastCalledWith(
      expect.objectContaining({ jiraBaseUrl: '', jiraEmail: '', jiraProjectKey: '', jiraIssueType: '', jiraGatewayUrl: '' }),
    );
  });

  it('Cloud seçilince çıktı biçimi markdown olur; Data Center seçilince wiki-markup', async () => {
    const { onChangePrefs } = setup({ jiraBaseUrl: 'https://jira.example.test' });
    await userEvent.selectOptions(screen.getByLabelText('Jira ortamı'), 'cloud');
    expect(onChangePrefs).toHaveBeenCalledWith(
      expect.objectContaining({ jiraTarget: 'cloud', outputFormat: 'markdown' }),
    );
  });

  it('E-posta alanı yalnızca Cloud için görünür ve zorunlu işaretlidir', () => {
    setup({ jiraBaseUrl: 'https://jira.example.test', jiraTarget: 'cloud' });
    expect(screen.getByLabelText(/Jira Cloud e-postası/)).toHaveAttribute('aria-required', 'true');
    cleanup();
    setup({ jiraBaseUrl: 'https://jira.example.test', jiraTarget: 'data-center' });
    expect(screen.queryByLabelText(/Jira Cloud e-postası/)).toBeNull();
  });

  it('PAT yalnızca köprüye gider; tercihlere (kalıcı) asla yazılmaz ve alan temizlenir', async () => {
    const { jira, onChangePrefs, onNotify } = setup({ jiraBaseUrl: 'https://jira.example.test' });
    const secret = ['pat', 'value', '123'].join('-');
    const input = screen.getByLabelText(/Kişisel erişim anahtarı/);
    expect(input).toHaveAttribute('type', 'password');
    await userEvent.type(input, secret);
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(jira.setSessionPat).toHaveBeenCalledWith(secret, expect.objectContaining({ target: 'data-center' })));
    expect(onChangePrefs).not.toHaveBeenCalled();
    expect(JSON.stringify(onNotify.mock.calls)).not.toContain(secret);
    await waitFor(() => expect(input).toHaveValue(''));
  });

  it('Kaydet düğmesi boş PAT ile devre dışıdır', () => {
    setup({ jiraBaseUrl: 'https://jira.example.test' });
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  });

  it('Cloud ve e-posta boşken bağlantı testi ağa gitmeden net bir hata verir', async () => {
    const { jira, onNotify } = setup(
      { jiraBaseUrl: 'https://jira.example.test', jiraTarget: 'cloud', jiraEmail: '' },
      true,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Bağlantıyı test et' }));
    expect(jira.testConnection).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('e-posta adresi zorunludur');
    // Sonuç düğmenin altında kalıcı; aynı mesaj ayrıca kaybolan bildirimle tekrarlanmaz
    expect(onNotify).not.toHaveBeenCalled();
  });

  it('başarılı bağlantı testi kullanıcı adını düğmenin altında gösterir (bildirim tekrarı yok)', async () => {
    const { onNotify } = setup({ jiraBaseUrl: 'https://jira.example.test' }, true);
    await userEvent.click(await screen.findByRole('button', { name: 'Bağlantıyı test et' }));
    expect(await screen.findByText('Bağlandı: Test Kullanıcı')).toBeInTheDocument();
    expect(onNotify).not.toHaveBeenCalled();
  });
});

describe('SettingsView — ara sunucu (gateway) adresi sade ve gizli', () => {
  it('başlıkta "isteğe bağlı" yok; webde alan kapalı bir "Gelişmiş bağlantı ayarı" altında, yer tutucusuz', async () => {
    const { onChangePrefs } = setup({ jiraBaseUrl: 'https://jira.example.test' });
    expect(screen.getByRole('heading', { name: 'Jira bağlantısı' })).toBeInTheDocument();
    expect(screen.queryByText(/gateway/i)).toBeNull();
    expect(screen.queryByLabelText('Ara sunucu adresi')).toBeNull();

    const toggle = screen.getByRole('button', { name: 'Gelişmiş bağlantı ayarı' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Gelişmiş bağlantı ayarını gizle' })).toHaveAttribute('aria-expanded', 'true');
    const input = screen.getByLabelText('Ara sunucu adresi');
    expect(input).not.toHaveAttribute('placeholder');
    expect(input).toHaveAccessibleDescription('Yalnızca ekibin verdiyse doldur; bilmiyorsan boş bırak.');
    fireEvent.change(input, { target: { value: 'https://jira-gw.kurum.test' } });
    expect(onChangePrefs).toHaveBeenCalledWith(expect.objectContaining({ jiraGatewayUrl: 'https://jira-gw.kurum.test' }));
  });

  it('negatif: eklentide (doğrudan bağlanır) değer yoksa ayar hiç görünmez', () => {
    const { bridge } = makeBridge();
    const extBridge = { ...bridge, mode: 'extension' } as HostBridge;
    render(
      <SettingsView
        bridge={extBridge}
        prefs={{ ...DEFAULT_UI_PREFERENCES, jiraBaseUrl: 'https://jira.example.test' }}
        onChangePrefs={vi.fn()}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onDownloadConfig={vi.fn()}
        onImportConfig={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: /Gelişmiş bağlantı ayarı/ })).toBeNull();
    expect(screen.queryByLabelText('Ara sunucu adresi')).toBeNull();
  });

  it('eklentide ekip ayarından değer geldiyse açık gösterilir, böylece görülüp temizlenebilir', () => {
    const { bridge } = makeBridge();
    const extBridge = { ...bridge, mode: 'extension' } as HostBridge;
    render(
      <SettingsView
        bridge={extBridge}
        prefs={{ ...DEFAULT_UI_PREFERENCES, jiraBaseUrl: 'https://jira.example.test', jiraGatewayUrl: 'https://jira-gw.kurum.test' }}
        onChangePrefs={vi.fn()}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onDownloadConfig={vi.fn()}
        onImportConfig={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Ara sunucu adresi')).toHaveValue('https://jira-gw.kurum.test');
  });
});

describe('SettingsView — AI sunucu adresinde örnek/şablon adres yok', () => {
  it('sağlayıcı değişince adres boşalır (boş = varsayılan); şablon adres değer olarak yazılmaz', async () => {
    const { onChangePrefs } = setup({ llmProvider: 'openai', llmEndpoint: 'https://ozel.example.test/v1' });
    await userEvent.selectOptions(screen.getByLabelText('AI sağlayıcı profili'), 'azure-openai');
    expect(onChangePrefs).toHaveBeenLastCalledWith(expect.objectContaining({ llmProvider: 'azure-openai', llmEndpoint: '' }));
  });

  it('kişiye özel adres isteyen Azure: alan zorunlu, yer tutucusuz; adresin nereden alınacağını söyler', () => {
    setup({ llmProvider: 'azure-openai', llmEndpoint: '' });
    const input = screen.getByLabelText(/Sunucu adresi/);
    expect(input).not.toHaveAttribute('placeholder');
    expect(input).toHaveAttribute('aria-required', 'true');
    expect(input).toHaveAccessibleDescription('Zorunlu. Azure portalındaki kaynağının uç nokta adresini yapıştır.');
    expect(document.body.textContent).not.toContain('<kaynak>');
    expect(screen.queryByText(/gateway/i)).toBeNull();
  });

  it('sabit adresli sağlayıcı: alan boş kalabilir; boşken kullanılacak gerçek adres yazılır', () => {
    setup({ llmProvider: 'ollama', llmEndpoint: '' });
    const input = screen.getByLabelText('Sunucu adresi');
    expect(input).toHaveValue('');
    expect(input).not.toHaveAttribute('placeholder');
    expect(input).toHaveAttribute('aria-required', 'false');
    expect(input).toHaveAccessibleDescription('Boş bırakırsan varsayılan kullanılır: http://localhost:11434/v1');
  });
});

describe('SettingsView — Azure dağıtım adı tahmin edilmez', () => {
  it('Azure OpenAI seçilince model boşalır; alan "Dağıtım adı", zorunlu ve nereden alınacağını söyler', async () => {
    const { onChangePrefs } = setup({ llmProvider: 'openai', llmModel: 'gpt-4.1-mini' });
    await userEvent.selectOptions(screen.getByLabelText('AI sağlayıcı profili'), 'azure-openai');
    expect(onChangePrefs).toHaveBeenLastCalledWith(expect.objectContaining({ llmProvider: 'azure-openai', llmModel: '' }));
    cleanup();
    setup({ llmProvider: 'azure-openai', llmModel: '' });
    const input = screen.getByLabelText(/Dağıtım adı/);
    expect(input).toHaveValue('');
    expect(input).not.toHaveAttribute('placeholder');
    expect(input).toHaveAttribute('aria-required', 'true');
    expect(input).toHaveAccessibleDescription("Zorunlu. Azure'da modele verdiğin dağıtım adını yaz.");
  });

  it('Foundry Claude seçilince güncel model (Sonnet 5.5) gelir; alan isteğe bağlı, farklı adı yazdırır', async () => {
    const { onChangePrefs } = setup({ llmProvider: 'openai', llmModel: 'gpt-4.1-mini' });
    await userEvent.selectOptions(screen.getByLabelText('AI sağlayıcı profili'), 'azure-claude');
    expect(onChangePrefs).toHaveBeenLastCalledWith(
      expect.objectContaining({ llmProvider: 'azure-claude', llmModel: 'claude-sonnet-5-5' }),
    );
    cleanup();
    setup({ llmProvider: 'azure-claude', llmModel: '' });
    const input = screen.getByLabelText('Dağıtım adı');
    expect(input).toHaveAttribute('aria-required', 'false');
    expect(input).toHaveAccessibleDescription('Boş bırakırsan kullanılır: claude-sonnet-5-5. Dağıtım adın farklıysa onu yaz.');
    expect(document.body.textContent).not.toMatch(/sonnet-4-5/);
  });

  it('negatif: sabit modelli sağlayıcıda alan "Model", isteğe bağlı ve boşken kullanılacak gerçek adı yazar', () => {
    setup({ llmProvider: 'ollama', llmModel: '' });
    const input = screen.getByLabelText('Model');
    expect(input).toHaveAttribute('aria-required', 'false');
    expect(input).toHaveAccessibleDescription('Boş bırakırsan varsayılan kullanılır: qwen2.5:14b');
    expect(screen.queryByLabelText(/Dağıtım adı/)).toBeNull();
  });
});

describe('SettingsView — ekip ayar dosyası içe aktarma', () => {
  function pickFile(container: HTMLElement, content: string, name = 'team.json') {
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([content], name, { type: 'application/json' });
    fireEvent.change(input, { target: { files: [file] } });
  }

  it('geçerli JSON ama şemaya uymayan dosya reddedilir ve içe aktarılmaz', async () => {
    const { container, onImportConfig } = setup();
    pickFile(container, JSON.stringify({ teamName: 1 }));
    expect(await screen.findByRole('alert')).toHaveTextContent('reddedildi');
    expect(onImportConfig).not.toHaveBeenCalled();
  });

  it('JSON olmayan dosya anlaşılır hata verir', async () => {
    const { container, onImportConfig } = setup();
    pickFile(container, '{bozuk');
    expect(await screen.findByRole('alert')).toHaveTextContent('geçerli bir JSON değil');
    expect(onImportConfig).not.toHaveBeenCalled();
  });

  it('hata kutusu Kapat ile kapanır', async () => {
    const { container } = setup();
    pickFile(container, '{bozuk');
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: 'Uyarıyı kapat' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('SettingsView — yakalama kısayolu özeti (yalnızca eklenti)', () => {
  function renderWithMode(mode: 'web' | 'extension') {
    const { bridge } = makeBridge();
    (bridge as unknown as { mode: string }).mode = mode;
    render(
      <SettingsView
        bridge={bridge}
        prefs={{ ...DEFAULT_UI_PREFERENCES }}
        onChangePrefs={vi.fn()}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onDownloadConfig={vi.fn()}
        onImportConfig={vi.fn()}
      />,
    );
  }

  it('eklentide kısayolu ve nasıl değiştirileceğini gösterir', () => {
    vi.stubGlobal('navigator', { platform: 'Win32', userAgent: '' });
    renderWithMode('extension');
    expect(screen.getByText('Yakalama kısayolu')).toBeInTheDocument();
    expect(screen.getByText('Alt+Shift+B')).toBeInTheDocument();
    expect(screen.getByText(/chrome:\/\/extensions\/shortcuts/)).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('webde kısayol bölümü hiç yoktur (Akış ↔ Ayar ayrımı: yalnızca ilgili ortamda)', () => {
    renderWithMode('web');
    expect(screen.queryByText('Yakalama kısayolu')).toBeNull();
  });
});

describe('SettingsView — oturumluk LLM API anahtarı (Aşama 3)', () => {
  const SYNTHETIC_KEY = ['session', 'llm', 'api', 'value'].join('-');

  it('API anahtarı gerektiren sağlayıcıda (openai) oturum anahtarı kaydedilip temizlenebilir', async () => {
    const { bridge } = makeBridge();
    let storedTarget = '';
    const clearSessionApiKey = vi.fn(async () => {
      storedTarget = '';
    });
    const testConnection = vi.fn(async (req: { provider: string; endpoint?: string | undefined }, candidateApiKey?: string) => {
      if (candidateApiKey) storedTarget = `${req.provider}|${req.endpoint ?? ''}`;
      return { ok: true as const, message: 'AI bağlantısı hazır', latencyMs: 12 };
    });
    bridge.llm = {
      hasSessionApiKey: vi.fn(async (target) => storedTarget === `${target.provider}|${target.endpoint ?? ''}`),
      clearSessionApiKey,
      generateDraft: vi.fn(),
      summarizeSession: vi.fn(),
      testConnection,
    };

    render(
      <SettingsView
        bridge={bridge}
        prefs={{ ...DEFAULT_UI_PREFERENCES, llmProvider: 'openai' }}
        onChangePrefs={vi.fn()}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onDownloadConfig={vi.fn()}
        onImportConfig={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Anahtarı kaydet' })).toBeNull();
    const input = screen.getByLabelText(/AI API anahtarı/);
    expect(input).toHaveAttribute('type', 'password');
    await userEvent.type(input, SYNTHETIC_KEY);
    expect(storedTarget).toBe('');
    await userEvent.click(screen.getByRole('button', { name: 'Bağlantıyı test et' }));
    expect(testConnection).toHaveBeenCalledWith({ provider: 'openai' }, SYNTHETIC_KEY);
    expect(input).toHaveValue('');
    expect(screen.getByText(/Oturumda aktif/)).toBeInTheDocument();

    const clearBtn = await screen.findByRole('button', { name: 'Anahtarı temizle' });
    await userEvent.click(clearBtn);
    expect(clearSessionApiKey).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Oturumda aktif/)).toBeNull();
  });

  it('bağlantı testi yapılamasa da anahtar Kaydet ile oturuma yazılır; alan boşalır ve adres hatası görünür', async () => {
    const { bridge } = makeBridge();
    const saveSessionApiKey = vi.fn()
      .mockRejectedValueOnce(new Error('Önce geçerli bir sunucu adresi gir.'))
      .mockResolvedValueOnce(undefined);
    const testConnection = vi.fn();
    const onNotify = vi.fn();
    bridge.llm = {
      hasSessionApiKey: vi.fn(async () => false), saveSessionApiKey, clearSessionApiKey: vi.fn(),
      generateDraft: vi.fn(), summarizeSession: vi.fn(), testConnection,
    };
    render(
      <SettingsView bridge={bridge} prefs={{ ...DEFAULT_UI_PREFERENCES, llmProvider: 'openai' }} onChangePrefs={vi.fn()}
        onBack={vi.fn()} onNotify={onNotify} onDownloadConfig={vi.fn()} onImportConfig={vi.fn()} />,
    );
    const save = screen.getByRole('button', { name: 'API anahtarını kaydet' });
    expect(save).toBeDisabled();
    const input = screen.getByLabelText(/AI API anahtarı/);
    await userEvent.type(input, `  ${SYNTHETIC_KEY} `);
    await userEvent.click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent('Önce geçerli bir sunucu adresi gir.');
    expect(input).toHaveValue(`  ${SYNTHETIC_KEY} `);

    await userEvent.click(save);
    expect(saveSessionApiKey).toHaveBeenLastCalledWith({ provider: 'openai' }, SYNTHETIC_KEY);
    expect(await screen.findByText(/Oturumda aktif/)).toBeInTheDocument();
    expect(input).toHaveValue('');
    expect(onNotify).toHaveBeenCalledWith('API anahtarı bu oturum için kaydedildi');
    expect(testConnection).not.toHaveBeenCalled();
  });

  it('Ollama ve Mock sağlayıcılarında API anahtarı alanı gösterilmez', () => {
    const { bridge } = makeBridge();
    bridge.llm = {
      hasSessionApiKey: vi.fn(async () => false),
      clearSessionApiKey: vi.fn(),
      generateDraft: vi.fn(),
      summarizeSession: vi.fn(),
      testConnection: vi.fn(),
    };

    render(
      <SettingsView
        bridge={bridge}
        prefs={{ ...DEFAULT_UI_PREFERENCES, llmProvider: 'ollama' }}
        onChangePrefs={vi.fn()}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onDownloadConfig={vi.fn()}
        onImportConfig={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText(/AI API anahtarı/)).toBeNull();
  });
});

describe('SettingsView — AI "Bağlantıyı test et"', () => {
  function renderLlm(provider: UiPreferences['llmProvider'], testConnection = vi.fn()) {
    const { bridge } = makeBridge();
    bridge.llm = {
      hasSessionApiKey: vi.fn(async () => true),
      clearSessionApiKey: vi.fn(),
      generateDraft: vi.fn(),
      summarizeSession: vi.fn(),
      testConnection,
    };
    const utils = render(
      <SettingsView
        bridge={bridge}
        prefs={{ ...DEFAULT_UI_PREFERENCES, llmProvider: provider, llmEndpoint: 'http://127.0.0.1:11434/v1', llmModel: 'llama3' }}
        onChangePrefs={vi.fn()}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onDownloadConfig={vi.fn()}
        onImportConfig={vi.fn()}
      />,
    );
    return { testConnection, ...utils };
  }

  it('pozitif: ayarlardaki sağlayıcı/adres/model ile test eder; başarı durum olarak gösterilir', async () => {
    const testConnection = vi.fn().mockResolvedValue({ ok: true, message: 'Bağlantı başarılı (120 ms).', latencyMs: 120 });
    renderLlm('ollama', testConnection);
    await userEvent.click(screen.getByRole('button', { name: 'Bağlantıyı test et' }));
    expect(testConnection).toHaveBeenCalledWith({ provider: 'ollama', endpoint: 'http://127.0.0.1:11434/v1', model: 'llama3' });
    expect(await screen.findByRole('status')).toHaveTextContent('Bağlantı başarılı (120 ms).');
  });

  it('negatif: başarısız sonuç neden metniyle uyarı (alert) olarak görünür', async () => {
    const testConnection = vi.fn().mockResolvedValue({ ok: false, kind: 'auth', message: "Anahtar reddedildi (401). Ayarlar'dan API anahtarını kontrol et.", latencyMs: 90 });
    renderLlm('openai', testConnection);
    await userEvent.click(screen.getByRole('button', { name: 'Bağlantıyı test et' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Anahtar reddedildi/);
  });

  it('negatif: köprü hatası (ör. izin reddi) yutulmaz, mesajı gösterilir; düğme tekrar açılır', async () => {
    const testConnection = vi.fn().mockRejectedValue(new Error('Adres izni verilmedi.'));
    renderLlm('ollama', testConnection);
    const btn = screen.getByRole('button', { name: 'Bağlantıyı test et' });
    await userEvent.click(btn);
    expect(await screen.findByRole('alert')).toHaveTextContent('Adres izni verilmedi.');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Bağlantıyı test et' })).toBeEnabled());
  });

  it('negatif: Mock ve BYO-Chat için düğme gösterilmez', () => {
    for (const p of ['mock', 'byo-chat'] as const) {
      const { unmount } = renderLlm(p);
      expect(screen.queryByRole('button', { name: 'Bağlantıyı test et' })).toBeNull();
      unmount();
    }
  });
});

describe('SettingsView — AI zaman aşımı alanı', () => {
  function renderTimeout(provider: UiPreferences['llmProvider'], llmTimeoutSec = 0) {
    const { bridge } = makeBridge();
    bridge.llm = {
      hasSessionApiKey: vi.fn(async () => false),
      clearSessionApiKey: vi.fn(),
      generateDraft: vi.fn(),
      summarizeSession: vi.fn(),
      testConnection: vi.fn(),
    };
    const onChangePrefs = vi.fn();
    render(
      <SettingsView
        bridge={bridge}
        prefs={{ ...DEFAULT_UI_PREFERENCES, llmProvider: provider, llmTimeoutSec }}
        onChangePrefs={onChangePrefs}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onDownloadConfig={vi.fn()}
        onImportConfig={vi.fn()}
      />,
    );
    return { onChangePrefs };
  }

  it('pozitif: alan görünür, boş = otomatik; değer girilince tercih saniye olarak güncellenir', async () => {
    const { onChangePrefs } = renderTimeout('ollama');
    const input = screen.getByLabelText(/Zaman aşımı/);
    expect(input).toHaveValue(null);
    expect(input).toHaveAttribute('placeholder', expect.stringMatching(/otomatik/i));
    fireEvent.change(input, { target: { value: '90' } });
    expect(onChangePrefs).toHaveBeenLastCalledWith(expect.objectContaining({ llmTimeoutSec: 90 }));
  });

  it('pozitif: kayıtlı değer gösterilir; alan temizlenince otomatiğe (0) döner', () => {
    const { onChangePrefs } = renderTimeout('openai', 45);
    const input = screen.getByLabelText(/Zaman aşımı/);
    expect(input).toHaveValue(45);
    fireEvent.change(input, { target: { value: '' } });
    expect(onChangePrefs).toHaveBeenLastCalledWith(expect.objectContaining({ llmTimeoutSec: 0 }));
  });

  it('negatif: aralık dışı girdi tercihe ham yazılmaz; odak çıkınca 5–600\'e kıstırılır, geçersiz = otomatik', () => {
    const { onChangePrefs } = renderTimeout('ollama');
    const input = screen.getByLabelText(/Zaman aşımı/);
    // yazarken aralık altı ara değer ("3") tercihe yazılmaz; odak çıkınca kıstırılır
    fireEvent.change(input, { target: { value: '3' } });
    expect(onChangePrefs).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '99999' } });
    fireEvent.blur(input);
    expect(onChangePrefs).toHaveBeenLastCalledWith(expect.objectContaining({ llmTimeoutSec: 600 }));
    expect(input).toHaveValue(600);
    fireEvent.change(input, { target: { value: '-3' } });
    fireEvent.blur(input);
    expect(onChangePrefs).toHaveBeenLastCalledWith(expect.objectContaining({ llmTimeoutSec: 0 }));
    expect(input).toHaveValue(null);
    fireEvent.change(input, { target: { value: '2' } });
    fireEvent.blur(input);
    expect(onChangePrefs).toHaveBeenLastCalledWith(expect.objectContaining({ llmTimeoutSec: 5 }));
  });

  it('negatif: Mock ve BYO-Chat için alan gösterilmez', () => {
    for (const p of ['mock', 'byo-chat'] as const) {
      cleanup();
      renderTimeout(p);
      expect(screen.queryByLabelText(/Zaman aşımı/)).toBeNull();
    }
  });
});

describe('SettingsView — sürüm bilgisi (pilot geri bildirimi için)', () => {
  function renderWith(appVersion?: string) {
    const { bridge } = makeBridge();
    if (appVersion) (bridge as unknown as { appVersion: string }).appVersion = appVersion;
    render(
      <SettingsView
        bridge={bridge}
        prefs={{ ...DEFAULT_UI_PREFERENCES }}
        onChangePrefs={vi.fn()}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onDownloadConfig={vi.fn()}
        onImportConfig={vi.fn()}
      />,
    );
  }

  it('köprü sürüm verirse Ayarlar’da görünür', () => {
    renderWith('0.3.0');
    expect(screen.getByText('Sürüm 0.3.0')).toBeInTheDocument();
  });

  it('sürüm yoksa satır hiç çizilmez', () => {
    renderWith();
    expect(screen.queryByText(/^Sürüm /)).toBeNull();
  });
});

/**
 * Manuel test bulgusu: bağlantı testinin geri bildirimi zayıftı (Jira başarısı yalnızca kaybolan bildirim, AI başarısı
 * gri metin, test sürerken gösterge yok). İkisi de aynı sonuç satırını kullanır: düğmenin hemen altında, kalıcı.
 */
describe('SettingsView — bağlantı testi sonucu (Jira ve AI aynı satır)', () => {
  function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  function setupAiConnection(over: Partial<UiPreferences> = {}) {
    const llm = {
      hasSessionApiKey: vi.fn(async () => true),
      clearSessionApiKey: vi.fn(),
      generateDraft: vi.fn(),
      summarizeSession: vi.fn(),
      testConnection: vi.fn<NonNullable<HostBridge['llm']>['testConnection']>(),
    };
    return {
      ...setup({ llmProvider: 'openai', llmEndpoint: 'https://ai-a.example.test/v1', llmModel: 'test-model', ...over }, false, llm),
      llm,
      group: within(screen.getByRole('group', { name: 'AI bağlantı testi' })),
    };
  }

  it('Jira: test sürerken gösterge; başarı düğmenin yanında kalıcı ve "güvenli" görünümde', async () => {
    const { jira } = setup({ jiraBaseUrl: 'https://jira.example.test' }, true);
    const d = deferred<{ displayName: string }>();
    jira.testConnection.mockReturnValueOnce(d.promise);
    await userEvent.click(await screen.findByRole('button', { name: 'Bağlantıyı test et' }));
    const group = screen.getByRole('group', { name: 'Jira bağlantı testi' });
    const busy = within(group).getByRole('status');
    expect(busy).toHaveTextContent('Bağlantı test ediliyor');
    expect(busy.querySelector('.qc-spin')).not.toBeNull();
    expect(within(group).getByRole('button', { name: /Test ediliyor/ })).toBeDisabled();

    d.resolve({ displayName: 'Test Kullanıcı' });
    const ok = await within(group).findByText('Bağlandı: Test Kullanıcı');
    expect(ok.closest('[role="status"]')).toHaveClass('qc-safe-summary');
  });

  it('Jira: hata düğmenin hemen altında uyarı olarak görünür; ayar değişince eski sonuç silinir', async () => {
    const { jira, rerender, ...props } = setup({ jiraBaseUrl: 'https://jira.example.test' }, true);
    jira.testConnection.mockRejectedValueOnce(new Error('Jira 401 döndü: anahtar geçersiz.'));
    await userEvent.click(await screen.findByRole('button', { name: 'Bağlantıyı test et' }));
    const group = screen.getByRole('group', { name: 'Jira bağlantı testi' });
    expect(await within(group).findByRole('alert')).toHaveTextContent('Jira 401 döndü: anahtar geçersiz.');

    rerender(<SettingsView {...props} prefs={{ ...props.prefs, jiraBaseUrl: 'https://baska.example.test' }} />);
    expect(within(screen.getByRole('group', { name: 'Jira bağlantı testi' })).queryByRole('alert')).toBeNull();
  });

  it('Jira: Cloud e-posta eksikse uyarı aynı satırda (sayfanın tepesinde değil)', async () => {
    const { jira } = setup({ jiraBaseUrl: 'https://jira.example.test', jiraTarget: 'cloud', jiraEmail: '' }, true);
    await userEvent.click(await screen.findByRole('button', { name: 'Bağlantıyı test et' }));
    expect(jira.testConnection).not.toHaveBeenCalled();
    const group = screen.getByRole('group', { name: 'Jira bağlantı testi' });
    expect(within(group).getByRole('alert')).toHaveTextContent('e-posta adresi zorunludur');
  });

  it('Jira: eski adresin geç gelen başarısı yeni adresin sonucunu ezmez', async () => {
    const { jira, rerender, ...props } = setup({ jiraBaseUrl: 'https://jira-a.example.test' }, true);
    const d = deferred<{ displayName: string }>();
    jira.testConnection.mockReturnValueOnce(d.promise).mockResolvedValueOnce({ displayName: 'B hesabı' });
    const group = within(await screen.findByRole('group', { name: 'Jira bağlantı testi' }));
    await userEvent.click(group.getByRole('button', { name: 'Bağlantıyı test et' }));

    rerender(<SettingsView {...props} prefs={{ ...props.prefs, jiraBaseUrl: 'https://jira-b.example.test' }} />);
    expect(group.queryByRole('status')).toBeNull();
    await userEvent.click(group.getByRole('button', { name: 'Bağlantıyı test et' }));
    expect(await group.findByRole('status')).toHaveTextContent('Bağlandı: B hesabı');
    expect(jira.testConnection).toHaveBeenLastCalledWith(expect.objectContaining({ baseUrl: 'https://jira-b.example.test' }));

    await act(async () => d.resolve({ displayName: 'A hesabı' }));
    expect(group.getByRole('status')).toHaveTextContent('Bağlandı: B hesabı');
  });

  it('Jira: aktif PAT değiştirilince önceki başarı temizlenir', async () => {
    setup({ jiraBaseUrl: 'https://jira.example.test' }, true);
    const group = within(await screen.findByRole('group', { name: 'Jira bağlantı testi' }));
    await userEvent.click(group.getByRole('button', { name: 'Bağlantıyı test et' }));
    expect(await group.findByRole('status')).toHaveTextContent('Bağlandı: Test Kullanıcı');

    await userEvent.type(screen.getByLabelText(/Kişisel erişim anahtarı/), 'yeni-oturum-degeri');
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect(group.queryByRole('status')).toBeNull();
  });

  it('AI: eski uç noktanın hatası yeni testin bekleme durumunu bozmaz', async () => {
    const { llm, rerender, group, ...props } = setupAiConnection();
    const first = deferred<LlmTestConnectionResponse>();
    const second = deferred<LlmTestConnectionResponse>();
    llm.testConnection.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await userEvent.click(group.getByRole('button', { name: 'Bağlantıyı test et' }));

    rerender(<SettingsView {...props} prefs={{ ...props.prefs, llmEndpoint: 'https://ai-b.example.test/v1' }} />);
    expect(group.queryByRole('status')).toBeNull();
    await userEvent.click(group.getByRole('button', { name: 'Bağlantıyı test et' }));
    await act(async () => first.reject(new Error('A adresi yanıt vermedi')));
    expect(group.queryByRole('alert')).toBeNull();
    expect(group.getByRole('status')).toHaveTextContent('Bağlantı test ediliyor');

    await act(async () => second.resolve({ ok: true, message: 'B adresi bağlandı', latencyMs: 10 }));
    expect(group.getByRole('status')).toHaveTextContent('B adresi bağlandı');
    expect(llm.testConnection).toHaveBeenLastCalledWith(expect.objectContaining({ endpoint: 'https://ai-b.example.test/v1' }));
  });

  it('AI: anahtar temizlenince bekleyen eski test yanıtı başarı veya aktiflik gösteremez', async () => {
    const { llm, group } = setupAiConnection();
    const d = deferred<LlmTestConnectionResponse>();
    llm.testConnection.mockReturnValueOnce(d.promise);
    await screen.findByRole('button', { name: 'Anahtarı temizle' });
    await userEvent.click(group.getByRole('button', { name: 'Bağlantıyı test et' }));
    await userEvent.click(screen.getByRole('button', { name: 'Anahtarı temizle' }));

    await act(async () => d.resolve({ ok: true, message: 'Eski anahtar bağlandı', latencyMs: 10 }));
    expect(group.queryByRole('status')).toBeNull();
    expect(screen.queryByText(/Oturumda aktif/)).toBeNull();
    expect(group.getByRole('button', { name: 'Bağlantıyı test et' })).toBeEnabled();
  });

  it('AI: seçili hedef değişince aktiflik sıfırlanır ve önceki hedefin gecikmiş hasSessionApiKey yanıtı yeni hedefi aktif gösteremez', async () => {
    const slowA = deferred<boolean>();
    const fastB = deferred<boolean>();
    const llm = {
      hasSessionApiKey: vi.fn((target: { provider: string }) =>
        target.provider === 'openai' ? slowA.promise : fastB.promise,
      ),
      clearSessionApiKey: vi.fn(),
      generateDraft: vi.fn(),
      summarizeSession: vi.fn(),
      testConnection: vi.fn<NonNullable<HostBridge['llm']>['testConnection']>(),
    };
    const { rerender, ...props } = setup(
      { llmProvider: 'openai', llmEndpoint: 'https://ai-a.example.test/v1', llmModel: 'test-model' },
      false,
      llm,
    );

    // İlk hedef A beklemedeyken B hedefine geçilir
    rerender(
      <SettingsView
        {...props}
        prefs={{ ...props.prefs, llmProvider: 'anthropic', llmEndpoint: 'https://api.anthropic.com' }}
      />,
    );
    await act(async () => fastB.resolve(false));
    await act(async () => slowA.resolve(true));

    expect(screen.queryByText(/Oturumda aktif/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Anahtarı temizle' })).toBeNull();
  });

  it('AI: test sürerken gösterge; başarı "güvenli" görünümde (hata yolu üstteki llm testlerinde)', async () => {
    const { bridge } = makeBridge();
    const d = deferred<{ ok: boolean; message: string; latencyMs: number }>();
    bridge.llm = {
      hasSessionApiKey: vi.fn(async () => true),
      clearSessionApiKey: vi.fn(),
      generateDraft: vi.fn(),
      summarizeSession: vi.fn(),
      testConnection: vi.fn().mockReturnValueOnce(d.promise),
    };
    render(
      <SettingsView
        bridge={bridge}
        prefs={{ ...DEFAULT_UI_PREFERENCES, llmProvider: 'ollama', llmEndpoint: 'http://127.0.0.1:11434/v1', llmModel: 'llama3' }}
        onChangePrefs={vi.fn()}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onDownloadConfig={vi.fn()}
        onImportConfig={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Bağlantıyı test et' }));
    const group = screen.getByRole('group', { name: 'AI bağlantı testi' });
    expect(within(group).getByRole('status').querySelector('.qc-spin')).not.toBeNull();
    d.resolve({ ok: true, message: 'Bağlantı başarılı (120 ms).', latencyMs: 120 });
    const ok = await within(group).findByText('Bağlantı başarılı (120 ms).');
    expect(ok.closest('[role="status"]')).toHaveClass('qc-safe-summary');
  });
});
