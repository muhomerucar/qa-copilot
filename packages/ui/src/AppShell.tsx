import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { ArrowRight } from 'lucide-react';
import {
  DEFAULT_CAPTURE_SETTINGS,
  EvidenceBundleSchema,
  FINDING_CATEGORY_LABELS,
  FINDING_REVIEW_AI_DRAFT_MAX_CHARS,
  FINDING_REVIEW_CHARTER_MAX,
  resolvePerformanceThresholds,
  withoutHighlightLayer,
  type EvidenceBundle,
  type FindingCategory,
  type FindingReproductionEdits,
  type FindingReview,
  type TeamConfig,
} from '@qa-copilot/core';
import {
  countMaskedValues,
  groupRedactionFindings,
  PREVIOUSLY_MASKED_RULE,
  redactEvidenceBundle,
  redactFindingReproduction,
  redactText,
  type RedactionOptions,
} from '@qa-copilot/redaction';
import {
  buildDraftFromBundle,
  createEvidenceZip,
  formatFindingJson,
  formatPlainText,
  formatStandardMarkdown,
  ModelBugDraftSchema,
  SEVERITY_PLAIN_TR,
  type BugDraft,
  type BugSeverity,
  type DraftTone,
  type JiraUserIdentity,
  type SuspectedLayer,
} from '@qa-copilot/jira-kit';
import {
  MockLlmProvider,
  PROVIDER_PRESETS,
  ResilientLlmClient,
  endpointCarriesCredential,
} from '@qa-copilot/llm-adapters';
import { isJiraExportEnabled, type HostBridge, type LlmConnectionTarget, type ReportSectionId, type UiPreferences } from './host-bridge.js';
import { llmPrefsFromTeamConfig } from './llm-prefs.js';
import { isMacPlatform } from './platform.js';
import { createSampleEvidenceBundle, generateSampleScreenshotDataUrl } from './sample-data.js';
import { ExecutionEvidenceView, GuideModal, JiraExportView, preloadScreens, RetestView, ScreenshotEditorModal, SettingsView } from './screens.js';
import { ViewTabs, tabPanelProps } from './components/ViewTabs.js';
import { BundleSummaryAside } from './components/BundleSummaryAside.js';
import { AiAssistPanel } from './components/AiAssistPanel.js';
import { ByoChatPanel } from './components/ByoChatPanel.js';
import { DraftReportBody } from './components/DraftReportBody.js';
import { ReproductionDialog } from './components/ReproductionDialog.js';
import { CaptureStep } from './components/CaptureStep.js';
import { isPerformanceSelected } from './components/PerformanceRow.js';
import { OnboardingView } from './components/OnboardingView.js';
import { LiveSessionPanel } from './components/LiveSessionPanel.js';
import { StateView } from './components/StateView.js';
import { PrivacyReviewStep } from './components/PrivacyReviewStep.js';
import { AppHeader } from './components/AppHeader.js';
import { FlowFooter } from './components/FlowFooter.js';
import { FlowStepper } from './components/FlowStepper.js';
import { type CopyFormat, type EvidenceSelection, type FlowStep } from './flow-types.js';
import { EvidenceCard } from './components/EvidenceCard.js';

import { createJiraTransferStore } from './components/jira-transfers.js';
import { SessionSummaryCardView } from './components/SessionSummaryCard.js';
import type { ConnectionSettingsTarget } from './components/SettingsView.js';

import { TimelineView } from './components/TimelineView.js';
import { ConfirmDialog } from './components/ConfirmDialog.js';
import { ShareSummary } from './components/ShareSummary.js';
import { FieldMeta, prefilledClass } from './components/FieldMeta.js';
import { fieldSource, maskedCountOf } from './field-state.js';
import type { DraftFieldKey } from './draft-changes.js';

import { privacyReviewState, reviewScopeKey } from './review-scope.js';
import { aiScopeKey } from './ai-scope.js';
import { NetworkErrorInspector } from './components/EvidenceInspectors.js';
import { buildTimeline } from './timeline.js';
import { useAiDraft } from './hooks/useAiDraft.js';
import { describeLlmUsage } from './usage-line.js';
import { useByoChat } from './hooks/useByoChat.js';
import { useEvidenceIngest } from './hooks/useEvidenceIngest.js';
import { useLiveSession, type InlineAlertState } from './hooks/useLiveSession.js';
import { useSessionSummary } from './hooks/useSessionSummary.js';
import { newEvidenceId } from './ingest.js';
import { LiveNetworkInspector } from './components/LiveNetworkInspector.js';

const NO_AI_CHANGES: ReadonlySet<DraftFieldKey> = new Set();

export interface AppShellProps {
  bridge: HostBridge;
  initialBundle?: EvidenceBundle | null;
  splitNetworkDetails?: boolean;
}

/** Kopyalama biçimi: ekranı değiştirmez, yalnızca panoya giden metni seçer (rapor her zaman düzenlenebilir önizleme). */
const COPY_FORMATS = [
  ['markdown', 'Markdown'],
  ['plain', 'Düz metin'],
  ['json', 'JSON'],
] as const;
function copyTextOf(draft: Parameters<typeof formatPlainText>[0], format: CopyFormat): string {
  if (format === 'plain') return formatPlainText(draft);
  if (format === 'json') return formatFindingJson(draft);
  return formatStandardMarkdown(draft);
}
const TONES = [
  ['standard', 'Standart'],
  ['short', 'Kısa'],
  ['technical', 'Teknik'],
] as const;
const DEFAULT_SELECTION: EvidenceSelection = { screenshot: true, errors: true, steps: true, files: true };
const WORK_VIEWS = [['finding', 'Bulgu kaydı'], ['execution', 'Koşum kanıtı'], ['retest', 'Yeniden test']] as const;
type WorkView = (typeof WORK_VIEWS)[number][0];

