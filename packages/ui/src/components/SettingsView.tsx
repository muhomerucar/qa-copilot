import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, CircleHelp, Download, Upload, X } from 'lucide-react';
import { TeamConfigSchema, type HostCount, type TeamConfig } from '@qa-copilot/core';
import { EXECUTION_COMMENT_FIELDS, type JiraUserIdentity } from '@qa-copilot/jira-kit';
import { LLM_KEY_REQUIRED_CODE, PROVIDER_PRESETS, type LlmProviderId } from '@qa-copilot/llm-adapters';
import { EXECUTION_COMMENT_LABELS } from '../execution-package.js';
import { isJiraExportEnabled, supportsExecutionEvidence, type HostBridge, type LlmConnectionTarget, type UiPreferences } from '../host-bridge.js';
import { switchLlmProvider } from '../llm-prefs.js';
import { captureShortcutAriaLabel, captureShortcutLabel } from '../platform.js';
import { CONN_IDLE, ConnTestResult, type ConnTestState } from './ConnTestResult.js';
import { HelpTip } from './HelpTip.js';
import { TrackedServicesCard } from './TrackedServicesCard.js';

export type ConnectionSettingsTarget = 'jira' | 'ai';

export interface SettingsViewProps {
  bridge: HostBridge;
  prefs: UiPreferences;
  onChangePrefs: (next: UiPreferences) => void;
  onBack: () => void;
  connection?: { target: ConnectionSettingsTarget; onConnected: () => void } | undefined;
  onNotify: (msg: string) => void;
  onDownloadConfig: () => void;
  onImportConfig: (cfg: TeamConfig) => void;
  onOpenGuide?: () => void;
  /** Takip edilen servis kalıpları (team-config capture.trackedEndpoints); verilmezse bölüm gizlenir. */
  trackedEndpoints?: string[];
  onChangeTrackedEndpoints?: (next: string[]) => void;
  /** İzleme listesi uygulanıyor mu (anahtar); kapalıyken tüm servisler izlenir. */
  trackedEnabled?: boolean;
  onChangeTrackedEnabled?: (next: boolean) => void;
  /** Canlı kayıtta hata veren servisler (izle önerisi). */
  observedHosts?: HostCount[] | undefined;
  /** Ağ isteklerinden tek tıkla eklenen, ayrıntısı kaydedilen servisler; boşsa bölüm gizlenir. */
  detailOrigins?: string[] | undefined;
  onRemoveDetailOrigin?: ((origin: string) => void) | undefined;
  jiraUser?: JiraUserIdentity | null | undefined;
  onJiraUserChange?: ((user: JiraUserIdentity | null) => void) | undefined;
}

/**
 * Teknik yapılandırma görünümü — günlük test akışından %100 ayrıdır.
 * - Switch yalnızca burada (anında değişen tercihler) kullanılır.
 * - Jira PAT yalnızca oturum belleğinde tutulur; asla ekip ayar dosyasına yazılmaz.
 */
function parseTimeoutText(raw: string): number {
  const n = Math.round(Number(raw));
  return raw.trim() !== '' && Number.isFinite(n) && n >= 5 && n <= 600 ? n : 0;
}

/**
 * AI sunucu adresi alanının yönlendirmesi. Örnek/şablon adres (ör. https://<kaynak>…) ne değer ne yer tutucu
 * olarak gösterilir; kişiye özel adres isteyen sağlayıcıda nereden alınacağı, sabit adresli olanda boş
 * bırakılınca hangi adresin kullanılacağı yazılır.
 */
export function describeLlmEndpoint(defaultEndpoint: string | undefined): { required: boolean; hint: string } {
  if (!defaultEndpoint || /[<>]/.test(defaultEndpoint)) {
    const hint = defaultEndpoint?.includes('azure.com')
      ? 'Zorunlu. Azure portalındaki kaynağının uç nokta adresini yapıştır.'
      : 'Zorunlu. Servisin sana verdiği adresi yapıştır.';
    return { required: true, hint };
  }
  return { required: false, hint: `Boş bırakırsan varsayılan kullanılır: ${defaultEndpoint}` };
}

/**
 * AI model alanının etiketi ve yönlendirmesi. Azure OpenAI'da model, kurumun verdiği dağıtım adıdır: tahmin
 * edilip önceden doldurulmaz, zorunludur. Foundry Claude'da dağıtım adı varsayılan olarak model adıdır: güncel
 * model önceden gelir, farklı ad verildiyse değiştirilir. Diğer sağlayıcılarda boşken kullanılacak ad yazılır.
 */
export function describeLlmModel(preset: { modelIsDeploymentName?: boolean; defaultModel?: string }): {
  label: string;
  required: boolean;
  hint: string;
} {
  if (preset.modelIsDeploymentName && preset.defaultModel) {
    return {
      label: 'Dağıtım adı',
      required: false,
      hint: `Boş bırakırsan kullanılır: ${preset.defaultModel}. Dağıtım adın farklıysa onu yaz.`,
    };
  }
  if (preset.modelIsDeploymentName) {
    return { label: 'Dağıtım adı', required: true, hint: "Zorunlu. Azure'da modele verdiğin dağıtım adını yaz." };
  }
  return {
    label: 'Model',
    required: false,
    hint: preset.defaultModel ? `Boş bırakırsan varsayılan kullanılır: ${preset.defaultModel}` : 'Sağlayıcının model adını yaz.',
  };
}

