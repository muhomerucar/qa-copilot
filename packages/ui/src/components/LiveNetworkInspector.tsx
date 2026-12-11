import { useEffect, useRef, useState } from 'react';
import type { LiveNetworkSnapshot } from '@qa-copilot/core';
import type { HostBridge, LiveSessionSnapshot } from '../host-bridge.js';
import { formatEvidenceTime } from '../timeline.js';
import { MissingNetworkDetails, type NetworkDetailOriginsControl } from './MissingNetworkDetails.js';
import { NetworkRequestDetails } from './NetworkRequestDetails.js';
import { matchesRequest, RequestFilter } from './NetworkRequestList.js';

export function LiveNetworkInspector({ bridge, session, detailOrigins }: {
  bridge: HostBridge; session: LiveSessionSnapshot; detailOrigins?: NetworkDetailOriginsControl | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<LiveNetworkSnapshot | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pending, setPending] = useState<{ id: string; included: boolean } | null>(null);
  const [query, setQuery] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [selectionError, setSelectionError] = useState(false);
  const revision = useRef(0);
  revision.current = session.networkRevision ?? 0;

  useEffect(() => {
    const startedAt = session.startedAt;
    const read = bridge.getLiveNetwork;
    if (!open || !startedAt || !read) return;
    let mounted = true;
    let inFlight = false;
    let readRevision = -1;
    async function refresh() {
      const currentRevision = revision.current;
      if (!read || !startedAt || inFlight || currentRevision === readRevision) return;
      inFlight = true;
      try {
        const next = await read(startedAt);
        if (!mounted) return;
        setSnapshot(next);
        setLoadError(false);
        readRevision = currentRevision;
      } catch {
        if (mounted) setLoadError(true);
      } finally {
        inFlight = false;
      }
    }
    void refresh();
    const interval = window.setInterval(() => void refresh(), 500);
    return () => { mounted = false; window.clearInterval(interval); };
  }, [bridge, open, session.startedAt]);

  async function include(id: string, included: boolean) {
    const startedAt = session.startedAt;
    if (!startedAt || !bridge.setLiveNetworkRequestIncluded) return;
    setPending({ id, included });
    setSelectionError(false);
    try {
      const saved = await bridge.setLiveNetworkRequestIncluded(startedAt, id, included);
      if (!saved) throw new Error('Seçim kaydedilemedi.');
      setSnapshot((current) => {
        if (current?.startedAt !== startedAt) return current;
        const ids = new Set(current.selectedRequestIds);
        if (included) ids.add(id);
        else ids.delete(id);
        return { ...current, selectedRequestIds: [...ids] };
      });
    } catch {
      setSelectionError(true);
    } finally {
      setPending(null);
    }
  }

  const current = snapshot?.startedAt === session.startedAt ? snapshot : null;
  const selected = new Set(current?.selectedRequestIds);
  const entries = [
    ...(current?.requests ?? []).map((entry) => ({ entry, isError: false })),
    ...(current?.errors ?? []).map((entry) => ({ entry, isError: true })),
  ].sort((a, b) => b.entry.timestamp.localeCompare(a.entry.timestamp));
  const visible = entries.filter(({ entry }) => matchesRequest(entry, query));

  return (
    <section aria-label="Canlı ağ istekleri" className="qc-card qc-card-pad">
      <button type="button" className="qc-btn qc-btn-sm" aria-expanded={open} aria-controls="live-network-list"
        onClick={() => setOpen((value) => !value)}>
        {open ? 'Ağ isteklerini gizle' : 'Ağ isteklerini incele'}
      </button>
      <div id="live-network-list" hidden={!open}>
        {open && (
          <>
            {loadError && <div className="qc-row-meta" role="alert">Ağ istekleri okunamadı. Yeniden deneniyor…</div>}
            {selectionError && <div className="qc-row-meta" role="alert">Çağrı seçilemedi. Listeyi kontrol et.</div>}
            {!current && !loadError && <div className="qc-row-meta" role="status">Ağ istekleri okunuyor…</div>}
            {current && entries.length === 0 && <div className="qc-row-meta">Bu kayıtta henüz çağrı yok.</div>}
            {entries.length > 1 && (
              <div className="qc-request-tools">
                <RequestFilter value={query} onChange={setQuery} shown={visible.length} total={entries.length} />
              </div>
            )}
            {entries.length > 0 && (
              <ul className="qc-request-list" aria-label="Kaydedilen ağ istekleri">
                {visible.map(({ entry, isError }) => {
                  const name = `${entry.method} ${entry.url}`;
                  const showDetail = expandedId === entry.id;
                  const errorText = 'errorText' in entry ? entry.errorText : undefined;
                  // Hata aynı listede başarıdan ayrılsın: 200 dönen GraphQL hatası da durum satırında görünür.
                  const statusLabel = entry.status ? `HTTP ${entry.status}` : 'Ağ hatası';
                  const status = isError && errorText === 'GraphQL errors' ? `${statusLabel}, GraphQL hatası` : statusLabel;
                  return (
                    <li key={entry.id}>
                      <button type="button" className="qc-inspector-toggle" aria-expanded={showDetail}
                        onClick={() => setExpandedId(showDetail ? null : entry.id)}>
                        <code className="qc-inspector-path qc-mono">{name}</code>
                        <span className={isError ? 'qc-inspector-meta is-error' : 'qc-inspector-meta'}>{status}</span>
                      </button>
                      {showDetail && (
                        <div className="qc-inspector-drawer">
                          <div className="qc-row-meta">
                            {formatEvidenceTime(entry.timestamp)}{entry.durationMs !== undefined ? `, ${Math.round(entry.durationMs)} ms` : ''}
                          </div>
                          {errorText && <div className="qc-row-meta">{errorText}</div>}
                          {entry.bodyCapture || isError ? <NetworkRequestDetails entry={entry} /> : (
                            <MissingNetworkDetails url={entry.url} live={session.networkDetails === true} control={detailOrigins} />
                          )}
                          {!isError && bridge.setLiveNetworkRequestIncluded && (
                            <label className="qc-request-option">
                              <input type="checkbox" className="qc-checkbox" checked={pending?.id === entry.id ? pending.included : selected.has(entry.id)}
                                disabled={pending !== null} aria-label={`${name} isteğini pakete ekle`}
                                onChange={(event) => void include(entry.id, event.currentTarget.checked)} />
                              <span>Pakete ekle</span>
                            </label>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}
