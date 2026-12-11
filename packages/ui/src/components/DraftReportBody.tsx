import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Copy } from 'lucide-react';
import { FINDING_REVIEW_MISSING_INFO_MAX } from '@qa-copilot/core';
import { environmentParts, LAYER_PLAIN_TR, type BugDraft, type SuspectedLayer } from '@qa-copilot/jira-kit';
import type { FieldSource } from '../field-state.js';
import type { DraftFieldKey } from '../draft-changes.js';
import type { ReportSectionId } from '../host-bridge.js';
import { DisclosureSection } from './DisclosureSection.js';
import { FieldMeta, prefilledClass } from './FieldMeta.js';

/** Kompakt metin alanı satır sayısı: içerik kadar (en fazla 4), uzun değerlendirme tek satıra gizlenmez. */
function rowsFor(value: string, min: number, max: number, perLine: number): number {
  const rows = value.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)), 0);
  return Math.min(max, Math.max(min, rows));
}

const compactRows = (value: string) => rowsFor(value, 1, 4, 48);
/** Beklenen ve gerçekleşen: `field-sizing` olmayan tarayıcıda dar panelde de metin kırpılmasın. */
const resultRows = (value: string) => rowsFor(value, 3, 14, 30);

export interface DraftReportBodyProps {
  draft: BugDraft;
  onEditReproduction: () => void;
  showPreconditions: boolean;
  /** Testçinin düzenlediği (maskelenmemiş) metin; rapor `draft`taki maskeli değeri kullanır. */
  expectedInput: string;
  actualInput: string;
  triageInput: string;
  missingInfoInput: string;
  onChangeExpected: (value: string) => void;
  onChangeActual: (value: string) => void;
  onChangeTriage: (value: string) => void;
  onChangeMissingInfo: (value: string) => void;
  /** Olası kaynak (kanıttan tahmin; Jira'da "Olası kaynak" satırı). Verilmezse seçim gösterilmez. */
  onChangeLayer?: (value: SuspectedLayer) => void;
  /** Alan durumları: kaynak, yazılan değerden maskelenecek veri sayısı ve otomatik/öneri metne dönüş. */
  expectedMeta: { source: FieldSource; maskedCount: number; onReset: () => void };
  actualMeta: { source: FieldSource; maskedCount: number; onReset: () => void };
  triageMeta: { source: FieldSource; maskedCount: number; onReset: () => void };
  missingInfoMeta: { source: FieldSource; maskedCount: number; onReset: () => void };
  baselineIsAi: boolean;
  /** AI'nın son yanıtta değiştirdiği alanlar: kutusu bir kez vurgulanır, rozeti "AI güncelledi" olur. */
  aiChanged?: ReadonlySet<DraftFieldKey> | undefined;
  /** Açık ayrıntı bölümleri; temel alanlar her zaman açıktır (tasarım becerisi §2.4). */
  openSections: ReadonlySet<ReportSectionId>;
  onToggleSection: (id: ReportSectionId) => void;
  /** Biçim ve yazım tonu: içerik AppShell'de, ayrıntılar arasında katlanır. */
  formatSection: { summary: string; content: ReactNode };
  onCopySnippet: (text: string, successMessage: string) => void;
}

/**
 * Adım 3 rapor gövdesi: her zaman düzenlenebilir önizleme. Kopyalama biçimi (Markdown / düz metin / JSON)
 * görünümü değiştirmez; testçinin yazdığı alanlar hiçbir seçimle gizlenmez (SKILL §1, Temel 1).
 */
