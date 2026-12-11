import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collectBrowserEnvironment,
  MAX_BUNDLE_SCREENSHOTS,
  type EvidenceBundle,
  type EvidenceFile,
  type NavigatorLike,
} from '@qa-copilot/core';
import {
  bytesToBase64,
  createRetestZip,
  formatRetestComment,
  RetestError,
  RetestIssueKeyInputSchema,
  RetestProjectKeySchema,
  RetestSubmitInputSchema,
  retestLogsFilename,
  retestScreenshotFilename,
  type JiraProjectSummary,
  type PendingRetest,
  type RetestAttachmentResult,
  type RetestCommentStatus,
  type RetestIssueDetail,
  type RetestIssueSummary,
  type RetestOutcome,
  type RetestReview,
  type RetestStatusCatalog,
  type RetestSubmitResult,
} from '@qa-copilot/jira-kit';
import { countMaskedValues, redactEvidenceBundle, redactText, type RedactionOptions } from '@qa-copilot/redaction';
import { screenshotIssueMessage } from '../capture-hints.js';
import type { HostBridge, JiraConnectionSettings, LiveSessionSnapshot, UiPreferences } from '../host-bridge.js';

const PNG_PREFIX = 'data:image/png;base64,';
const STORE_FAILED = 'Yeniden test bu cihazda saklanamadı; paneli kapatmadan gönder.';
const formatByteNumber = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });

