import { useEffect, useId, useMemo, useState, useSyncExternalStore, type FormEvent } from 'react';
import { Camera } from 'lucide-react';
import { MAX_BUNDLE_SCREENSHOTS, type EvidenceFile } from '@qa-copilot/core';
import {
  formatExecutionComment, ExecutionEvidenceError, ExecutionEvidenceInputSchema, ExecutionIssueIdSchema,
  JiraIssueKeySchema, tryJiraConnectionKey, type ExecutionRunIds, type ExecutionTestsResult, type ExecutionVerification,
} from '@qa-copilot/jira-kit';
import { screenshotIssueMessage } from '../capture-hints.js';
import {
  createExecutionPackageFiles, estimateExecutionZipKb, EXECUTION_COMMENT_LABELS, formatExecutionPackageSummary,
  type ExecutionFindingPackage, type ExecutionPackageFileKind,
} from '../execution-package.js';
import { supportsExecutionEvidence, type HostBridge, type JiraConnectionSettings, type UiPreferences } from '../host-bridge.js';
import { DisclosureSection } from './DisclosureSection.js';
import { EvidenceCard } from './EvidenceCard.js';
import { jiraTransferKey, type JiraTransferStore } from './jira-transfers.js';
import { countMaskedValues } from '@qa-copilot/redaction';
import { ScreenshotEditorModal } from './ScreenshotEditorModal.js';
import { StateView } from './StateView.js';

/** "Bulgu özeti, test adımları": yalnız ilk öğe büyük harfle başlar. */
const listFormat = (labels: string[]) => labels.map((label, index) => index ? label.toLocaleLowerCase('tr-TR') : label).join(', ');
const PNG_PREFIX = 'data:image/png;base64,';
const evidenceDate = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' });
const formatNumber = new Intl.NumberFormat('tr-TR');

type ExecutionScreenshot = EvidenceFile & { capturedOn: string; unconfirmedRuns?: string[] };
type TestLookup = { conn: JiraConnectionSettings; executionId: string; result: ExecutionTestsResult | null };

export interface ExecutionEvidenceViewProps {
  bridge: HostBridge;
  prefs: UiPreferences;
  notify: (message: string) => void;
  findingPackage: ExecutionFindingPackage | null;
  transferStore: JiraTransferStore;
  /** Sekme görünür mü: Ayarlar'dan dönünce bağlantı yeniden kontrol edilir. */
  active?: boolean;
  onOpenSettings?: () => void;
  onBackToFinding?: () => void;
}

const OUTCOME_LABELS = new Map([
  ['TODO', 'Bekliyor (TODO)'], ['EXECUTING', 'Sürüyor (EXECUTING)'], ['ABORTED', 'Durduruldu (ABORTED)'],
  ['PASS', 'Geçti (PASS)'], ['FAIL', 'Başarısız (FAIL)'],
]);
/** Xray'in her kurulumda bulunan sonuçları. Sonuç listesi okunamadığında sunulur. */
const FALLBACK_STATUSES = ['PASS', 'FAIL'];
const EVIDENCE_STATUS_LABELS: Record<ExecutionVerification, string> = {
  confirmed: 'kayıtlı',
  missing: 'eksik',
  unconfirmed: 'doğrulanamadı',
};

