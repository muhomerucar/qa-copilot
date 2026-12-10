import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Camera } from 'lucide-react';
import { MAX_BUNDLE_SCREENSHOTS, type EvidenceFile } from '@qa-copilot/core';
import { ExecutionEvidenceInputSchema, ExecutionIssueIdSchema, ExecutionOutcomeSchema, type ExecutionOutcome } from '@qa-copilot/jira-kit';
import { screenshotIssueMessage } from '../capture-hints.js';
import type { HostBridge, JiraConnectionSettings, UiPreferences } from '../host-bridge.js';
import { EvidenceCard } from './EvidenceCard.js';
import { ScreenshotEditorModal } from './ScreenshotEditorModal.js';

const PNG_PREFIX = 'data:image/png;base64,';
const evidenceDate = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' });

type ExecutionScreenshot = EvidenceFile & { capturedOn: string; unconfirmedRuns?: string[] };

interface ExecutionEvidenceViewProps {
  bridge: HostBridge;
  prefs: UiPreferences;
  notify: (message: string) => void;
  /** Sekme görünür mü: Ayarlar'dan dönünce bağlantı yeniden kontrol edilir. */
  active?: boolean;
  onOpenSettings?: () => void;
}

/** Arayüzdeki Türkçe sonuç adı; Xray'e PASS/FAIL olarak gider. */
const OUTCOME_LABELS: Record<Exclude<ExecutionOutcome, 'keep'>, string> = { PASS: 'Geçti', FAIL: 'Başarısız' };