export function AppShell({ bridge, initialBundle = null, splitNetworkDetails = false }: AppShellProps) {
  const [prefs, setPrefs] = useState<UiPreferences>(() => {
    const initial = bridge.loadPreferences();
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', initial.theme);
    }
    return initial;
  });
  const [teamConfig, setTeamConfig] = useState<TeamConfig | null>(() => bridge.loadTeamConfig?.() ?? null);
  const [settingsEntry, setSettingsEntry] = useState<'general' | ConnectionSettingsTarget | null>(null);
  const showSettings = settingsEntry !== null;
  const [showJiraExportView, setShowJiraExportView] = useState(false);
  const workTabsId = useId();
  const [workView, setWorkView] = useState<WorkView>('finding');
  const [executionVisited, setExecutionVisited] = useState(false);
  const [retestVisited, setRetestVisited] = useState(false);
  // Sekmeler bağlantıdan bağımsız hep görünür; eksik Jira bağlantısını ilgili sekme söyler.
  const showWorkTabs = !showSettings;
  const showExecutionView = showWorkTabs && workView === 'execution';
  const showRetestView = showWorkTabs && workView === 'retest';
  const [bundle, setBundleUnchecked] = useState<EvidenceBundle | null>(initialBundle);
  const [inlineAlert, setInlineAlert] = useState<InlineAlertState | null>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);
  // .zip indirme onayı düğmenin yerinde 2 sn görünür (kopyalamadaki "Kopyalandı" gibi)
  const [zipSaved, setZipSaved] = useState(false);
  const zipSavedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(zipSavedTimer.current), []);
  const [jiraUser, setJiraUser] = useState<JiraUserIdentity | null>(null);
  const [jiraTransfers] = useState(createJiraTransferStore);

  const jiraConnSig = `${prefs.jiraTarget}|${(prefs.jiraBaseUrl || '').trim().replace(/\/+$/, '')}|${(prefs.jiraEmail || '').trim()}`;

  useEffect(() => {
    let active = true;
    setJiraUser(null);
    const jira = bridge.jira;
    if (!jira?.getSessionUser || !(prefs.jiraBaseUrl || '').trim()) return;
    void jira
      .getSessionUser({
        target: prefs.jiraTarget,
        baseUrl: (prefs.jiraBaseUrl || '').trim(),
        ...(prefs.jiraEmail?.trim() ? { email: prefs.jiraEmail.trim() } : {}),
        ...(prefs.jiraGatewayUrl?.trim() ? { gatewayUrl: prefs.jiraGatewayUrl.trim() } : {}),
      })
      .then((user) => {
        if (active && user) setJiraUser(user);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [bridge.jira, jiraConnSig, prefs.jiraTarget, prefs.jiraBaseUrl, prefs.jiraEmail, prefs.jiraGatewayUrl]);
  /**
   * AGENTS.md §2: kanıt paketi şemadan geçmeden state'e girmez (yakalama, dosya/pano ayrıştırma, eklenti olayı).
   * Geçersiz sonuç reddedilir, önceki paket korunur.
   */
  const latestBundle = useRef(bundle);
  const setBundle = (update: SetStateAction<EvidenceBundle | null>) => {
    // Güncelleme React'in çizim sırasına bırakılmaz: çağıran, sonucu (eklendi mi, sınır doldu mu) hemen okur.
    const next = typeof update === 'function' ? update(latestBundle.current) : update;
    if (next !== null && !EvidenceBundleSchema.safeParse(next).success) {
      window.setTimeout(() => {
        setInlineAlert({ text: 'Kanıt biçimi doğrulanamadı; pakete eklenmedi.', tone: 'danger' });
      }, 0);
      return;
    }
    latestBundle.current = next;
    setBundleUnchecked(next);
  };
  const [step, setStep] = useState<FlowStep>(1);
  // Gizlilik kontrolünün (Adım 2) yapıldığı kapsamın parmak izi; konum (step) ile tamamlanma ayrı tutulur
  const [reviewedKey, setReviewedKey] = useState<string | null>(null);
  const [confirmNewRecord, setConfirmNewRecord] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  /** Kullanıcının başlattığı geçişte odak yeni sayfanın başlığına taşınır. */
  const focusPageHeading = useRef(false);
  /** Mührün (kontrol edilmiş kapsamla rapor hazır) en son oynatıldığı kapsam; aynı kapsam için bir kez oynar. */
  const sealedKey = useRef<string | null>(null);
  const [sealNew, setSealNew] = useState(false);

  // Adım 1 seçim durumu (Checkbox ile)
  const [selected, setSelected] = useState<EvidenceSelection>(DEFAULT_SELECTION);
  const [primaryNetworkErrorIndex, setPrimaryNetworkErrorIndex] = useState<number>();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteInput, setPasteInput] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);

  // Görsel blur ve kullanım kılavuzu modalları
  const [blurTargetId, setBlurTargetId] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [showReproductionEditor, setShowReproductionEditor] = useState(false);

  // Adım 3 düzenleme (araç-agnostik Bulgu Kaydı)
  const [tone, setTone] = useState<DraftTone>('standard');
  const [copyFormat, setCopyFormat] = useState<CopyFormat>('markdown');
  const [showCopyText, setShowCopyText] = useState(false);
  const [customTitle, setCustomTitle] = useState<string | null>(null);
  const [customCategory, setCustomCategory] = useState<FindingCategory | null>(null);
  const [customSeverity, setCustomSeverity] = useState<BugSeverity | null>(null);
  const [customLayer, setCustomLayer] = useState<SuspectedLayer | null>(null);
  // Testçinin yazdığı Beklenen/Gerçekleşen/Ön değerlendirme/Doğrulama noktaları (null = otomatik üretilen metin)
  const [customExpected, setCustomExpected] = useState<string | null>(null);
  const [customActual, setCustomActual] = useState<string | null>(null);
  const [customTriageReasoning, setCustomTriageReasoning] = useState<string | null>(null);
  const [customMissingInfo, setCustomMissingInfo] = useState<string | null>(null);
  const [reproductionEdits, setReproductionEdits] = useState<FindingReproductionEdits>({});
  /** AI/BYO-Chat taslağı, üretildiği kanıt kapsamının anahtarıyla birlikte (bkz. `aiScopeKey`). */
  const [externalDraftEntry, setExternalDraftEntry] = useState<{ draft: BugDraft; scopeKey: string; tone: DraftTone } | null>(null);
  const [redactionCategoryFilter, setRedactionCategoryFilter] = useState<string | null>(null);
  const [showAllTimeline, setShowAllTimeline] = useState(false);
  /** Adım 3 odaklı düzen: kanıt kartı, zaman çizgisi ve oturum özeti tek satırın arkasında, varsayılan kapalı. */
  const [showEvidence, setShowEvidence] = useState(false);
  const [showSessionSummary, setShowSessionSummary] = useState(false);
  const [customSessionCharter, setCustomSessionCharter] = useState<string | null>(null);
  /** Adım 3 ayrıntı bölümleri başlığa katlanır; açık bırakılanlar tercihlerde saklanır (tasarım §2.4). */
  const openReportSections = useMemo(() => new Set(prefs.openReportSections), [prefs.openReportSections]);
  const toggleReportSection = (id: ReportSectionId) =>
    setPrefs((prev) => ({
      ...prev,
      openReportSections: prev.openReportSections.includes(id)
        ? prev.openReportSections.filter((entry) => entry !== id)
        : [...prev.openReportSections, id],
    }));
  const [hasLlmKey, setHasLlmKey] = useState(false);
  const llmKeyLookupRun = useRef(0);
  const prevLlmTargetRef = useRef<string | null>(null);
  const prevBundleIdRef = useRef<string | undefined>(undefined);

  // Toast bildirimi
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => () => {
    if (toastTimer.current !== null) {
      window.clearTimeout(toastTimer.current);
      toastTimer.current = null;
    }
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', prefs.theme);
    bridge.savePreferences(prefs);
  }, [prefs, bridge]);

  const llmTarget = useMemo<LlmConnectionTarget>(
    () => ({
      provider: prefs.llmProvider,
      ...(prefs.llmEndpoint.trim() ? { endpoint: prefs.llmEndpoint.trim() } : {}),
    }),
    [prefs.llmProvider, prefs.llmEndpoint],
  );
  const aiRequiresKey = PROVIDER_PRESETS[prefs.llmProvider].requiresApiKey;
  const llmTargetKey = JSON.stringify([llmTarget.provider, llmTarget.endpoint ?? '']);

  useLayoutEffect(() => {
    if (prevLlmTargetRef.current !== llmTargetKey) {
      prevLlmTargetRef.current = llmTargetKey;
      setHasLlmKey(false);
    }
    return () => {
      llmKeyLookupRun.current += 1;
    };
  }, [bridge.llm, llmTargetKey, aiRequiresKey]);

  useEffect(() => {
    const lookup = ++llmKeyLookupRun.current;
    if (!bridge.llm || !aiRequiresKey) {
      setHasLlmKey(false);
      return;
    }
    void bridge.llm
      .hasSessionApiKey(llmTarget)
      .catch(() => false)
      .then((found) => {
        if (llmKeyLookupRun.current === lookup) setHasLlmKey(found);
      });
  }, [bridge.llm, showSettings, llmTarget, aiRequiresKey]);

  function resetDraftOverrides() {
    invalidateExternalDraft();
    jiraTransfers.clearForms();
    setSelected(DEFAULT_SELECTION);
    setPrimaryNetworkErrorIndex(undefined);
    setCustomTitle(null);
    setCustomCategory(null);
    setCustomSeverity(null);
    setCustomLayer(null);
    setCustomExpected(null);
    setCustomActual(null);
    setCustomTriageReasoning(null);
    setCustomMissingInfo(null);
    setReproductionEdits({});
    setShowReproductionEditor(false);
    setShowJiraExportView(false);
    setInlineAlert(null);
    setExpanded(null);
    setRedactionCategoryFilter(null);
    setShowAllTimeline(false);
    setShowSessionSummary(false);
    setCustomSessionCharter(null);
  }

  const bundleId = bundle?.id;
  /** Geri yüklenen bulgunun kimliği: paketle aynı anda gelen özet başlığı "yeni paket" sıfırlamasına uğramaz. */
  const restoredReviewBundleRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevBundleIdRef.current === bundleId) return;
    prevBundleIdRef.current = bundleId;
    setShowSessionSummary(false);
    if (bundleId !== undefined && restoredReviewBundleRef.current === bundleId) {
      restoredReviewBundleRef.current = null;
      return;
    }
    setCustomSessionCharter(null);
  }, [bundleId]);
  // Ekip ayarı önce gelir; yoksa kayıt anında kanıtla saklanan eşik (eklenti), o da yoksa varsayılan
  const teamPerformanceThresholds = teamConfig?.capture.performance ?? bundle?.performance?.thresholds;
  const performanceThresholds = useMemo(
    () => resolvePerformanceThresholds(teamPerformanceThresholds),
    [teamPerformanceThresholds],
  );
  const performanceSelected = isPerformanceSelected(selected, bundle?.performance, performanceThresholds);
  const redactionOptions = useMemo<RedactionOptions>(
    () => ({
      enableBuiltinTckn: prefs.enableTckn,
      enableBuiltinIban: prefs.enableIban,
      enableBuiltinCreditCard: prefs.enableCreditCard,
      enableBuiltinJwt: prefs.enableJwt,
      ...(teamConfig?.redaction
        ? {
            enableBuiltinEmail: teamConfig.redaction.enableBuiltinEmail,
            enableBuiltinPhoneTr: teamConfig.redaction.enableBuiltinPhoneTr,
            customRules: teamConfig.redaction.customRules,
          }
        : {}),
    }),
    [
      prefs.enableTckn,
      prefs.enableIban,
      prefs.enableCreditCard,
      prefs.enableJwt,
      teamConfig?.redaction,
    ],
  );
  const currentScopeKey = useMemo(
    () => (bundle ? reviewScopeKey(bundle, selected, performanceSelected, redactionOptions) : ''),
    [bundle, selected, performanceSelected, redactionOptions],
  );
  const privacyReview = privacyReviewState(reviewedKey, currentScopeKey);
  /** Adım değişimi: Adım 2'den ileri çıkmak, o adım için yapılan kontrolü bu kapsamda tamamlar. */
  function goToStep(next: FlowStep) {
    if (step === 2 && next === 3) {
      setReviewedKey(currentScopeKey);
      if (sealedKey.current !== currentScopeKey) {
        sealedKey.current = currentScopeKey;
        setSealNew(true);
      }
    } else if (next !== 3) {
      setSealNew(false);
    }
    focusPageHeading.current = true;
    setStep(next);
  }

  function closeSettings() {
    if (settingsEntry === 'jira' || settingsEntry === 'ai') focusPageHeading.current = true;
    setSettingsEntry(null);
  }

  // Açılış bittikten sonra kalan ekranlar arka planda yüklenir: ilk tıklamada bekleme görünmez
  useEffect(() => {
    const timer = window.setTimeout(() => void preloadScreens(), 1000);
    return () => window.clearTimeout(timer);
  }, []);

  // Örnek vaka adımı değiştirmeden (1 → 1) ekranı değiştirir; başlık odağı paketin gelişinde de çalışır
  const hasBundle = bundle !== null;
  useEffect(() => {
    if (!focusPageHeading.current) return;
    focusPageHeading.current = false;
    document.querySelector<HTMLElement>('.qc-main h1.qc-page-title')?.focus();
  }, [step, hasBundle, showSettings, showJiraExportView]);
  // Son AI taslağı bulguyla saklanır: panel yeniden açılınca aynı kanıt için AI isteği tekrarlanmaz. Seçilen ağ
  // çağrıları paketten gelir (saklanmaz); bütçeyi aşan taslak saklanmaz, diğer düzenlemeler yine saklanır.
  const persistedAiDraft = useMemo<FindingReview['aiDraft']>(() => {
    if (!externalDraftEntry) return undefined;
    const { networkRequests: _requests, ...draft } = externalDraftEntry.draft;
    if (JSON.stringify(draft).length > FINDING_REVIEW_AI_DRAFT_MAX_CHARS) return undefined;
    return { scopeKey: externalDraftEntry.scopeKey, draft };
  }, [externalDraftEntry]);
  const findingReview = useMemo<FindingReview | null>(() => bundleId ? {
    bundleId,
    step,
    selected,
    title: customTitle,
    category: customCategory,
    expected: customExpected,
    actual: customActual,
    triageReasoning: customTriageReasoning,
    missingInformation: customMissingInfo,
    ...reproductionEdits,
    severity: customSeverity,
    suspectedLayer: customLayer,
    ...(primaryNetworkErrorIndex !== undefined ? { primaryNetworkErrorIndex } : {}),
    ...(reviewedKey ? { reviewedKey } : {}),
    ...(tone !== 'standard' ? { tone } : {}),
    ...(customSessionCharter !== null
      ? { sessionCharterTitle: customSessionCharter.slice(0, FINDING_REVIEW_CHARTER_MAX) }
      : {}),
    ...(persistedAiDraft ? { aiDraft: persistedAiDraft } : {}),
  } : null, [bundleId, step, selected, customTitle, customCategory, customSeverity, customLayer, customExpected, customActual, customTriageReasoning, customMissingInfo, reproductionEdits, primaryNetworkErrorIndex, reviewedKey, tone, customSessionCharter, persistedAiDraft]);

  // Canlı eklenti kayıt oturumu (yalnızca extension modunda aktiftir)
  const {
    liveSession,
    liveScreenshots,
    capturingLive,
    handleStartLiveSession,
    handleStopLiveSession,
    handleDiscardLiveSession,
    handleRequestSitePermission,
    handleCaptureLiveScreenshot,
    handleRemoveLiveScreenshot,
    handleCaptureBundleScreenshot,
    handleCaptureLiveBug,
    resetLiveForNewRecord,
  } = useLiveSession({
    bridge,
    bundle,
    review: findingReview,
    restoreReview(review) {
      setStep(review.step);
      setReviewedKey(review.reviewedKey ?? null);
      sealedKey.current = review.reviewedKey ?? null; // geri yüklenen mühür hareketsiz gelir
      setSealNew(false);
      setSelected(review.selected);
      setPrimaryNetworkErrorIndex(review.primaryNetworkErrorIndex);
      setCustomTitle(review.title);
      setCustomCategory(review.category);
      setCustomSeverity(review.severity ?? null);
      setCustomLayer(review.suspectedLayer ?? null);
      setCustomExpected(review.expected);
      setCustomActual(review.actual);
      setCustomTriageReasoning(review.triageReasoning ?? null);
      setCustomMissingInfo(review.missingInformation ?? null);
      setReproductionEdits({ preconditions: review.preconditions, stepsToReproduce: review.stepsToReproduce });
      setCustomSessionCharter(review.sessionCharterTitle ?? null);
      const restoredTone = review.tone ?? 'standard';
      setTone(restoredTone);
      // Saklanan AI taslağı şemadan geçmeden ekrana girmez (AGENTS.md §2); kapsamı tutmazsa gösterilmez
      const aiDraft = review.aiDraft ? ModelBugDraftSchema.safeParse(review.aiDraft.draft) : null;
      setExternalDraftEntry(
        aiDraft?.success && review.aiDraft
          ? { draft: aiDraft.data, scopeKey: review.aiDraft.scopeKey, tone: restoredTone }
          : null,
      );
      restoredReviewBundleRef.current = review.bundleId;
    },
    setBundle,
    setSelected,
    setInlineAlert,
    setStep,
    closeSettings: () => setSettingsEntry(null),
    notify,
    resetDraftOverrides,
  });

  /** Süren kayıt bir hatanın yeniden testi ise o hatanın anahtarı. */
  const retestRecording = bridge.mode === 'extension' && liveSession.recording ? liveSession.retestIssueKey : undefined;
  const livePanel = {
    session: liveSession,
    screenshots: liveScreenshots,
    capturing: capturingLive,
    // Köprünün desteklemediği eylemin düğmesi görünmez
    onCaptureScreenshot: bridge.captureScreenshot ? handleCaptureLiveScreenshot : undefined,
    onRemoveScreenshot: handleRemoveLiveScreenshot,
    onDiscard: bridge.discardSession ? () => setConfirmDiscard(true) : undefined,
    onFocusTab: bridge.focusRecordedTab ? () => void bridge.focusRecordedTab?.() : undefined,
    onRequestSitePermission: bridge.requestSitePermission ? () => void handleRequestSitePermission() : undefined,
    trackedCount: teamConfig?.capture.trackedEndpointsEnabled ? teamConfig.capture.trackedEndpoints.length || undefined : undefined,
    networkInspector: bridge.getLiveNetwork && (
      <LiveNetworkInspector key={liveSession.startedAt} bridge={bridge} session={liveSession} />
    ),
  };
  const openRetest = () => {
    setRetestVisited(true);
    setWorkView('retest');
  };

  function handleRemoveBundleScreenshot(id: string) {
    if (blurTargetId === id) setBlurTargetId(null);
    setBundle((prev) => (prev ? { ...prev, files: prev.files.filter((f) => f.id !== id) } : prev));
    notify('Ekran görüntüsü çıkarıldı');
  }

  function notify(message: string) {
    setToast(message);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      toastTimer.current = null;
      setToast(null);
    }, 2600);
  }

  // Seçili kanıtlara göre filtrelenmiş paket
  const filteredBundle = useMemo<EvidenceBundle | null>(() => {
    if (!bundle) return null;
    const { capturedNetworkRequestIds: _captureSelection, performance, ...evidence } = bundle;
    const selectedRequests = new Set(selected.networkRequestIds);
    const explicitFileIds = new Set(selected.explicitFileIds);
    return {
      ...evidence,
      steps: selected.steps ? bundle.steps : [],
      networkErrors: selected.errors ? bundle.networkErrors : [],
      ...(bundle.networkRequests ? {
        networkRequests: bundle.networkRequests.filter((request) => selectedRequests.has(request.id))
          .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)),
      } : {}),
      consoleErrors: selected.errors ? bundle.consoleErrors : [],
      files: bundle.files.filter((f) =>
        f.kind === 'screenshot' ? selected.screenshot : selected.files && (!f.requiresExplicitSelection || explicitFileIds.has(f.id)),
      ).map(withoutHighlightLayer),
      ...(performance && performanceSelected
        ? { performance: { ...performance, ...(teamPerformanceThresholds ? { thresholds: teamPerformanceThresholds } : {}) } }
        : {}),
    };
  }, [bundle, selected, performanceSelected, teamPerformanceThresholds]);

  // Canlı yerel hassas veri maskeleme (her değişiklikte sıfır ağ çağrısıyla güncellenir)
  const redactionResult = useMemo(() => {
    if (!filteredBundle) return null;
    return redactEvidenceBundle(filteredBundle, { ...redactionOptions, reportPreviouslyMasked: true });
  }, [filteredBundle, redactionOptions]);

  // Dizin yerel taslakla aynı diziye bakar (maskeleme sırayı korur); AI'ya ve BYO-Chat'e kayması olmayan kimlik gider.
  const primaryNetworkErrorId =
    primaryNetworkErrorIndex === undefined ? undefined : filteredBundle?.networkErrors[primaryNetworkErrorIndex]?.id;

  // AI taslağı yalnızca üretildiği kapsamda geçerlidir. Anahtar içerikten hesaplanır: adımlar arasında gidip gelmek
  // ya da bir kanıtı çıkarıp geri koymak taslağı (ve harcanan AI isteğini) boşa çıkarmaz; kapsam farklıyken
  // eski taslak gösterilmez, kopyalanmaz ve Jira'ya gitmez.
  const currentAiScopeKey = useMemo(
    () =>
      aiScopeKey(redactionResult?.sanitized ?? null, {
        primaryNetworkErrorId,
        redactionOptions,
        sourceFiles: filteredBundle?.files,
      }),
    [redactionResult, filteredBundle, primaryNetworkErrorId, redactionOptions],
  );
  const aiScopeKeyRef = useRef(currentAiScopeKey);
  aiScopeKeyRef.current = currentAiScopeKey;
  const externalDraft =
    externalDraftEntry !== null && externalDraftEntry.scopeKey === currentAiScopeKey ? externalDraftEntry.draft : null;
  const setExternalDraft = useCallback((next: BugDraft | null, draftTone: DraftTone = 'standard') => {
    setExternalDraftEntry(next ? { draft: next, scopeKey: aiScopeKeyRef.current, tone: draftTone } : null);
  }, []);
  /** Görünen AI taslağı başka bir tonla yazıldı: taslak korunur, seçilen ton sonraki istekte uygulanır. */
  const toneAwaitsAi = externalDraft !== null && externalDraftEntry?.tone !== tone;

  // Adım 1 hata inceleyicisi asla ham (maskelenmemiş) veri göstermez veya panoya kopyalamaz
  const step1MaskedErrors = useMemo(() => {
    if (!bundle) return { networkErrors: [], consoleErrors: [] };
    if (selected.errors && redactionResult) {
      return {
        networkErrors: redactionResult.sanitized.networkErrors,
        consoleErrors: redactionResult.sanitized.consoleErrors,
      };
    }
    if (expanded !== 'errors') return { networkErrors: [], consoleErrors: [] };
    const masked = redactEvidenceBundle(
      { ...bundle, steps: [], files: [], userNote: undefined },
      redactionOptions,
    );
    return {
      networkErrors: masked.sanitized.networkErrors,
      consoleErrors: masked.sanitized.consoleErrors,
    };
  }, [bundle, selected.errors, redactionResult, expanded, redactionOptions]);

  const step1MaskedRequests = useMemo(() => {
    if (!bundle?.networkRequests?.length || expanded !== 'networkRequests') return [];
    const { sanitized } = redactEvidenceBundle({
      ...bundle, steps: [], networkErrors: [], consoleErrors: [], files: [], userNote: undefined,
    }, redactionOptions);
    return (sanitized.networkRequests ?? []).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  }, [bundle, expanded, redactionOptions]);

  const step1MaskedPerformance = useMemo(() => {
    if (!bundle?.performance || expanded !== 'performance') return undefined;
    return redactEvidenceBundle({
      ...bundle, steps: [], networkErrors: [], networkRequests: [], consoleErrors: [], files: [], userNote: undefined,
    }, redactionOptions).sanitized.performance;
  }, [bundle, expanded, redactionOptions]);

  // Araç-agnostik bulgu kaydı (deterministik veya BYO-Chat doğrulamalı)
  const draft = useMemo(() => {
    const base =
      externalDraft ??
      (redactionResult
        ? buildDraftFromBundle(redactionResult.sanitized, redactionResult.report, tone, primaryNetworkErrorIndex)
        : null);
    if (!base) return null;
    const requests = redactionResult?.sanitized.networkRequests;
    // Testçinin yazdığı metin panoya/rapora girmeden maskelenir (kopyalama yolunda .zip'teki gibi son kapı yok);
    // boş bırakılan alan otomatik metne döner (şema boş değer kabul etmez).
    const typed = (value: string | null): string | null => {
      if (value === null) return null;
      const masked = redactText(value, redactionOptions).sanitized.trim();
      return masked.length > 0 ? masked : null;
    };
    const title = typed(customTitle);
    const expected = typed(customExpected);
    const actual = typed(customActual);
    const triageReasoning = typed(customTriageReasoning);
    // Önce TÜM metin maskelenir, sonra satırlara bölünür: çok satırlı sırlar (ör. özel anahtar bloğu)
    // satır satır maskelemede hiçbir kurala uymaz ve ham kalırdı.
    const missingInformation =
      customMissingInfo === null
        ? null
        : redactText(customMissingInfo, redactionOptions)
            .sanitized.split(/\r?\n/)
            .map((line) => line.trim().slice(0, 500))
            .filter((line) => line.length > 0)
            .slice(0, 30);
    const { sanitized: reproduction, report: reproductionReport } = redactFindingReproduction(reproductionEdits, {
      ...redactionOptions,
      reportPreviouslyMasked: true,
    });
    // Kanıttaki etiketi taşıyan adım satırı aynı veridir, ikinci kez sayılmaz
    const known = new Set(redactionResult?.report.findings.map(({ placeholder }) => placeholder));
    const addedInEdits = groupRedactionFindings(reproductionReport.findings)
      .filter(({ finding }) => finding.ruleName !== PREVIOUSLY_MASKED_RULE || !known.has(finding.placeholder));
    return {
      ...base,
      preconditions: reproduction.preconditions ?? base.preconditions,
      stepsToReproduce: reproduction.stepsToReproduce ?? base.stepsToReproduce,
      redactionsApplied: base.redactionsApplied + addedInEdits.length,
      ...(requests?.length || base.networkRequests ? { networkRequests: requests?.length ? requests : undefined } : {}),
      ...(title !== null ? { title } : {}),
      ...(customCategory !== null ? { findingCategory: customCategory } : {}),
      ...(customSeverity !== null ? { severity: customSeverity } : {}),
      ...(customLayer !== null ? { suspectedLayer: customLayer } : {}),
      ...(expected !== null ? { expectedResult: expected } : {}),
      ...(actual !== null ? { actualResult: actual } : {}),
      ...(triageReasoning !== null ? { triageReasoning } : {}),
      ...(missingInformation !== null ? { missingInformation } : {}),
    };
  }, [externalDraft, redactionResult, tone, primaryNetworkErrorIndex, customTitle, customCategory, customSeverity, customLayer, customExpected, customActual, customTriageReasoning, customMissingInfo, reproductionEdits, redactionOptions]);
  const executionFindingPackage = useMemo(() => redactionResult && draft ? {
    sanitized: redactionResult.sanitized,
    report: redactionResult.report,
    draft,
    redactionOptions,
  } : null, [redactionResult, draft, redactionOptions]);

  const screenshotFiles = useMemo(
    () => bundle?.files.filter((f) => f.kind === 'screenshot') ?? [],
    [bundle],
  );
  const sanitizedScreenshots = useMemo(
    () =>
      redactionResult?.sanitized.files.filter((f) => f.kind === 'screenshot' && Boolean(f.dataUrl)) ??
      [],
    [redactionResult],
  );
  const blurTargetFile = useMemo(
    () => (blurTargetId ? screenshotFiles.find((f) => f.id === blurTargetId) ?? null : null),
    [blurTargetId, screenshotFiles],
  );
  const totalBlurredAreas = useMemo(
    () => screenshotFiles.reduce((sum, f) => sum + (f.blurredAreasCount ?? 0), 0),
    [screenshotFiles],
  );
  const sanitizedImageFiles = useMemo(
    () =>
      redactionResult?.sanitized.files.filter(
        (f) => (f.kind === 'screenshot' || f.mimeType.toLowerCase().startsWith('image/')) && Boolean(f.dataUrl),
      ) ?? [],
    [redactionResult],
  );
  const sanitizedImageIdsKey = sanitizedImageFiles.map((f) => f.id).join(',');
  const llmNeedsKey = Boolean(bridge.llm) && aiRequiresKey && !hasLlmKey;
  const aiCanSendScreenshot = sanitizedImageFiles.length > 0 && prefs.llmProvider !== 'ollama' && !llmNeedsKey;

  const editedFields = useMemo(() => {
    const edited = new Set<DraftFieldKey>();
    const mark = (key: DraftFieldKey, isEdited: boolean) => isEdited && edited.add(key);
    mark('title', customTitle !== null);
    mark('findingCategory', customCategory !== null);
    mark('severity', customSeverity !== null);
    mark('suspectedLayer', customLayer !== null);
    mark('expectedResult', customExpected !== null);
    mark('actualResult', customActual !== null);
    mark('triageReasoning', customTriageReasoning !== null);
    mark('missingInformation', customMissingInfo !== null);
    mark('stepsToReproduce', reproductionEdits.stepsToReproduce !== undefined);
    return edited;
  }, [customTitle, customCategory, customSeverity, customLayer, customExpected, customActual, customTriageReasoning, customMissingInfo, reproductionEdits]);

  const {
    generatingAi,
    sendScreenshotToAi,
    setSendScreenshotToAi,
    aiNotice,
    aiError,
    aiUsage,
    aiSendsScreenshot,
    aiChanges,
    handleGenerateAiDraft,
    cancelAiDraft,
    resetAiState,
  } = useAiDraft({
    bridge,
    prefs,
    filteredBundle,
    primaryNetworkErrorId,
    redactionOptions,
    tone,
    aiCanSendScreenshot,
    sanitizedImageIdsKey,
    setExternalDraft,
    notify,
    onKeyRequired: () => {
      llmKeyLookupRun.current += 1;
      setHasLlmKey(false);
    },
    visibleDraft: draft,
    editedFields,
  });
  const invalidateExternalDraft = useCallback(() => {
    resetAiState();
    setExternalDraft(null);
  }, [resetAiState, setExternalDraft]);

  function revertToLocalDraft() {
    invalidateExternalDraft();
    notify('Yerel taslağa dönüldü');
  }

  const aiChangedFields: ReadonlySet<DraftFieldKey> =
    aiChanges.draft !== null && aiChanges.draft === externalDraft ? aiChanges.fields : NO_AI_CHANGES;
  /** AI'nın son yanıtta değiştirdiği alanın kutusu bir kez vurgulanır (rozet ve bildirim kalıcı bilgiyi taşır). */
  const aiMark = (key: DraftFieldKey): string | undefined => (aiChangedFields.has(key) ? 'is-ai-changed' : undefined);

  function toggleEvidenceItem(key: 'networkRequestIds' | 'explicitFileIds', items: string[], checked: boolean) {
    setSelected((current) => {
      const ids = new Set(current[key]);
      for (const id of items) {
        if (checked) ids.add(id);
        else ids.delete(id);
      }
      return { ...current, [key]: [...ids] };
    });
  }
  const unblurredAiImages = useMemo(
    () => sanitizedImageFiles.filter((f) => (f.blurredAreasCount ?? 0) === 0),
    [sanitizedImageFiles],
  );
  const hasUnblurredAiImage = unblurredAiImages.length > 0;

  const timeline = useMemo(
    () =>
      redactionResult
        ? buildTimeline(redactionResult.sanitized, { max: showAllTimeline ? 200 : 8 })
        : { items: [], hiddenCount: 0 },
    [redactionResult, showAllTimeline],
  );
  const otherFiles = useMemo(
    () => bundle?.files.filter((f) => f.kind !== 'screenshot') ?? [],
    [bundle],
  );

  const { handleIngestFiles, ingestTextContent, draggingFile } = useEvidenceIngest({
    setBundle,
    setSelected,
    setInlineAlert,
    setStep,
    notify,
    teamConfig,
    // Diğer ekran ve diyaloglardaki yapıştırma yeni kanıt olarak yakalanmaz.
    pasteBlocked: showSettings || showJiraExportView || showExecutionView || showRetestView || blurTargetId !== null || showGuide || showReproductionEditor || confirmNewRecord || confirmDiscard,
    dropAnywhere: bundle !== null && step === 1,
    pasteBlockedReason:
      bundle === null
        ? bridge.mode === 'extension' && liveSession.recording ? 'Kayıt sürüyor; dosyayı bulguyu incelerken ekle' : null
        : step !== 1 ? 'Kanıt eklemek için ilk adıma dön' : null,
  });

  const {
    copiedByo,
    showByoImport,
    setShowByoImport,
    byoJsonInput,
    byoError,
    setByoJsonInput,
    resetByoImport,
    handleCopyByoPrompt,
    handleApplyByoResponse,
  } = useByoChat({
    bridge,
    filteredBundle,
    primaryNetworkErrorId,
    tone,
    redactionOptions,
    setExternalDraft,
    notify,
  });

  // Kanıtın tüm girişleri (seçim, silme, içe aktarma ve görsel gizleme) aynı paket üzerinden geçer.
  // Kapsam içerikçe değişince bekleyen AI isteği iptal edilir, bildirim ve BYO-Chat girdisi temizlenir; önceki
  // kapsamın taslağı `externalDraft` ile zaten gizlenir, kapsam aynen geri gelirse yeniden istek gerekmez.
  useLayoutEffect(() => {
    resetAiState();
    resetByoImport();
  }, [currentAiScopeKey, resetAiState, resetByoImport]);

  function startWithSample() {
    const sampleImg = generateSampleScreenshotDataUrl();
    setBundle({ ...createSampleEvidenceBundle(sampleImg), id: newEvidenceId('sample') });
    resetDraftOverrides();
    setReviewedKey(null);
    sealedKey.current = null;
    setSealNew(false);
    setStep(1);
    // Ekranın kendisi değişti; bildirim içeriğin üstüne binerdi. Ekran okuyucu yeni başlığı odaktan duyar.
    focusPageHeading.current = true;
  }


  async function handleCopySnippet(text: string, successMessage: string): Promise<boolean> {
    const ok = await bridge.copyText(text);
    if (ok) {
      notify(successMessage);
    } else {
      notify('Panoya kopyalanamadı; metni seçip elle kopyalayabilirsin.');
    }
    return ok;
  }

  async function handleGenerateSessionSummary(charterTitle: string, signal: AbortSignal) {
    if (!filteredBundle) {
      throw new Error('Özetlenecek aktif kanıt paketi bulunamadı.');
    }
    const notes = filteredBundle.userNote ? [filteredBundle.userNote] : [];
    if (bridge.llm) {
      const res = await bridge.llm.summarizeSession({
        provider: prefs.llmProvider,
        endpoint: prefs.llmEndpoint || undefined,
        model: prefs.llmModel || undefined,
        ...(prefs.llmTimeoutSec > 0 ? { timeoutMs: prefs.llmTimeoutSec * 1000 } : {}),
        charterTitle,
        bundles: [filteredBundle],
        notes,
        redactionOptions,
        signal,
      });
      const usage = describeLlmUsage(res.usage, { usedFallback: res.usedFallback });
      return {
        report: res.report,
        usedFallback: res.usedFallback,
        ...(res.fallbackMessage ? { fallbackMessage: res.fallbackMessage } : {}),
        ...(usage ? { usage } : {}),
      };
    }
    const localClient = new ResilientLlmClient(new MockLlmProvider());
    const res = await localClient.summarizeSessionFromRaw(charterTitle, [filteredBundle], notes, {
      redactionOptions,
      signal,
    });
    return { report: res.report, usedFallback: res.usedFallback };
  }

  const summaryScope = useMemo(() => ({ filteredBundle, redactionOptions }), [filteredBundle, redactionOptions]);
  const sessionSummary = useSessionSummary({
    scope: summaryScope,
    needsKey: llmNeedsKey,
    onGenerate: handleGenerateSessionSummary,
    onKeyRequired: () => {
      llmKeyLookupRun.current += 1;
      setHasLlmKey(false);
    },
  });

  async function handleCopyDraft() {
    if (!draft) return;
    setInlineAlert(null);
    const text = copyTextOf(draft, copyFormat);
    const ok = await bridge.copyText(text);
    if (ok) {
      setCopiedDraft(true);
      window.setTimeout(() => setCopiedDraft(false), 2000);
      notify(
        copyFormat === 'plain'
          ? 'Düz metin bulgu raporu kopyalandı'
          : copyFormat === 'json'
            ? 'JSON bulgu raporu kopyalandı'
            : 'Markdown bulgu raporu kopyalandı',
      );
    } else {
      const msg = 'Panoya kopyalanamadı; metni seçip elle kopyalayabilirsin.';
      setInlineAlert({ text: msg, tone: 'warn' });
    }
  }

  function handleDownloadZip() {
    if (!redactionResult || !draft) return;
    const zipBytes = createEvidenceZip(redactionResult.sanitized, draft, redactionResult.report, {
      includeJiraArtifacts: isJiraExportEnabled(prefs),
      redactionOptions,
    });
    bridge.downloadBinary(`qa-evidence-${Date.now()}.zip`, zipBytes, 'application/zip');
    setZipSaved(true);
    window.clearTimeout(zipSavedTimer.current);
    zipSavedTimer.current = window.setTimeout(() => setZipSaved(false), 2000);
    notify('Maskelenmiş kanıt paketi (.zip) indirildi');
  }

  /** Mevcut tercihlerden doğrulanabilir bir ekip ayarı kurar; ekip ayarı varsa capture ve Jira projeleri korunur. */
  function buildTeamConfig(): TeamConfig {
    return {
      version: '1.1.0',
      teamName: 'QA ekibi',
      ...(isJiraExportEnabled(prefs) && prefs.jiraProjectKey.trim()
        ? {
            jira: {
              enabled: true,
              target: prefs.jiraTarget,
              baseUrl: prefs.jiraBaseUrl.trim(),
              ...(prefs.jiraGatewayUrl ? { gatewayUrl: prefs.jiraGatewayUrl } : {}),
              defaultProjectKey: prefs.jiraProjectKey.trim(),
              defaultIssueType: prefs.jiraIssueType.trim() || 'Bug',
              outputFormat: prefs.outputFormat,
              projects: teamConfig?.jira?.projects ?? [],
            },
          }
        : {}),
      llm: {
        provider: prefs.llmProvider,
        mode: 'serverless',
        ...(prefs.llmEndpoint && !endpointCarriesCredential(prefs.llmEndpoint) ? { endpoint: prefs.llmEndpoint } : {}),
        ...(prefs.llmModel ? { model: prefs.llmModel } : {}),
        maxImageWidthPx: 1600,
        maxLogChars: 12000,
      },
      // Mevcut takım ayarı varsa korunur (dışa aktarma ayarları sessizce sıfırlamasın)
      capture: teamConfig?.capture ?? {
        ringBufferSteps: DEFAULT_CAPTURE_SETTINGS.ringBufferSteps,
        ringBufferErrors: DEFAULT_CAPTURE_SETTINGS.ringBufferErrors,
        ignoredDomains: DEFAULT_CAPTURE_SETTINGS.ignoredDomains,
        ignoredExtensions: DEFAULT_CAPTURE_SETTINGS.ignoredExtensions,
        trackedEndpoints: DEFAULT_CAPTURE_SETTINGS.trackedEndpoints,
        trackedEndpointsEnabled: DEFAULT_CAPTURE_SETTINGS.trackedEndpointsEnabled,
      },
      redaction: {
        enableBuiltinTckn: prefs.enableTckn,
        enableBuiltinIban: prefs.enableIban,
        enableBuiltinCreditCard: prefs.enableCreditCard,
        enableBuiltinJwt: prefs.enableJwt,
        // Yüklü ekip kuralları korunur (dışa aktarma ekibin PII kurallarını sessizce silmesin, v0.4.1 G8)
        enableBuiltinEmail: teamConfig?.redaction.enableBuiltinEmail ?? true,
        enableBuiltinPhoneTr: teamConfig?.redaction.enableBuiltinPhoneTr ?? true,
        customRules: teamConfig?.redaction.customRules ?? [],
      },
    };
  }

  function handleDownloadSampleConfig() {
    const sample = buildTeamConfig();
    const bytes = new TextEncoder().encode(JSON.stringify(sample, null, 2));
    bridge.downloadBinary('team-config.json', bytes, 'application/json');
    notify('team-config.json indirildi (gizli anahtar içermez)');
  }

  /** İzleme listesi/anahtarı değişir: ekip ayarına yazılır (yoksa tercihlerden kurulur) ve arka plana yansıtılır. */
  function handleChangeTracking(patch: { trackedEndpoints?: string[]; trackedEndpointsEnabled?: boolean }) {
    const base = teamConfig ?? buildTeamConfig();
    const cfg: TeamConfig = { ...base, capture: { ...base.capture, ...patch } };
    setTeamConfig(cfg);
    bridge.saveTeamConfig?.(cfg);
  }

  function handleImportConfig(cfg: TeamConfig) {
    setTeamConfig(cfg);
    bridge.saveTeamConfig?.(cfg);
    setPrefs((prev) => ({
      ...prev,
      jiraTarget: cfg.jira?.target ?? prev.jiraTarget,
      // Ekip Jira'yı kapattıysa adres silinir: aktarım adresle açıldığı için bu, Jira'yı gizler
      jiraBaseUrl: cfg.jira ? (cfg.jira.enabled ? cfg.jira.baseUrl : '') : prev.jiraBaseUrl,
      jiraGatewayUrl: cfg.jira ? cfg.jira.gatewayUrl ?? '' : prev.jiraGatewayUrl,
      jiraProjectKey: cfg.jira?.defaultProjectKey ?? prev.jiraProjectKey,
      jiraIssueType: cfg.jira?.defaultIssueType ?? prev.jiraIssueType,
      outputFormat: cfg.jira?.outputFormat ?? prev.outputFormat,
      ...llmPrefsFromTeamConfig(prev, cfg.llm),
      enableTckn: cfg.redaction.enableBuiltinTckn,
      enableIban: cfg.redaction.enableBuiltinIban,
      enableCreditCard: cfg.redaction.enableBuiltinCreditCard,
      enableJwt: cfg.redaction.enableBuiltinJwt,
    }));
  }

  const activeErrorCount = (bundle?.networkErrors.length ?? 0) + (bundle?.consoleErrors.length ?? 0);
  // Pakette bulunan kanıt kategorileri ve seçili olup olmadıkları: pay ve payda aynı listeden sayılır
  const categories = [
    ...(screenshotFiles.length > 0 ? [selected.screenshot] : []),
    ...(activeErrorCount > 0 ? [selected.errors] : []),
    ...(bundle?.networkRequests?.length ? [Boolean(filteredBundle?.networkRequests?.length)] : []),
    ...(bundle?.steps.length ? [selected.steps] : []),
    ...(bundle?.performance ? [performanceSelected] : []),
    ...(bundle ? [selected.files] : []),
  ];
  const selectedCount = categories.filter(Boolean).length;
  const totalRedactions = redactionResult ? countMaskedValues(redactionResult.report) : 0;
  const pasteShortcut = isMacPlatform() ? '⌘V' : 'Ctrl+V';

  function handleNewRecord() {
    resetLiveForNewRecord();
    setBundle(null);
    void bridge.clearPendingBundle?.(); // saklanan bulgu ve oturum görselleri atılır; yenilemede geri gelmesin
    resetDraftOverrides();
    setReviewedKey(null);
    sealedKey.current = null;
    setSealNew(false);
    setStep(1);
  }

  return (
    <div className="qc-app">
      {/* Gizli dosya seçici */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,.har,.json,.txt,.log,.curl,.ips,.crash,.logcat"
        style={{ display: 'none' }}
        onChange={(e) => {
          handleIngestFiles(e.target.files);
          e.target.value = '';
        }}
      />
      {/* Yalnızca görsel ekleme seçicisi (Adım 1 "+ Görsel ekle") */}
      <input
        ref={imageInputRef}
        type="file"
        multiple
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          handleIngestFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* 1. YALIN ÜST ÇUBUK — marka mührü + aynı hiza rayı */}
      <AppHeader
        hasBundle={bundle !== null && !showExecutionView && !showRetestView}
        showSettings={showSettings}
        showJiraExportView={showJiraExportView && !showExecutionView && !showRetestView}
        showExecutionView={showExecutionView}
        showRetestView={showRetestView}
        extensionRecording={bridge.mode === 'extension' && liveSession.recording && !(retestRecording && showRetestView)}
        liveStartedAt={liveSession.startedAt}
        onStopLive={handleStopLiveSession}
        onNewRecord={() => setConfirmNewRecord(true)}
        onOpenGuide={() => setShowGuide(true)}
        onToggleSettings={() => showSettings ? closeSettings() : setSettingsEntry('general')}
        appVersion={bridge.appVersion}
      />

      {showWorkTabs && (
        <ViewTabs label="Çalışma alanı" idBase={workTabsId} value={workView} options={WORK_VIEWS}
          onChange={(view) => {
            setWorkView(view);
            if (view === 'execution') setExecutionVisited(true);
            if (view === 'retest') setRetestVisited(true);
          }}
        />
      )}

      {confirmNewRecord && (
        <ConfirmDialog
          title="Yeni kayıt başlatılsın mı?"
          description="Mevcut paket, ekran görüntüleri ve hazırlanan taslak bu cihazdan silinir. Bu işlem geri alınamaz."
          confirmLabel="Sil ve yeni kayıt"
          onCancel={() => setConfirmNewRecord(false)}
          onConfirm={() => {
            setConfirmNewRecord(false);
            handleNewRecord();
          }}
        />
      )}

      {confirmDiscard && liveSession.recording && (
        <ConfirmDialog
          title="Kayıt silinsin mi?"
          description="Toplanan adımlar, hatalar ve ekran görüntüleri silinir. Bu işlem geri alınamaz."
          confirmLabel="Kaydı sil"
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={() => {
            setConfirmDiscard(false);
            void handleDiscardLiveSession();
          }}
        />
      )}

      {/* 2. SAKİN 3 ADIMLI İLERLEME ÇUBUĞU (Semantik <ol> listesi — Dalga 4.8) */}
      {bundle && !showSettings && !showJiraExportView && !showExecutionView && !showRetestView && (
        <FlowStepper step={step} onStepChange={goToStep} privacyReview={privacyReview} />
      )}

      {/* 3. ANA İÇERİK */}
      <main className="qc-main">
        <div {...(showWorkTabs ? tabPanelProps(workTabsId, 'finding') : {})} hidden={showExecutionView || showRetestView}>
        {inlineAlert && !showSettings && !showJiraExportView && (
          <div
            className={`qc-inline-alert ${inlineAlert.tone === 'danger' ? 'is-danger' : ''}`}
            role="alert"
            style={{ marginBottom: 16 }}
          >
            <span>{inlineAlert.text}</span>
            {inlineAlert.actionLabel && inlineAlert.onAction && (
              <button type="button" className="qc-link-btn" onClick={inlineAlert.onAction}>
                {inlineAlert.actionLabel}
              </button>
            )}
            <button
              type="button"
              className="qc-link-btn"
              onClick={() => setInlineAlert(null)}
              aria-label="Uyarıyı kapat"
            >
              Kapat
            </button>
          </div>
        )}
        {showSettings ? (
          <SettingsView
            bridge={bridge}
            prefs={prefs}
            onChangePrefs={setPrefs}
            jiraUser={jiraUser}
            onJiraUserChange={setJiraUser}
            onBack={closeSettings}
            connection={settingsEntry === 'jira' || settingsEntry === 'ai' ? {
              target: settingsEntry,
              onConnected: () => {
                if (settingsEntry === 'ai' && aiRequiresKey) {
                  llmKeyLookupRun.current += 1;
                  setHasLlmKey(true);
                }
                notify(settingsEntry === 'jira' ? 'Jira bağlantısı doğrulandı' : 'AI bağlantısı doğrulandı');
                closeSettings();
              },
            } : undefined}
            onNotify={notify}
            onDownloadConfig={handleDownloadSampleConfig}
            onImportConfig={handleImportConfig}
            onOpenGuide={() => setShowGuide(true)}
            trackedEndpoints={teamConfig?.capture.trackedEndpoints ?? []}
            trackedEnabled={teamConfig?.capture.trackedEndpointsEnabled ?? false}
            onChangeTrackedEnabled={(trackedEndpointsEnabled) => handleChangeTracking({ trackedEndpointsEnabled })}
            onChangeTrackedEndpoints={(trackedEndpoints) => handleChangeTracking({ trackedEndpoints })}
            observedHosts={liveSession.errorHosts}
          />
        ) : showJiraExportView && redactionResult && draft ? (
          <JiraExportView
            bridge={bridge}
            prefs={prefs}
            sanitizedBundle={redactionResult.sanitized}
            redactionReport={redactionResult.report}
            redactionOptions={redactionOptions}
            draft={draft}
            projects={teamConfig?.jira?.projects}
            jiraUser={jiraUser}
            transferStore={jiraTransfers}
            titleInput={customTitle ?? draft.title}
            titleEdited={customTitle !== null}
            titleFromAi={externalDraft !== null}
            titleMaskedCount={customTitle === null ? 0 : maskedCountOf(customTitle, redactionOptions)}
            onTitleChange={setCustomTitle}
            onTitleReset={() => setCustomTitle(null)}
            onRememberJiraTarget={(jiraProjectKey, jiraIssueType) =>
              setPrefs((prev) => ({ ...prev, jiraProjectKey, jiraIssueType }))
            }
            onBack={() => {
              focusPageHeading.current = true;
              setShowJiraExportView(false);
            }}
            onStartNew={() => setConfirmNewRecord(true)}
            onOpenSettings={() => setSettingsEntry('jira')}
            onNotify={notify}
          />
        ) : !bundle && retestRecording ? (
          <StateView
            variant="empty"
            title={`${retestRecording} yeniden test ediliyor`}
            description="Yeni bulgu için önce o kaydı bitir."
            actionLabel="Yeniden teste dön"
            onAction={openRetest}
          />
        ) : !bundle ? (
          /* İLK AÇILIŞ (420px tek kolon / 1280px iki kolon) */
          <OnboardingView
            isExtension={bridge.mode === 'extension'}
            livePanel={{ ...livePanel, onCapture: handleCaptureLiveBug, onStop: handleStopLiveSession }}
            onStartLive={() => void handleStartLiveSession()}
            isDragOver={isDragOver}
            onDragOverChange={setIsDragOver}
            onFilesDropped={handleIngestFiles}
            onOpenFilePicker={() => fileInputRef.current?.click()}
            pasteShortcut={pasteShortcut}
            onStartSample={startWithSample}
          />
        ) : (
          /* AKTİF 3 ADIMLI AKIŞ */
          <div className="qc-grid has-aside">
            <div className="qc-stack">
              {/* -------------------- ADIM 1: YAKALA -------------------- */}
              {step === 1 && (
                <CaptureStep
                  draggingFile={draggingFile}
                  bundle={bundle}
                  selected={selected}
                  onSelectedChange={setSelected}
                  performanceThresholds={performanceThresholds}
                  performanceSelected={performanceSelected}
                  screenshotFiles={screenshotFiles}
                  otherFiles={otherFiles}
                  activeErrorCount={activeErrorCount}
                  maskedErrors={step1MaskedErrors}
                  maskedRequests={step1MaskedRequests}
                  maskedPerformance={step1MaskedPerformance}
                  selectedRequestCount={filteredBundle?.networkRequests?.length ?? 0}
                  onNetworkRequestToggle={(ids, checked) => toggleEvidenceItem('networkRequestIds', ids, checked)}
                  onExplicitFileToggle={(id, checked) => toggleEvidenceItem('explicitFileIds', [id], checked)}
                  splitNetworkDetails={splitNetworkDetails}
                  primaryNetworkErrorIndex={primaryNetworkErrorIndex}
                  onPrimaryNetworkErrorChange={setPrimaryNetworkErrorIndex}
                  expanded={expanded}
                  onExpandedChange={setExpanded}
                  canCaptureViaExtension={bridge.mode === 'extension' && Boolean(bridge.captureScreenshot) && !retestRecording}
                  capturingLive={capturingLive}
                  onCaptureScreenshot={() => void handleCaptureBundleScreenshot()}
                  onRemoveScreenshot={handleRemoveBundleScreenshot}
                  onAddImage={() => imageInputRef.current?.click()}
                  onAddFile={() => fileInputRef.current?.click()}
                  onBlurTarget={setBlurTargetId}
                  onCopySnippet={(text, label) => void handleCopySnippet(text, label)}
                  setBundle={setBundle}
                  notify={notify}
                  showPasteBox={showPasteBox}
                  onShowPasteBoxChange={setShowPasteBox}
                  pasteInput={pasteInput}
                  onPasteInputChange={setPasteInput}
                  onIngestText={ingestTextContent}
                  pasteShortcut={pasteShortcut}
                />
              )}

              {/* -------------------- ADIM 2: KONTROL ET (GİZLİLİK) -------------------- */}
              {step === 2 && redactionResult && (
                <PrivacyReviewStep
                  report={redactionResult.report}
                  maskedBundle={redactionResult.sanitized}
                  totalRedactions={totalRedactions}
                  screenshotFiles={screenshotFiles}
                  screenshotSelected={selected.screenshot}
                  totalBlurredAreas={totalBlurredAreas}
                  redactionCategoryFilter={redactionCategoryFilter}
                  onCategoryFilterChange={setRedactionCategoryFilter}
                  onBlurTarget={setBlurTargetId}
                />
              )}

              {/* -------------------- ADIM 3: BULGU KAYDI (ARAÇ-AGNOSTİK BİTİŞ) -------------------- */}
              {step === 3 && draft && redactionResult && (
                <>
                  <div>
                    <h1 className="qc-page-title" tabIndex={-1}>
                      Bulgu kaydı
                      {privacyReview === 'done' && (
                        <span className="qc-seal" aria-hidden="true">
                          <span className="qc-seal-trace" />
                          <span className={sealNew ? 'qc-seal-end is-new' : 'qc-seal-end'} />
                        </span>
                      )}
                    </h1>
                    <p className="qc-page-sub">
                      Raporu gözden geçir, sonra kopyala veya .zip indir.
                    </p>
                  </div>

                  {privacyReview !== 'done' && (
                    <div className="qc-inline-alert" role="status">
                      <span>
                        {privacyReview === 'stale'
                          ? 'Kapsam değişti: gizlilik kontrolünü yenile.'
                          : 'Gizlilik kontrolü yapılmadı.'}
                      </span>
                      <button type="button" className="qc-link-btn" onClick={() => goToStep(2)}>
                        Kontrol Et
                      </button>
                    </div>
                  )}

                  <div className="qc-card is-focus qc-report" aria-busy={generatingAi || undefined}>
                    <div className="qc-report-fields">
                      <div className={aiMark('title')}>
                        <div className="qc-field-head">
                          <label className="qc-label" htmlFor="draft-title">
                            Bulgu başlığı
                          </label>
                          <FieldMeta
                            id="draft-title-meta"
                            label="Bulgu başlığı"
                            source={fieldSource(customTitle, externalDraft !== null)}
                            baselineIsAi={externalDraft !== null}
                            aiChanged={aiChangedFields.has('title')}
                            maskedCount={customTitle === null ? 0 : maskedCountOf(customTitle, redactionOptions)}
                            length={(customTitle ?? draft.title).length}
                            max={500}
                            onReset={() => setCustomTitle(null)}
                          />
                        </div>
                        <input
                          id="draft-title"
                          className={['qc-input', prefilledClass(fieldSource(customTitle, externalDraft !== null))].filter(Boolean).join(' ')}
                          value={customTitle ?? draft.title}
                          maxLength={500}
                          aria-describedby="draft-title-meta"
                          onChange={(e) => setCustomTitle(e.target.value)}
                          onBlur={(e) => {
                            if (e.currentTarget.value.trim() === '') setCustomTitle(null);
                          }}
                        />
                      </div>
                      {/* Önem kanıttan tahmin edilir (ör. HTTP 500 → Yüksek) ve Jira'ya gider; testçi görür ve
                          değiştirir. Bulgu türüyle aynı satırda: dar ekranda da yükseklik eklemez. */}
                      <div className="qc-pair">
                        <div className={aiMark('findingCategory')}>
                          <label className="qc-label" htmlFor="draft-category">
                            Bulgu türü
                          </label>
                          <select
                            id="draft-category"
                            className="qc-select"
                            value={draft.findingCategory}
                            onChange={(e) => setCustomCategory(e.target.value as FindingCategory)}
                          >
                            {(Object.entries(FINDING_CATEGORY_LABELS) as [FindingCategory, string][]).map(
                              ([catKey, catLabel]) => (
                                <option key={catKey} value={catKey}>
                                  {catLabel}
                                </option>
                              ),
                            )}
                          </select>
                        </div>
                        <div className={aiMark('severity')}>
                          <label className="qc-label" htmlFor="draft-severity">
                            Önem
                          </label>
                          <select
                            id="draft-severity"
                            className="qc-select"
                            value={draft.severity}
                            onChange={(e) => setCustomSeverity(e.target.value as BugSeverity)}
                          >
                            {(Object.entries(SEVERITY_PLAIN_TR) as [BugSeverity, string][]).map(([key, label]) => (
                              <option key={key} value={key}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>


                    <div className="qc-report-body">

                      {prefs.llmProvider === 'byo-chat' && (
                        <ByoChatPanel
                          copied={copiedByo}
                          showImport={showByoImport}
                          onToggleImport={() => setShowByoImport((v) => !v)}
                          jsonInput={byoJsonInput}
                          onJsonChange={setByoJsonInput}
                          onCopyPrompt={handleCopyByoPrompt}
                          onApply={handleApplyByoResponse}
                          hasExternalDraft={externalDraft !== null}
                          onRevertToLocal={revertToLocalDraft}
                          error={byoError}
                        />
                    )}

                      {bridge.llm &&
                        prefs.llmProvider !== 'mock' &&
                        prefs.llmProvider !== 'byo-chat' && (
                        <AiAssistPanel
                          needsKey={llmNeedsKey}
                          generating={generatingAi}
                          hasExternalDraft={externalDraft !== null}
                          aiNotice={aiNotice}
                          error={aiError}
                          usage={aiNotice ? aiUsage : null}
                          canSendScreenshot={aiCanSendScreenshot}
                          sendScreenshot={sendScreenshotToAi}
                          onSendScreenshotChange={setSendScreenshotToAi}
                          sendsScreenshot={aiSendsScreenshot}
                          sanitizedImageCount={sanitizedImageFiles.length}
                          hasUnblurredImage={hasUnblurredAiImage}
                          unblurredImageCount={unblurredAiImages.length}
                          firstUnblurredImageId={unblurredAiImages[0]?.id}
                          onOpenSettings={() => {
                            setSendScreenshotToAi(false);
                            setSettingsEntry('ai');
                          }}
                          onCancel={cancelAiDraft}
                          onGenerate={() => void handleGenerateAiDraft()}
                          onRevertToLocal={revertToLocalDraft}
                          onBlurTarget={setBlurTargetId}
                        />
                        )}

                      <DraftReportBody
                        draft={draft}
                        onEditReproduction={() => setShowReproductionEditor(true)}
                        showPreconditions={reproductionEdits.preconditions !== undefined}
                        expectedInput={customExpected ?? draft.expectedResult}
                        actualInput={customActual ?? draft.actualResult}
                        triageInput={customTriageReasoning ?? draft.triageReasoning}
                        missingInfoInput={customMissingInfo ?? draft.missingInformation.join('\n')}
                        onChangeExpected={setCustomExpected}
                        onChangeActual={setCustomActual}
                        onChangeTriage={setCustomTriageReasoning}
                        onChangeMissingInfo={setCustomMissingInfo}
                        onChangeLayer={setCustomLayer}
                        baselineIsAi={externalDraft !== null}
                        aiChanged={aiChangedFields}
                        expectedMeta={{
                          source: fieldSource(customExpected, externalDraft !== null),
                          maskedCount: customExpected === null ? 0 : maskedCountOf(customExpected, redactionOptions),
                          onReset: () => setCustomExpected(null),
                        }}
                        actualMeta={{
                          source: fieldSource(customActual, externalDraft !== null),
                          maskedCount: customActual === null ? 0 : maskedCountOf(customActual, redactionOptions),
                          onReset: () => setCustomActual(null),
                        }}
                        triageMeta={{
                          source: fieldSource(customTriageReasoning, externalDraft !== null),
                          maskedCount:
                            customTriageReasoning === null
                              ? 0
                              : maskedCountOf(customTriageReasoning, redactionOptions),
                          onReset: () => setCustomTriageReasoning(null),
                        }}
                        missingInfoMeta={{
                          source: fieldSource(customMissingInfo, externalDraft !== null),
                          maskedCount:
                            customMissingInfo === null ? 0 : maskedCountOf(customMissingInfo, redactionOptions),
                          onReset: () => setCustomMissingInfo(null),
                        }}
                        openSections={openReportSections}
                        onToggleSection={toggleReportSection}
                        formatSection={{
                          summary: `${COPY_FORMATS.find(([k]) => k === copyFormat)![1]}, ${TONES.find(([k]) => k === tone)![1].toLowerCase()} ton`,
                          content: (
                            <div className="qc-stack qc-gap-3">
                              <div className="qc-report-tools">
                                <span className="qc-report-tools-label">Kopyalama biçimi</span>
                                <div className="qc-seg" role="group" aria-label="Kopyalama biçimi">
                                  {COPY_FORMATS.map(([k, lbl]) => (
                                    <button key={k} type="button" aria-pressed={copyFormat === k} onClick={() => setCopyFormat(k)}>
                                      {lbl}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div className="qc-report-tools">
                                <span className="qc-report-tools-label">Yazım tonu</span>
                                <div className="qc-seg" role="group" aria-label="Yazım tonu">
                                  {TONES.map(([k, lbl]) => (
                                    <button
                                      key={k}
                                      type="button"
                                      aria-pressed={tone === k}
                                      onClick={() => setTone(k)}
                                    >
                                      {lbl}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div role="status">
                                {toneAwaitsAi && <p className="qc-row-meta qc-m-0">Yeni ton sonraki AI taslağında uygulanır.</p>}
                              </div>
                              <div>
                                <button
                                  type="button"
                                  className="qc-link-btn"
                                  aria-expanded={showCopyText}
                                  onClick={() => setShowCopyText((v) => !v)}
                                >
                                  {showCopyText ? 'Kopyalanacak metni gizle' : 'Kopyalanacak metni göster'}
                                </button>
                              </div>
                              {showCopyText && (
                                <section aria-label="Kopyalanacak metin">
                                  <pre className="qc-code qc-code-compact" tabIndex={0}>
                                    {copyTextOf(draft, copyFormat)}
                                  </pre>
                                </section>
                              )}
                            </div>
                          ),
                        }}
                        onCopySnippet={(text, message) => void handleCopySnippet(text, message)}
                      />
                    </div>
                  </div>

                  <ShareSummary
                    selected={selected}
                    screenshotCount={sanitizedScreenshots.length}
                    blurredAreas={sanitizedScreenshots.reduce((n, f) => n + (f.blurredAreasCount ?? 0), 0)}
                    networkCount={redactionResult.sanitized.networkErrors.length}
                    networkRequestCount={redactionResult.sanitized.networkRequests?.length ?? 0}
                    consoleCount={redactionResult.sanitized.consoleErrors.length}
                    stepCount={redactionResult.sanitized.steps.length}
                    reportStepCount={reproductionEdits.stepsToReproduce ? draft.stepsToReproduce.length : undefined}
                    otherFileCount={redactionResult.sanitized.files.filter((f) => f.kind !== 'screenshot').length}
                    pageUrl={redactionResult.sanitized.environment.url}
                    privacyReview={privacyReview}
                    onEdit={goToStep}
                  />

                  <section className="qc-card" aria-labelledby="evidence-section-title">
                    <div className="qc-card-pad qc-handoff-row">
                      <div className="qc-minw-0">
                        <h2 id="evidence-section-title" className="qc-row-title qc-m-0">Kanıt ve zaman çizgisi</h2>
                        <div className="qc-row-meta">
                          {timeline.items.length + timeline.hiddenCount} olay, ekran görüntüsü ve oturum özeti
                        </div>
                      </div>
                      <button
                        type="button"
                        className="qc-btn qc-btn-sm"
                        aria-expanded={showEvidence}
                        aria-controls="evidence-section-panel"
                        onClick={() => setShowEvidence((v) => !v)}
                      >
                        {showEvidence ? 'Kanıtı gizle' : 'Kanıtı göster'}
                      </button>
                    </div>

                    {showEvidence && (
                      <div id="evidence-section-panel">
                        <EvidenceCard
                          embedded
                          screenshots={sanitizedScreenshots}
                          onHideAreas={sanitizedScreenshots.length > 0 ? (id) => setBlurTargetId(id) : undefined}
                          facts={{
                            network: redactionResult.sanitized.networkErrors.length,
                            console: redactionResult.sanitized.consoleErrors.length,
                            steps: redactionResult.sanitized.steps.length,
                          }}
                        />

                        <TimelineView
                          embedded
                          key={bundle.id}
                          items={timeline.items}
                          hiddenCount={timeline.hiddenCount}
                          expanded={showAllTimeline}
                          renderEvidence={(item) => (
                            <NetworkErrorInspector
                              key={`${item.kind}:${item.id}`}
                              initiallyOpen
                              networkErrors={item.kind === 'network' ? redactionResult.sanitized.networkErrors.filter((entry) => entry.id === item.id) : []}
                              consoleErrors={item.kind === 'console' ? redactionResult.sanitized.consoleErrors.filter((entry) => entry.id === item.id) : []}
                              onCopyText={handleCopySnippet}
                            />
                          )}
                          onToggleExpand={
                            timeline.hiddenCount > 0 || showAllTimeline
                              ? () => setShowAllTimeline((v) => !v)
                              : undefined
                          }
                        />

                        {/* İsteğe Bağlı Keşif Oturumu Özeti (SessionReport — varsayılan kapalı) */}
                        <SessionSummaryCardView
                          embedded
                          defaultCharter={draft.title}
                          needsKey={llmNeedsKey}
                          onOpenSettings={() => {
                            setSendScreenshotToAi(false);
                            setSettingsEntry('ai');
                          }}
                          open={showSessionSummary}
                          onOpenChange={setShowSessionSummary}
                          charterTitle={customSessionCharter ?? draft.title}
                          onCharterTitleChange={setCustomSessionCharter}
                          summary={sessionSummary}
                          onCopyMarkdown={(md) => handleCopySnippet(md, 'Keşif oturumu özeti kopyalandı')}
                        />
                      </div>
                    )}
                  </section>

                  {/* İsteğe Bağlı Jira Aktarım Geçişi (Jira kullanmayanlar burada süreci bitirir) */}
                  {isJiraExportEnabled(prefs) && (
                    <div className="qc-card qc-card-pad qc-handoff-row">
                      <div>
                        <div className="qc-row-title">Jira&apos;ya aktar (isteğe bağlı)</div>
                        <div className="qc-row-meta">
                          Proje ve bulgu türüne göre zorunlu alanları doldurup kayıt aç veya Wiki kopyala.
                        </div>
                      </div>
                      <button
                        type="button"
                        className="qc-btn qc-btn-sm"
                        onClick={() => setShowJiraExportView(true)}
                      >
                        Jira&apos;ya aktar <ArrowRight size={13} />
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* GENİŞ EKRAN SAĞ ÖZET PANELİ (Sakin, zengin canlı paket özeti) */}
            <BundleSummaryAside
              bundle={bundle}
              step={step}
              privacyReview={privacyReview}
              selectedCount={selectedCount}
              categoryCount={categories.length}
              activeErrorCount={activeErrorCount}
              totalRedactions={totalRedactions}
              screenshotCount={screenshotFiles.length}
              totalBlurredAreas={totalBlurredAreas}
              findingCategory={draft?.findingCategory}
              reportCopied={copiedDraft}
            />
          </div>
        )}
        </div>
        {(showWorkTabs || executionVisited) && (
          <div {...tabPanelProps(workTabsId, 'execution')} hidden={!showExecutionView}>
            {executionVisited && (
              <ExecutionEvidenceView
                bridge={bridge}
                prefs={prefs}
                notify={notify}
                findingPackage={executionFindingPackage}
                transferStore={jiraTransfers}
                active={showExecutionView}
                onOpenSettings={() => setSettingsEntry('jira')}
                onBackToFinding={() => setWorkView('finding')}
              />
            )}
          </div>
        )}
        {(showWorkTabs || retestVisited) && (
          <div {...tabPanelProps(workTabsId, 'retest')} hidden={!showRetestView}>
            {retestVisited && (
              <RetestView
                bridge={bridge}
                prefs={prefs}
                redactionOptions={redactionOptions}
                teamProjects={teamConfig?.jira?.projects}
                onChangePrefs={setPrefs}
                notify={notify}
                active={showRetestView}
                onOpenSettings={() => setSettingsEntry('jira')}
                onBackToFinding={() => setWorkView('finding')}
                onCopyText={(text, label) => void handleCopySnippet(text, label)}
                session={liveSession}
                onStartRecording={handleStartLiveSession}
                recordingPanel={retestRecording && (
                  <LiveSessionPanel
                    {...livePanel}
                    onCapture={() => void handleStopLiveSession()}
                    captureLabel="Sonucu gir"
                  />
                )}
              />
            )}
          </div>
        )}
      </main>

      {/* 4. YAPIŞKAN ALT ÇUBUK — Her adımda en fazla 1 birincil + 1 ikincil aksiyon */}
      {bundle && !showSettings && !showJiraExportView && !showExecutionView && !showRetestView && (
        <FlowFooter
          step={step}
          selectedCount={selectedCount}
          copiedDraft={copiedDraft}
          zipSaved={zipSaved}
          copyFormat={copyFormat}
          onStepChange={goToStep}
          onDownloadZip={handleDownloadZip}
          onCopyDraft={handleCopyDraft}
        />
      )}

      {/* ODAKLI GÖRSEL BLUR MODALI */}
      {!showExecutionView && !showRetestView && blurTargetFile?.dataUrl && (
        <ScreenshotEditorModal
          file={{ ...blurTargetFile, dataUrl: blurTargetFile.dataUrl }}
          onSave={(updated) => setBundle((prev) => prev ? {
            ...prev,
            files: prev.files.map((file) => file.id === updated.id ? updated : file),
          } : prev)}
          onClose={() => setBlurTargetId(null)}
          onLoadError={() => {
            setBlurTargetId(null);
            notify('Görsel düzenleyici açılamadı; tekrar dene');
          }}
          notify={notify}
        />
      )}

      {/* KULLANIM KILAVUZU MODALI */}
      {showGuide && (
        <GuideModal
          mode={bridge.mode}
          onClose={() => setShowGuide(false)}
          onLoadError={() => {
            setShowGuide(false);
            notify('Kullanım kılavuzu açılamadı; tekrar dene');
          }}
        />
      )}

      {showReproductionEditor && draft && (
        <ReproductionDialog
          draft={draft}
          redactionOptions={redactionOptions}
          onClose={() => setShowReproductionEditor(false)}
          onApply={(edits) => {
            setShowReproductionEditor(false);
            if (!edits.preconditions && !edits.stepsToReproduce) return;
            setReproductionEdits((current) => ({ ...current, ...edits }));
            setCopiedDraft(false);
            notify('Adım düzenlemeleri kaydedildi');
          }}
          onReset={reproductionEdits.preconditions || reproductionEdits.stepsToReproduce ? () => {
            setReproductionEdits({});
            setShowReproductionEditor(false);
            setCopiedDraft(false);
            notify('Önerilen adımlar geri yüklendi');
          } : undefined}
        />
      )}

      {/* Kalıcı aria-live bölgesi: ekran okuyucular toast değişimlerini kaçırmaz (Dalga 4.4) */}
      <div className="qc-toast-region" role="status" aria-live="polite" aria-atomic="true">
        {toast ? <div className="qc-toast">{toast}</div> : null}
      </div>
    </div>
  );
}
