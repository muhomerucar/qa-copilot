import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { Camera, ExternalLink, RefreshCw } from 'lucide-react';
import { MAX_BUNDLE_SCREENSHOTS, type TeamConfig } from '@qa-copilot/core';
import { MAX_RETEST_NOTE_CHARS } from '@qa-copilot/jira-kit';
import type { RedactionOptions } from '@qa-copilot/redaction';
import { supportsRetest, type HostBridge, type LiveSessionSnapshot, type UiPreferences } from '../host-bridge.js';
import { formatRetestByteLimit, useRetest } from '../hooks/useRetest.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { DisclosureSection } from './DisclosureSection.js';
import { EvidenceCard } from './EvidenceCard.js';
import { RetestEvidence } from './RetestEvidence.js';
import { ScreenshotEditorModal } from './ScreenshotEditorModal.js';
import { StateView } from './StateView.js';

export interface RetestViewProps {
  bridge: HostBridge;
  prefs: UiPreferences;
  redactionOptions: RedactionOptions;
  teamProjects?: NonNullable<TeamConfig['jira']>['projects'] | undefined;
  onChangePrefs: (updater: (prev: UiPreferences) => UiPreferences) => void;
  notify: (message: string) => void;
  active?: boolean;
  onOpenSettings?: () => void;
  onBackToFinding?: () => void;
  session?: LiveSessionSnapshot | undefined;
  onStartRecording?: ((issueKey: string) => Promise<void>) | undefined;
  /** Yeniden test kaydı sürerken canlı kayıt ekranı; bağlantı o an kopsa da kayıt bitirilebilir. */
  recordingPanel?: ReactNode;
  onCopyText: (text: string, label: string) => void;
}

const formatNumber = new Intl.NumberFormat('tr-TR');

