import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  RefreshCw,
  Send,
} from 'lucide-react';
import type {
  EvidenceBundle,
  JiraFieldValue,
  JiraProjectProfile,
} from '@qa-copilot/core';
import type { RedactionOptions, RedactionReport } from '@qa-copilot/redaction';
import {
  foldProjectSearchText,
  JIRA_SUMMARY_MAX,
  JiraSubmissionResultSchema,
  jiraTeamProvider,
  normalizeSummary,
  tryJiraConnectionKey,
  projectMatchesFoldedQuery,
  buildJiraSubmissionPayload,
  bytesToBase64,
  createEvidenceZip,
  describeJiraFieldErrors,
  pickDefaultIssueType,
  stripImageMetadataFromDataUrl,
  formatJiraCloudMarkdown,
  formatJiraWikiMarkup,
  resolveJiraFields,
  validateResolvedFields,
  type FindingReport,
  type JiraAttachmentInput,
  type JiraCreateMetaSnapshot,
  type JiraFieldSearchOption,
  type JiraIssueLinkInput,
  type JiraIssueTypeSummary,
  type JiraProjectSummary,
  type JiraSubmissionResult,
  type JiraUserIdentity,
  type ResolvedJiraField,
} from '@qa-copilot/jira-kit';
import type { HostBridge, UiPreferences } from '../host-bridge.js';
import { DynamicFieldInput } from './DynamicFieldInput.js';
import { StateView } from './StateView.js';
import { FieldMeta } from './FieldMeta.js';
import { createJiraTransferStore, jiraTransferKey, type JiraFormDetails, type JiraTransfer, type JiraTransferStore } from './jira-transfers.js';
import {
  buildJiraFieldPrefScope,
  loadJiraFieldPrefs,
  saveJiraFieldPrefs,
} from './jira-field-prefs.js';

export interface JiraExportViewProps {
  bridge: HostBridge;
  prefs: UiPreferences;
  /** Güvenlik garantisi: Yalnızca maskelenmiş paket props olarak geçilir */
  sanitizedBundle: EvidenceBundle;
  redactionReport: RedactionReport;
  redactionOptions?: RedactionOptions | undefined;
  draft: FindingReport;
  /** Ekip yapılandırmasındaki proje profilleri (isteğe bağlı). Proje listesi her zaman Jira'dan gelir. */
  projects?: JiraProjectProfile[] | undefined;
  /** Son seçilen proje ve kayıt tipini hatırlamak için (gizli değildir). */
  onRememberJiraTarget?: (projectKey: string, issueType: string) => void;
  onBack: () => void;
  onOpenSettings: () => void;
  onStartNew?: (() => void) | undefined;
  onNotify: (msg: string) => void;
  /**
   * Kayıt başlığı (Jira özeti). Adım 3'teki başlıkla AYNI değerdir: AppShell'in durumu buraya bağlanır.
   * Verilmezse alan gösterilmez (eski çağıranlar için).
   */
  titleInput?: string | undefined;
  titleEdited?: boolean | undefined;
  titleFromAi?: boolean | undefined;
  titleMaskedCount?: number | undefined;
  onTitleChange?: ((value: string) => void) | undefined;
  onTitleReset?: (() => void) | undefined;
  jiraUser?: JiraUserIdentity | null | undefined;
  createdSubmission?: JiraSubmissionResult | null | undefined;
  transferStore?: JiraTransferStore | undefined;
  onSubmissionRecorded?: ((bundleId: string, res: JiraSubmissionResult) => void) | undefined;
}

function isMissingRequiredError(message: string): boolean {
  return /(?:^required[.!]?$|(?:is|are) required[.!]?$|must be specified[.!]?$|zorunlu(?:dur)?[.!]?$|doldurulmalıdır[.!]?$|boş bırakılamaz[.!]?$)/i.test(message.trim());
}

function unconfirmedResult(): JiraSubmissionResult {
  return { status: 'unknown', attachmentResults: [], linkResults: [] };
}

const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,99}$/;
const EMPTY_FIELDS: Record<string, JiraFieldValue> = {};
const EMPTY_LINKS: Record<string, string> = {};
const EMPTY_PROJECTS: ReadonlySet<string> = new Set();

/**
 * Opsiyonel Jira Aktarım Görünümü (Zero-Confusion, 420px & 1280px uyumlu).
 * - Proje ve kayıt tipi kullanıcının Jira'sından gelir; örnek/sabit proje gösterilmez.
 * - Gönderimi yalnızca Jira'nın zorunlu tuttuğu alanlar durdurur; ekip profili alanları yalnızca öne çıkar.
 * - PAT bağlı değilse bile Jira Wiki Markup kopyalama tam çalışır.
 * - PAT bağlıysa 3 fazlı aktarım (Issue -> Ekler -> Linkler) ve kısmi hata kurtarma sunar.
 */
