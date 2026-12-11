import { useState, type ReactNode } from 'react';
import type { EvidenceBundle } from '@qa-copilot/core';
import { NetworkErrorInspector, StepTimelineList } from './EvidenceInspectors.js';
import { NetworkRequestList } from './NetworkRequestList.js';

export interface RetestEvidenceProps {
  /** Maskelenmiş kanıt. */
  bundle: EvidenceBundle;
  errorCount: number;
  includeSteps: boolean;
  includeErrors: boolean;
  requestIds: string[];
  maskedCount: number;
  disabled: boolean;
  onIncludeSteps: (value: boolean) => void;
  onIncludeErrors: (value: boolean) => void;
  onToggleRequests: (ids: string[], checked: boolean) => void;
  onRemoveStep: (id: string) => void;
  onCopyText: (text: string, label: string) => void;
}

const formatNumber = new Intl.NumberFormat('tr-TR');

function EvidenceRow({ title, meta, checked, onCheck, children }: {
  title: string;
  meta: string;
  checked?: boolean;
  onCheck?: (value: boolean) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`qc-list-row${checked === false ? ' is-unchecked' : ''}`}>
      {onCheck && (
        <input
          type="checkbox"
          className="qc-checkbox"
          aria-label={`${title}, gönderime ekle`}
          checked={checked}
          onChange={(event) => onCheck(event.target.checked)}
        />
      )}
      <div className="qc-row-main">
        <div className="qc-row-head">
          <span className="qc-row-title">{title}</span>
          <button
            type="button"
            className="qc-link-btn"
            aria-expanded={open}
            aria-label={`${title}: ${open ? 'gizle' : 'incele'}`}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? 'Gizle' : 'İncele'}
          </button>
        </div>
        <div className="qc-row-meta">{meta}</div>
        {open && children}
      </div>
    </div>
  );
}

/** Canlı kayıttan gelen kanıtta yoruma ve .zip dosyasına girecekleri seçtirir. */
export function RetestEvidence({
  bundle,
  errorCount,
  includeSteps,
  includeErrors,
  requestIds,
  maskedCount,
  disabled,
  onIncludeSteps,
  onIncludeErrors,
  onToggleRequests,
  onRemoveStep,
  onCopyText,
}: RetestEvidenceProps) {
  const requests = bundle.networkRequests ?? [];
  if (bundle.steps.length + errorCount + requests.length === 0) return null;
  return (
    <div className="qc-card">
      <fieldset className="qc-fieldset" disabled={disabled}>
        <legend className="qc-sr-only">Günlükler</legend>
        <div className="qc-list-row">
          <div className="qc-row-main">
            <div className="qc-row-head">
              <span className="qc-label qc-m-0">Yoruma ve .zip dosyasına girecekler</span>
              {maskedCount > 0 && (
                <span className="qc-pill is-safe">{formatNumber.format(maskedCount)} veri maskelendi</span>
              )}
            </div>
          </div>
        </div>
        {bundle.steps.length > 0 && (
          <EvidenceRow title="Adımlar" meta={`${bundle.steps.length} adım`} checked={includeSteps} onCheck={onIncludeSteps}>
            <StepTimelineList steps={bundle.steps} onRemoveStep={onRemoveStep} />
          </EvidenceRow>
        )}
        {errorCount > 0 && (
          <EvidenceRow title="Hatalar" meta={`${errorCount} ağ ve konsol hatası`} checked={includeErrors} onCheck={onIncludeErrors}>
            <NetworkErrorInspector
              networkErrors={bundle.networkErrors}
              consoleErrors={bundle.consoleErrors}
              onCopyText={onCopyText}
            />
          </EvidenceRow>
        )}
        {requests.length > 0 && (
          <EvidenceRow title="Ağ istekleri" meta={`${requests.length} istek, ${requestIds.length} seçili`}>
            <NetworkRequestList requests={requests} selectedIds={new Set(requestIds)} onToggle={onToggleRequests} />
          </EvidenceRow>
        )}
      </fieldset>
    </div>
  );
}