export function SettingsView({
  bridge,
  prefs,
  onChangePrefs,
  onBack,
  connection,
  onNotify,
  onDownloadConfig,
  onImportConfig,
  onOpenGuide,
  trackedEndpoints = [],
  onChangeTrackedEndpoints,
  trackedEnabled = false,
  onChangeTrackedEnabled,
  observedHosts,
  detailOrigins = [],
  onRemoveDetailOrigin,
  jiraUser,
  onJiraUserChange,
}: SettingsViewProps) {
  const [patInput, setPatInput] = useState('');
  const [hasPat, setHasPat] = useState(false);
  const [llmKeyInput, setLlmKeyInput] = useState('');
  const [hasLlmKey, setHasLlmKey] = useState(false);
  const [jiraTest, setJiraTest] = useState<ConnTestState>(CONN_IDLE);
  const endpointGuide = describeLlmEndpoint(PROVIDER_PRESETS[prefs.llmProvider].defaultEndpoint);
  const modelGuide = describeLlmModel(PROVIDER_PRESETS[prefs.llmProvider]);
  const hasGatewayValue = prefs.jiraGatewayUrl.trim() !== '';
  const showGatewayField = bridge.mode === 'web' || hasGatewayValue;
  const [gatewayOpen, setGatewayOpen] = useState(hasGatewayValue);
  const jiraTestRun = useRef(0);
  // Yazarken "9" → "90" gibi ara değerler kıstırılmasın diye ham metin yerelde tutulur; geçerli değer anında,
  // geçersiz değer odak çıkınca (blur) kıstırılarak tercihe yazılır.
  const [timeoutText, setTimeoutText] = useState(prefs.llmTimeoutSec > 0 ? String(prefs.llmTimeoutSec) : '');
  const [llmTest, setLlmTest] = useState<ConnTestState>(CONN_IDLE);
  const llmTestRun = useRef(0);
  const llmKeyLookupRun = useRef(0);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const configFileInputRef = useRef<HTMLInputElement | null>(null);
  const connectingAi = connection?.target === 'ai';
  const connectingJira = connection?.target === 'jira';
  const [jiraFormOpen, setJiraFormOpen] = useState(false);
  const jiraEnabled = isJiraExportEnabled(prefs);
  const jiraShown = jiraEnabled || jiraFormOpen || connectingJira;
  const aiRequiresKey = PROVIDER_PRESETS[prefs.llmProvider].requiresApiKey;

  let connectionField: string | undefined;
  if (connectingJira) {
    if (!prefs.jiraBaseUrl.trim()) connectionField = 'pref-jira-url';
    else if (prefs.jiraTarget === 'cloud' && !prefs.jiraEmail.trim()) connectionField = 'pref-jira-email';
    else connectionField = 'pref-jira-pat';
  } else if (connectingAi) {
    if (endpointGuide.required && !prefs.llmEndpoint.trim()) connectionField = 'pref-llm-endpoint';
    else if (modelGuide.required && !prefs.llmModel.trim()) connectionField = 'pref-llm-model';
    else connectionField = 'pref-llm-api-key';
  }

  useEffect(() => {
    setTimeoutText((prev) => (parseTimeoutText(prev) === prefs.llmTimeoutSec ? prev : prefs.llmTimeoutSec > 0 ? String(prefs.llmTimeoutSec) : ''));
  }, [prefs.llmTimeoutSec]);

  // Ayar değişikliği ekrana yansımadan önce eski sonucu ve bekleyen isteği geçersiz kıl.
  useLayoutEffect(() => {
    setLlmTest(CONN_IDLE);
    return () => { llmTestRun.current += 1; };
  }, [bridge.llm, prefs.llmProvider, prefs.llmEndpoint, prefs.llmModel, prefs.llmTimeoutSec]);

  useLayoutEffect(() => {
    setHasLlmKey(false);
    return () => { llmKeyLookupRun.current += 1; };
  }, [bridge.llm, prefs.llmProvider, prefs.llmEndpoint, aiRequiresKey]);

  useLayoutEffect(() => {
    setJiraTest(CONN_IDLE);
    return () => { jiraTestRun.current += 1; };
  }, [bridge.jira, prefs.jiraTarget, prefs.jiraBaseUrl, prefs.jiraGatewayUrl, prefs.jiraEmail]);

  useEffect(() => {
    bridge.jira?.hasSessionPat().then(setHasPat).catch(() => setHasPat(false));
  }, [bridge]);

  useEffect(() => {
    const lookup = ++llmKeyLookupRun.current;
    if (!bridge.llm || !aiRequiresKey) {
      setHasLlmKey(false);
      return;
    }
    const target: LlmConnectionTarget = {
      provider: prefs.llmProvider,
      ...(prefs.llmEndpoint.trim() ? { endpoint: prefs.llmEndpoint.trim() } : {}),
    };
    bridge.llm
      .hasSessionApiKey(target)
      .then((found) => {
        if (llmKeyLookupRun.current === lookup) setHasLlmKey(found);
      })
      .catch(() => {
        if (llmKeyLookupRun.current === lookup) setHasLlmKey(false);
      });
  }, [bridge.llm, prefs.llmProvider, prefs.llmEndpoint, aiRequiresKey]);

  function toggleMask(key: 'enableTckn' | 'enableIban' | 'enableCreditCard' | 'enableJwt') {
    onChangePrefs({ ...prefs, [key]: !prefs[key] });
  }

  function handleConfigFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSettingsError(null);
    if (file.size === 0) {
      setSettingsError('Seçilen ayar dosyası boş.');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => {
      setSettingsError('Ayar dosyası okunamadı; tekrar seçmeyi dene.');
    };
    reader.onload = () => {
      try {
        const parsed = TeamConfigSchema.safeParse(JSON.parse(String(reader.result)));
        if (!parsed.success) {
          setSettingsError('Geçersiz veya gizli anahtar içeren ekip ayar dosyası reddedildi.');
          return;
        }
        onImportConfig(parsed.data);
        onNotify(`${parsed.data.teamName} ayarları içe aktarıldı`);
      } catch {
        setSettingsError('Ayar dosyası geçerli bir JSON değil.');
      }
    };
    reader.readAsText(file);
  }

  function jiraConnection() {
    return {
      target: prefs.jiraTarget,
      baseUrl: prefs.jiraBaseUrl,
      ...(prefs.jiraGatewayUrl ? { gatewayUrl: prefs.jiraGatewayUrl } : {}),
      ...(prefs.jiraEmail ? { email: prefs.jiraEmail } : {}),
    };
  }

  function resetJiraTest() {
    jiraTestRun.current += 1;
    setJiraTest(CONN_IDLE);
  }

  function resetLlmTest() {
    llmTestRun.current += 1;
    setLlmTest(CONN_IDLE);
  }

  async function handleSavePat() {
    if (!bridge.jira || !patInput.trim()) return;
    setSettingsError(null);
    try {
      await bridge.jira.setSessionPat(patInput.trim(), jiraConnection());
      resetJiraTest();
      setHasPat(true);
      onJiraUserChange?.(null);
      setPatInput('');
      onNotify('Erişim anahtarı yalnızca bu oturum için belleğe kaydedildi');
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Erişim anahtarı kaydedilemedi.');
    }
  }

  /** Jira'yı bırakır: adres ve bağlantı bilgileri silinir, oturum anahtarı temizlenir; Bulgu ekranındaki Jira satırı kalkar. */
  async function handleRemoveJira() {
    setSettingsError(null);
    if (bridge.jira && hasPat) {
      await bridge.jira.clearSessionPat();
      setHasPat(false);
    }
    resetJiraTest();
    setPatInput('');
    setJiraFormOpen(false);
    onJiraUserChange?.(null);
    onChangePrefs({ ...prefs, jiraBaseUrl: '', jiraGatewayUrl: '', jiraEmail: '', jiraProjectKey: '', jiraIssueType: '' });
    onNotify('Jira bağlantısı kaldırıldı');
  }

  async function handleClearPat() {
    if (!bridge.jira) return;
    setSettingsError(null);
    await bridge.jira.clearSessionPat();
    resetJiraTest();
    setHasPat(false);
    onJiraUserChange?.(null);
    onNotify('Oturum erişim anahtarı temizlendi');
  }

  function commitTimeout(raw: string, final: boolean) {
    const n = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(n) || n <= 0) {
      if (final || raw.trim() === '') onChangePrefs({ ...prefs, llmTimeoutSec: 0 });
      if (final) setTimeoutText('');
      return;
    }
    const whole = Math.round(n);
    if (whole >= 5 && whole <= 600) {
      onChangePrefs({ ...prefs, llmTimeoutSec: whole });
    } else if (final) {
      const clamped = Math.min(600, Math.max(5, whole));
      onChangePrefs({ ...prefs, llmTimeoutSec: clamped });
      setTimeoutText(String(clamped));
    }
  }

  async function handleSaveLlmKey() {
    const apiKey = llmKeyInput.trim();
    if (!bridge.llm?.saveSessionApiKey || !apiKey) return;
    const run = ++llmKeyLookupRun.current;
    setSettingsError(null);
    resetLlmTest();
    try {
      await bridge.llm.saveSessionApiKey({
        provider: prefs.llmProvider,
        ...(prefs.llmEndpoint.trim() ? { endpoint: prefs.llmEndpoint.trim() } : {}),
      }, apiKey);
      if (llmKeyLookupRun.current !== run) return;
      setHasLlmKey(true);
      setLlmKeyInput((current) => current.trim() === apiKey ? '' : current);
      onNotify('API anahtarı bu oturum için kaydedildi');
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'API anahtarı kaydedilemedi.');
    }
  }

  async function handleClearLlmKey() {
    if (!bridge.llm) return;
    llmKeyLookupRun.current += 1;
    setSettingsError(null);
    await bridge.llm.clearSessionApiKey();
    resetLlmTest();
    setHasLlmKey(false);
    onNotify('AI oturum API anahtarı temizlendi');
  }

  async function handleTestLlm() {
    if (!bridge.llm) return;
    const run = ++llmTestRun.current;
    const pendingKey = aiRequiresKey ? llmKeyInput.trim() : '';
    setLlmTest({ kind: 'testing' });
    let result: ConnTestState;
    try {
      const req = {
        provider: prefs.llmProvider,
        ...(prefs.llmEndpoint.trim() ? { endpoint: prefs.llmEndpoint.trim() } : {}),
        ...(prefs.llmModel.trim() ? { model: prefs.llmModel.trim() } : {}),
        ...(prefs.llmTimeoutSec > 0 ? { timeoutMs: prefs.llmTimeoutSec * 1000 } : {}),
      };
      const res = await (pendingKey ? bridge.llm.testConnection(req, pendingKey) : bridge.llm.testConnection(req));
      if (llmTestRun.current !== run) return;
      if (res.ok && aiRequiresKey) {
        llmKeyLookupRun.current += 1;
        setHasLlmKey(true);
        if (pendingKey) {
          setLlmKeyInput((current) => current.trim() === pendingKey ? '' : current);
        }
      } else if (!res.ok && res.code === LLM_KEY_REQUIRED_CODE) {
        llmKeyLookupRun.current += 1;
        setHasLlmKey(false);
      }
      result = { kind: res.ok ? 'ok' : 'fail', message: res.message };
    } catch (err) {
      // Köprü/izin hatası (ör. eklentide adres izni reddedildi) da kullanıcıya açıkça gösterilir
      if (err && typeof err === 'object' && 'code' in err && err.code === LLM_KEY_REQUIRED_CODE) {
        llmKeyLookupRun.current += 1;
        setHasLlmKey(false);
      }
      result = { kind: 'fail', message: err instanceof Error ? err.message : 'AI bağlantısı test edilemedi.' };
    }
    if (llmTestRun.current !== run) return;
    if (result.kind === 'ok' && connectingAi) connection.onConnected();
    else setLlmTest(result);
  }

  async function handleTestJira() {
    if (!bridge.jira) return;
    const run = ++jiraTestRun.current;
    if (prefs.jiraTarget === 'cloud' && !prefs.jiraEmail.trim()) {
      setJiraTest({ kind: 'fail', message: 'Jira Cloud bağlantısı için e-posta adresi zorunludur.' });
      return;
    }
    setJiraTest({ kind: 'testing' });
    const pendingPat = patInput.trim();
    try {
      const conn = jiraConnection();
      const user = await (pendingPat ? bridge.jira.testConnection(conn, pendingPat) : bridge.jira.testConnection(conn));
      if (jiraTestRun.current !== run) return;
      setHasPat(true);
      if (pendingPat) setPatInput((current) => current.trim() === pendingPat ? '' : current);
      onJiraUserChange?.(user);
      if (connectingJira) connection.onConnected();
      else setJiraTest({ kind: 'ok', message: `Bağlandı: ${user.displayName}` });
    } catch (err) {
      if (jiraTestRun.current !== run) return;
      if (!pendingPat) onJiraUserChange?.(null);
      setJiraTest({ kind: 'fail', message: err instanceof Error ? err.message : 'Jira bağlantısı kurulamadı.' });
    }
  }

  const generalSettings = !connection && (
    <>
      {/* Görünüm & Genel Akış Tercihleri */}
      <div className="qc-card">
        <div className="qc-list-row" style={{ alignItems: 'center' }}>
          <div className="qc-row-main">
            <div className="qc-row-title">Koyu tema</div>
            <div className="qc-row-meta">Düşük ışıklı ortamlarda göz yorgunluğunu azaltır.</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Koyu tema"
            aria-checked={prefs.theme === 'dark'}
            className="qc-switch"
            onClick={() => onChangePrefs({ ...prefs, theme: prefs.theme === 'dark' ? 'light' : 'dark' })}
          />
        </div>
      </div>

      {/* Yakalama kısayolu: yalnızca eklentide anlamlı; değiştirme tarayıcıya aittir */}
      {bridge.mode === 'extension' && (
        <div className="qc-card">
          <div className="qc-list-row" style={{ alignItems: 'center' }}>
            <div className="qc-row-main">
              <div className="qc-row-title">Yakalama kısayolu</div>
              <div className="qc-row-meta">
                Aktif sekmedeki bulguyu yakalar. Değiştirmek için tarayıcıda{' '}
                <span className="qc-mono">chrome://extensions/shortcuts</span> adresini aç.
              </div>
            </div>
            <kbd
              className="qc-kbd qc-kbd-quiet"
              {...(captureShortcutAriaLabel() ? { 'aria-label': captureShortcutAriaLabel() } : {})}
            >
              {captureShortcutLabel()}
            </kbd>
          </div>
        </div>
      )}

      {/* Yerel hassas veri maskeleme Kuralları */}
      <div className="qc-card has-popover">
        <div
          className="qc-list-row"
          style={{ background: 'var(--bg-subtle)', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <span className="qc-section-kicker qc-m-0">
            Yerel hassas veri maskeleme
          </span>
          <HelpTip
            label="Yerel maskeleme hakkında"
            text="Veriler paylaşım öncesinde bu kurallarla tarayıcında temizlenir."
            align="end"
          />
        </div>

        {(
          [
            ['enableTckn', 'TCKN maskeleme', '11 haneli doğrulamalı kimlik numaralarını temizler.'],
            ['enableIban', 'TR IBAN maskeleme', 'Doğrulamalı banka hesap numaralarını temizler.'],
            ['enableCreditCard', 'Kredi kartı maskeleme', 'Doğrulamalı kart numaralarını temizler.'],
            [
              'enableJwt',
              'Oturum & erişim anahtarı maskeleme',
              'Yetkilendirme başlıkları ve oturum belirteçlerini temizler.',
            ],
          ] as const
        ).map(([key, title, desc]) => (
          <div className="qc-list-row" style={{ alignItems: 'center' }} key={key}>
            <div className="qc-row-main">
              <div className="qc-row-title">{title}</div>
              <div className="qc-row-meta">{desc}</div>
              {!prefs[key] && (
                <div className="qc-mask-warn" role="status">
                  Kapalıyken bu türdeki hassas veriler maskelenmeden kalabilir.
                </div>
              )}
            </div>
            <button
              type="button"
              role="switch"
              aria-label={title}
              aria-checked={prefs[key]}
              className="qc-switch"
              onClick={() => toggleMask(key)}
            />
          </div>
        ))}
      </div>

      {/* Hangi servislerin hataları izlensin (ağ filtresi izin listesi) */}
      {onChangeTrackedEndpoints && onChangeTrackedEnabled && (
        <TrackedServicesCard
          enabled={trackedEnabled}
          onToggle={onChangeTrackedEnabled}
          tracked={trackedEndpoints}
          onChange={onChangeTrackedEndpoints}
          observedHosts={observedHosts}
          isExtension={bridge.mode === 'extension'}
        />
      )}

      {onRemoveDetailOrigin && detailOrigins.length > 0 && (
        <div className="qc-card qc-card-pad">
          <h3 className="qc-row-title qc-m-0">Ayrıntısı kaydedilen servisler</h3>
          <p className="qc-row-meta qc-m-0">Bu servislerin başlık ve gövdeleri maskelenerek kaydedilir.</p>
          <ul className="qc-tracked-list" aria-label="Ayrıntısı kaydedilen servisler">
            {detailOrigins.map((origin) => (
              <li key={origin} className="qc-tracked-item">
                <span className="qc-mono qc-tracked-name">{origin}</span>
                <button type="button" className="qc-icon-btn" aria-label={`${origin} servisini listeden kaldır`}
                  onClick={() => onRemoveDetailOrigin(origin)}>
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );

  const aiSettings = !connectingJira && (
    <>
      {/* AI sağlayıcı profili */}
      <div className="qc-card qc-card-pad qc-stack qc-gap-14">
        <div>
          <label className="qc-label" htmlFor="pref-llm-provider">
            AI sağlayıcı profili
          </label>
          <select
            id="pref-llm-provider"
            className="qc-select"
            value={prefs.llmProvider}
            onChange={(e) => {
              setLlmKeyInput('');
              // Bırakılan sağlayıcının adres/modeli saklanır, dönülenin kaydı geri gelir; kaydı yoksa adres boş
              // (boş = sağlayıcının varsayılanı) ve model önerilen varsayılandır
              onChangePrefs(switchLlmProvider(prefs, e.target.value as LlmProviderId));
            }}
          >
            <optgroup label="Çevrimdışı &amp; kişisel AI üyeliği">
              <option value="mock">{PROVIDER_PRESETS.mock.label}</option>
              <option value="byo-chat">{PROVIDER_PRESETS['byo-chat'].label}</option>
            </optgroup>
            <optgroup label="Kurumsal bulutlar">
              <option value="azure-openai">{PROVIDER_PRESETS['azure-openai'].label}</option>
              <option value="azure-claude">{PROVIDER_PRESETS['azure-claude'].label}</option>
            </optgroup>
            <optgroup label="GitHub, kişisel API &amp; yerel LLM">
              <option value="github-models">{PROVIDER_PRESETS['github-models'].label}</option>
              <option value="anthropic">{PROVIDER_PRESETS.anthropic.label}</option>
              <option value="openai">{PROVIDER_PRESETS.openai.label}</option>
              <option value="gemini-api">{PROVIDER_PRESETS['gemini-api'].label}</option>
              <option value="ollama">{PROVIDER_PRESETS.ollama.label}</option>
              <option value="openai-compatible">{PROVIDER_PRESETS['openai-compatible'].label}</option>
            </optgroup>
          </select>
          {(prefs.llmProvider === 'vertex-ai' || prefs.llmProvider === 'aws-bedrock') && (
            <div className="qc-mask-warn" role="status" style={{ marginTop: 6 }}>
              Bu sağlayıcı doğrudan tarayıcıdan çalıştırılamaz; lütfen yukarıdan desteklenen bir profil seç.
            </div>
          )}
          <div className="qc-row-meta" style={{ marginTop: 6 }}>
            {PROVIDER_PRESETS[prefs.llmProvider].hint}
          </div>
        </div>

        {prefs.llmProvider !== 'mock' && prefs.llmProvider !== 'byo-chat' && (
          <div className="qc-two-col">
            <div>
              <label className="qc-label" htmlFor="pref-llm-endpoint">
                Sunucu adresi
                {endpointGuide.required && (
                  <span className="qc-req-mark" aria-hidden="true">
                    {' '}
                    *
                  </span>
                )}
              </label>
              <input
                id="pref-llm-endpoint"
                autoFocus={connectionField === 'pref-llm-endpoint'}
                className="qc-input qc-mono"
                aria-required={endpointGuide.required}
                aria-describedby="pref-llm-endpoint-hint"
                value={prefs.llmEndpoint}
                onChange={(e) => onChangePrefs({ ...prefs, llmEndpoint: e.target.value })}
              />
              <div id="pref-llm-endpoint-hint" className="qc-row-meta qc-mt-1">
                {endpointGuide.hint}
              </div>
            </div>
            <div>
              <label className="qc-label" htmlFor="pref-llm-model">
                {modelGuide.label}
                {modelGuide.required && (
                  <span className="qc-req-mark" aria-hidden="true">
                    {' '}
                    *
                  </span>
                )}
              </label>
              <input
                id="pref-llm-model"
                autoFocus={connectionField === 'pref-llm-model'}
                className="qc-input qc-mono"
                aria-required={modelGuide.required}
                aria-describedby="pref-llm-model-hint"
                value={prefs.llmModel}
                onChange={(e) => onChangePrefs({ ...prefs, llmModel: e.target.value })}
              />
              <div id="pref-llm-model-hint" className="qc-row-meta qc-mt-1">
                {modelGuide.hint}
              </div>
            </div>
          </div>
        )}

        {!connectingAi && prefs.llmProvider !== 'mock' && prefs.llmProvider !== 'byo-chat' && (
          <div>
            <label className="qc-label" htmlFor="pref-llm-timeout">
              Zaman aşımı (sn)
            </label>
            <input
              id="pref-llm-timeout"
              type="number"
              inputMode="numeric"
              min={5}
              max={600}
              className="qc-input qc-mono"
              placeholder="otomatik (bulut 30, yerel 120)"
              value={timeoutText}
              onChange={(e) => {
                setTimeoutText(e.target.value);
                commitTimeout(e.target.value, false);
              }}
              onBlur={() => commitTimeout(timeoutText, true)}
            />
            <div className="qc-row-meta" style={{ marginTop: 4 }}>
              Yerel model ilk istekte yüklenirken uzun sürebilir; boş bırakırsan sağlayıcıya göre otomatik seçilir (5–600 sn).
            </div>
          </div>
        )}

        {bridge.llm && aiRequiresKey && (
          <div>
            <label className="qc-label" htmlFor="pref-llm-api-key">
              AI API anahtarı {hasLlmKey ? '— Oturumda aktif' : ''}
            </label>
            <div className="qc-add-row">
              <input
                id="pref-llm-api-key"
                autoFocus={connectionField === 'pref-llm-api-key'}
                disabled={connectingAi && llmTest.kind === 'testing'}
                type="password"
                autoComplete="off"
                className="qc-input qc-mono"
                placeholder={
                  hasLlmKey
                    ? '•••••••• (değiştirmek için yeni anahtar gir)'
                    : 'Sağlayıcı API anahtarını yapıştır'
                }
                value={llmKeyInput}
                onChange={(e) => setLlmKeyInput(e.target.value)}
              />
              {bridge.llm.saveSessionApiKey && (
                <button
                  type="button"
                  className="qc-btn qc-btn-sm"
                  aria-label="API anahtarını kaydet"
                  disabled={!llmKeyInput.trim() || (connectingAi && llmTest.kind === 'testing')}
                  onClick={() => void handleSaveLlmKey()}
                >
                  Kaydet
                </button>
              )}
            </div>
            <div className="qc-row-meta" style={{ marginTop: 4 }}>
              Yalnızca bu oturum belleğinde tutulur; ekip ayar dosyasına asla yazılmaz.
            </div>
            {!connectingAi && hasLlmKey && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                <button
                  type="button"
                  className="qc-btn qc-btn-sm qc-btn-ghost"
                  onClick={handleClearLlmKey}
                >
                  Anahtarı temizle
                </button>
              </div>
            )}
          </div>
        )}

        {bridge.llm && prefs.llmProvider !== 'mock' && prefs.llmProvider !== 'byo-chat' && (
          <div className="qc-stack qc-gap-3" role="group" aria-label="AI bağlantı testi">
            <div>
              <button
                type="button"
                className={`qc-btn qc-btn-sm${connectingAi ? ' qc-btn-primary' : ''}`}
                disabled={llmTest.kind === 'testing' || (connectingAi && aiRequiresKey && !hasLlmKey && !llmKeyInput.trim())}
                onClick={handleTestLlm}
              >
                {llmTest.kind === 'testing' ? 'Test ediliyor…' : 'Bağlantıyı test et'}
              </button>
            </div>
            <ConnTestResult state={llmTest} />
          </div>
        )}
      </div>
    </>
  );

  return (
    <div className="qc-stack" style={{ maxWidth: 640, margin: '0 auto' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div className="qc-minw-0">
          <div className="qc-wrap-row">
            <h1 className="qc-page-title">Ayarlar</h1>
            {bridge.appVersion && <span className="qc-pill">v{bridge.appVersion}</span>}
          </div>
          <p className="qc-page-sub">
            {connection ? 'Bilgilerini gir ve bağlantıyı doğrula.' : 'Görünüm, gizlilik, AI sağlayıcı ve opsiyonel Jira bağlantısı.'}
          </p>
        </div>
        <button type="button" className="qc-btn qc-btn-sm" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden="true" />
          {connectingJira ? 'Aktarıma dön' : connectingAi ? 'Bulguya dön' : 'Teste dön'}
        </button>
      </div>

      {settingsError && (
        <div className="qc-inline-alert is-danger" role="alert">
          <span>{settingsError}</span>
          <button
            type="button"
            className="qc-link-btn"
            onClick={() => setSettingsError(null)}
            aria-label="Uyarıyı kapat"
          >
            Kapat
          </button>
        </div>
      )}

      {generalSettings}
      {aiSettings}

      {/* Opsiyonel Jira Bağlantısı (Oturumluk PAT — asla ekip ayar dosyasına yazılmaz) */}
      {/* Jira kartı her zaman görünür; ayrı bir "göster" anahtarı yoktur. Adres girilince Bulgu ekranında aktarım çıkar. */}
      {!connectingAi && !jiraShown && (
        <div className="qc-card">
          <div className="qc-list-row" style={{ alignItems: 'center' }}>
            <div className="qc-row-main">
              <h2 className="qc-row-title qc-m-0">Jira bağlantısı</h2>
              <div className="qc-row-meta">İsteğe bağlı. Bulguyu Jira&apos;ya aktarmak için bağla.</div>
            </div>
            <button type="button" className="qc-btn qc-btn-sm" onClick={() => setJiraFormOpen(true)}>
              Jira&apos;yı bağla
            </button>
          </div>
        </div>
      )}
      {!connectingAi && jiraShown && (
        <div className="qc-card qc-card-pad qc-stack" style={{ gap: 12 }}>
          <div className="qc-report-tools">
            <h2 className="qc-section-kicker qc-m-0">
              Jira bağlantısı
            </h2>
            {!connectingJira && hasPat && jiraUser && (
              <span className="qc-pill is-safe">Bağlı: {jiraUser.displayName}</span>
            )}
          </div>

          <div className="qc-two-col">
            <div>
              <label className="qc-label" htmlFor="pref-jira-target">
                Jira ortamı
              </label>
              <select
                id="pref-jira-target"
                className="qc-select"
                value={prefs.jiraTarget}
                onChange={(e) => {
                  const target = e.target.value === 'cloud' ? 'cloud' : 'data-center';
                  onChangePrefs({
                    ...prefs,
                    jiraTarget: target,
                    outputFormat: target === 'cloud' ? 'markdown' : 'wiki-markup',
                  });
                }}
              >
                <option value="data-center">Jira Data Center (PAT + Wiki)</option>
                <option value="cloud">Jira Cloud (e-posta + API token)</option>
              </select>
            </div>

            <div>
              <label className="qc-label" htmlFor="pref-jira-url">
                Jira adresi
              </label>
              <input
                id="pref-jira-url"
                autoFocus={connectionField === 'pref-jira-url' || (jiraFormOpen && !jiraEnabled)}
                className="qc-input qc-mono"
                placeholder="https://jira.example.test"
                value={prefs.jiraBaseUrl}
                onChange={(e) => onChangePrefs({ ...prefs, jiraBaseUrl: e.target.value })}
              />
            </div>
          </div>

          {prefs.jiraTarget === 'cloud' && (
            <div className="qc-two-col">
              <div>
                <label className="qc-label" htmlFor="pref-jira-email">
                  Jira Cloud e-postası
                  <span className="qc-req-mark" aria-hidden="true">
                    {' '}
                    *
                  </span>
                </label>
                <input
                  id="pref-jira-email"
                  autoFocus={connectionField === 'pref-jira-email'}
                  type="email"
                  aria-required="true"
                  className="qc-input"
                  placeholder="ad.soyad@kurum.com"
                  value={prefs.jiraEmail}
                  onChange={(e) => onChangePrefs({ ...prefs, jiraEmail: e.target.value })}
                />
              </div>
            </div>
          )}

          {bridge.jira && (
            <div>
              <label className="qc-label" htmlFor="pref-jira-pat">
                Kişisel erişim anahtarı (PAT) {!connectingJira && hasPat ? '— Oturumda aktif' : ''}
              </label>
              <div className="qc-add-row">
                <input
                  id="pref-jira-pat"
                  autoFocus={connectionField === 'pref-jira-pat'}
                  disabled={connectingJira && jiraTest.kind === 'testing'}
                  type="password"
                  autoComplete="off"
                  className="qc-input qc-mono"
                  placeholder={!connectingJira && hasPat ? '•••••••• (değiştirmek için yeni PAT gir)' : 'Jira PAT anahtarını yapıştır'}
                  value={patInput}
                  onChange={(e) => setPatInput(e.target.value)}
                />
                {!connectingJira && (
                  <button
                    type="button"
                    className="qc-btn qc-btn-sm"
                    disabled={!patInput.trim()}
                    onClick={handleSavePat}
                  >
                    Kaydet
                  </button>
                )}
              </div>
              <div className="qc-row-meta" style={{ marginTop: 4 }}>
                Yalnızca bu oturum belleğinde tutulur; ekip ayar dosyasına asla yazılmaz.
              </div>
              {(connectingJira || hasPat || patInput.trim().length > 0) && (
                <div className="qc-stack qc-gap-3" role="group" aria-label="Jira bağlantı testi" style={{ marginTop: 8 }}>
                  <div className="qc-wrap-row">
                    <button
                      type="button"
                      className={`qc-btn qc-btn-sm${connectingJira ? ' qc-btn-primary' : ''}`}
                      disabled={jiraTest.kind === 'testing' || (connectingJira && !patInput.trim())}
                      onClick={handleTestJira}
                    >
                      {jiraTest.kind === 'testing' ? 'Test ediliyor…' : 'Bağlantıyı test et'}
                    </button>
                    {!connectingJira && hasPat && (
                      <button type="button" className="qc-btn qc-btn-sm qc-btn-ghost" onClick={handleClearPat}>
                        PAT temizle
                      </button>
                    )}
                  </div>
                  <ConnTestResult state={jiraTest} />
                </div>
              )}
            </div>
          )}

          {/* Ara sunucu: eklenti Jira'ya doğrudan bağlanır, bu yüzden yalnızca web panelinde (CORS) veya
              ekip ayarından/önceden bir değer geldiyse gösterilir; varsayılan kapalı, yer tutucu yok. */}
          {showGatewayField && (
            <div>
              <button
                type="button"
                className="qc-link-btn"
                aria-expanded={gatewayOpen}
                aria-controls="pref-jira-gw-group"
                onClick={() => setGatewayOpen((v) => !v)}
              >
                {gatewayOpen ? 'Gelişmiş bağlantı ayarını gizle' : 'Gelişmiş bağlantı ayarı'}
              </button>
              {gatewayOpen && (
                <div id="pref-jira-gw-group" className="qc-mt-3">
                  <label className="qc-label" htmlFor="pref-jira-gw">
                    Ara sunucu adresi
                  </label>
                  <input
                    id="pref-jira-gw"
                    className="qc-input qc-mono"
                    aria-describedby="pref-jira-gw-hint"
                    value={prefs.jiraGatewayUrl}
                    onChange={(e) => onChangePrefs({ ...prefs, jiraGatewayUrl: e.target.value })}
                  />
                  <div id="pref-jira-gw-hint" className="qc-row-meta qc-mt-1">
                    Yalnızca ekibin verdiyse doldur; bilmiyorsan boş bırak.
                  </div>
                </div>
              )}
            </div>
          )}

          {!connectingJira && (
            <div>
              {jiraEnabled ? (
                <button type="button" className="qc-link-btn" onClick={() => void handleRemoveJira()}>
                  Jira bağlantısını kaldır
                </button>
              ) : (
                <button type="button" className="qc-link-btn" onClick={() => setJiraFormOpen(false)}>
                  Vazgeç
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {!connection && jiraEnabled && prefs.jiraTarget === 'data-center' && supportsExecutionEvidence(bridge) && (
        <div className="qc-card" role="group" aria-labelledby="pref-comment-title">
          <div className="qc-list-row">
            <div className="qc-row-main">
              <h2 className="qc-row-title qc-m-0" id="pref-comment-title">Koşum yorumu</h2>
              <div className="qc-row-meta">Xray koşumunun yorum alanına eklenecek bilgiler.</div>
            </div>
          </div>
          {EXECUTION_COMMENT_FIELDS.map((field) => {
            const included = prefs.executionCommentFields.includes(field);
            return (
              <div className="qc-list-row" key={field}>
                <div className="qc-row-main qc-row-title">{EXECUTION_COMMENT_LABELS[field]}</div>
                <button
                  type="button"
                  role="switch"
                  aria-label={EXECUTION_COMMENT_LABELS[field]}
                  aria-checked={included}
                  className="qc-switch"
                  onClick={() => onChangePrefs({
                    ...prefs,
                    executionCommentFields: EXECUTION_COMMENT_FIELDS.filter((item) =>
                      item === field ? !included : prefs.executionCommentFields.includes(item)),
                  })}
                />
              </div>
            );
          })}
        </div>
      )}

      {/* Ekip Konfigürasyonu — Klavye erişilebilir gerçek button (Dalga 4.3) */}
      {!connection && (
        <div className="qc-card qc-card-pad qc-wrap-row">
          <input
            ref={configFileInputRef}
            type="file"
            accept=".json"
            style={{ display: 'none' }}
            onChange={handleConfigFile}
          />
          <button
            type="button"
            className="qc-btn qc-btn-sm"
            onClick={() => configFileInputRef.current?.click()}
          >
            <Upload size={14} /> Ekip ayarını içe aktar (.json)
          </button>
          <button type="button" className="qc-btn qc-btn-sm" onClick={onDownloadConfig}>
            <Download size={14} aria-hidden="true" /> Örnek ayar dosyasını indir
          </button>
          {onOpenGuide && (
            <button type="button" className="qc-btn qc-btn-sm" onClick={onOpenGuide}>
              <CircleHelp size={14} aria-hidden="true" /> Kullanım kılavuzu
            </button>
          )}
        </div>
      )}

      {!connection && bridge.appVersion && (
        <p className="qc-row-meta" style={{ margin: 0, textAlign: 'center' }}>
          Sürüm {bridge.appVersion}
        </p>
      )}
    </div>
  );
}