export function JiraExportView({
  bridge,
  prefs,
  sanitizedBundle,
  redactionReport,
  redactionOptions,
  draft,
  projects,
  onRememberJiraTarget,
  onBack,
  onOpenSettings,
  onStartNew,
  onNotify,
  titleInput,
  titleEdited = false,
  titleFromAi = false,
  titleMaskedCount = 0,
  onTitleChange,
  onTitleReset,
  jiraUser,
  createdSubmission,
  transferStore,
  onSubmissionRecorded,
}: JiraExportViewProps) {
  // Her çizimde yeni dizi kurulursa aşağıdaki useMemo'lar her seferinde yeniden hesaplanır
  const teamProfiles = useMemo(() => projects ?? [], [projects]);
  const [transfers] = useState(() => transferStore ?? createJiraTransferStore());
  const conn = useMemo(
    () => ({
      target: prefs.jiraTarget,
      baseUrl: prefs.jiraBaseUrl,
      ...(prefs.jiraGatewayUrl ? { gatewayUrl: prefs.jiraGatewayUrl } : {}),
      ...(prefs.jiraEmail ? { email: prefs.jiraEmail } : {}),
    }),
    [prefs.jiraTarget, prefs.jiraBaseUrl, prefs.jiraGatewayUrl, prefs.jiraEmail],
  );
  const connectionKey = tryJiraConnectionKey(conn);
  const transferKey = jiraTransferKey(sanitizedBundle.id, connectionKey);
  const transfer = useSyncExternalStore(transfers.subscribe, () => transfers.get(transferKey), () => undefined);
  const form = useSyncExternalStore(transfers.subscribe, () => transfers.getForm(transferKey), () => undefined);
  const projectInput = form?.projectInput ?? (prefs.jiraProjectKey || teamProfiles[0]?.projectKey || '');
  const verifiedProjectKeys = form?.verifiedProjects ?? EMPTY_PROJECTS;

  function setProjectInput(projectInput: string) {
    transfers.updateForm(transferKey, { projectInput, details: undefined });
  }

  const [jiraProjects, setJiraProjects] = useState<JiraProjectSummary[] | null>(null);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsNotice, setProjectsNotice] = useState<string | null>(null);
  const [verifyingKey, setVerifyingKey] = useState(false);
  const [verifyKeyError, setVerifyKeyError] = useState<string | null>(null);
  const preloadedIssueTypesRef = useRef<{ key: string; types: JiraIssueTypeSummary[] } | null>(null);

  const trimmedInput = projectInput.trim();
  const normalizedUpper = trimmedInput.toUpperCase();
  const normalizedQuery = foldProjectSearchText(trimmedInput);

  // Proje anahtarı veya benzersiz tam ad eşleşir.
  const exactKeyProject = jiraProjects?.find((p) => p.key.toUpperCase() === normalizedUpper);
  const exactNameMatches =
    !exactKeyProject && normalizedQuery && jiraProjects
      ? jiraProjects.filter((p) => foldProjectSearchText(p.name) === normalizedQuery)
      : [];
  const knownProject = exactKeyProject ?? (exactNameMatches.length === 1 ? exactNameMatches[0] : undefined);
  const matchedByNameOnly = Boolean(!exactKeyProject && knownProject);
  const projectKey = knownProject ? knownProject.key.toUpperCase() : normalizedUpper;
  const projectKeyValid = PROJECT_KEY_RE.test(projectKey);

  const projectSuggestions = useMemo(() => {
    if (!jiraProjects || jiraProjects.length === 0 || knownProject || !normalizedQuery) return [];
    return jiraProjects.filter((p) => projectMatchesFoldedQuery(p, normalizedQuery)).slice(0, 20);
  }, [jiraProjects, knownProject, normalizedQuery]);

  // Erişilebilir öneri kutusu (combobox): ok tuşlarıyla gezilir, Enter seçer, Esc ve odak kaybı kapatır
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const listboxOpen = suggestionsOpen && projectSuggestions.length > 0;
  const projectInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setActiveSuggestion(-1);
  }, [normalizedQuery]);
  function chooseProject(key: string) {
    setProjectInput(key);
    setSuggestionsOpen(false);
    setActiveSuggestion(-1);
    projectInputRef.current?.focus();
  }
  function onProjectKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (projectSuggestions.length === 0) return;
      e.preventDefault();
      setSuggestionsOpen(true);
      const last = projectSuggestions.length - 1;
      setActiveSuggestion((i) =>
        e.key === 'ArrowDown' ? (i >= last ? 0 : i + 1) : i <= 0 ? last : i - 1,
      );
    } else if (e.key === 'Enter' && listboxOpen && activeSuggestion >= 0) {
      const pick = projectSuggestions[activeSuggestion];
      if (pick) {
        e.preventDefault();
        chooseProject(pick.key);
      }
    } else if (e.key === 'Escape' && listboxOpen) {
      e.preventDefault();
      setSuggestionsOpen(false);
    }
  }

  // Ekip profili yalnızca seçilen proje için varsa kullanılır (yoksa yalnızca Jira'nın şeması)
  const teamProfile = useMemo(
    () => teamProfiles.find((p) => p.projectKey.toUpperCase() === projectKey),
    [teamProfiles, projectKey],
  );
  const rules = teamProfile?.findingTypeRules ?? [];

  const ruleScope = JSON.stringify([projectKey, draft.findingCategory]);
  const savedRule = form?.rule?.scope === ruleScope ? rules.find((r) => r.id === form.rule?.id) : undefined;
  const defaultRuleId = rules.find((r) => r.findingCategory === draft.findingCategory)?.id
    ?? teamProfile?.defaultFindingRuleId ?? rules[0]?.id ?? '';
  const selectedRule = savedRule ?? rules.find((r) => r.id === defaultRuleId);
  const selectedRuleId = selectedRule?.id ?? '';

  const [issueTypes, setIssueTypes] = useState<JiraIssueTypeSummary[] | null>(null);
  const [suggestedIssueType, setSuggestedIssueType] = useState<string>(prefs.jiraIssueType);
  const savedIssueType = form?.issueType?.scope === ruleScope ? form.issueType.name : undefined;
  const issueTypeName = savedIssueType !== undefined && (!issueTypes?.some((type) => !type.subtask)
    || issueTypes.some((type) => !type.subtask && type.name === savedIssueType))
    ? savedIssueType : suggestedIssueType;

  function setIssueTypeName(name: string) {
    transfers.updateForm(transferKey, { issueType: { scope: ruleScope, name }, details: undefined });
  }
  const [issueTypesNotice, setIssueTypesNotice] = useState<string | null>(null);

  // Liste yüklendiyse listedeki ya da kullanıcı tarafından Jira'da doğrulanan anahtar hazırdır
  const projectReady =
    projectKeyValid &&
    (jiraProjects === null ||
      jiraProjects.length === 0 ||
      Boolean(knownProject) ||
      verifiedProjectKeys.has(projectKey));

  const [hasPat, setHasPat] = useState(false);
  const [meta, setMeta] = useState<{ scope: string; value: JiraCreateMetaSnapshot }>();
  const metaRun = useRef(0);
  // Ekran açıkken hata satır içinde okunur; testçi başka ekrandaysa tek haber bildirimdir
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [metaNotice, setMetaNotice] = useState<string | null>(null);

  const [validationMap, setValidationMap] = useState<Record<string, string>>({});
  const showOptional = form?.showOptional ?? false;
  const [optionalQuery, setOptionalQuery] = useState('');
  const [showWikiPreview, setShowWikiPreview] = useState(false);
  const [pinnedFieldIds, setPinnedFieldIds] = useState<string[]>([]);
  const [learnedRequiredIds, setLearnedRequiredIds] = useState<string[]>([]);

  const attachScreenshot = form?.attachScreenshot ?? true;
  const attachZip = form?.attachZip ?? true;

  const [submitError, setSubmitError] = useState<string | null>(null);
  const [copiedJira, setCopiedJira] = useState(false);
  const submitting = transfer?.submitting ?? false;
  const result = transfer?.result ?? createdSubmission ?? null;
  const jiraDraft = useMemo(() => ({ ...draft, title: normalizeSummary(draft.title) }), [draft]);

  useEffect(() => {
    let active = true;
    setHasPat(false);
    if (connectionKey) {
      bridge.jira?.hasSessionPat(conn).then((found) => {
        if (active) setHasPat(found);
      }).catch(() => undefined);
    }
    return () => { active = false; };
  }, [bridge.jira, conn, connectionKey]);

  const missingCloudEmail = prefs.jiraTarget === 'cloud' && !prefs.jiraEmail.trim();

  // 1) Bağlıysa projeleri Jira'dan bir kez yükle
  useEffect(() => {
    if (!hasPat || !conn.baseUrl || !bridge.jira?.listProjects || missingCloudEmail) return;
    let alive = true;
    setProjectsNotice(null);
    setProjectsLoading(true);
    bridge.jira
      .listProjects(conn)
      .then((list) => {
        if (!alive) return;
        setJiraProjects(list);
        if (list.length === 0) setProjectsNotice('Bu hesabın erişebildiği proje bulunamadı; proje anahtarını elle yazabilirsin.');
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setJiraProjects(null);
        const detail = err instanceof Error ? err.message.trim() : '';
        // Jira istemcisi "ne oldu + ne yapmalı" cümlesi verir; ikinci kez sarmalanmaz.
        setProjectsNotice(
          /^Jira .+\.$/.test(detail)
            ? `${detail} Proje anahtarını elle yazabilirsin.`
            : `Proje listesi alınamadı (${detail || 'bilinmeyen hata'}); proje anahtarını elle yazabilirsin.`,
        );
      })
      .finally(() => {
        if (alive) setProjectsLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPat, conn, missingCloudEmail]);

  useEffect(() => {
    setVerifyKeyError(null);
  }, [projectKey, conn]);

  const projectKeyRef = useRef(projectKey);
  projectKeyRef.current = projectKey;

  async function handleVerifyProjectKey() {
    if (!bridge.jira?.listIssueTypes || !projectKeyValid || verifyingKey) return;
    const key = projectKey;
    setVerifyingKey(true);
    setVerifyKeyError(null);
    try {
      const types = await bridge.jira.listIssueTypes(conn, key);
      preloadedIssueTypesRef.current = { key, types };
      const verifiedProjects = new Set(transfers.getForm(transferKey)?.verifiedProjects).add(key);
      transfers.updateForm(transferKey, { verifiedProjects });
    } catch (err: unknown) {
      // Kullanıcı bu arada başka anahtar yazdıysa eski anahtarın hatası yeni girdinin altında görünmez
      if (projectKeyRef.current !== key) return;
      setVerifyKeyError(err instanceof Error ? err.message : `"${key}" projesi doğrulanamadı.`);
    } finally {
      setVerifyingKey(false);
    }
  }

  // 2) Proje seçilince kayıt tiplerini yükle ve varsayılanı seç (kural > son kullanılan > Bug/Hata)
  useEffect(() => {
    setIssueTypes(null);
    setIssueTypesNotice(null);
    setMeta(undefined);
    if (!hasPat || !projectReady || !bridge.jira?.listIssueTypes || missingCloudEmail) return;
    const preloaded = preloadedIssueTypesRef.current;
    if (preloaded && preloaded.key === projectKey) {
      preloadedIssueTypesRef.current = null;
      setIssueTypes(preloaded.types);
      const pick = pickDefaultIssueType(
        preloaded.types,
        selectedRule?.issueTypeOverride ?? (issueTypeName || teamProfile?.defaultIssueType),
      );
      if (pick) setSuggestedIssueType(pick.name);
      else setIssueTypesNotice('Bu projede oluşturulabilecek kayıt tipi yok.');
      return;
    }
    let alive = true;
    bridge.jira
      .listIssueTypes(conn, projectKey)
      .then((types) => {
        if (!alive) return;
        setIssueTypes(types);
        const pick = pickDefaultIssueType(types, selectedRule?.issueTypeOverride ?? (issueTypeName || teamProfile?.defaultIssueType));
        if (pick) setSuggestedIssueType(pick.name);
        else setIssueTypesNotice('Bu projede oluşturulabilecek kayıt tipi yok.');
      })
      .catch((err: unknown) => {
        if (alive) setIssueTypesNotice(err instanceof Error ? err.message : 'Kayıt tipleri alınamadı.');
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPat, projectReady, projectKey, conn, missingCloudEmail]);

  // Kural kendi kayıt tipini istiyorsa ve projede varsa ona geç
  useEffect(() => {
    const wanted = selectedRule?.issueTypeOverride;
    if (!wanted || !issueTypes) return;
    const hit = pickDefaultIssueType(issueTypes, wanted);
    if (hit && hit.name.toLowerCase() === wanted.toLowerCase()) setSuggestedIssueType(hit.name);
  }, [selectedRule?.issueTypeOverride, issueTypes]);

  /** Alan boşken gönderilecek kayıt türü: yer tutucu bunu söyler, örnek değer gibi durmaz. */
  const fallbackIssueType = selectedRule?.issueTypeOverride || teamProfile?.defaultIssueType || 'Bug';
  const effectiveIssueType = issueTypeName.trim() || fallbackIssueType;

  const typeId = issueTypes?.find((type) => type.name === effectiveIssueType)?.id;
  const metaScope = JSON.stringify([connectionKey, projectKey, effectiveIssueType]);
  const detailsScope = JSON.stringify([metaScope, draft.findingCategory, selectedRuleId]);
  const details = form?.details?.scope === detailsScope ? form.details : undefined;
  const fieldValues = details?.fieldValues ?? EMPTY_FIELDS;
  const linkValues = details?.linkValues ?? EMPTY_LINKS;
  const touchedFields = useMemo(() => new Set(Object.keys(fieldValues)), [fieldValues]);

  function updateDetails(patch: Partial<Omit<JiraFormDetails, 'scope'>>) {
    transfers.updateForm(transferKey, { details: { scope: detailsScope, fieldValues, linkValues, ...patch } });
  }

  const createMeta = meta?.scope === metaScope ? meta.value : undefined;
  const canReadMeta = Boolean(hasPat && connectionKey && projectReady && !missingCloudEmail &&
    bridge.jira && (issueTypes !== null || !bridge.jira.listIssueTypes));

  async function refreshCreateMeta() {
    if (!bridge.jira || !canReadMeta) return;
    const run = ++metaRun.current;
    setLoadingMeta(true);
    setMetaNotice(null);
    try {
      const snapshot = await bridge.jira.fetchCreateMeta(conn, projectKey, effectiveIssueType);
      if (metaRun.current === run) setMeta({ scope: metaScope, value: snapshot });
    } catch {
      if (metaRun.current !== run) return;
      setMeta(undefined);
      setMetaNotice('Jira alanları alınamadı. Alanları yenile.');
    } finally {
      if (metaRun.current === run) setLoadingMeta(false);
    }
  }

  useEffect(() => {
    if (canReadMeta) void refreshCreateMeta();
    else setLoadingMeta(false);
    return () => { metaRun.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canReadMeta, metaScope]);

  const fieldPrefScope = connectionKey && projectReady
    ? buildJiraFieldPrefScope(connectionKey, projectKey, typeId ?? effectiveIssueType)
    : '';

  useEffect(() => {
    setValidationMap({});
  }, [detailsScope]);

  useEffect(() => {
    if (!fieldPrefScope) {
      setPinnedFieldIds([]);
      setLearnedRequiredIds([]);
      return;
    }
    const saved = loadJiraFieldPrefs(fieldPrefScope);
    setPinnedFieldIds(saved.pinnedIds);
    setLearnedRequiredIds(saved.learnedRequiredIds);
  }, [fieldPrefScope]);

  const pinnedSet = useMemo(() => new Set(pinnedFieldIds), [pinnedFieldIds]);
  const learnedRequiredSet = useMemo(() => new Set(learnedRequiredIds), [learnedRequiredIds]);

  function togglePinField(fieldId: string) {
    setPinnedFieldIds((prev) => {
      const next = prev.includes(fieldId) ? prev.filter((id) => id !== fieldId) : [...prev, fieldId];
      if (fieldPrefScope) saveJiraFieldPrefs(fieldPrefScope, { pinnedIds: next, learnedRequiredIds });
      return next;
    });
  }

  function unlearnRequiredField(fieldId: string) {
    setLearnedRequiredIds((prev) => {
      const next = prev.filter((id) => id !== fieldId);
      if (fieldPrefScope) saveJiraFieldPrefs(fieldPrefScope, { pinnedIds: pinnedFieldIds, learnedRequiredIds: next });
      return next;
    });
  }

  const handleSearchFieldOptions = useMemo(() => {
    const jira = bridge.jira;
    if (!jira || !hasPat || !conn.baseUrl) return undefined;
    const hasSearch =
      jira.searchUsers ||
      jira.searchEpics ||
      jira.searchIssues ||
      jira.searchTeams ||
      jira.queryFieldAutoComplete;
    if (!hasSearch) return undefined;

    return async (
      field: ResolvedJiraField,
      query: string,
      opts?: { includeAllProjects?: boolean },
    ): Promise<JiraFieldSearchOption[]> => {
      if ((field.type === 'user' || field.type === 'multi-user') && jira.searchUsers) {
        return jira.searchUsers(conn, {
          query,
          ...(projectReady ? { projectKey } : {}),
          mode: field.id === 'assignee' ? 'assignable' : 'all',
        });
      }
      if ((field.type === 'epic-link' || (field.id === 'parent' && conn.target === 'cloud')) && jira.searchEpics) {
        const parentLevel = createMeta?.hierarchyLevel ?? issueTypes?.find((type) => type.id === typeId)?.hierarchyLevel;
        const childIssueTypeId = createMeta?.issueTypeId ?? typeId;
        if (field.id === 'parent' && parentLevel === undefined && !childIssueTypeId) return [];
        return jira.searchEpics(conn, {
          query,
          ...(projectReady ? { projectKey } : {}),
          includeAllProjects: opts?.includeAllProjects ?? false,
          ...(field.id === 'parent' && parentLevel !== undefined ? { parentLevel: parentLevel + 1 } : {}),
          ...(field.id === 'parent' && childIssueTypeId ? { childIssueTypeId } : {}),
        });
      }
      if (field.type === 'issue-picker' || field.type === 'multi-issue-picker') {
        if (field.autoCompleteUrl && jira.queryFieldAutoComplete) {
          return jira.queryFieldAutoComplete(conn, field.autoCompleteUrl, query);
        }
        if (jira.searchIssues) {
          return jira.searchIssues(conn, {
            query,
            ...(projectReady ? { projectKey } : {}),
          });
        }
      }
      if (field.type === 'team' && jira.searchTeams) {
        return jira.searchTeams(conn, { query, provider: jiraTeamProvider(field) });
      }
      if (field.autoCompleteUrl && jira.queryFieldAutoComplete) {
        return jira.queryFieldAutoComplete(conn, field.autoCompleteUrl, query);
      }
      return [];
    };
  }, [bridge.jira, conn, createMeta, hasPat, issueTypes, projectKey, projectReady, typeId]);

  const resolved = useMemo(
    () =>
      resolveJiraFields({
        draft,
        bundle: sanitizedBundle,
        projectProfile: teamProfile,
        findingRule: selectedRule,
        createMeta,
        currentValues: fieldValues,
        touchedFieldIds: touchedFields,
        promotedRequiredFieldIds: learnedRequiredSet,
        pinnedFieldIds: pinnedSet,
      }),
    [draft, sanitizedBundle, teamProfile, selectedRule, createMeta, fieldValues, touchedFields, learnedRequiredSet, pinnedSet],
  );

  const screenshotFiles = useMemo(
    () => sanitizedBundle.files.filter((f) => f.kind === 'screenshot' && Boolean(f.dataUrl)),
    [sanitizedBundle.files],
  );

  function handleFieldChange(fieldId: string, nextVal: JiraFieldValue) {
    updateDetails({ fieldValues: { ...fieldValues, [fieldId]: nextVal } });
    setValidationMap((prev) => {
      if (!prev[fieldId]) return prev;
      const next = { ...prev };
      delete next[fieldId];
      return next;
    });
  }

  async function handleCopyJiraMarkup() {
    setSubmitError(null);
    const txt =
      prefs.jiraTarget === 'cloud' ? formatJiraCloudMarkdown(jiraDraft) : formatJiraWikiMarkup(jiraDraft);
    const ok = await bridge.copyText(txt);
    if (ok) {
      setCopiedJira(true);
      window.setTimeout(() => setCopiedJira(false), 2000);
      onNotify(prefs.jiraTarget === 'cloud' ? 'Jira Cloud Markdown kopyalandı' : 'Jira Wiki Markup kopyalandı');
    } else {
      const msg = 'Panoya kopyalanamadı; aşağıdaki önizlemeden metni elle kopyalayabilirsin.';
      setSubmitError(msg);
      setShowWikiPreview(true);
    }
  }

  async function handleSubmitToJira() {
    if (!bridge.jira || !connectionKey) return;
    const existing = transfers.get(transferKey);
    if (existing?.submitting || (existing?.result && existing.result.status !== 'failed') || createdSubmission?.issueKey) return;
    if (missingCloudEmail) {
      const msg = 'Jira Cloud bağlantısı için Ayarlar bölümünden e-posta adresi girilmelidir.';
      setSubmitError(msg);
      return;
    }
    if (!projectReady) {
      const msg = 'Önce kaydın açılacağı Jira projesini seç.';
      setSubmitError(msg);
      document.getElementById('jira-project-input')?.focus();
      return;
    }

    if (bridge.jira.listIssueTypes && !createMeta) {
      const message = 'Jira alanlarını yenile ve tekrar dene.';
      setSubmitError(message);
      return;
    }
    const errors = validateResolvedFields(resolved, linkValues);
    if (errors.length > 0) {
      const map: Record<string, string> = {};
      for (const e of errors) map[e.fieldId] = e.message;
      setValidationMap(map);
      // İlk eksik alana odaklan (WCAG + UX)
      const firstId = errors[0]!.fieldId.startsWith('link:')
        ? `jira-link-${errors[0]!.fieldId.slice(5)}`
        : `jira-field-${errors[0]!.fieldId}`;
      document.getElementById(firstId)?.focus();
      onNotify(`Jira ${errors.length} alanın doldurulmasını istiyor`);
      return;
    }

    const attachments: JiraAttachmentInput[] = [];
    if (attachScreenshot && screenshotFiles.length > 0) {
      const usedNames = new Set<string>();
      for (const shot of screenshotFiles) {
        if (!shot.dataUrl) continue;
        // Son kapı: Jira'ya giden her görselde metadata (EXIF/GPS) kalmaz
        const cleanDataUrl = stripImageMetadataFromDataUrl(shot.dataUrl);
        const comma = cleanDataUrl.indexOf(',');
        const base64Content = comma >= 0 ? cleanDataUrl.slice(comma + 1) : cleanDataUrl;
        let filename = shot.name;
        if (usedNames.has(filename)) {
          const dot = filename.lastIndexOf('.');
          const stem = dot > 0 ? filename.slice(0, dot) : filename;
          const ext = dot > 0 ? filename.slice(dot) : '';
          let n = 2;
          while (usedNames.has(`${stem}-${n}${ext}`)) n++;
          filename = `${stem}-${n}${ext}`;
        }
        usedNames.add(filename);
        attachments.push({
          id: shot.id,
          filename,
          mimeType: shot.mimeType,
          base64Content,
          sizeBytes: shot.sizeBytes,
        });
      }
    }
    if (attachZip) {
      const zipBytes = createEvidenceZip(sanitizedBundle, draft, redactionReport, {
        includeJiraArtifacts: true,
        ...(redactionOptions ? { redactionOptions } : {}),
      });
      attachments.push({
        id: 'evidence-zip',
        filename: `qa-evidence-${projectKey.toLowerCase()}.zip`,
        mimeType: 'application/zip',
        base64Content: bytesToBase64(zipBytes),
        sizeBytes: zipBytes.byteLength,
      });
    }

    const issueLinks: JiraIssueLinkInput[] = resolved.suggestedLinks
      .map((l) => ({
        targetIssueKey: (linkValues[l.label] ?? '').trim().toUpperCase(),
        linkTypeName: l.linkTypeName,
        direction: l.direction,
      }))
      .filter((l) => l.targetIssueKey.length > 0);

    const payload = buildJiraSubmissionPayload({
      target: prefs.jiraTarget,
      projectKey,
      draft: jiraDraft,
      resolved: { ...resolved, issueTypeName: effectiveIssueType },
      findingRuleId: selectedRule?.id,
      // Aynı bulgunun tekrar gönderilmesi (çift tıklama, kopan bağlantı) yeni issue açmasın
      idempotencyKey: sanitizedBundle.id,
      attachments,
      issueLinks,
      redactionOptions,
    });

    const active: JiraTransfer = {
      projectKey, issueType: effectiveIssueType, attachments, links: issueLinks, submitting: true, result: null,
    };
    transfers.set(transferKey, active);
    setSubmitError(null);
    try {
      const res = JiraSubmissionResultSchema.parse(await bridge.jira.submitIssue(conn, payload));
      transfers.set(transferKey, {
        ...active, submitting: false, result: res,
        attachments: res.status === 'partial' ? active.attachments : [],
        links: res.status === 'partial' ? active.links : [],
      });
      if (res.issueKey) onSubmissionRecorded?.(sanitizedBundle.id, res);
      if (res.status !== 'failed') onRememberJiraTarget?.(projectKey, effectiveIssueType);
      if (res.status === 'failed' && res.fieldErrors) {
        setValidationMap(res.fieldErrors);
        const createMetaReqIds = new Set(
          (createMeta?.fields ?? []).filter((f) => f.required).map((f) => f.id),
        );
        const knownFieldIds = new Set(resolved.allFields.map((f) => f.id));
        const nextPinned = new Set(pinnedFieldIds);
        const nextLearned = new Set(learnedRequiredIds);
        let learnedChanged = false;
        let pinnedChanged = false;
        for (const [errId, errMsg] of Object.entries(res.fieldErrors)) {
          if (!knownFieldIds.has(errId)) continue;
          if (!nextPinned.has(errId)) {
            nextPinned.add(errId);
            pinnedChanged = true;
          }
          if (
            !createMetaReqIds.has(errId) &&
            !Object.hasOwn(payload.issueBody.fields, errId) && isMissingRequiredError(errMsg) &&
            !nextLearned.has(errId)
          ) {
            nextLearned.add(errId);
            learnedChanged = true;
          }
        }
        const pinnedArr = pinnedChanged ? [...nextPinned] : pinnedFieldIds;
        const learnedArr = learnedChanged ? [...nextLearned] : learnedRequiredIds;
        if (pinnedChanged) setPinnedFieldIds(pinnedArr);
        if (learnedChanged) setLearnedRequiredIds(learnedArr);
        if ((pinnedChanged || learnedChanged) && fieldPrefScope) {
          saveJiraFieldPrefs(fieldPrefScope, {
            pinnedIds: pinnedArr,
            learnedRequiredIds: learnedArr,
          });
        }
        // Hatalı alan "İsteğe bağlı alanlar" içindeyse görünür olsun
        if (resolved.visibleOptionalFields.some((f) => res.fieldErrors?.[f.id])) {
          transfers.updateForm(transferKey, { showOptional: true });
        }
      }
      if (res.status === 'created') {
        onNotify(`${res.issueKey} oluşturuldu`);
      } else if (res.status === 'partial') {
        onNotify(`${res.issueKey} oluşturuldu; bazı ekler yüklenemedi`);
      } else if (res.status === 'unknown') {
        onNotify('Jira yanıtı belirsiz — mükerrer kayıt açmamak için önce Jira’yı kontrol et');
      } else {
        // Alan hatalarını formdaki adlarıyla yaz (customfield_10301 -> "Test Ortamı (customfield_10301)")
        const labels = Object.fromEntries(resolved.allFields.map((f) => [f.id, f.label]));
        const msg =
          res.fieldErrors && Object.keys(res.fieldErrors).length > 0
            ? describeJiraFieldErrors(res.fieldErrors, labels)
            : (res.errorMessage ?? 'Jira aktarımı başarısız oldu.');
        if (mountedRef.current) setSubmitError(msg);
        else onNotify(msg);
      }
    } catch {
      transfers.set(transferKey, { ...active, submitting: false, result: unconfirmedResult(), attachments: [], links: [] });
      onNotify('Gönderimi yeniden denemeden önce Jira’yı kontrol et.');
    }
  }

  async function handleRetryFailedArtifacts() {
    const previous = transfers.get(transferKey);
    if (!bridge.jira || !previous || previous.submitting || previous.result?.status !== 'partial' || !previous.result.issueKey) return;

    const { result: prevResult } = previous;
    const issueKey = previous.result.issueKey;
    const failedAttNames = new Set(prevResult.attachmentResults.filter((item) => !item.ok).map((item) => item.filename));
    const linkKey = (item: { linkTypeName: string; targetIssueKey: string }) => JSON.stringify([item.linkTypeName, item.targetIssueKey]);
    const failedLinkKeys = new Set(prevResult.linkResults.filter((item) => !item.ok).map(linkKey));
    const retryAttachments = previous.attachments.filter((item) => failedAttNames.has(item.filename));
    const retryLinks = previous.links.filter((item) => failedLinkKeys.has(linkKey(item)));
    if (!retryAttachments.length && !retryLinks.length) return;

    transfers.set(transferKey, { ...previous, submitting: true });
    let next: JiraSubmissionResult;
    try {
      const retried = JiraSubmissionResultSchema.parse(await bridge.jira.retryArtifacts(conn, issueKey, retryAttachments, retryLinks));
      if (retried.status !== 'created' && retried.status !== 'partial') {
        throw new Error('Ek ve bağlantı sonucu doğrulanamadı.');
      }
      if (retried.issueKey !== issueKey) throw new Error('Jira kayıt anahtarı doğrulanamadı.');

      const attachmentResults = Array.from(new Map(
        [...prevResult.attachmentResults, ...retried.attachmentResults].map((item) => [item.filename, item]),
      ).values());
      const linkResults = Array.from(new Map(
        [...prevResult.linkResults, ...retried.linkResults].map((item) => [linkKey(item), item]),
      ).values());
      const partial = attachmentResults.some((item) => !item.ok) || linkResults.some((item) => !item.ok);
      next = { ...prevResult, status: partial ? 'partial' : 'created', attachmentResults, linkResults, errorMessage: retried.errorMessage };
      onNotify(partial ? 'Bazı ek veya bağlantılar hâlâ başarısız' : 'Ekler ve bağlantılar tamamlandı');
    } catch {
      next = { ...prevResult, errorMessage: 'Ekler doğrulanamadı. Jira kaydını kontrol et.' };
    }
    transfers.set(transferKey, {
      ...previous, submitting: false, result: next,
      attachments: next.status === 'partial' ? previous.attachments : [],
      links: next.status === 'partial' ? previous.links : [],
    });
    onSubmissionRecorded?.(sanitizedBundle.id, next);
  }

  const filledRequiredCount = resolved.visibleRequiredFields.filter((f) => {
    if (f.hasDefaultValue) return true;
    if (f.type === 'unsupported') return false;
    const v = resolved.values[f.id];
    if (v === undefined) return false;
    if (typeof v === 'string') return v.trim().length > 0;
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === 'object') return Boolean(v.parent);
    return true;
  }).length;

  const safeIssueUrl =
    result?.issueUrl && /^https?:\/\//i.test(result.issueUrl) ? result.issueUrl : undefined;

  // Belirsiz aktarım ekranı (status: 'unknown' — mükerrer bug kaydını önleyen kalıcı uyarı)
  if (result && result.status === 'unknown') {
    return (
      <div className="qc-stack" style={{ maxWidth: 600, margin: '0 auto' }}>
        <div className="qc-card qc-card-pad qc-stack qc-gap-14" role="alert">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--status-warn)', fontWeight: 600 }}>
            <AlertTriangle size={18} aria-hidden="true" />
            <span>Jira yanıtı alınamadı — kayıt oluşmuş olabilir.</span>
          </div>
          <p className="qc-row-meta" style={{ margin: 0, fontSize: 'var(--fs-sm)' }}>
            {result.errorMessage ??
              'Bağlantı koptu veya zaman aşımına uğradı. Mükerrer kayıt açmamak için önce Jira projesini kontrol et.'}
          </p>
          <div className="qc-wrap-row">
            <button
              type="button"
              className="qc-btn qc-btn-primary"
              onClick={() => transfers.set(transferKey, null)}
            >
              Kontrol ettim, forma dön
            </button>
            <button type="button" className="qc-btn" onClick={onBack}>
              <ArrowLeft size={14} /> Bulguya dön
            </button>
            {onStartNew && (
              <button type="button" className="qc-text-link" onClick={onStartNew}>
                Yeni kayıt
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Başarılı veya kısmi aktarım ekranı
  if (result && (result.status === 'created' || result.status === 'partial')) {
    return (
      <div className="qc-stack" style={{ maxWidth: 600, margin: '0 auto' }}>
        <div className="qc-card qc-card-pad qc-stack qc-gap-14">
          <div className="qc-safe-summary">
            <CheckCircle2 size={18} aria-hidden="true" />
            <span>
              {result.status === 'created'
                ? `${result.issueKey} Jira kaydı oluşturuldu.`
                : `${result.issueKey} oluşturuldu; bazı ek veya bağlantılar tamamlanamadı.`}
            </span>
          </div>

          {result.errorMessage && (
            <div className="qc-field-error" role="alert">
              {result.errorMessage}
            </div>
          )}

          {result.warnings && result.warnings.length > 0 && (
            <div className="qc-detail-panel qc-mt-0" role="status">
              {result.warnings.map((w, idx) => (
                <div className="qc-row-meta" key={idx}>
                  {w}
                </div>
              ))}
            </div>
          )}

          {result.attachmentResults.length > 0 && (
            <div className="qc-detail-panel qc-mt-0">
              {result.attachmentResults.map((a) => (
                <div className="qc-detail-line" key={a.filename}>
                  <span className="qc-mono">{a.filename}</span>
                  <span className={`qc-pill ${a.ok ? 'is-safe' : 'is-danger'}`}>
                    {a.ok ? 'Yüklendi' : a.error ?? 'Hata'}
                  </span>
                </div>
              ))}
            </div>
          )}

          {result.linkResults.length > 0 && (
            <div className="qc-detail-panel qc-mt-0">
              {result.linkResults.map((l) => (
                <div className="qc-detail-line" key={`${l.linkTypeName}|${l.targetIssueKey}`}>
                  <span className="qc-mono">
                    {l.linkTypeName} → {l.targetIssueKey}
                  </span>
                  <span className={`qc-pill ${l.ok ? 'is-safe' : 'is-danger'}`}>
                    {l.ok ? 'Bağlandı' : l.error ?? 'Hata'}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="qc-wrap-row">
            {safeIssueUrl && (
              <a
                href={safeIssueUrl}
                target="_blank"
                rel="noreferrer"
                className="qc-btn qc-btn-primary"
                style={{ textDecoration: 'none' }}
              >
                Jira&apos;da aç <ExternalLink size={14} />
              </a>
            )}
            {result.status === 'partial' && (
              <button
                type="button"
                className="qc-btn"
                disabled={submitting}
                onClick={handleRetryFailedArtifacts}
              >
                Eksik ekleri tekrar dene
              </button>
            )}
            <button type="button" className="qc-text-link" onClick={onBack}>
              Bulguya dön
            </button>
            {onStartNew && (
              <button type="button" className="qc-text-link" onClick={onStartNew}>
                Yeni kayıt
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="qc-grid has-aside">
        <div className="qc-stack">
          <div>
            <h1 className="qc-page-title" tabIndex={-1}>Jira&apos;ya aktar</h1>
            <p className="qc-page-sub">
              {hasPat ? (
                'Projeyi seç; Jira bir alan isterse doldur ve kaydı oluştur.'
              ) : (
                <>
                  Bulguyu Jira biçiminde kopyala veya kayıt açmak için{' '}
                  <button type="button" className="qc-text-link" onClick={onOpenSettings}>
                    Ayarlar’dan bağlan
                  </button>
                  .
                </>
              )}
            </p>
          </div>

          {submitError && (
            <div className="qc-inline-alert is-danger" role="alert">
              <span>{submitError}</span>
              <button
                type="button"
                className="qc-link-btn"
                onClick={() => setSubmitError(null)}
                aria-label="Uyarıyı kapat"
              >
                Kapat
              </button>
            </div>
          )}

          {/* Kayıt başlığı: Jira'da ilk okunan şey; Adım 3'e dönmeden düzenlenir (manuel test bulgusu) */}
          {titleInput !== undefined && onTitleChange && (
            <div className="qc-card qc-card-pad">
              <div className="qc-field-head">
                <label className="qc-label" htmlFor="jira-title">
                  Kayıt başlığı
                </label>
                <FieldMeta
                  id="jira-title-meta"
                  label="Kayıt başlığı"
                  source={titleEdited ? 'edited' : titleFromAi ? 'ai' : 'auto'}
                  baselineIsAi={titleFromAi}
                  maskedCount={titleEdited ? titleMaskedCount : 0}
                  length={titleInput.length}
                  max={JIRA_SUMMARY_MAX}
                  onReset={() => onTitleReset?.()}
                />
              </div>
              <input
                id="jira-title"
                className="qc-input"
                value={titleInput}
                maxLength={JIRA_SUMMARY_MAX}
                aria-describedby="jira-title-meta"
                onChange={(e) => onTitleChange(e.target.value)}
                // Boş başlık raporda otomatik metne döner; kutu da aynısını göstersin (görünen = giden)
                onBlur={(e) => {
                  if (e.currentTarget.value.trim() === '') onTitleReset?.();
                }}
              />
            </div>
          )}

          {/* 1. Hedef: proje ve kayıt tipi kullanıcının Jira'sından gelir */}
          {hasPat && (
            <div className="qc-card qc-card-pad qc-stack qc-gap-3">
              <div className="qc-two-col">
                <div>
                  <label className="qc-label" htmlFor="jira-project-input">
                    Jira projesi
                  </label>
                  <input
                    id="jira-project-input"
                    className="qc-input qc-mono"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={jiraProjects && jiraProjects.length > 0 ? 'Proje adı veya anahtar yaz' : 'Proje anahtarı, ör. QA'}
                    aria-describedby="jira-project-hint"
                    aria-invalid={Boolean(trimmedInput) && !projectReady}
                    role="combobox"
                    aria-autocomplete="list"
                    aria-expanded={listboxOpen}
                    aria-controls="jira-project-listbox"
                    {...(listboxOpen && activeSuggestion >= 0
                      ? { 'aria-activedescendant': `jira-project-option-${activeSuggestion}` }
                      : {})}
                    ref={projectInputRef}
                    value={projectInput}
                    onChange={(e) => {
                      setProjectInput(e.target.value);
                      setSuggestionsOpen(true);
                    }}
                    onFocus={() => setSuggestionsOpen(true)}
                    onBlur={() => setSuggestionsOpen(false)}
                    onKeyDown={onProjectKeyDown}
                  />
                  {listboxOpen && (
                    <ul id="jira-project-listbox" className="qc-project-list" role="listbox" aria-label="Eşleşen Jira projeleri">
                      {projectSuggestions.map((p, idx) => (
                        <li
                          key={p.key}
                          id={`jira-project-option-${idx}`}
                          role="option"
                          aria-selected={idx === activeSuggestion}
                          className="qc-project-option"
                          // mousedown'da seçilir ve varsayılan engellenir: kutu odağı kaybetmez (blur listeyi kapatmadan önce)
                          onMouseDown={(e) => {
                            e.preventDefault();
                            chooseProject(p.key);
                          }}
                        >
                          <span className="qc-mono qc-fw-600">{p.key}</span>
                          <span className="qc-text-2">{p.name}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p id="jira-project-hint" className="qc-row-meta">
                    {projectsLoading
                      ? 'Projeler Jira’dan okunuyor…'
                      : knownProject
                        ? matchedByNameOnly
                          ? `${knownProject.key} (${knownProject.name})`
                          : knownProject.name
                        : verifyKeyError
                          ? verifyKeyError
                          : projectsNotice
                            ? projectsNotice
                            : projectSuggestions.length > 0
                              ? `${projectSuggestions.length === 20 ? 'İlk 20' : projectSuggestions.length} eşleşen proje; listeden seç.`
                              : trimmedInput && jiraProjects && jiraProjects.length > 0
                              ? `"${projectKey}" bu hesabın projeleri arasında yok.`
                              : jiraProjects && jiraProjects.length > 0
                                ? `Erişebildiğin ${jiraProjects.length} projeden birini seç.`
                                : 'Kaydın açılacağı projenin anahtarını yaz.'}
                  </p>
                  {projectKeyValid &&
                    jiraProjects &&
                    jiraProjects.length > 0 &&
                    !knownProject &&
                    projectSuggestions.length === 0 &&
                    !verifiedProjectKeys.has(projectKey) &&
                    bridge.jira?.listIssueTypes && (
                      <button
                        type="button"
                        className="qc-text-link qc-row-meta"
                        disabled={verifyingKey}
                        onClick={() => void handleVerifyProjectKey()}
                      >
                        {verifyingKey ? 'Anahtar doğrulanıyor…' : 'Jira’da anahtarı kontrol et'}
                      </button>
                    )}
                </div>

                <div>
                  <label className="qc-label" htmlFor="jira-issuetype">
                    Kayıt tipi
                  </label>
                  {issueTypes && issueTypes.some((t) => !t.subtask) ? (
                    <select
                      id="jira-issuetype"
                      className="qc-select"
                      value={effectiveIssueType}
                      onChange={(e) => setIssueTypeName(e.target.value)}
                    >
                      {issueTypes
                        .filter((t) => !t.subtask)
                        .map((t) => (
                          <option key={t.id} value={t.name}>
                            {t.name}
                          </option>
                        ))}
                    </select>
                  ) : (
                    <input
                      id="jira-issuetype"
                      className="qc-input"
                      disabled={!projectReady}
                      placeholder={`Boş bırakırsan: ${fallbackIssueType}`}
                      value={issueTypeName}
                      onChange={(e) => setIssueTypeName(e.target.value)}
                    />
                  )}
                  {issueTypesNotice && <p className="qc-row-meta">{issueTypesNotice}</p>}
                </div>
              </div>

              {rules.length > 1 && (
                <div>
                  <label className="qc-label" htmlFor="jira-rule-select">
                    Ekip kuralı
                  </label>
                  <select
                    id="jira-rule-select"
                    className="qc-select"
                    value={selectedRuleId}
                    onChange={(e) => {
                      const id = e.target.value;
                      const override = rules.find((rule) => rule.id === id)?.issueTypeOverride;
                      const match = issueTypes?.find((type) => !type.subtask && type.name.toLowerCase() === override?.toLowerCase());
                      transfers.updateForm(transferKey, {
                        rule: { scope: ruleScope, id },
                        ...(match ? { issueType: { scope: ruleScope, name: match.name } } : {}),
                        details: undefined,
                      });
                    }}
                  >
                    {rules.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {projectReady && (
                <div className="qc-report-tools">
                  <span className="qc-row-meta" role="status">
                    {loadingMeta
                      ? 'Jira alanları okunuyor…'
                      : (metaNotice ??
                        (createMeta
                          ? resolved.visibleRequiredFields.length > 0
                            ? `Jira ${resolved.visibleRequiredFields.length} alanın doldurulmasını istiyor.`
                            : 'Jira ek alan istemiyor; başlık ve açıklama hazır.'
                          : ''))}
                  </span>
                  <button type="button" className="qc-link-btn" disabled={loadingMeta} onClick={refreshCreateMeta}>
                    <RefreshCw size={12} aria-hidden="true" /> Alanları yenile
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 2. Jira'nın istediği alanlar + isteğe bağlı diğer alanlar */}
          {hasPat && projectReady && (loadingMeta || resolved.visibleRequiredFields.length > 0 || resolved.visibleOptionalFields.length > 0) && (
            <div className="qc-card qc-card-pad qc-stack qc-gap-3">
              {loadingMeta && !createMeta ? (
                <StateView variant="loading" title="Jira alanları okunuyor" description="Proje şeması okunuyor…" lines={3} />
              ) : (
                <>
                  {resolved.visibleRequiredFields.length > 0 && (
                    <>
                      <div className="qc-report-tools">
                        <h2 className="qc-section-kicker">Jira’nın istediği alanlar</h2>
                        <span className="qc-pill qc-tabular">
                          {filledRequiredCount}/{resolved.visibleRequiredFields.length} hazır
                        </span>
                      </div>
                      {resolved.visibleRequiredFields.map((field) => (
                        <DynamicFieldInput
                          key={metaScope + field.id}
                          field={field}
                          value={resolved.values[field.id]}
                          error={validationMap[field.id]}
                          onChange={(v) => handleFieldChange(field.id, v)}
                          onSearch={field.type === 'team' && conn.target === 'cloud' ? undefined : handleSearchFieldOptions}
                          currentUser={jiraUser}
                          learnedRequired={learnedRequiredSet.has(field.id)}
                          onUnlearnRequired={unlearnRequiredField}
                        />
                      ))}
                    </>
                  )}
                  {(() => {
                    const featuredOptional = resolved.visibleOptionalFields.filter((f) => f.visibility === 'always');
                    const collapsedOptional = resolved.visibleOptionalFields.filter((f) => f.visibility !== 'always');
                    const trimmedOptSearch = foldProjectSearchText(optionalQuery);
                    const filteredCollapsed = trimmedOptSearch
                      ? collapsedOptional.filter(
                          (f) =>
                            foldProjectSearchText(f.label).includes(trimmedOptSearch) ||
                            f.id.toLowerCase().includes(optionalQuery.trim().toLowerCase()),
                        )
                      : collapsedOptional;

                    return (
                      <>
                        {featuredOptional.length > 0 && (
                          <>
                            <div className="qc-report-tools">
                              <h2 className="qc-section-kicker">Öne çıkan alanlar</h2>
                            </div>
                            {featuredOptional.map((field) => (
                              <DynamicFieldInput
                                key={metaScope + field.id}
                                field={field}
                                value={resolved.values[field.id]}
                                error={validationMap[field.id]}
                                onChange={(v) => handleFieldChange(field.id, v)}
                                onSearch={field.type === 'team' && conn.target === 'cloud' ? undefined : handleSearchFieldOptions}
                                currentUser={jiraUser}
                                pinned={pinnedSet.has(field.id)}
                                onTogglePin={togglePinField}
                              />
                            ))}
                          </>
                        )}

                        {collapsedOptional.length > 0 && (
                          <div>
                            <button type="button" className="qc-link-btn" aria-expanded={showOptional} onClick={() => transfers.updateForm(transferKey, { showOptional: !showOptional })}>
                              {showOptional
                                ? 'İsteğe bağlı alanları gizle'
                                : `İsteğe bağlı alanlar (${collapsedOptional.length})`}
                            </button>
                            {showOptional && (
                              <div className="qc-stack qc-gap-3 qc-mt-3">
                                {collapsedOptional.length > 5 && (
                                  <input
                                    type="search"
                                    className="qc-input"
                                    placeholder="İsteğe bağlı alanlarda ara…"
                                    aria-label="İsteğe bağlı alanlarda ara"
                                    value={optionalQuery}
                                    onChange={(e) => setOptionalQuery(e.target.value)}
                                  />
                                )}
                                {filteredCollapsed.map((field) => (
                                  <DynamicFieldInput
                                    key={metaScope + field.id}
                                    field={field}
                                    value={resolved.values[field.id]}
                                    error={validationMap[field.id]}
                                    onChange={(v) => handleFieldChange(field.id, v)}
                                    onSearch={field.type === 'team' && conn.target === 'cloud' ? undefined : handleSearchFieldOptions}
                                    currentUser={jiraUser}
                                    pinned={pinnedSet.has(field.id)}
                                    onTogglePin={togglePinField}
                                  />
                                ))}
                                {trimmedOptSearch && filteredCollapsed.length === 0 && (
                                  <div className="qc-row-meta">Aramayla eşleşen alan bulunamadı.</div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </>
              )}
            </div>
          )}

          {/* 4. İlişkili Kayıtlar & Maskelenmiş Ek Dosyalar */}
          {(resolved.suggestedLinks.length > 0 || screenshotFiles.length > 0 || hasPat) && (
            <div className="qc-card qc-card-pad qc-stack" style={{ gap: 12 }}>
              {resolved.suggestedLinks.map((link) => {
                const linkId = `jira-link-${link.label}`;
                const linkErr = validationMap[`link:${link.label}`];
                return (
                  <div key={link.label}>
                    <label className="qc-label" htmlFor={linkId}>
                      {link.label}
                      {link.required && (
                        <span className="qc-req-mark" aria-hidden="true">
                          {' '}
                          *
                        </span>
                      )}
                    </label>
                    <input
                      id={linkId}
                      type="text"
                      className="qc-input qc-mono"
                      aria-required={link.required}
                      aria-invalid={Boolean(linkErr)}
                      placeholder={link.placeholder ?? 'Ör. DEMO-42'}
                      value={linkValues[link.label] ?? ''}
                      onChange={(e) => {
                        updateDetails({ linkValues: { ...linkValues, [link.label]: e.target.value } });
                        setValidationMap((prev) => {
                          const next = { ...prev };
                          delete next[`link:${link.label}`];
                          return next;
                        });
                      }}
                    />
                    {linkErr && (
                      <div className="qc-field-error" role="alert">
                        {linkErr}
                      </div>
                    )}
                  </div>
                );
              })}

              {hasPat && (
                <div className="qc-stack" style={{ gap: 8 }}>
                  <h2 className="qc-section-kicker qc-m-0">
                    Eklenecek maskelenmiş dosyalar
                  </h2>
                  {screenshotFiles.length > 0 && (
                    <label className="qc-check-chip" htmlFor="chk-att-shot">
                      <input
                        id="chk-att-shot"
                        type="checkbox"
                        className="qc-checkbox qc-mt-0"
                        checked={attachScreenshot}
                        onChange={(e) => transfers.updateForm(transferKey, { attachScreenshot: e.target.checked })}
                      />
                      <span>
                        {screenshotFiles.length === 1
                          ? screenshotFiles[0]!.name
                          : `Tüm ekran görüntüleri (${screenshotFiles.length} adet)`}
                      </span>
                    </label>
                  )}
                  <label className="qc-check-chip" htmlFor="chk-att-zip">
                    <input
                      id="chk-att-zip"
                      type="checkbox"
                      className="qc-checkbox qc-mt-0"
                      checked={attachZip}
                      onChange={(e) => transfers.updateForm(transferKey, { attachZip: e.target.checked })}
                    />
                    <span>Maskelenmiş kanıt paketi (.zip)</span>
                  </label>
                </div>
              )}
            </div>
          )}

          {/* Opsiyonel Jira Wiki önizlemesi */}
          <div>
            <button
              type="button"
              className="qc-link-btn"
              onClick={() => setShowWikiPreview((v) => !v)}
            >
              {showWikiPreview ? 'Jira biçimi önizlemesini gizle' : 'Jira Wiki / Markdown önizle'}
            </button>
            {showWikiPreview && (
              <pre className="qc-code" tabIndex={0} style={{ marginTop: 10 }}>
                {prefs.jiraTarget === 'cloud'
                  ? formatJiraCloudMarkdown(jiraDraft)
                  : formatJiraWikiMarkup(jiraDraft)}
              </pre>
            )}
          </div>
        </div>

        {/* Sağ Ön Kontrol Özeti (1280px) */}
        <aside className="qc-aside" aria-label="Jira ön kontrol özeti">
          <div className="qc-card qc-card-pad">
            <h2 className="qc-section-kicker">Aktarım özeti</h2>
            <div className="qc-kv-row">
              <span className="qc-text-2">Proje</span>
              <span className="qc-fw-600">{projectReady ? projectKey : 'Seçilmedi'}</span>
            </div>
            <div className="qc-kv-row">
              <span className="qc-text-2">Kayıt tipi</span>
              <span className="qc-fw-600">{projectReady ? effectiveIssueType : 'Seçilmedi'}</span>
            </div>
            {selectedRule && (
              <div className="qc-kv-row">
                <span className="qc-text-2">Ekip kuralı</span>
                <span className="qc-fw-600">{selectedRule.label}</span>
              </div>
            )}
            {resolved.visibleRequiredFields.length > 0 && (
              <div className="qc-kv-row">
                <span className="qc-text-2">Jira’nın istediği alanlar</span>
                <span className="qc-tabular qc-fw-600">
                  {filledRequiredCount}/{resolved.visibleRequiredFields.length}
                </span>
              </div>
            )}
            <div className="qc-kv-row">
              <span className="qc-text-2">Bağlantı</span>
              <span style={{ fontWeight: 600, color: hasPat ? 'var(--status-safe)' : 'var(--text-secondary)' }}>
                {hasPat
                  ? jiraUser
                    ? `Bağlı: ${jiraUser.displayName}`
                    : 'Bağlantı anahtarı hazır'
                  : 'Yalnızca kopyala'}
              </span>
            </div>
          </div>
        </aside>
      </div>

      {/* Yapışkan Alt Çubuk — Tek birincil aksiyon */}
      <div className="qc-footer" role="region" aria-label="Jira aktarım işlemleri">
        <div className="qc-footer-inner">
          <button
            type="button"
            className="qc-btn qc-btn-ghost qc-btn-collapse-sm"
            aria-label="Bulguya dön"
            onClick={onBack}
          >
            <ArrowLeft size={14} aria-hidden="true" /> <span className="qc-btn-label">Bulguya dön</span>
          </button>

          <div className="qc-footer-right">
            {hasPat && bridge.jira ? (
              <>
                {(() => {
                  const copyLabel = copiedJira
                    ? 'Kopyalandı'
                    : prefs.jiraTarget === 'cloud'
                      ? 'Markdown kopyala'
                      : 'Wiki kopyala';
                  return (
                    <button
                      type="button"
                      className="qc-btn qc-btn-collapse"
                      aria-label={copyLabel}
                      title={copyLabel}
                      onClick={handleCopyJiraMarkup}
                    >
                      {copiedJira ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{' '}
                      <span className="qc-btn-label">{copyLabel}</span>
                    </button>
                  );
                })()}
                <button
                  type="button"
                  className="qc-btn qc-btn-primary"
                  disabled={submitting}
                  onClick={handleSubmitToJira}
                >
                  <Send size={14} aria-hidden="true" /> {submitting ? 'Gönderiliyor…' : 'Jira kaydı oluştur'}
                </button>
              </>
            ) : (
              <>
                {/* "Bağlan" bağlantısı başlık altındaki cümleye taşındı: footer'da yalnızca 1 birincil + 1 ikincil eylem kalır */}
                <button type="button" className="qc-btn qc-btn-primary" onClick={handleCopyJiraMarkup}>
                  {copiedJira ? <Check size={14} /> : <Copy size={14} />}{' '}
                  {copiedJira
                    ? 'Kopyalandı'
                    : prefs.jiraTarget === 'cloud'
                      ? 'Jira Markdown kopyala'
                      : 'Jira Wiki kopyala'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
