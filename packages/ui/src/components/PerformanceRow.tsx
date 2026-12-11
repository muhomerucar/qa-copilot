import type { MouseEvent } from 'react';
import { Gauge } from 'lucide-react';
import {
  PERFORMANCE_RATING_LABELS,
  countPoorPerformance,
  formatDurationTr,
  ratePerformance,
  summarizePerformance,
  type PerformanceEvidence,
  type ResolvedPerformanceThresholds,
  type UserStep,
} from '@qa-copilot/core';
import { HelpTip } from './HelpTip.js';

/** Seçim yoksa (yeni paket) kötü dereceli bir kalem varsa pakete girer; testçinin açık tercihi her zaman önce gelir. */
export function isPerformanceSelected(
  selected: { performance?: boolean | undefined },
  perf: PerformanceEvidence | undefined,
  thresholds: ResolvedPerformanceThresholds,
): boolean {
  if (!perf) return false;
  return selected.performance ?? countPoorPerformance(perf, thresholds) > 0;
}

export interface PerformanceRowProps {
  perf: PerformanceEvidence;
  steps: UserStep[];
  thresholds: ResolvedPerformanceThresholds;
  selected: boolean;
  onSelectedChange: (selected: boolean) => void;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onRowClick: (e: MouseEvent<HTMLDivElement>, toggle: () => void) => void;
}

/** Adım 1 kanıt satırı: kayıt sırasında ölçülen bekleme, yavaş istek ve sayfa ölçümleri (docs/15). */
export function PerformanceRow({ perf, steps, thresholds, selected, onSelectedChange, expanded, onExpandedChange, onRowClick }: PerformanceRowProps) {
  const labels = new Map(steps.map((s) => [s.id, s.label]));
  const lines = summarizePerformance(perf, thresholds, labels);
  const poor = countPoorPerformance(perf, thresholds);
  return (
    <div
      className={`qc-list-row is-selectable ${!selected ? 'is-unchecked' : ''}`}
      onClick={(e) => onRowClick(e, () => onSelectedChange(!selected))}
    >
      <input
        id="chk-performance"
        type="checkbox"
        className="qc-checkbox"
        checked={selected}
        onChange={(e) => onSelectedChange(e.target.checked)}
      />
      <div className="qc-row-main">
        <div className="qc-row-head">
          <label htmlFor="chk-performance" className="qc-row-title" style={{ cursor: 'pointer' }}>
            <span className="qc-icon-well" aria-hidden="true">
              <Gauge size={13} strokeWidth={1.8} />
            </span>
            Performans
          </label>
          <HelpTip
            label="Performans ölçümü hakkında"
            text="Bu oturumda, bu makinede ölçüldü. Adım beklemesi, adımdan sonraki 1 sn içinde başlayan isteklerin en geç bitenine kadardır."
          />
          <button
            type="button"
            className="qc-link-btn"
            aria-expanded={expanded}
            aria-label={expanded ? 'Performans ölçümlerini gizle' : 'Performans ölçümlerini incele'}
            onClick={() => onExpandedChange(!expanded)}
          >
            {expanded ? 'Gizle' : 'İncele'}
          </button>
        </div>
        <div className="qc-row-meta">
          {poor > 0 ? `${poor} yavaşlık bulundu` : 'Ölçüldü; eşiği aşan yavaşlık yok'}
        </div>
        {expanded && (
          <div className="qc-detail-panel">
            <ul className="qc-step-trace" aria-label="Performans ölçümleri">
              {lines.map((line) => (
                <li className="qc-step-trace-item" key={line.id}>
                  <span className={`qc-pill${line.rating === 'poor' ? ' is-danger' : ''}`}>
                    {PERFORMANCE_RATING_LABELS[line.rating]}
                  </span>
                  <span className="qc-step-trace-label">{line.text}</span>
                </li>
              ))}
            </ul>
            {perf.slowRequests.length > 1 && (
              <details className="qc-image-editor-keys">
                <summary className="qc-image-hint">Yavaş istekler ({perf.slowRequests.length})</summary>
                <ul className="qc-step-trace" aria-label="Yavaş istekler">
                  {perf.slowRequests.map((request) => {
                    const rating = ratePerformance('requestMs', request.durationMs, thresholds);
                    return (
                      <li className="qc-step-trace-item" key={request.id}>
                        <span className={`qc-pill${rating === 'poor' ? ' is-danger' : ''}`}>{PERFORMANCE_RATING_LABELS[rating]}</span>
                        <span className="qc-step-trace-label">
                          {request.method} {request.url} {formatDurationTr(request.durationMs)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
