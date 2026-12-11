import { useState } from 'react';
import type { NetworkRequest } from '@qa-copilot/core';
import { formatEvidenceTime } from '../timeline.js';
import { NetworkRequestDetails } from './NetworkRequestDetails.js';

/** Yazılan her sözcük yöntemde, adreste ya da durum kodunda geçmelidir. */
export function matchesRequest(entry: { method: string; url: string; status: number }, query: string): boolean {
  const text = `${entry.method} ${entry.status} ${entry.url}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

export function RequestFilter({ value, onChange, shown, total }: {
  value: string; onChange: (value: string) => void; shown: number; total: number;
}) {
  return (
    <div>
      <input type="search" className="qc-input" aria-label="İsteklerde ara" placeholder="Adres, yöntem veya durum kodu"
        value={value} onChange={(event) => onChange(event.target.value)} />
      <div className="qc-row-meta" role="status">
        {value.trim() && (shown ? `${total} istekten ${shown} tanesi listeleniyor` : 'Eşleşen istek yok.')}
      </div>
    </div>
  );
}

export interface NetworkRequestListProps {
  /** Maskelenmiş istekler. */
  requests: NetworkRequest[];
  selectedIds: ReadonlySet<string>;
  onToggle: (ids: string[], checked: boolean) => void;
}

/** Yakala adımında pakete girecek isteklerin seçimi. Toplu seçim yalnızca listelenen istekleri değiştirir. */
export function NetworkRequestList({ requests, selectedIds, onToggle }: NetworkRequestListProps) {
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const visible = requests.filter((request) => matchesRequest(request, query));
  const ids = visible.map(({ id }) => id);
  const selectedCount = ids.filter((id) => selectedIds.has(id)).length;
  const filtered = query.trim() !== '';
  return (
    <>
      {requests.length > 1 && (
        <div className="qc-request-tools">
          <RequestFilter value={query} onChange={setQuery} shown={visible.length} total={requests.length} />
          <div className="qc-wrap-row">
            <button type="button" className="qc-btn qc-btn-sm" disabled={selectedCount === ids.length} onClick={() => onToggle(ids, true)}>
              {filtered ? 'Listelenenleri seç' : 'Tümünü seç'}
            </button>
            <button type="button" className="qc-btn qc-btn-sm" disabled={selectedCount === 0} onClick={() => onToggle(ids, false)}>
              {filtered ? 'Listelenenleri bırak' : 'Seçimi kaldır'}
            </button>
          </div>
        </div>
      )}
      <ul className="qc-request-list" aria-label="Ağ istekleri">
        {visible.map((request) => {
          const name = `${request.method} ${request.url}`;
          const meta = `${request.status}, ${formatEvidenceTime(request.timestamp)}${request.durationMs !== undefined ? `, ${Math.round(request.durationMs)} ms` : ''}`;
          const showDetail = expandedId === request.id;
          const choice = (label?: string) => (
            <input type="checkbox" className="qc-checkbox" checked={selectedIds.has(request.id)} aria-label={label}
              onChange={(event) => onToggle([request.id], event.target.checked)} />
          );
          return (
            <li key={request.id}>
              {request.bodyCapture ? (
                <>
                  {/* Kutu pakete ekler, satır ayrıntıyı açar */}
                  <div className="qc-inspector-row">
                    {choice(`${name} isteğini pakete ekle`)}
                    <button type="button" className="qc-inspector-toggle" aria-expanded={showDetail}
                      onClick={() => setExpandedId(showDetail ? null : request.id)}>
                      <code className="qc-inspector-path qc-mono">{name}</code>
                      <span className="qc-inspector-meta">{meta}</span>
                    </button>
                  </div>
                  {showDetail && <div className="qc-inspector-drawer"><NetworkRequestDetails entry={request} /></div>}
                </>
              ) : (
                <label className="qc-request-option">
                  {choice()}
                  <span className="qc-minw-0">
                    <code className="qc-mono">{name}</code>
                    <span className="qc-row-meta">{meta}</span>
                  </span>
                </label>
              )}
              {request.responsePreview && (
                <details>
                  <summary>Maskelenmiş yanıt kesiti</summary>
                  <pre className="qc-code">{request.responsePreview}</pre>
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