export function formatRetestByteLimit(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${formatByteNumber.format(bytes / (1024 * 1024))} MB`;
  if (bytes >= 1024) return `${formatByteNumber.format(bytes / 1024)} KB`;
  return `${bytes} bayt`;
}

function decodedPngBytes(dataUrl: string | undefined): number {
  if (!dataUrl?.startsWith(PNG_PREFIX)) return 0;
  const b64 = dataUrl.slice(PNG_PREFIX.length);
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - pad);
}

function newRetestId(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 8);
}

/** Canlı kayıt olmadan (yalnız görüntüyle) başlayan yeniden testin kanıtı. */
function emptyEvidence(): EvidenceBundle {
  return {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    channel: 'web',
    environment: { platform: 'web' },
    steps: [],
    networkErrors: [],
    consoleErrors: [],
    files: [],
    noiseFilteredCount: 0,
  };
}

const isShot = (file: EvidenceFile) => file.kind === 'screenshot' && Boolean(file.dataUrl?.startsWith(PNG_PREFIX));

function urlPath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/** Panele ulaşan yeniden test: az önce biten kayıt (`captured`) ya da saklanmış yarım test. */
type IncomingRetest = PendingRetest & { captured?: boolean };

export interface UseRetestParams {
  bridge: HostBridge;
  prefs: UiPreferences;
  redactionOptions: RedactionOptions;
  onChangePrefs: (updater: (prev: UiPreferences) => UiPreferences) => void;
  teamProjects?: { projectKey: string }[] | undefined;
  active: boolean;
  session?: LiveSessionSnapshot | undefined;
}

export function useRetest({
  bridge,
  prefs,
  redactionOptions,
  onChangePrefs,
  teamProjects,
  active,
  session,
}: UseRetestParams) {
  const canRecord = Boolean(bridge.retest && bridge.startSession);
  const recordingKey = session?.recording ? session.retestIssueKey : undefined;
  const connectionReady = prefs.jiraTarget === 'data-center' && Boolean(prefs.jiraBaseUrl.trim());
  const conn = useMemo<JiraConnectionSettings>(
    () => ({
      target: prefs.jiraTarget,
      baseUrl: prefs.jiraBaseUrl.trim(),
      ...(prefs.jiraGatewayUrl.trim() ? { gatewayUrl: prefs.jiraGatewayUrl.trim() } : {}),
      ...(prefs.jiraEmail.trim() ? { email: prefs.jiraEmail.trim() } : {}),
    }),
    [prefs.jiraTarget, prefs.jiraBaseUrl, prefs.jiraGatewayUrl, prefs.jiraEmail],
  );

  // null: henüz bilinmiyor; Ayarlar'dan dönünce yenilenir.
  const [patCheck, setPatCheck] = useState<{ conn: JiraConnectionSettings; found: boolean }>();
  const hasPat = patCheck?.conn === conn ? patCheck.found : null;
  useEffect(() => {
    if (!active || !connectionReady || !bridge.jira) return undefined;
    let alive = true;
    Promise.resolve(bridge.jira.hasSessionPat(conn))
      .then((found) => {
        if (alive) setPatCheck({ conn, found });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [active, bridge.jira, conn, connectionReady]);

  const [envSummary, setEnvSummary] = useState<string>('');
  useEffect(() => {
    if (typeof navigator === 'undefined') return undefined;
    let alive = true;
    void collectBrowserEnvironment(navigator as unknown as NavigatorLike).then((env) => {
      if (!alive) return;
      const parts = [env.browser, env.os].filter(Boolean);
      setEnvSummary(parts.join(', '));
    });
    return () => {
      alive = false;
    };
  }, []);

  const hasSavedFilter = Boolean(prefs.retestProjectKey.trim() && prefs.retestStatusId.trim());
  const [configuring, setConfiguring] = useState(!hasSavedFilter);
  const [draftProjectKey, setDraftProjectKey] = useState(
    () => prefs.retestProjectKey || prefs.jiraProjectKey || teamProjects?.[0]?.projectKey || '',
  );
  const [draftStatusId, setDraftStatusId] = useState(() => prefs.retestStatusId);

  const [projectsState, setProjectsState] = useState<{
    conn: JiraConnectionSettings;
    items: JiraProjectSummary[] | null;
    error: string;
  }>();
  const [loadingProjects, setLoadingProjects] = useState(false);

  const canRead = active && connectionReady && hasPat === true;
  const showSetup = !hasSavedFilter || configuring;

  useEffect(() => {
    const jira = bridge.jira;
    if (!canRead || !showSetup || !jira?.listProjects) return undefined;
    let alive = true;
    setLoadingProjects(true);
    void jira
      .listProjects(conn, { requestPermission: false })
      .then((items) => {
        if (alive) setProjectsState({ conn, items, error: '' });
      })
      .catch((err: unknown) => {
        if (alive) {
          setProjectsState({
            conn,
            items: null,
            error: err instanceof Error ? err.message : 'Proje listesi alınamadı.',
          });
        }
      })
      .finally(() => {
        if (alive) setLoadingProjects(false);
      });
    return () => {
      alive = false;
    };
  }, [bridge.jira, canRead, conn, showSetup]);

  const projects = projectsState?.conn === conn ? projectsState.items : undefined;
  const projectsError = projectsState?.conn === conn ? projectsState.error : '';

  const parsedDraftProject = RetestProjectKeySchema.safeParse(draftProjectKey);
  const setupProjectKey = parsedDraftProject.success ? parsedDraftProject.data : '';
  const [statusState, setStatusState] = useState<{
    conn: JiraConnectionSettings;
    projectKey: string;
    catalog: RetestStatusCatalog | null;
    error: string;
  }>();
  const [loadingStatuses, setLoadingStatuses] = useState(false);
  const [statusReloadTick, setStatusReloadTick] = useState(0);

  useEffect(() => {
    const jira = bridge.jira;
    if (!canRead || !showSetup || !setupProjectKey || !jira?.listRetestStatuses) return undefined;
    let alive = true;
    setLoadingStatuses(true);
    void jira
      .listRetestStatuses(conn, setupProjectKey, prefs.jiraIssueType || undefined)
      .then((catalog) => {
        if (alive) setStatusState({ conn, projectKey: setupProjectKey, catalog, error: '' });
      })
      .catch((err: unknown) => {
        if (alive) {
          setStatusState({
            conn,
            projectKey: setupProjectKey,
            catalog: null,
            error: err instanceof Error ? err.message : 'Proje durumları alınamadı.',
          });
        }
      })
      .finally(() => {
        if (alive) setLoadingStatuses(false);
      });
    return () => {
      alive = false;
    };
  }, [bridge.jira, canRead, conn, prefs.jiraIssueType, setupProjectKey, showSetup, statusReloadTick]);

  const statusCatalog =
    statusState?.conn === conn && statusState.projectKey === setupProjectKey ? statusState.catalog : undefined;
  const statusError =
    statusState?.conn === conn && statusState.projectKey === setupProjectKey ? statusState.error : '';

  function openSetup() {
    setDraftProjectKey(prefs.retestProjectKey || prefs.jiraProjectKey || teamProjects?.[0]?.projectKey || '');
    setDraftStatusId(prefs.retestStatusId);
    setConfiguring(true);
  }

  function applySetup() {
    if (!setupProjectKey || !statusCatalog) return;
    const chosen = statusCatalog.statuses.find((s) => s.id === draftStatusId);
    if (!chosen) return;
    onChangePrefs((prev) => ({
      ...prev,
      retestProjectKey: setupProjectKey,
      retestStatusId: chosen.id,
      retestStatusName: chosen.name,
      retestIssueTypeId: statusCatalog.issueTypeId ?? '',
    }));
    setConfiguring(false);
  }

  // Seçim ekranı: hata listesi, süzme ve anahtarla ekleme
  const [selectedIssue, setSelectedIssue] = useState<RetestIssueDetail | null>(null);
  const [issuesState, setIssuesState] = useState<{
    scope: string;
    items: RetestIssueSummary[];
    total: number;
    error: string;
  }>();
  const [loadingIssues, setLoadingIssues] = useState(false);
  const [issuesReloadTick, setIssuesReloadTick] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [manualKey, setManualKey] = useState('');
  const [manualError, setManualError] = useState('');
  const [openingIssueKey, setOpeningIssueKey] = useState<string | null>(null);

  const listScope = JSON.stringify([
    conn.baseUrl,
    prefs.retestProjectKey,
    prefs.retestStatusId,
    prefs.retestIssueTypeId,
    prefs.retestOnlyMine,
  ]);

  useEffect(() => {
    const jira = bridge.jira;
    if (!canRead || showSetup || selectedIssue || !jira?.listRetestIssues) return undefined;
    let alive = true;
    setLoadingIssues(true);
    void jira
      .listRetestIssues(conn, {
        projectKey: prefs.retestProjectKey,
        statusId: prefs.retestStatusId,
        ...(prefs.retestIssueTypeId ? { issueTypeId: prefs.retestIssueTypeId } : {}),
        ...(prefs.retestOnlyMine ? { onlyMine: true } : {}),
      })
      .then((res) => {
        if (alive) setIssuesState({ scope: listScope, items: res.issues, total: res.total, error: '' });
      })
      .catch((err: unknown) => {
        if (alive) {
          setIssuesState({
            scope: listScope,
            items: [],
            total: 0,
            error: err instanceof Error ? err.message : 'Hata listesi alınamadı.',
          });
        }
      })
      .finally(() => {
        if (alive) setLoadingIssues(false);
      });
    return () => {
      alive = false;
    };
  }, [
    bridge.jira,
    canRead,
    conn,
    issuesReloadTick,
    listScope,
    prefs.retestIssueTypeId,
    prefs.retestOnlyMine,
    prefs.retestProjectKey,
    prefs.retestStatusId,
    selectedIssue,
    showSetup,
  ]);

  const currentList = issuesState?.scope === listScope ? issuesState : undefined;
  const filteredIssues = useMemo(() => {
    const list = currentList?.items ?? [];
    const q = searchQuery.trim().toLocaleLowerCase('tr-TR');
    if (!q) return list;
    return list.filter(
      (issue) =>
        issue.key.toLocaleLowerCase('tr-TR').includes(q) ||
        issue.summary.toLocaleLowerCase('tr-TR').includes(q),
    );
  }, [currentList, searchQuery]);

  // Seçili hata üzerindeki yeniden test oturumu
  const [retestId, setRetestId] = useState<string>(newRetestId);
  const [testedAt, setTestedAt] = useState<string>(() => new Date().toISOString());
  const [outcome, setOutcome] = useState<RetestOutcome | null>(null);
  const [note, setNote] = useState('');
  const [stage, setStage] = useState<'test' | 'result'>('result');
  const [evidence, setEvidence] = useState<EvidenceBundle | null>(null);
  const [includeSteps, setIncludeSteps] = useState(true);
  /** undefined: sonuca göre; düzelmiş hatada alakasız bir hata yorumu çelişkili gösterirdi. */
  const [errorsChoice, setErrorsChoice] = useState<boolean>();
  const [requestIds, setRequestIds] = useState<string[]>([]);
  const [attachmentStates, setAttachmentStates] = useState<Record<string, RetestAttachmentResult['status']>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'capture' | 'submit' | null>(null);
  const [permissionNeeded, setPermissionNeeded] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [confirmedFiles, setConfirmedFiles] = useState<Set<string>>(() => new Set());
  const [commentAttempted, setCommentAttempted] = useState(false);
  const [commentStatus, setCommentStatus] = useState<RetestCommentStatus | null>(null);
  const [statusPrompt, setStatusPrompt] = useState<{ currentStatusName: string } | null>(null);
  const [statusMismatchConfirmed, setStatusMismatchConfirmed] = useState(false);
  const [savedResult, setSavedResult] = useState<RetestSubmitResult | null>(null);
  const [unconfirmedHint, setUnconfirmedHint] = useState(false);

  const resetFormState = useCallback(() => {
    setRetestId(newRetestId());
    setTestedAt(new Date().toISOString());
    setOutcome(null);
    setNote('');
    setEvidence(null);
    setIncludeSteps(true);
    setErrorsChoice(undefined);
    setRequestIds([]);
    setAttachmentStates({});
    setEditingId(null);
    setSubmitError('');
    setConfirmedFiles(new Set());
    setCommentAttempted(false);
    setCommentStatus(null);
    setStatusPrompt(null);
    setStatusMismatchConfirmed(false);
    setSavedResult(null);
    setUnconfirmedHint(false);
  }, []);

  // undefined: saklanan yeniden test henüz okunmadı
  const [incoming, setIncoming] = useState<IncomingRetest | null | undefined>(bridge.retest ? undefined : null);
  const [incomingError, setIncomingError] = useState('');
  const [incomingTick, setIncomingTick] = useState(0);
  const savedEvidence = useRef<EvidenceBundle | null>(null);
  const savedReview = useRef('');

  useEffect(() => {
    const retest = bridge.retest;
    if (!retest) return undefined;
    let alive = true;
    const unsubscribe = retest.onCaptured(({ issueKey, bundle }) =>
      setIncoming({ issueKey, captured: true, ...(bundle ? { bundle } : {}) }));
    void retest.load().then((pending) => {
      if (alive) setIncoming((current) => (current === undefined ? pending : current));
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [bridge.retest]);

  const openIssue = useCallback((detail: RetestIssueDetail, from?: IncomingRetest | null) => {
    resetFormState();
    setSelectedIssue(detail);
    setStage(canRecord && !from?.captured && !from?.bundle && !from?.review ? 'test' : 'result');
    if (from?.bundle) {
      savedEvidence.current = from.bundle; // zaten saklı
      setEvidence(from.bundle);
      setRequestIds(from.bundle.capturedNetworkRequestIds ?? []);
    }
    if (from?.review) {
      const { review } = from;
      setRetestId(review.retestId);
      setTestedAt(review.testedAt);
      setOutcome(review.outcome);
      setNote(review.note);
      setIncludeSteps(review.steps);
      setErrorsChoice(review.errors);
      setRequestIds(review.requestIds);
      setConfirmedFiles(new Set(review.uploaded));
      setAttachmentStates(Object.fromEntries(review.uploaded.map((name) => [name, 'confirmed'])));
      setCommentAttempted(review.commentAttempted);
    }
  }, [canRecord, resetFormState]);

  // Biten kayıt, saklanan yarım test ya da panel yeniden açılınca süren kayıt: hata Jira'dan tazelenip açılır
  const incomingKey = incoming?.issueKey ?? (selectedIssue ? undefined : recordingKey);
  useEffect(() => {
    if (!incomingKey) return undefined;
    const apply = (detail: RetestIssueDetail) => {
      openIssue(detail, incoming?.issueKey === incomingKey ? incoming : null);
      setIncoming(null);
    };
    if (selectedIssue?.key === incomingKey) {
      apply(selectedIssue);
      return undefined;
    }
    if (!canRead || !bridge.jira?.getRetestIssue) return undefined;
    let alive = true;
    setIncomingError('');
    void bridge.jira.getRetestIssue(conn, incomingKey).then(
      (detail) => {
        if (alive) apply(detail);
      },
      (err: unknown) => {
        if (alive) setIncomingError(err instanceof Error ? err.message : `${incomingKey} kaydı okunamadı.`);
      },
    );
    return () => {
      alive = false;
    };
  }, [bridge.jira, canRead, conn, incoming, incomingKey, incomingTick, openIssue, selectedIssue]);

  useEffect(() => {
    if (!bridge.retest || !selectedIssue || !evidence || savedResult || savedEvidence.current === evidence) return;
    savedEvidence.current = evidence;
    bridge.retest.saveEvidence(selectedIssue.key, evidence).catch(() => setSubmitError(STORE_FAILED));
  }, [bridge.retest, evidence, savedResult, selectedIssue]);

  useEffect(() => {
    if (!bridge.retest || !selectedIssue || stage !== 'result' || savedResult) return;
    const review: RetestReview = {
      issueKey: selectedIssue.key,
      retestId,
      testedAt,
      outcome,
      note,
      steps: includeSteps,
      ...(errorsChoice === undefined ? {} : { errors: errorsChoice }),
      requestIds,
      uploaded: [...confirmedFiles],
      commentAttempted,
    };
    const snapshot = JSON.stringify(review);
    if (savedReview.current === snapshot) return;
    savedReview.current = snapshot;
    bridge.retest.saveReview(review).catch(() => setSubmitError(STORE_FAILED));
  }, [bridge.retest, commentAttempted, confirmedFiles, errorsChoice, includeSteps, note, outcome, requestIds, retestId, savedResult, selectedIssue, stage, testedAt]);

  function clearStored() {
    savedReview.current = '';
    void bridge.retest?.clear().catch(() => undefined);
  }

  async function selectIssueByKey(rawKey: string, fromManual = false) {
    const parsed = RetestIssueKeyInputSchema.safeParse(rawKey);
    if (!parsed.success) {
      if (fromManual) setManualError('Geçerli bir kayıt anahtarı gir (ör. QA-412).');
      return;
    }
    const jira = bridge.jira;
    if (!jira?.getRetestIssue) return;
    if (fromManual) setManualError('');
    setOpeningIssueKey(parsed.data);
    setSubmitError('');
    try {
      const detail = await jira.getRetestIssue(conn, parsed.data);
      openIssue(detail);
      if (fromManual) setManualKey('');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : `${parsed.data} kaydı okunamadı.`;
      if (fromManual) setManualError(msg);
      else setSubmitError(msg);
    } finally {
      setOpeningIssueKey(null);
    }
  }

  function backToList(refresh = false) {
    setSelectedIssue(null);
    setIncoming(null);
    resetFormState();
    clearStored();
    if (refresh) setIssuesReloadTick((n) => n + 1);
  }

  const screenshots = useMemo(() => (evidence?.files ?? []).filter(isShot), [evidence]);
  const namedScreenshots = useMemo(
    () =>
      screenshots.map((shot, idx) => ({
        shot,
        filename: retestScreenshotFilename(retestId, idx),
      })),
    [retestId, screenshots],
  );

  const masked = useMemo(
    () => evidence && redactEvidenceBundle({ ...evidence, files: [] }, { ...redactionOptions, reportPreviouslyMasked: true }),
    [evidence, redactionOptions],
  );
  const bundle = masked?.sanitized;
  const errorCount = bundle ? bundle.networkErrors.length + bundle.consoleErrors.length : 0;
  const includeErrors = errorsChoice ?? outcome === 'not-fixed';
  /** Yoruma ve .zip'e giden günlükler; hiçbiri seçili değilse .zip oluşmaz. */
  const logs = useMemo<EvidenceBundle | null>(() => {
    if (!bundle) return null;
    const { performance: _performance, capturedNetworkRequestIds: _captured, ...rest } = bundle;
    const picked: EvidenceBundle = {
      ...rest,
      steps: includeSteps ? bundle.steps : [],
      networkErrors: includeErrors ? bundle.networkErrors : [],
      consoleErrors: includeErrors ? bundle.consoleErrors : [],
      networkRequests: (bundle.networkRequests ?? []).filter(({ id }) => requestIds.includes(id)),
    };
    const { steps, networkErrors, consoleErrors, networkRequests = [] } = picked;
    return steps.length + networkErrors.length + consoleErrors.length + networkRequests.length > 0 ? picked : null;
  }, [bundle, includeErrors, includeSteps, requestIds]);
  const logsFilename = logs ? retestLogsFilename(retestId) : undefined;
  const attachmentCount = screenshots.length + (logs ? 1 : 0);

  function updateShots(update: (files: EvidenceFile[]) => EvidenceFile[]) {
    setEvidence((current) => {
      const base = current ?? emptyEvidence();
      return { ...base, files: update(base.files) };
    });
  }

  /** Jira'ya yüklenmiş bir ek artık farklı: yeni içerik yeni kimlikle gider, eskisi yorumda görünmez. */
  function invalidateUploads() {
    if (confirmedFiles.size === 0) return;
    setRetestId(newRetestId());
    setConfirmedFiles(new Set());
    setCommentAttempted(false);
    setUnconfirmedHint(true);
  }

  function chooseOutcome(next: RetestOutcome) {
    // Elle seçilmemiş hatalar sonuçla birlikte günlüklere girer ya da çıkar
    if (errorsChoice === undefined && errorCount > 0 && (next === 'not-fixed') !== includeErrors) invalidateUploads();
    setOutcome(next);
  }

  const noteRedaction = useMemo(
    () => (note.trim() ? redactText(note, redactionOptions) : null),
    [note, redactionOptions],
  );

  const commentPreview = useMemo(() => {
    if (!outcome) return '';
    const requests = [...(logs?.networkErrors ?? []), ...(logs?.networkRequests ?? [])]
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
      .map(({ method, url, status }) => `${method} ${urlPath(url)}: ${status || 'ağ hatası'}`);
    const pageUrl = bundle?.environment.url;
    return formatRetestComment({
      retestId,
      outcome,
      ...(pageUrl ? { pagePath: urlPath(pageUrl) } : {}),
      steps: logs?.steps.map(({ label }) => label),
      requests: [...new Set(requests)],
      zipFilename: logsFilename,
      ...(envSummary ? { environment: envSummary } : {}),
      testedAt,
      ...(note ? { note } : {}),
      screenshots: namedScreenshots.map(({ filename }) => ({ filename })),
      redactionOptions,
    });
  }, [bundle, envSummary, logs, logsFilename, namedScreenshots, note, outcome, redactionOptions, retestId, testedAt]);

  const uploadLimitBytes = selectedIssue?.attachmentMeta?.uploadLimitBytes;
  const attachmentDisabled = Boolean(
    attachmentCount > 0 && selectedIssue?.attachmentMeta && !selectedIssue.attachmentMeta.enabled,
  );
  const oversizedScreenshot = useMemo(() => {
    if (!uploadLimitBytes || uploadLimitBytes <= 0) return null;
    return (
      namedScreenshots.find(({ shot }) => decodedPngBytes(shot.dataUrl) > uploadLimitBytes) ?? null
    );
  }, [namedScreenshots, uploadLimitBytes]);

  const permissionBlockedError = useMemo(() => {
    if (!selectedIssue?.permissions) return '';
    if (selectedIssue.permissions.addComments?.havePermission === false) {
      const name = selectedIssue.permissions.addComments.name || selectedIssue.permissions.addComments.key;
      return `Jira yorum ekleme yetkisi yok (${name}).`;
    }
    if (attachmentCount > 0 && selectedIssue.permissions.createAttachments?.havePermission === false) {
      const name = selectedIssue.permissions.createAttachments.name || selectedIssue.permissions.createAttachments.key;
      return `Jira ek yükleme yetkisi yok (${name}).`;
    }
    return '';
  }, [attachmentCount, selectedIssue?.permissions]);

  const needsSitePermission = permissionNeeded && Boolean(bridge.requestSitePermission);

  async function capture() {
    if (busy || !bridge.captureExecutionScreenshot || screenshots.length >= MAX_BUNDLE_SCREENSHOTS) return;
    setBusy('capture');
    setSubmitError('');
    try {
      if (needsSitePermission && !(await bridge.requestSitePermission?.({ refreshRecording: false }))) {
        setSubmitError('Ekran görüntüsü almak için site izni ver.');
        return;
      }
      const { file, issue } = await bridge.captureExecutionScreenshot();
      setPermissionNeeded(issue === 'permission-required');
      if (!file?.dataUrl?.startsWith(PNG_PREFIX)) {
        setSubmitError(screenshotIssueMessage(issue ?? 'capture-failed'));
        return;
      }
      updateShots((files) => [
        ...files,
        { ...file, id: crypto.randomUUID(), name: retestScreenshotFilename(retestId, files.length) },
      ]);
    } catch {
      setSubmitError(screenshotIssueMessage('capture-failed'));
    } finally {
      setBusy(null);
    }
  }

  function updateEditedScreenshot(updated: EvidenceFile) {
    invalidateUploads();
    updateShots((files) => files.map((shot) => (shot.id === updated.id ? updated : shot)));
  }

  function removeScreenshot(id: string) {
    invalidateUploads();
    updateShots((files) => files.filter((shot) => shot.id !== id));
  }

  async function submit(allowStatusMismatch = false) {
    const jira = bridge.jira;
    if (
      busy ||
      !selectedIssue ||
      !outcome ||
      !commentPreview ||
      !jira?.submitRetest ||
      permissionBlockedError ||
      attachmentDisabled ||
      oversizedScreenshot
    ) {
      return;
    }
    setBusy('submit');
    setSubmitError('');
    setStatusPrompt(null);
    if (allowStatusMismatch) setStatusMismatchConfirmed(true);
    const allowMismatch = allowStatusMismatch || statusMismatchConfirmed;
    try {
      const payload = RetestSubmitInputSchema.safeParse({
        retestId,
        issueKey: selectedIssue.key,
        ...(prefs.retestStatusId ? { expectedStatusId: prefs.retestStatusId } : {}),
        ...(allowMismatch ? { allowStatusMismatch: true } : {}),
        outcome,
        comment: commentPreview,
        screenshots: namedScreenshots.map(({ shot, filename }) => ({
          filename,
          data: shot.dataUrl?.slice(PNG_PREFIX.length),
        })),
        ...(logs
          ? {
              logs: {
                filename: logsFilename,
                data: bytesToBase64(createRetestZip({ issueKey: selectedIssue.key, testedAt, bundle: logs, redactionOptions })),
              },
            }
          : {}),
        ...(commentAttempted ? { commentAttempted: true } : {}),
      });
      if (!payload.success) {
        setSubmitError('Ekler veya yorum gönderim sınırını aşıyor.');
        return;
      }

      const res = await jira.submitRetest(conn, payload.data);
      if (res.status === 'status-changed') {
        setStatusPrompt({ currentStatusName: res.currentStatus?.name ?? 'Farklı durum' });
        return;
      }

      const nextConfirmed = new Set(confirmedFiles);
      for (const item of res.attachmentResults) {
        if (item.status === 'confirmed') nextConfirmed.add(item.filename);
      }
      setConfirmedFiles(nextConfirmed);
      setAttachmentStates(Object.fromEntries(res.attachmentResults.map(({ filename, status }) => [filename, status])));
      setCommentStatus(res.commentStatus);

      const allAttachmentsConfirmed = res.attachmentResults.every((item) => item.status === 'confirmed');
      if (allAttachmentsConfirmed && (res.commentStatus === 'unconfirmed' || res.commentStatus === 'confirmed')) {
        setCommentAttempted(true);
      }

      if (res.status === 'saved') {
        setSavedResult(res);
        clearStored();
        return;
      }

      setSubmitError(res.errorMessage ?? 'Yeniden test sonucu tam olarak kaydedilemedi. Yeniden dene.');
    } catch (err: unknown) {
      if (confirmedFiles.size === attachmentCount) {
        setCommentAttempted(true);
        setCommentStatus('unconfirmed');
      }
      setSubmitError(
        err instanceof RetestError || err instanceof Error
          ? err.message
          : 'Yeniden test sonucu kaydedilemedi. Yeniden dene.',
      );
    } finally {
      setBusy(null);
    }
  }

  return {
    connectionReady,
    hasPat,
    showSetup,
    openSetup,
    applySetup,
    cancelSetup: hasSavedFilter ? () => setConfiguring(false) : undefined,
    projects,
    projectsError,
    loadingProjects,
    draftProjectKey,
    setDraftProjectKey,
    draftStatusId,
    setDraftStatusId,
    statusCatalog,
    statusError,
    loadingStatuses,
    reloadStatuses: () => setStatusReloadTick((n) => n + 1),
    listError: currentList?.error ?? '',
    listTotal: currentList?.total ?? 0,
    filteredIssues,
    loadingIssues,
    reloadIssues: () => setIssuesReloadTick((n) => n + 1),
    searchQuery,
    setSearchQuery,
    manualKey,
    setManualKey,
    manualError,
    openingIssueKey,
    selectIssueByKey,
    selectedIssue,
    backToList,
    /** Saklanan yeniden test okunana kadar hiçbir ekran açılmaz: liste bir an görünüp kaybolmasın. */
    restored: incoming !== undefined,
    recordingKey,
    incomingKey,
    incomingError,
    retryIncoming: () => setIncomingTick((n) => n + 1),
    stage,
    skipRecording: () => setStage('result'),
    hasWork: evidence !== null || note.trim() !== '',
    bundle,
    errorCount,
    includeSteps,
    includeErrors,
    requestIds,
    setIncludeSteps: (value: boolean) => {
      invalidateUploads();
      setIncludeSteps(value);
    },
    setIncludeErrors: (value: boolean) => {
      invalidateUploads();
      setErrorsChoice(value);
    },
    toggleRequests: (ids: string[], checked: boolean) => {
      invalidateUploads();
      setRequestIds((current) => [...current.filter((id) => !ids.includes(id)), ...(checked ? ids : [])]);
    },
    removeStep: (id: string) => {
      invalidateUploads();
      setEvidence((current) => current && { ...current, steps: current.steps.filter((step) => step.id !== id) });
    },
    maskedCount: masked ? countMaskedValues(masked.report) : 0,
    logsFilename,
    outcome,
    chooseOutcome,
    note,
    setNote,
    noteRedactionCount: noteRedaction?.report.totalRedactions ?? 0,
    screenshots: namedScreenshots.map(({ shot, filename }) => ({ ...shot, name: filename })),
    attachmentStates,
    editingShot: screenshots.find((shot) => shot.id === editingId) ?? null,
    editingId,
    setEditingId,
    capture,
    updateEditedScreenshot,
    removeScreenshot,
    needsSitePermission,
    commentPreview,
    busy,
    submitError,
    permissionBlockedError,
    attachmentDisabled,
    oversizedScreenshot,
    uploadLimitBytes,
    commentStatus,
    hasPartialRetry:
      confirmedFiles.size > 0 ||
      commentStatus === 'unconfirmed' ||
      (commentStatus === 'missing' && submitError !== ''),
    statusPrompt,
    dismissStatusPrompt: () => setStatusPrompt(null),
    confirmStatusMismatch: () => void submit(true),
    submit: () => void submit(false),
    savedResult,
    unconfirmedHint,
  };
}
