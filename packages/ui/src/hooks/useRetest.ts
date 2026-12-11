import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collectBrowserEnvironment,
  MAX_BUNDLE_SCREENSHOTS,
  type EvidenceFile,
  type NavigatorLike,
} from '@qa-copilot/core';
import {
  formatRetestComment,
  RetestError,
  RetestIssueKeyInputSchema,
  RetestProjectKeySchema,
  RetestSubmitInputSchema,
  retestScreenshotFilename,
  type JiraProjectSummary,
  type RetestAttachmentResult,
  type RetestCommentStatus,
  type RetestIssueDetail,
  type RetestIssueSummary,
  type RetestOutcome,
  type RetestStatusCatalog,
  type RetestSubmitResult,
} from '@qa-copilot/jira-kit';
import { redactText, type RedactionOptions } from '@qa-copilot/redaction';
import { screenshotIssueMessage } from '../capture-hints.js';
import { type HostBridge, type JiraConnectionSettings, type UiPreferences } from '../host-bridge.js';

const PNG_PREFIX = 'data:image/png;base64,';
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

export interface RetestScreenshot extends EvidenceFile {
  attachmentState?: 'confirmed' | 'missing' | undefined;
}

export interface UseRetestParams {
  bridge: HostBridge;
  prefs: UiPreferences;
  redactionOptions: RedactionOptions;
  onChangePrefs: (updater: (prev: UiPreferences) => UiPreferences) => void;
  teamProjects?: { projectKey: string }[] | undefined;
  active: boolean;
}

export function useRetest({
  bridge,
  prefs,
  redactionOptions,
  onChangePrefs,
  teamProjects,
  active,
}: UseRetestParams) {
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
  const [screenshots, setScreenshots] = useState<RetestScreenshot[]>([]);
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
    setScreenshots([]);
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
      resetFormState();
      setSelectedIssue(detail);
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
    resetFormState();
    if (refresh) setIssuesReloadTick((n) => n + 1);
  }

  const namedScreenshots = useMemo(
    () =>
      screenshots.map((shot, idx) => ({
        shot,
        filename: retestScreenshotFilename(retestId, idx),
      })),
    [retestId, screenshots],
  );

  const noteRedaction = useMemo(
    () => (note.trim() ? redactText(note, redactionOptions) : null),
    [note, redactionOptions],
  );

  const commentPreview = useMemo(() => {
    if (!outcome) return '';
    return formatRetestComment({
      retestId,
      outcome,
      ...(envSummary ? { environment: envSummary } : {}),
      testedAt,
      ...(note ? { note } : {}),
      screenshots: namedScreenshots.map(({ filename }) => ({ filename })),
      redactionOptions,
    });
  }, [envSummary, namedScreenshots, note, outcome, redactionOptions, retestId, testedAt]);

  const uploadLimitBytes = selectedIssue?.attachmentMeta?.uploadLimitBytes;
  const attachmentDisabled = Boolean(
    screenshots.length > 0 && selectedIssue?.attachmentMeta && !selectedIssue.attachmentMeta.enabled,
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
    if (screenshots.length > 0 && selectedIssue.permissions.createAttachments?.havePermission === false) {
      const name = selectedIssue.permissions.createAttachments.name || selectedIssue.permissions.createAttachments.key;
      return `Jira ek yükleme yetkisi yok (${name}).`;
    }
    return '';
  }, [screenshots.length, selectedIssue?.permissions]);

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
      setScreenshots((current) => [
        ...current,
        { ...file, id: crypto.randomUUID(), name: retestScreenshotFilename(retestId, current.length) },
      ]);
    } catch {
      setSubmitError(screenshotIssueMessage('capture-failed'));
    } finally {
      setBusy(null);
    }
  }

  function updateEditedScreenshot(updated: EvidenceFile) {
    const hadConfirmed = confirmedFiles.size > 0;
    if (hadConfirmed) {
      setRetestId(newRetestId());
      setConfirmedFiles(new Set());
      setCommentAttempted(false);
      setUnconfirmedHint(true);
    }
    setScreenshots((current) =>
      current.map((shot) =>
        shot.id === updated.id ? { ...updated, attachmentState: undefined } : shot,
      ),
    );
  }

  function removeScreenshot(id: string) {
    const idx = screenshots.findIndex((shot) => shot.id === id);
    if (idx < 0) return;
    const filename = retestScreenshotFilename(retestId, idx);
    if (confirmedFiles.has(filename) || confirmedFiles.size > 0) {
      setRetestId(newRetestId());
      setConfirmedFiles(new Set());
      setCommentAttempted(false);
      setUnconfirmedHint(true);
    }
    setScreenshots((current) => current.filter((shot) => shot.id !== id));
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
        ...(commentAttempted ? { commentAttempted: true } : {}),
      });
      if (!payload.success) {
        setSubmitError('Ekran görüntüleri veya yorum gönderim sınırını aşıyor.');
        return;
      }

      const res = await jira.submitRetest(conn, payload.data);
      if (res.status === 'status-changed') {
        setStatusPrompt({ currentStatusName: res.currentStatus?.name ?? 'Farklı durum' });
        return;
      }

      const nextConfirmed = new Set(confirmedFiles);
      const stateByName = new Map<string, RetestAttachmentResult['status']>();
      for (const item of res.attachmentResults) {
        stateByName.set(item.filename, item.status);
        if (item.status === 'confirmed') nextConfirmed.add(item.filename);
      }
      setConfirmedFiles(nextConfirmed);
      setScreenshots((current) =>
        current.map((shot, idx) => {
          const name = retestScreenshotFilename(retestId, idx);
          return { ...shot, name, attachmentState: stateByName.get(name) };
        }),
      );
      setCommentStatus(res.commentStatus);

      const allAttachmentsConfirmed = res.attachmentResults.every((item) => item.status === 'confirmed');
      if (allAttachmentsConfirmed && (res.commentStatus === 'unconfirmed' || res.commentStatus === 'confirmed')) {
        setCommentAttempted(true);
      }

      if (res.status === 'saved') {
        setSavedResult(res);
        return;
      }

      setSubmitError(res.errorMessage ?? 'Yeniden test sonucu tam olarak kaydedilemedi. Yeniden dene.');
    } catch (err: unknown) {
      if (confirmedFiles.size === namedScreenshots.length) {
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
    outcome,
    setOutcome,
    note,
    setNote,
    noteRedactionCount: noteRedaction?.report.totalRedactions ?? 0,
    screenshots: namedScreenshots.map(({ shot, filename }) => ({ ...shot, name: filename })),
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