export function DraftReportBody({
  draft,
  onEditReproduction,
  showPreconditions,
  expectedInput,
  actualInput,
  triageInput,
  missingInfoInput,
  onChangeExpected,
  onChangeActual,
  onChangeTriage,
  onChangeMissingInfo,
  onChangeLayer,
  expectedMeta,
  actualMeta,
  triageMeta,
  missingInfoMeta,
  baselineIsAi,
  aiChanged,
  openSections,
  onToggleSection,
  formatSection,
  onCopySnippet,
}: DraftReportBodyProps) {
  const changed = (key: DraftFieldKey) => aiChanged?.has(key) ?? false;
  const mark = (key: DraftFieldKey, base?: string) =>
    [base, changed(key) ? 'is-ai-changed' : undefined].filter(Boolean).join(' ') || undefined;
  const section = (id: ReportSectionId) => ({ id, open: openSections.has(id), onToggle: () => onToggleSection(id) });
  const envParts = environmentParts(draft.environmentSummary);
  const maskedTotal = draft.redactionsApplied;
  const maskedLabel = `${maskedTotal} veri maskelendi`;
  const checkCount = missingInfoInput.split('\n').filter((line) => line.trim()).length;
  return (
      <div className="qc-stack qc-gap-14">

        {showPreconditions && draft.preconditions.length > 0 && (
          <div>
            <h2 id="draft-preconditions-heading" className="qc-h3">Ön koşullar</h2>
            <ul className="qc-steps-ol" aria-labelledby="draft-preconditions-heading">
              {draft.preconditions.map((line, idx) => <li key={idx}>{line}</li>)}
            </ul>
          </div>
        )}
        <div className={mark('stepsToReproduce')}>
          <div className="qc-handoff-row">
            <h2 id="draft-steps-heading" className="qc-h3 qc-m-0">Yeniden üretme adımları</h2>
            <button type="button" className="qc-link-btn" aria-label="Adımları düzenle" aria-haspopup="dialog" onClick={onEditReproduction}>
              Düzenle
            </button>
          </div>
          <ol className="qc-steps-ol" aria-labelledby="draft-steps-heading">
            {draft.stepsToReproduce.map((s, idx) => (
              <li key={idx}>{s}</li>
            ))}
          </ol>
        </div>

        <div className="qc-two-col">
          <div className={mark('expectedResult')}>
            <div className="qc-field-head">
              <h2 className="qc-h3 qc-h3-icon">
                {/* Simge etiketin DIŞINDA: başlığın flex aralığı simge ile metin arasına girsin (e2e ölçer) */}
                <CheckCircle2 size={14} strokeWidth={1.8} aria-hidden="true" />
                <label htmlFor="draft-expected">Beklenen</label>
              </h2>
              <FieldMeta
                id="draft-expected-meta"
                label="Beklenen"
                baselineIsAi={baselineIsAi}
                aiChanged={changed('expectedResult')}
                length={expectedInput.length}
                max={2000}
                {...expectedMeta}
              />
            </div>
            <textarea
              id="draft-expected"
              className={['qc-textarea', prefilledClass(expectedMeta.source)].filter(Boolean).join(' ')}
              rows={resultRows(expectedInput)}
              value={expectedInput}
              maxLength={2000}
              aria-describedby="draft-expected-meta"
              onChange={(e) => onChangeExpected(e.target.value)}
              onBlur={(e) => {
                if (e.currentTarget.value.trim() === '') expectedMeta.onReset();
              }}
            />
          </div>
          <div className={mark('actualResult')}>
            <div className="qc-field-head">
              <h2 className="qc-h3 qc-h3-icon">
                {/* Simge etiketin DIŞINDA: başlığın flex aralığı simge ile metin arasına girsin (e2e ölçer) */}
                <AlertCircle size={14} strokeWidth={1.8} aria-hidden="true" />
                <label htmlFor="draft-actual">Gerçekleşen</label>
              </h2>
              <FieldMeta
                id="draft-actual-meta"
                label="Gerçekleşen"
                baselineIsAi={baselineIsAi}
                aiChanged={changed('actualResult')}
                length={actualInput.length}
                max={2000}
                {...actualMeta}
              />
            </div>
            <textarea
              id="draft-actual"
              className={['qc-textarea', prefilledClass(actualMeta.source)].filter(Boolean).join(' ')}
              rows={resultRows(actualInput)}
              value={actualInput}
              maxLength={2000}
              aria-describedby="draft-actual-meta"
              onChange={(e) => onChangeActual(e.target.value)}
              onBlur={(e) => {
                if (e.currentTarget.value.trim() === '') actualMeta.onReset();
              }}
            />
          </div>
        </div>

        <div className="qc-disclosure-group">
          <DisclosureSection
            {...section('triage')}
            title="Ön değerlendirme"
            summary={LAYER_PLAIN_TR[draft.suspectedLayer]}
            meta={
              <FieldMeta
                id="draft-triage-meta"
                label="Ön değerlendirme"
                baselineIsAi={baselineIsAi}
                aiChanged={changed('triageReasoning')}
                compact
                empty={triageInput.trim() === ''}
                length={triageInput.length}
                max={4000}
                {...triageMeta}
              />
            }
          >
            <div className={mark('triageReasoning', 'qc-stack qc-gap-3')}>
              {onChangeLayer && (
                <div className={mark('suspectedLayer', 'qc-inline-field')}>
                  <label className="qc-label qc-m-0" htmlFor="draft-layer">
                    Olası kaynak
                  </label>
                  <select
                    id="draft-layer"
                    className="qc-select"
                    value={draft.suspectedLayer}
                    onChange={(e) => onChangeLayer(e.target.value as SuspectedLayer)}
                  >
                    {(Object.entries(LAYER_PLAIN_TR) as [SuspectedLayer, string][]).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <textarea
                id="draft-triage"
                className={['qc-textarea qc-textarea-compact', prefilledClass(triageMeta.source)].filter(Boolean).join(' ')}
                rows={compactRows(triageInput)}
                value={triageInput}
                maxLength={4000}
                aria-labelledby="triage-section-title"
                aria-describedby="draft-triage-meta"
                onChange={(e) => onChangeTriage(e.target.value)}
                // Boş bırakılan alan raporda otomatik metne döner; kutu da aynısını göstersin (görünen = giden)
                onBlur={(e) => {
                  if (e.target.value.trim() === '') triageMeta.onReset();
                }}
              />
            </div>
          </DisclosureSection>

          <DisclosureSection
            {...section('checks')}
            title="Doğrulanması önerilen noktalar"
            summary={checkCount > 0 ? `${checkCount} nokta` : 'Henüz nokta eklenmedi'}
            meta={
              <FieldMeta
                id="draft-checks-meta"
                label="Doğrulanması önerilen noktalar"
                baselineIsAi={baselineIsAi}
                aiChanged={changed('missingInformation')}
                compact
                empty={checkCount === 0}
                length={missingInfoInput.length}
                max={FINDING_REVIEW_MISSING_INFO_MAX}
                {...missingInfoMeta}
              />
            }
          >
            <div className={mark('missingInformation')}>
              <textarea
                id="draft-checks"
                className={['qc-textarea qc-textarea-compact', checkCount > 0 ? prefilledClass(missingInfoMeta.source) : undefined]
                  .filter(Boolean).join(' ')}
                rows={compactRows(missingInfoInput)}
                placeholder="Her satıra bir doğrulama noktası yaz."
                value={missingInfoInput}
                maxLength={FINDING_REVIEW_MISSING_INFO_MAX}
                aria-labelledby="checks-section-title"
                aria-describedby="draft-checks-meta"
                onChange={(e) => onChangeMissingInfo(e.target.value)}
              />
            </div>
          </DisclosureSection>

          <DisclosureSection
            {...section('environment')}
            title="Ortam ve maskeleme"
            summary={[maskedLabel, ...envParts.slice(0, 2)].join(', ')}
          >
            <ul className="qc-env-list" aria-label="Ortam">
              <li>
                <span className="qc-pill is-safe">{maskedLabel}</span>
              </li>
              {envParts.map((part) => (
                <li key={part} className={/^https?:\/\//.test(part) ? 'qc-mono' : undefined}>{part}</li>
              ))}
            </ul>
          </DisclosureSection>

          <DisclosureSection {...section('format')} title="Biçim ve yazım tonu" summary={formatSection.summary}>
            {formatSection.content}
          </DisclosureSection>

          {draft.technicalEvidenceJson && (
            <DisclosureSection {...section('tech')} title="Teknik kanıt özeti" summary="Geliştirici için JSON özeti">
              <div className="qc-stack qc-gap-3">
                <div>
                  <button
                    type="button"
                    className="qc-btn qc-btn-sm"
                    onClick={() => onCopySnippet(draft.technicalEvidenceJson!, 'Teknik kanıt JSON kopyalandı')}
                  >
                    <Copy size={13} aria-hidden="true" /> JSON'u kopyala
                  </button>
                </div>
                <pre className="qc-code qc-code-compact" tabIndex={0} aria-label="Teknik kanıt özeti">
                  {draft.technicalEvidenceJson}
                </pre>
              </div>
            </DisclosureSection>
          )}
        </div>
      </div>
  );
}