export function ExecutionEvidenceView({ bridge, prefs, notify, findingPackage, transferStore, active = true, onOpenSettings, onBackToFinding }: ExecutionEvidenceViewProps) {
  const fieldsId = useId();
  const [executionId, setExecutionId] = useState('');
  const [scenarioId, setScenarioId] = useState('');
  const [outcomeSelection, setOutcomeSelection] = useState<{ conn: JiraConnectionSettings; ids: ExecutionRunIds; status: string } | null>(null);
  const [screenshots, setScreenshots] = useState<ExecutionScreenshot[]>([]);
  const [fileSelection, setFileSelection] = useState<{ bundleId: string; zip: boolean; txt: boolean } | null>(null);
  const [defectSelection, setDefectSelection] = useState<{ scope: string; issueKey: string } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [commentBundleId, setCommentBundleId] = useState<string | null>(null);
  const [commentPreviewOpen, setCommentPreviewOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'capture' | 'save' | null>(null);
  const [permissionNeeded, setPermissionNeeded] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<string[]>([]);
  const [lookup, setLookup] = useState<TestLookup>();
  const [statusCatalog, setStatusCatalog] = useState<{ scope: { conn: JiraConnectionSettings }; statuses: string[] | null }>();
  const [runStatus, setRunStatus] = useState<{ conn: JiraConnectionSettings; ids: ExecutionRunIds; status: string | null }>();
  const [runsToCheck, setRunsToCheck] = useState<string[]>([]);
  const editing = screenshots.find((shot) => shot.id === editingId);
  const hasScreenshots = screenshots.length > 0;
  const selection = fileSelection?.bundleId === findingPackage?.sanitized.id ? fileSelection : null;
  const includeZip = selection?.zip ?? false;
  const includeTxt = selection?.txt ?? false;
  const zipSizeKb = useMemo(() => active && findingPackage ? estimateExecutionZipKb(findingPackage) : 0, [active, findingPackage]);
  const preview = useMemo(() => active && previewOpen && findingPackage ? formatExecutionPackageSummary(findingPackage.draft) : '',
    [active, previewOpen, findingPackage]);
  const commentFields = prefs.executionCommentFields;
  const comment = useMemo(() => active && findingPackage ? formatExecutionComment(findingPackage, commentFields) : '',
    [active, findingPackage, commentFields]);
  // Yorum testçinin seçimidir; kaydedilen bulgu ikinci kez eklenmesin diye işaret kalkar
  const includeComment = comment !== '' && commentBundleId === findingPackage?.sanitized.id;
  const execution = ExecutionIssueIdSchema.safeParse(executionId);
  const lookupId = execution.success ? execution.data : undefined;
  const scenario = ExecutionIssueIdSchema.safeParse(scenarioId);
  const connectionReady = prefs.jiraTarget === 'data-center' && Boolean(prefs.jiraBaseUrl.trim());
  const conn = useMemo<JiraConnectionSettings>(() => ({
    target: prefs.jiraTarget,
    baseUrl: prefs.jiraBaseUrl.trim(),
    ...(prefs.jiraGatewayUrl.trim() ? { gatewayUrl: prefs.jiraGatewayUrl.trim() } : {}),
    ...(prefs.jiraEmail.trim() ? { email: prefs.jiraEmail.trim() } : {}),
  }), [prefs.jiraTarget, prefs.jiraBaseUrl, prefs.jiraGatewayUrl, prefs.jiraEmail]);
  // null: henüz bilinmiyor. Erişim anahtarı yoksa kaydetmeden önce söylenir (kaydette sürpriz hata yok).
  const [patCheck, setPatCheck] = useState<{ conn: JiraConnectionSettings; found: boolean }>();
  const hasPat = patCheck?.conn === conn ? patCheck.found : null;
  useEffect(() => {
    if (!active || !connectionReady || !bridge.jira) return undefined;
    let alive = true;
    Promise.resolve(bridge.jira.hasSessionPat(conn)).then((found) => { if (alive) setPatCheck({ conn, found }); }).catch(() => undefined);
    return () => { alive = false; };
  }, [active, bridge.jira, conn, connectionReady]);

  const canRead = active && connectionReady && hasPat === true;
  const canList = canRead && Boolean(bridge.jira?.listExecutionTests);
  useEffect(() => {
    const jira = bridge.jira;
    if (!canList || !lookupId || !jira?.listExecutionTests) return undefined;
    let alive = true;
    const timer = window.setTimeout(() => {
      void jira.listExecutionTests!(conn, lookupId).then((result) => {
        const matching = !JiraIssueKeySchema.safeParse(lookupId).success || result.executionKey === lookupId;
        if (alive) setLookup({ conn, executionId: lookupId, result: matching ? result : null });
      }).catch(() => {
        if (alive) setLookup({ conn, executionId: lookupId, result: null });
      });
    }, 250);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [bridge.jira, canList, conn, lookupId]);
  const catalog = canList && lookup?.conn === conn && lookup.executionId === lookupId ? lookup.result : undefined;
  const checkingTests = canList && Boolean(lookupId) && catalog === undefined;
  const testPicker = catalog?.complete ? catalog.tests : null;
  const testOptions = catalog && !catalog.complete ? catalog.tests : [];
  const selectedTestKey = scenario.success ? scenario.data : '';
  const selectedTest = testPicker?.find(({ key }) => key === selectedTestKey);
  const testMessage = checkingTests ? 'Koşumdaki testler okunuyor…'
    : catalog === null ? 'Test listesi alınamadı. Test anahtarını gir.'
    : catalog && !catalog.complete ? 'Liste kısmi. Test anahtarını da girebilirsin.'
    : testPicker?.length === 0 ? 'Bu koşuma henüz test eklenmemiş.' : '';

  const canListStatuses = canRead && Boolean(bridge.jira?.listExecutionStatuses);
  const statusScope = useMemo(() => canListStatuses ? { conn } : null, [canListStatuses, conn]);
  useEffect(() => {
    const jira = bridge.jira;
    if (!statusScope || !jira?.listExecutionStatuses) return undefined;
    let alive = true;
    void jira.listExecutionStatuses(statusScope.conn).then((statuses) => {
      if (alive) setStatusCatalog({ scope: statusScope, statuses });
    }).catch(() => {
      if (alive) setStatusCatalog({ scope: statusScope, statuses: null });
    });
    return () => { alive = false; };
  }, [bridge.jira, statusScope]);
  const loadedStatuses = statusCatalog?.scope === statusScope ? statusCatalog.statuses : undefined;
  const statusesUnavailable = loadedStatuses === null;
  const statusOptions = statusesUnavailable ? FALLBACK_STATUSES : loadedStatuses;

  const runIds = useMemo<ExecutionRunIds | null>(() => lookupId && selectedTestKey
    ? { executionId: lookupId, scenarioId: selectedTestKey } : null, [lookupId, selectedTestKey]);
  const canUseRun = runIds !== null && !checkingTests && (!testPicker || selectedTest !== undefined);
  const canReadRun = canRead && canUseRun && Boolean(bridge.jira?.getExecutionRunStatus);
  const saving = busy === 'save';
  useEffect(() => {
    const jira = bridge.jira;
    if (!canReadRun || !runIds || !jira?.getExecutionRunStatus || saving) return undefined;
    let alive = true;
    const timer = window.setTimeout(() => {
      void jira.getExecutionRunStatus!(conn, runIds).then((status) => {
        if (alive) setRunStatus({ conn, ids: runIds, status });
      }).catch(() => {
        if (alive) setRunStatus({ conn, ids: runIds, status: null });
      });
    }, 250);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [bridge.jira, canReadRun, conn, runIds, saving]);
  const currentStatus = runStatus?.conn === conn && runStatus.ids === runIds ? runStatus.status : undefined;
  const selectedStatus = outcomeSelection?.conn === conn && outcomeSelection.ids === runIds && statusOptions?.includes(outcomeSelection.status)
    ? outcomeSelection.status : '';

  const connectionKey = tryJiraConnectionKey(conn);
  const defectScope = findingPackage && connectionKey ? jiraTransferKey(findingPackage.sanitized.id, connectionKey) : null;
  const transfer = useSyncExternalStore(transferStore.subscribe,
    () => defectScope ? transferStore.get(defectScope)?.result : undefined, () => undefined);
  const defectKey = transfer?.status === 'created' || transfer?.status === 'partial' ? transfer.issueKey : undefined;
  const includeDefect = Boolean(defectKey && defectSelection?.scope === defectScope && defectSelection.issueKey === defectKey);

  const canSave = connectionReady && hasPat === true && canUseRun
    && (hasScreenshots || includeZip || includeTxt || includeComment || includeDefect || selectedStatus !== '');
  const hasSaveTarget = hasScreenshots || findingPackage !== null || selectedStatus !== '';
  const needsPermission = permissionNeeded && Boolean(bridge.requestSitePermission);

  function selectFile(kind: ExecutionPackageFileKind, checked: boolean) {
    if (!findingPackage) return;
    setFileSelection({ bundleId: findingPackage.sanitized.id, zip: includeZip, txt: includeTxt, [kind]: checked });
  }

  function markUnconfirmedScreenshots(run: string, names: readonly string[]) {
    if (names.length === 0) return;
    const attempted = new Set(names);
    setScreenshots((current) => current.map((shot) => attempted.has(shot.name)
      ? { ...shot, unconfirmedRuns: [...new Set([...(shot.unconfirmedRuns ?? []), run])] }
      : shot));
  }

  async function capture() {
    if (busy || !bridge.captureExecutionScreenshot || screenshots.length >= MAX_BUNDLE_SCREENSHOTS) return;
    setBusy('capture');
    setError('');
    setFeedback([]);
    try {
      if (needsPermission && !(await bridge.requestSitePermission?.({ refreshRecording: false }))) {
        setError('Ekran görüntüsü almak için site izni ver.');
        return;
      }
      const { file, issue } = await bridge.captureExecutionScreenshot();
      setPermissionNeeded(issue === 'permission-required');
      if (!file?.dataUrl?.startsWith(PNG_PREFIX)) {
        setError(screenshotIssueMessage(issue ?? 'capture-failed'));
        return;
      }
      const id = crypto.randomUUID();
      const capturedOn = evidenceDate.format(new Date());
      setScreenshots((current) => [...current, { ...file, id, name: `qa-evidence-${id}.png`, capturedOn }]);
    } catch {
      setError(screenshotIssueMessage('capture-failed'));
    } finally {
      setBusy(null);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const jira = bridge.jira;
    if (busy || !canSave || !jira?.saveExecutionEvidence) return;
    setBusy('save');
    setError('');
    setFeedback([]);
    let attemptedRun: string | undefined;
    try {
      const kinds: ExecutionPackageFileKind[] = [];
      if (includeZip) kinds.push('zip');
      if (includeTxt) kinds.push('txt');
      const files = findingPackage ? await createExecutionPackageFiles(findingPackage, kinds, evidenceDate.format(new Date())) : [];
      const payload = ExecutionEvidenceInputSchema.safeParse({
        executionId,
        scenarioId,
        // Sonuç listesini sunmayan eski ağ geçidi yalnızca düz PASS/FAIL değerini kabul eder.
        outcome: !selectedStatus ? 'keep' : statusesUnavailable ? selectedStatus : { status: selectedStatus },
        ...(includeDefect ? { defectKey } : {}),
        ...(includeComment ? { comment } : {}),
        screenshots: screenshots.map((shot) => ({
          filename: shot.name, capturedOn: shot.capturedOn, data: shot.dataUrl?.slice(PNG_PREFIX.length),
        })),
        files,
      });
      if (!payload.success) {
        setError(files.length ? 'Kanıtlar çok büyük. Birkaç öğeyi çıkarıp tekrar dene.'
          : 'Görüntüler gönderilemedi. Birkaç görüntüyü kaldırıp tekrar dene.');
        return;
      }
      const { files: checkedFiles, ...evidence } = payload.data;
      attemptedRun = `${evidence.executionId} / ${evidence.scenarioId}`;
      const result = await jira.saveExecutionEvidence(conn, { ...evidence, ...(checkedFiles.length ? { files: checkedFiles } : {}) });
      const run = `${result.executionKey} / ${result.scenarioKey}`;
      const received = new Map(result.evidenceResults?.map(({ filename, status }) => [filename, status]));
      const statusOf = (filename: string) => received.get(filename) ?? 'unconfirmed';
      const items = [
        ...evidence.screenshots.map(({ filename }, index) => ({ label: `${index + 1}. görüntü`, status: statusOf(filename) })),
        ...checkedFiles.map(({ filename, contentType }) => ({
          label: contentType === 'application/zip' ? 'Bulgu paketi' : 'Okunur özet', status: statusOf(filename),
        })),
        ...(evidence.comment ? [{ label: 'Koşum yorumu', status: result.commentStatus ?? 'unconfirmed' as const }] : []),
      ];
      const savedStatus = typeof result.outcome === 'object' ? result.outcome.status : result.outcome;
      const outcomeVerified = !selectedStatus || (savedStatus === selectedStatus && result.outcomeStatus === 'confirmed');
      const defectStatus = result.defectResult?.issueKey === evidence.defectKey ? result.defectResult?.status : undefined;
      const defectMessage = evidence.defectKey
        ? defectStatus === 'confirmed' ? `${evidence.defectKey} koşuma bağlandı.`
          : defectStatus === 'missing' ? `${evidence.defectKey} koşum bağlantısı eksik.`
            : `${evidence.defectKey} koşum bağlantısı doğrulanamadı.`
        : undefined;

      if (items.some(({ status }) => status !== 'confirmed') || !outcomeVerified || (evidence.defectKey && defectStatus !== 'confirmed')) {
        setFeedback([
          `${run} koşumu`,
          ...items.map(({ label, status }) => `${label} ${EVIDENCE_STATUS_LABELS[status]}.`),
          ...(defectMessage ? [defectMessage] : []),
          ...(!outcomeVerified ? ['Koşum sonucu doğrulanamadı.'] : []),
          'Eksik veya belirsiz öğeler için yeniden kaydet.',
        ]);
        setError(result.writeError ?? '');
        markUnconfirmedScreenshots(run, evidence.screenshots.filter(({ filename }) => statusOf(filename) !== 'confirmed')
          .map(({ filename }) => filename));
        return;
      }

      const statusLabel = OUTCOME_LABELS.get(selectedStatus) ?? selectedStatus;
      const recordedItems = [];
      if (evidence.screenshots.length) recordedItems.push(`${evidence.screenshots.length} görüntü`);
      if (includeZip) recordedItems.push('bulgu paketi');
      if (includeTxt) recordedItems.push('okunur özet');
      if (includeComment) recordedItems.push('koşum yorumu');
      const recorded = recordedItems.length > 1 ? `${recordedItems.slice(0, -1).join(', ')} ve ${recordedItems.at(-1)}` : recordedItems[0];
      setFeedback([
        ...(recorded ? [`${run} koşumunda ${recorded} kayıtlı.${statusLabel ? ` Sonuç “${statusLabel}” olarak kaydedildi.` : ''}`]
          : statusLabel ? [`${run} koşumunun sonucu “${statusLabel}” olarak kaydedildi.`] : []),
        ...(defectMessage ? [defectMessage] : []),
      ]);
      setScreenshots([]);
      setFileSelection(null);
      setCommentBundleId(null);
      setDefectSelection(null);
      setOutcomeSelection(null);
    } catch (err) {
      if (attemptedRun === undefined) {
        setError(err instanceof ExecutionEvidenceError ? err.message : 'Kanıt hazırlanamadı. Paketi kontrol et.');
      } else {
        setError(err instanceof Error ? err.message : 'Koşum kaydedilemedi. Tekrar dene.');
        // Bağlantı koptuğunda istek Jira'da tamamlanmış olabilir.
        markUnconfirmedScreenshots(attemptedRun, screenshots.map(({ name }) => name));
      }
    } finally {
      if (attemptedRun !== undefined) setRunStatus(undefined);
      setBusy(null);
    }
  }

  // Kancalardan sonra dönülür: bağlantı kurulunca form, yazılan taslakla geri gelir.
  if (!supportsExecutionEvidence(bridge)) {
    return (
      <StateView
        variant="empty"
        title="Tarayıcı eklentisi gerekiyor"
        description="Koşuma kanıt eklemek için eklentiyi kullan."
        actionLabel={onBackToFinding && 'Bulgu kaydına dön'}
        onAction={onBackToFinding}
      />
    );
  }
  if (!connectionReady || hasPat === false) {
    return (
      <StateView
        variant="empty"
        title="Jira bağlantısı gerekiyor"
        description={prefs.jiraTarget !== 'data-center' ? 'Jira ortamını Data Center olarak seç.'
          : connectionReady ? 'Jira erişim anahtarını ekle.' : 'Jira Data Center adresini ekle.'}
        actionLabel={onOpenSettings && 'Jira ayarlarını aç'}
        onAction={onOpenSettings}
      />
    );
  }

  const ids = [
    { key: 'execution', label: 'Koşum kaydı', value: executionId, valid: execution.success },
    { key: 'scenario', label: 'Test kaydı', value: scenarioId, valid: scenario.success },
  ];

  return (
    <form className="qc-stack qc-execution-form" onSubmit={(event) => void save(event)}>
      <div>
        <h1 className="qc-page-title">Koşuma kanıt ekle</h1>
        <p className="qc-page-sub">Koşum kaydını gir ve ilgili testi seç.</p>
      </div>
      <fieldset className="qc-fieldset qc-stack" disabled={busy !== null} aria-label="Koşum bilgileri">
        <div className="qc-execution-ids">
          {ids.map(({ key, label, value, valid }) => {
            const isTest = key === 'scenario';
            const invalid = Boolean(value.trim()) && !valid;
            const id = `${fieldsId}-${key}`;
            return (
              <div className="qc-minw-0" key={key}>
                <label className="qc-label" htmlFor={id}>{label}</label>
                {isTest && testPicker ? (
                  <select
                    id={id} className="qc-select" value={selectedTest?.key ?? ''}
                    required disabled={testPicker.length === 0}
                    aria-describedby={testMessage ? `${fieldsId}-test-message` : selectedTest?.summary ? `${id}-summary` : undefined}
                    onChange={(event) => { setScenarioId(event.target.value); setFeedback([]); }}
                  >
                    <option value="">Test seç…</option>
                    {testPicker.map(({ key: testKey, summary }) => (
                      <option key={testKey} value={testKey}>
                        {summary && testKey !== selectedTest?.key ? `${testKey} — ${summary}` : testKey}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="qc-input" id={id} value={value} maxLength={255}
                    onChange={(event) => {
                      const next = event.target.value;
                      if (isTest) setScenarioId(next);
                      else {
                        setExecutionId(next);
                        if (bridge.jira?.listExecutionTests && next.trim().toUpperCase() !== lookupId) setScenarioId('');
                      }
                      setFeedback([]);
                    }}
                    autoComplete="off" spellCheck={false} placeholder={isTest ? 'Örn. QA-125' : 'Örn. QA-120'}
                    list={isTest && testOptions.length > 0 ? `${fieldsId}-test-options` : undefined}
                    disabled={isTest && checkingTests} required aria-invalid={invalid || undefined}
                    aria-describedby={invalid ? `${id}-error` : isTest && testMessage ? `${fieldsId}-test-message` : undefined}
                  />
                )}
                {isTest && selectedTest?.summary && <p className="qc-row-meta qc-m-0" id={`${id}-summary`}>{selectedTest.summary}</p>}
                {invalid && <p className="qc-field-error" id={`${id}-error`}>Jira anahtarı ya da sayısal kimlik gir.</p>}
              </div>
            );
          })}
        </div>
        {testOptions.length > 0 && (
          <datalist id={`${fieldsId}-test-options`}>
            {testOptions.map(({ key, summary }) => <option key={key} value={key}>{summary}</option>)}
          </datalist>
        )}
        {testMessage && <p className="qc-row-meta qc-m-0" id={`${fieldsId}-test-message`} role="status">{testMessage}</p>}
        <div>
          <label className="qc-label" htmlFor={`${fieldsId}-outcome`}>Koşum sonucu</label>
          <select
            className="qc-select" id={`${fieldsId}-outcome`} value={selectedStatus}
            disabled={!canUseRun || !statusOptions?.length} aria-describedby={`${fieldsId}-outcome-meta`}
            onChange={(event) => setOutcomeSelection(runIds ? { conn, ids: runIds, status: event.target.value } : null)}
          >
            <option value="">Mevcut sonucu koru</option>
            {statusOptions?.map((status) => <option key={status} value={status}>{OUTCOME_LABELS.get(status) ?? status}</option>)}
          </select>
          <div id={`${fieldsId}-outcome-meta`} aria-live="polite">
            {canReadRun && (!saving || currentStatus !== undefined) && <p className="qc-row-meta qc-m-0">
              {currentStatus === undefined ? 'Koşumun mevcut sonucu okunuyor…'
                : currentStatus === null ? 'Mevcut sonuç okunamadı.' : `Mevcut sonuç “${OUTCOME_LABELS.get(currentStatus) ?? currentStatus}”`}
            </p>}
            {statusScope && !loadedStatuses && <p className="qc-row-meta qc-m-0">
              {statusesUnavailable ? 'Sonuç listesi alınamadı. Temel sonuçları seçebilirsin.' : 'Sonuç seçenekleri okunuyor…'}
            </p>}
          </div>
        </div>
      </fieldset>

      {hasScreenshots && (
        <EvidenceCard
          screenshots={screenshots}
          onHideAreas={busy ? undefined : setEditingId}
          onRemoveScreenshot={busy ? undefined : (id) => setScreenshots((current) => current.filter((shot) => shot.id !== id))}
        />
      )}
      {findingPackage && (
        <fieldset className="qc-fieldset" disabled={busy !== null} aria-describedby={`${fieldsId}-redactions`}>
          <legend className="qc-label qc-fw-600">Bulgu paketinden</legend>
          <p className="qc-row-meta qc-m-0" id={`${fieldsId}-redactions`}>
            {formatNumber.format(countMaskedValues(findingPackage.report))} hassas veri maskelendi
          </p>
          <label className="qc-request-option">
            <input
              type="checkbox" className="qc-checkbox" checked={includeZip}
              onChange={(event) => selectFile('zip', event.target.checked)}
              aria-labelledby={`${fieldsId}-zip-label`} aria-describedby={`${fieldsId}-zip-size`}
            />
            <span className="qc-minw-0">
              <span id={`${fieldsId}-zip-label`}>Maskelenmiş bulgu paketi (.zip)</span>
              <span className="qc-row-meta" id={`${fieldsId}-zip-size`}>Yaklaşık {formatNumber.format(zipSizeKb)} KB</span>
            </span>
          </label>
          <label className="qc-request-option">
            <input
              type="checkbox" className="qc-checkbox" checked={includeTxt}
              onChange={(event) => selectFile('txt', event.target.checked)}
            />
            <span>Okunur özet (.txt)</span>
          </label>
          <label className="qc-request-option">
            <input
              type="checkbox" className="qc-checkbox" checked={includeComment} disabled={!comment}
              onChange={(event) => setCommentBundleId(event.target.checked ? findingPackage.sanitized.id : null)}
              aria-labelledby={`${fieldsId}-comment-label`} aria-describedby={`${fieldsId}-comment-fields`}
            />
            <span className="qc-minw-0">
              <span id={`${fieldsId}-comment-label`}>Koşum yorumu</span>
              <span className="qc-row-meta" id={`${fieldsId}-comment-fields`}>
                {commentFields.length ? listFormat(commentFields.map((field) => EXECUTION_COMMENT_LABELS[field])) : 'Ayarlar’da bilgi seçilmedi'}
              </span>
            </span>
          </label>
          {defectKey && defectScope && (
            <label className="qc-request-option">
              <input
                type="checkbox" className="qc-checkbox" checked={includeDefect}
                onChange={(event) => setDefectSelection(event.target.checked ? { scope: defectScope, issueKey: defectKey } : null)}
                aria-labelledby={`${fieldsId}-defect-label`} aria-describedby={`${fieldsId}-defect-key`}
              />
              <span className="qc-minw-0">
                <span id={`${fieldsId}-defect-label`}>Jira bulgusunu koşuma bağla</span>
                <span className="qc-row-meta" id={`${fieldsId}-defect-key`}>{defectKey}</span>
              </span>
            </label>
          )}
          <DisclosureSection id={`${fieldsId}-preview`} title="Özeti önizle" open={previewOpen} onToggle={() => setPreviewOpen(!previewOpen)}>
            {previewOpen && <pre className="qc-code" role="region" aria-label="Maskelenmiş özet" tabIndex={0}>{preview}</pre>}
          </DisclosureSection>
          {comment && (
            <DisclosureSection
              id={`${fieldsId}-comment-preview`} title="Yorumu önizle"
              open={commentPreviewOpen} onToggle={() => setCommentPreviewOpen(!commentPreviewOpen)}
            >
              {commentPreviewOpen && <pre className="qc-code" role="region" aria-label="Maskelenmiş koşum yorumu" tabIndex={0}>{comment}</pre>}
            </DisclosureSection>
          )}
        </fieldset>
      )}
      {error && <p className="qc-field-error qc-m-0" role="alert">{error}</p>}
      {runsToCheck.length > 0 && (
        <p className="qc-row-meta qc-m-0" role="status">
          Önceki görüntü yüklenmiş olabilir. Jira’da {runsToCheck.join(', ')} koşumunu kontrol et.
        </p>
      )}
      <div className="qc-wrap-row">
        <button
          type="button" className={`qc-btn${hasSaveTarget ? '' : ' qc-btn-primary'}`}
          onClick={() => void capture()} disabled={busy !== null || screenshots.length >= MAX_BUNDLE_SCREENSHOTS}
        >
          <Camera size={16} aria-hidden="true" /> {needsPermission ? 'Site izni ver' : 'Ekran görüntüsü al'}
        </button>
        {hasSaveTarget && (
          <button type="submit" className="qc-btn qc-btn-primary" disabled={!canSave || busy !== null}>
            Koşuma kaydet
          </button>
        )}
      </div>
      {screenshots.length >= MAX_BUNDLE_SCREENSHOTS && (
        <p className="qc-row-meta qc-m-0">En fazla {MAX_BUNDLE_SCREENSHOTS} görüntü ekleyebilirsin.</p>
      )}
      <div role="status" aria-atomic="true">
        {busy === 'save' && <span className="qc-wrap-row"><span className="qc-spin" aria-hidden="true" /> Koşuma kaydediliyor…</span>}
        {busy === 'capture' && 'Ekran görüntüsü alınıyor…'}
        {feedback.map((line) => <p key={line} className="qc-row-meta qc-m-0">{line}</p>)}
      </div>

      {editing?.dataUrl && (
        <ScreenshotEditorModal
          file={{ ...editing, dataUrl: editing.dataUrl }}
          onSave={(updated) => {
            const filename = `qa-evidence-${crypto.randomUUID()}.png`;
            const { unconfirmedRuns, capturedOn } = editing;
            if (unconfirmedRuns?.length) {
              setRunsToCheck((current) => [...new Set([...current, ...unconfirmedRuns])]);
            }
            setScreenshots((current) => current.map((shot) => shot.id === updated.id
              ? { ...updated, name: filename, capturedOn, unconfirmedRuns: [] }
              : shot));
          }}
          onClose={() => setEditingId(null)}
          notify={notify}
        />
      )}
    </form>
  );
}