export function ExecutionEvidenceView({ bridge, prefs, notify, active = true, onOpenSettings }: ExecutionEvidenceViewProps) {
  const fieldsId = useId();
  const [executionId, setExecutionId] = useState('');
  const [scenarioId, setScenarioId] = useState('');
  const [outcome, setOutcome] = useState<ExecutionOutcome>('keep');
  const [screenshots, setScreenshots] = useState<ExecutionScreenshot[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'capture' | 'save' | null>(null);
  const [permissionNeeded, setPermissionNeeded] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [runsToCheck, setRunsToCheck] = useState<string[]>([]);
  const editing = screenshots.find((shot) => shot.id === editingId);
  const hasScreenshots = screenshots.length > 0;
  const validExecution = ExecutionIssueIdSchema.safeParse(executionId).success;
  const validScenario = ExecutionIssueIdSchema.safeParse(scenarioId).success;
  const connectionReady = prefs.jiraTarget === 'data-center' && Boolean(prefs.jiraBaseUrl.trim());
  const conn = useMemo<JiraConnectionSettings>(() => ({
    target: prefs.jiraTarget,
    baseUrl: prefs.jiraBaseUrl.trim(),
    ...(prefs.jiraGatewayUrl.trim() ? { gatewayUrl: prefs.jiraGatewayUrl.trim() } : {}),
    ...(prefs.jiraEmail.trim() ? { email: prefs.jiraEmail.trim() } : {}),
  }), [prefs.jiraTarget, prefs.jiraBaseUrl, prefs.jiraGatewayUrl, prefs.jiraEmail]);
  // null: henüz bilinmiyor. Erişim anahtarı yoksa kaydetmeden önce söylenir (kaydette sürpriz hata yok).
  const [hasPat, setHasPat] = useState<boolean | null>(null);
  useEffect(() => {
    if (!active || !connectionReady || !bridge.jira) return undefined;
    let alive = true;
    Promise.resolve(bridge.jira.hasSessionPat(conn)).then((found) => { if (alive) setHasPat(found); }).catch(() => undefined);
    return () => { alive = false; };
  }, [active, bridge.jira, conn, connectionReady]);
  const canSave = connectionReady && hasPat !== false && validExecution && validScenario && hasScreenshots;
  const needsPermission = permissionNeeded && Boolean(bridge.requestSitePermission);

  async function capture() {
    if (busy || !bridge.captureExecutionScreenshot || screenshots.length >= MAX_BUNDLE_SCREENSHOTS) return;
    setBusy('capture');
    setError('');
    setSuccess('');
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
    const payload = ExecutionEvidenceInputSchema.safeParse({
      executionId,
      scenarioId,
      outcome,
      screenshots: screenshots.map((shot) => ({
        filename: shot.name, capturedOn: shot.capturedOn, data: shot.dataUrl?.slice(PNG_PREFIX.length),
      })),
    });
    if (!payload.success) {
      setError('Görüntüler gönderilemedi. Birkaç görüntüyü kaldırıp tekrar dene.');
      return;
    }
    setBusy('save');
    setError('');
    setSuccess('');
    try {
      const result = await jira.saveExecutionEvidence(conn, payload.data);
      const status = result.outcome === 'keep' ? '' : ` Sonuç “${OUTCOME_LABELS[result.outcome]}” olarak kaydedildi.`;
      const screenshotCount = payload.data.screenshots.length;
      setSuccess(`${result.executionKey} / ${result.scenarioKey} koşumunda ${screenshotCount} görüntü kayıtlı.${status}`);
      setScreenshots([]);
      setOutcome('keep');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Koşum kaydedilemedi. Tekrar dene.');
      // Bağlantı koptuğunda istek Jira'da tamamlanmış olabilir.
      const { executionId: attemptedExecutionId, scenarioId: attemptedScenarioId } = payload.data;
      const run = `${attemptedExecutionId} / ${attemptedScenarioId}`;
      const attempted = new Set(payload.data.screenshots.map(({ filename }) => filename));
      setScreenshots((current) => current.map((shot) => attempted.has(shot.name)
        ? { ...shot, unconfirmedRuns: [...new Set([...(shot.unconfirmedRuns ?? []), run])] }
        : shot));
    } finally {
      setBusy(null);
    }
  }

  const ids = [
    { key: 'execution', label: 'Koşum kaydı', value: executionId, setValue: setExecutionId, valid: validExecution },
    { key: 'scenario', label: 'Test kaydı', value: scenarioId, setValue: setScenarioId, valid: validScenario },
  ];

  return (
    <form className="qc-stack qc-execution-form" onSubmit={(event) => void save(event)}>
      <div>
        <h1 className="qc-page-title">Koşuma kanıt ekle</h1>
        <p className="qc-page-sub">Xray’deki koşum ve test kaydının anahtarını gir.</p>
      </div>
      <fieldset className="qc-fieldset qc-stack" disabled={busy !== null} aria-label="Koşum bilgileri">
        <div className="qc-execution-ids">
          {ids.map(({ key, label, value, setValue, valid }) => {
            const invalid = Boolean(value.trim()) && !valid;
            return (
              <div className="qc-minw-0" key={key}>
                <label className="qc-label" htmlFor={`${fieldsId}-${key}`}>{label}</label>
                <input
                  className="qc-input" id={`${fieldsId}-${key}`} value={value}
                  onChange={(event) => setValue(event.target.value)} maxLength={255}
                  autoComplete="off" spellCheck={false} placeholder={key === 'execution' ? 'Örn. QA-120' : 'Örn. QA-125'}
                  required aria-invalid={invalid || undefined} aria-describedby={invalid ? `${fieldsId}-${key}-error` : undefined}
                />
                {invalid && <p className="qc-field-error" id={`${fieldsId}-${key}-error`}>Jira anahtarı ya da sayısal kimlik gir.</p>}
              </div>
            );
          })}
        </div>
        <div>
          <label className="qc-label" htmlFor={`${fieldsId}-outcome`}>Koşum sonucu</label>
          <select
            className="qc-select" id={`${fieldsId}-outcome`} value={outcome}
            onChange={(event) => setOutcome(ExecutionOutcomeSchema.parse(event.target.value))}
          >
            <option value="keep">Mevcut sonucu koru</option>
            <option value="PASS">{OUTCOME_LABELS.PASS}</option>
            <option value="FAIL">{OUTCOME_LABELS.FAIL}</option>
          </select>
        </div>
      </fieldset>

      {hasScreenshots && (
        <EvidenceCard
          screenshots={screenshots}
          onHideAreas={busy ? undefined : setEditingId}
          onRemoveScreenshot={busy ? undefined : (id) => setScreenshots((current) => current.filter((shot) => shot.id !== id))}
        />
      )}
      {!connectionReady && <p className="qc-row-meta qc-m-0">Ayarlar bölümünde Jira Data Center bağlantısını kur.</p>}
      {connectionReady && hasPat === false && (
        <p className="qc-row-meta qc-m-0">
          Kaydetmek için Jira erişim anahtarı gerekir.{' '}
          {onOpenSettings && (
            <button type="button" className="qc-text-link" onClick={onOpenSettings}>Ayarlar’dan bağlan</button>
          )}
        </p>
      )}
      {error && <p className="qc-field-error qc-m-0" role="alert">{error}</p>}
      {runsToCheck.length > 0 && (
        <p className="qc-row-meta qc-m-0" role="status">
          Önceki görüntü yüklenmiş olabilir. Jira’da {runsToCheck.join(', ')} koşumunu kontrol et.
        </p>
      )}
      <div className="qc-wrap-row">
        <button
          type="button" className={`qc-btn${hasScreenshots ? '' : ' qc-btn-primary'}`}
          onClick={() => void capture()} disabled={busy !== null || screenshots.length >= MAX_BUNDLE_SCREENSHOTS}
        >
          <Camera size={16} aria-hidden="true" /> {needsPermission ? 'Site izni ver' : 'Ekran görüntüsü al'}
        </button>
        {hasScreenshots && (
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
        {success}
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