export function RetestView({
  bridge,
  prefs,
  redactionOptions,
  teamProjects,
  onChangePrefs,
  notify,
  active = true,
  onOpenSettings,
  onBackToFinding,
  session,
  onStartRecording,
  recordingPanel,
  onCopyText,
}: RetestViewProps) {
  const fieldsId = useId();
  const [descOpen, setDescOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [starting, setStarting] = useState(false);

  const retest = useRetest({
    bridge,
    prefs,
    redactionOptions,
    onChangePrefs,
    teamProjects,
    active,
    session,
  });

  const leaveDialog = confirmLeave && (
    <ConfirmDialog
      title="Yeniden test silinsin mi?"
      description="Toplanan kanıtlar ve yazdığın sonuç silinir. Bu işlem geri alınamaz."
      confirmLabel="Sil ve hata seç"
      onCancel={() => setConfirmLeave(false)}
      onConfirm={() => {
        setConfirmLeave(false);
        retest.backToList(false);
      }}
    />
  );

  if (!supportsRetest(bridge)) {
    return (
      <StateView
        variant="empty"
        title="Tarayıcı eklentisi gerekiyor"
        description="Yeniden test için eklentiyi kullan."
        actionLabel={onBackToFinding && 'Bulgu kaydına dön'}
        onAction={onBackToFinding}
      />
    );
  }

  if (retest.recordingKey) {
    const recorded = retest.selectedIssue?.key === retest.recordingKey ? retest.selectedIssue : null;
    return (
      <div className="qc-stack qc-execution-form">
        <div>
          <h1 className="qc-page-title">{retest.recordingKey} yeniden test ediliyor</h1>
          {recorded && <p className="qc-page-sub">{recorded.summary}</p>}
        </div>
        {recordingPanel}
      </div>
    );
  }

  if (!retest.connectionReady || retest.hasPat === false) {
    return (
      <StateView
        variant="empty"
        title="Jira bağlantısı gerekiyor"
        description={
          prefs.jiraTarget !== 'data-center'
            ? 'Jira ortamını Data Center olarak seç.'
            : retest.connectionReady
              ? 'Jira erişim anahtarını ekle.'
              : 'Jira Data Center adresini ekle.'
        }
        actionLabel={onOpenSettings && 'Jira ayarlarını aç'}
        onAction={onOpenSettings}
      />
    );
  }

  if (retest.hasPat === null || !retest.restored) {
    return <StateView variant="loading" title="Jira bağlantısı kontrol ediliyor…" lines={2} />;
  }

  if (retest.incomingKey && retest.incomingKey !== retest.selectedIssue?.key) {
    return retest.incomingError ? (
      <div className="qc-stack qc-execution-form">
        <StateView
          variant="error"
          title={`${retest.incomingKey} açılamadı`}
          description={retest.incomingError}
          actionLabel="Tekrar dene"
          onAction={retest.retryIncoming}
        />
        <button type="button" className="qc-link-btn" onClick={() => setConfirmLeave(true)}>
          Başka hata seç
        </button>
        {leaveDialog}
      </div>
    ) : (
      <StateView variant="loading" title={`${retest.incomingKey} açılıyor…`} lines={3} />
    );
  }

  // İlk kullanım veya proje/durum değişikliği (A2)
  if (retest.showSetup) {
    const projectOptions =
      retest.projects && retest.projects.length > 0
        ? retest.projects
        : teamProjects?.map((p) => ({ key: p.projectKey, name: p.projectKey })) ?? [];
    const statuses = retest.statusCatalog?.statuses ?? [];
    const canSaveSetup = Boolean(
      retest.statusCatalog && statuses.some((s) => s.id === retest.draftStatusId),
    );

    return (
      <form
        className="qc-stack qc-execution-form"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          retest.applySetup();
        }}
      >
        <div>
          <h1 className="qc-page-title">Yeniden test ayarları</h1>
          <p className="qc-page-sub">Projeni ve test durumunu seç; bir sonraki açılışta hatırlanır.</p>
        </div>

        <div className="qc-card qc-card-pad qc-stack">
          <div>
            <label className="qc-label" htmlFor={`${fieldsId}-project`}>
              Jira projesi
            </label>
            {projectOptions.length > 0 ? (
              <select
                id={`${fieldsId}-project`}
                className="qc-select"
                value={retest.draftProjectKey.trim().toUpperCase()}
                onChange={(event) => {
                  retest.setDraftProjectKey(event.target.value);
                  retest.setDraftStatusId('');
                }}
              >
                <option value="">Proje seç…</option>
                {projectOptions.map((project) => (
                  <option key={project.key} value={project.key}>
                    {project.name && project.name !== project.key
                      ? `${project.key} — ${project.name}`
                      : project.key}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={`${fieldsId}-project`}
                className="qc-input"
                value={retest.draftProjectKey}
                maxLength={100}
                autoComplete="off"
                spellCheck={false}
                placeholder="Örn. QA"
                onChange={(event) => {
                  retest.setDraftProjectKey(event.target.value);
                  retest.setDraftStatusId('');
                }}
              />
            )}
            {retest.loadingProjects && (
              <p className="qc-row-meta qc-m-0">Projeler okunuyor…</p>
            )}
            {retest.projectsError && !projectOptions.length && (
              <p className="qc-row-meta qc-m-0" role="status">
                {retest.projectsError} Proje anahtarını elle yazabilirsin.
              </p>
            )}
          </div>

          <div>
            <label className="qc-label" htmlFor={`${fieldsId}-status`}>
              Test durumu
            </label>
            <select
              id={`${fieldsId}-status`}
              className="qc-select"
              value={retest.draftStatusId}
              disabled={retest.loadingStatuses || statuses.length === 0}
              onChange={(event) => retest.setDraftStatusId(event.target.value)}
            >
              <option value="">Durum seç…</option>
              {statuses.map((status) => (
                <option key={status.id} value={status.id}>
                  {status.name}
                </option>
              ))}
            </select>
            {retest.loadingStatuses && (
              <p className="qc-row-meta qc-m-0" role="status">
                Proje durumları okunuyor…
              </p>
            )}
            {retest.statusError && (
              <div className="qc-wrap-row qc-mt-1">
                <p className="qc-field-error qc-m-0" role="alert">
                  {retest.statusError}
                </p>
                <button type="button" className="qc-link-btn" onClick={retest.reloadStatuses}>
                  Tekrar dene
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="qc-wrap-row">
          <button type="submit" className="qc-btn qc-btn-primary" disabled={!canSaveSetup}>
            Hataları listele
          </button>
          {retest.cancelSetup && (
            <button type="button" className="qc-btn" onClick={retest.cancelSetup}>
              Vazgeç
            </button>
          )}
        </div>
      </form>
    );
  }

  // Sonuç gönderildiyse (A8)
  if (retest.selectedIssue && retest.savedResult) {
    const result = retest.savedResult;
    const outcomeText = retest.outcome === 'fixed' ? 'Düzelmiş' : 'Düzelmemiş';
    const shotCount = result.attachmentResults.filter(({ filename }) => filename.endsWith('.png')).length;
    const parts = [
      `“${outcomeText}” sonucu`,
      ...(shotCount > 0 ? [`${shotCount} ekran görüntüsü`] : []),
      ...(shotCount < result.attachmentResults.length ? ['günlükler'] : []),
    ];
    return (
      <div className="qc-stack qc-execution-form">
        <div>
          <h1 className="qc-page-title">Yeniden test kaydedildi</h1>
          <p className="qc-page-sub">
            {result.issueKey} kaydına {parts.join(', ')} ve yorum eklendi.
          </p>
        </div>

        <div className="qc-card qc-card-pad qc-stack">
          <div className="qc-wrap-row">
            <span className="qc-pill qc-mono">{result.issueKey}</span>
            <span className="qc-pill is-safe">Yorum kayıtlı</span>
          </div>
          <p className="qc-m-0 qc-fw-600">{retest.selectedIssue.summary}</p>
        </div>

        <div className="qc-wrap-row">
          {result.issueUrl && (
            <a
              href={result.issueUrl}
              target="_blank"
              rel="noreferrer"
              className="qc-btn qc-btn-primary"
            >
              Jira&apos;da aç <ExternalLink size={14} aria-hidden="true" />
            </a>
          )}
          <button
            type="button"
            className={`qc-btn${result.issueUrl ? '' : ' qc-btn-primary'}`}
            onClick={() => retest.backToList(true)}
          >
            Başka hata seç
          </button>
        </div>
      </div>
    );
  }

  // Ekran 1 — Seç (A3, A4)
  if (!retest.selectedIssue) {
    return (
      <div className="qc-stack qc-execution-form">
        <div>
          <h1 className="qc-page-title">Yeniden test edilecek hatayı seç</h1>
          <div className="qc-wrap-row qc-retest-scope">
            <span className="qc-row-meta qc-m-0">
              {prefs.retestProjectKey}, durum: {prefs.retestStatusName}
            </span>
            <button type="button" className="qc-link-btn" onClick={retest.openSetup}>
              Değiştir
            </button>
          </div>
        </div>

        <div className="qc-card qc-card-pad qc-stack qc-gap-3">
          <div>
            <label className="qc-label" htmlFor={`${fieldsId}-filter`}>
              Listede ara
            </label>
            <input
              id={`${fieldsId}-filter`}
              className="qc-input"
              value={retest.searchQuery}
              maxLength={120}
              placeholder="Anahtar veya başlık ara…"
              onChange={(event) => retest.setSearchQuery(event.target.value)}
            />
          </div>
          <div className="qc-row-center">
            <button
              type="button"
              className="qc-filter-chip"
              aria-pressed={prefs.retestOnlyMine}
              onClick={() =>
                onChangePrefs((prev) => ({ ...prev, retestOnlyMine: !prev.retestOnlyMine }))
              }
            >
              Yalnız bana ait olanlar
            </button>
            <button
              type="button"
              className="qc-btn qc-btn-sm qc-btn-ghost"
              disabled={retest.loadingIssues}
              onClick={retest.reloadIssues}
            >
              <RefreshCw size={14} aria-hidden="true" /> Yenile
            </button>
          </div>
        </div>

        {retest.loadingIssues ? (
          <StateView variant="loading" title="Test bekleyen hatalar okunuyor…" lines={3} />
        ) : retest.listError ? (
          <StateView
            variant="error"
            title="Hata listesi alınamadı"
            description={retest.listError}
            actionLabel="Tekrar dene"
            onAction={retest.reloadIssues}
          />
        ) : retest.filteredIssues.length === 0 ? (
          <StateView
            variant="empty"
            title={
              retest.searchQuery.trim()
                ? 'Aramaya uyan hata bulunamadı'
                : 'Test bekleyen hata yok'
            }
            description="Listede yoksa kayıt anahtarıyla aşağıdan açabilirsin."
          />
        ) : (
          <div className="qc-card" role="region" aria-label="Test bekleyen hatalar">
            {retest.filteredIssues.map((issue) => (
              <button
                key={issue.key}
                type="button"
                className="qc-list-row is-selectable qc-retest-issue-btn"
                disabled={retest.openingIssueKey !== null}
                onClick={() => void retest.selectIssueByKey(issue.key)}
              >
                <div className="qc-row-main">
                  <div className="qc-row-head">
                    <span className="qc-pill qc-mono">{issue.key}</span>
                    <span className="qc-pill">{issue.statusName}</span>
                  </div>
                  <div className="qc-row-title qc-mt-1">{issue.summary}</div>
                  {issue.assignee && (
                    <div className="qc-row-meta">Atanan: {issue.assignee}</div>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}

        {retest.listTotal > retest.filteredIssues.length && !retest.searchQuery.trim() && (
          <p className="qc-row-meta qc-m-0">
            İlk {retest.filteredIssues.length} / {retest.listTotal} kayıt gösteriliyor.
          </p>
        )}

        <form
          className="qc-card qc-card-pad qc-stack qc-gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void retest.selectIssueByKey(retest.manualKey, true);
          }}
        >
          <label className="qc-label qc-m-0" htmlFor={`${fieldsId}-manual-key`}>
            Anahtarla ekle
          </label>
          <div className="qc-add-row">
            <input
              id={`${fieldsId}-manual-key`}
              className="qc-input"
              value={retest.manualKey}
              maxLength={64}
              autoComplete="off"
              spellCheck={false}
              placeholder="Örn. QA-412"
              onChange={(event) => retest.setManualKey(event.target.value)}
            />
            <button
              type="submit"
              className={`qc-btn${retest.filteredIssues.length === 0 ? ' qc-btn-primary' : ''}`}
              disabled={!retest.manualKey.trim() || retest.openingIssueKey !== null}
            >
              {retest.openingIssueKey ? 'Açılıyor…' : 'Aç'}
            </button>
          </div>
          {retest.manualError && (
            <p className="qc-field-error qc-m-0" role="alert">
              {retest.manualError}
            </p>
          )}
          {retest.submitError && !retest.manualError && (
            <p className="qc-field-error qc-m-0" role="alert">
              {retest.submitError}
            </p>
          )}
        </form>
      </div>
    );
  }

  // Ekran 2 — Seçilen hatayı yeniden test et ve sonucu gönder (A5, A8-A12)
  const issue = retest.selectedIssue;
  const attachments = [
    ...retest.screenshots.map((shot, idx) => [`${idx + 1}. görüntü`, shot.name] as const),
    ...(retest.logsFilename ? [['Günlükler', retest.logsFilename] as const] : []),
  ].filter(([, filename]) => retest.attachmentStates[filename]);
  const canSubmit =
    Boolean(retest.outcome) &&
    !retest.permissionBlockedError &&
    !retest.attachmentDisabled &&
    !retest.oversizedScreenshot &&
    retest.busy === null;

  const issueHead = (
    <>
      <div className="qc-row-center">
        <button
          type="button"
          className="qc-link-btn"
          disabled={retest.busy !== null || starting}
          onClick={() => (retest.hasWork ? setConfirmLeave(true) : retest.backToList(false))}
        >
          Başka hata seç
        </button>
        {issue.issueUrl && (
          <a href={issue.issueUrl} target="_blank" rel="noreferrer" className="qc-link-btn">
            Jira&apos;da aç <ExternalLink size={13} aria-hidden="true" />
          </a>
        )}
      </div>

      <div className="qc-card qc-card-pad qc-stack qc-gap-3">
        <div className="qc-wrap-row">
          <span className="qc-pill qc-mono">{issue.key}</span>
          <span className="qc-pill">{issue.statusName}</span>
        </div>
        <h1 className="qc-page-title qc-m-0">{issue.summary}</h1>
        {issue.description && (
          <DisclosureSection
            id={`${fieldsId}-desc`}
            title="Açıklama"
            open={descOpen}
            onToggle={() => setDescOpen((open) => !open)}
          >
            <p className="qc-retest-desc">{issue.description}</p>
          </DisclosureSection>
        )}
      </div>

      {retest.permissionBlockedError && (
        <div className="qc-inline-alert is-danger" role="alert">
          <span>{retest.permissionBlockedError}</span>
        </div>
      )}
    </>
  );

  if (retest.stage === 'test') {
    const findingRecording = session?.recording;
    return (
      <div className="qc-stack qc-execution-form">
        {issueHead}
        {leaveDialog}
        {findingRecording ? (
          <StateView
            variant="empty"
            title="Bulgu kaydı sürüyor"
            description="Yeniden test için önce onu durdur."
            actionLabel={onBackToFinding && 'Bulgu kaydına dön'}
            onAction={onBackToFinding}
          />
        ) : (
          <div className="qc-card is-focus qc-card-pad qc-stack qc-gap-3">
            <button
              type="button"
              className="qc-btn qc-btn-primary qc-btn-lg qc-rec-btn"
              aria-describedby={`${fieldsId}-record-hint`}
              disabled={starting || Boolean(retest.permissionBlockedError)}
              onClick={() => {
                setStarting(true);
                void onStartRecording?.(issue.key).finally(() => setStarting(false));
              }}
            >
              <span className="qc-rec-mark" aria-hidden="true" />
              Kaydı başlat
            </button>
            <p id={`${fieldsId}-record-hint`} className="qc-page-sub qc-m-0">
              Test edeceğin sayfayı aç, sonra kaydı başlat.
            </p>
          </div>
        )}
        <button type="button" className="qc-link-btn" disabled={starting} onClick={retest.skipRecording}>
          Kayıt almadan sonucu gir
        </button>
      </div>
    );
  }

  return (
    <form
      className="qc-stack qc-execution-form"
      onSubmit={(event) => {
        event.preventDefault();
        retest.submit();
      }}
    >
      {issueHead}

      {retest.attachmentDisabled && (
        <div className="qc-inline-alert is-danger" role="alert">
          <span>Jira’da dosya ekleme özelliği kapalı; ek gönderilemiyor.</span>
        </div>
      )}

      {retest.oversizedScreenshot && retest.uploadLimitBytes !== undefined && (
        <div className="qc-inline-alert is-danger" role="alert">
          <span>
            {retest.oversizedScreenshot.filename} Jira’nın yükleme sınırını (
            {formatRetestByteLimit(retest.uploadLimitBytes)}) aşıyor.
          </span>
        </div>
      )}

      {retest.screenshots.length > 0 && (
        <EvidenceCard
          screenshots={retest.screenshots}
          onHideAreas={retest.busy ? undefined : (id) => retest.setEditingId(id)}
          onRemoveScreenshot={retest.busy ? undefined : retest.removeScreenshot}
        />
      )}

      {retest.bundle && (
        <RetestEvidence
          bundle={retest.bundle}
          errorCount={retest.errorCount}
          includeSteps={retest.includeSteps}
          includeErrors={retest.includeErrors}
          requestIds={retest.requestIds}
          maskedCount={retest.maskedCount}
          disabled={retest.busy !== null}
          onIncludeSteps={retest.setIncludeSteps}
          onIncludeErrors={retest.setIncludeErrors}
          onToggleRequests={retest.toggleRequests}
          onRemoveStep={retest.removeStep}
          onCopyText={onCopyText}
        />
      )}

      {attachments.length > 0 && (
        <div role="status" className="qc-stack qc-gap-3">
          {attachments.map(([label, filename]) => (
            <p key={filename} className="qc-row-meta qc-m-0">
              {label} ({filename}):{' '}
              {retest.attachmentStates[filename] === 'confirmed' ? 'Jira’da kayıtlı.' : 'eksik, yeniden denenecek.'}
            </p>
          ))}
        </div>
      )}

      {retest.unconfirmedHint && (
        <p className="qc-row-meta qc-m-0" role="status">
          Önceki ekler Jira’ya yüklenmiş olabilir; güncellenen ekler yeni kimlikle gönderilir.
        </p>
      )}

      <div className="qc-card qc-card-pad qc-stack qc-gap-3">
        <div>
          <span className="qc-label" id={`${fieldsId}-outcome-label`}>
            Sonuç
          </span>
          <div
            className="qc-seg"
            role="group"
            aria-labelledby={`${fieldsId}-outcome-label`}
          >
            <button
              type="button"
              aria-pressed={retest.outcome === 'fixed'}
              disabled={retest.busy !== null}
              onClick={() => retest.chooseOutcome('fixed')}
            >
              Düzelmiş
            </button>
            <button
              type="button"
              aria-pressed={retest.outcome === 'not-fixed'}
              disabled={retest.busy !== null}
              onClick={() => retest.chooseOutcome('not-fixed')}
            >
              Düzelmemiş
            </button>
          </div>
        </div>

        <div>
          <div className="qc-field-head">
            <label className="qc-label" htmlFor={`${fieldsId}-note`}>
              Not (isteğe bağlı)
            </label>
            {retest.noteRedactionCount > 0 && (
              <span className="qc-pill is-safe">
                {formatNumber.format(retest.noteRedactionCount)} veri maskelendi
              </span>
            )}
          </div>
          <textarea
            id={`${fieldsId}-note`}
            className="qc-textarea"
            value={retest.note}
            maxLength={MAX_RETEST_NOTE_CHARS}
            disabled={retest.busy !== null}
            placeholder="Gözlemini veya ek bilgiyi yaz…"
            onChange={(event) => retest.setNote(event.target.value)}
          />
        </div>

        {retest.commentPreview && (
          <DisclosureSection
            id={`${fieldsId}-preview`}
            title="Yorumu önizle"
            open={previewOpen}
            onToggle={() => setPreviewOpen((open) => !open)}
          >
            {previewOpen && (
              <pre className="qc-code" role="region" aria-label="Maskelenmiş yeniden test yorumu" tabIndex={0}>
                {retest.commentPreview}
              </pre>
            )}
          </DisclosureSection>
        )}
      </div>

      {retest.submitError && (
        <p className="qc-field-error qc-m-0" role="alert">
          {retest.submitError}
        </p>
      )}

      <p className="qc-row-meta qc-m-0">
        Hedef kayıt: <span className="qc-mono">{issue.key}</span> — {issue.summary}
      </p>

      <div className="qc-wrap-row">
        <button
          type="button"
          className="qc-btn"
          onClick={() => void retest.capture()}
          disabled={retest.busy !== null || retest.screenshots.length >= MAX_BUNDLE_SCREENSHOTS}
        >
          <Camera size={16} aria-hidden="true" />{' '}
          {retest.needsSitePermission ? 'Site izni ver' : 'Ekran görüntüsü al'}
        </button>
        <button type="submit" className="qc-btn qc-btn-primary" disabled={!canSubmit}>
          {retest.hasPartialRetry ? 'Yeniden dene' : "Jira'ya ekle"}
        </button>
      </div>

      {retest.screenshots.length >= MAX_BUNDLE_SCREENSHOTS && (
        <p className="qc-row-meta qc-m-0">
          En fazla {MAX_BUNDLE_SCREENSHOTS} görüntü ekleyebilirsin.
        </p>
      )}

      <div role="status" aria-atomic="true">
        {retest.busy === 'submit' && (
          <span className="qc-wrap-row">
            <span className="qc-spin" aria-hidden="true" /> Jira&apos;ya kaydediliyor…
          </span>
        )}
        {retest.busy === 'capture' && 'Ekran görüntüsü alınıyor…'}
      </div>

      {leaveDialog}
      {retest.statusPrompt && (
        <ConfirmDialog
          title={`${issue.key} artık “${retest.statusPrompt.currentStatusName}” durumunda`}
          description={`Seçilen test durumu “${prefs.retestStatusName}” idi. Yine de yorum ve ekler bu kayda yazılsın mı?`}
          confirmLabel="Yine de ekle"
          onCancel={retest.dismissStatusPrompt}
          onConfirm={retest.confirmStatusMismatch}
        />
      )}

      {retest.editingShot?.dataUrl && (
        <ScreenshotEditorModal
          file={{ ...retest.editingShot, dataUrl: retest.editingShot.dataUrl }}
          onSave={retest.updateEditedScreenshot}
          onClose={() => retest.setEditingId(null)}
          notify={notify}
        />
      )}
    </form>
  );
}
