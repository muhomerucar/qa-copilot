import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, Lock, Trash2 } from 'lucide-react';
import { buildCurl, extractCorrelationIds, type ConsoleError, type NetworkError, type UserStep } from '@qa-copilot/core';
import { formatEvidenceTime } from '../timeline.js';
import { formatMaskedBody, NetworkRequestDetails } from './NetworkRequestDetails.js';

export const REDACTION_CATEGORY_LABELS: Record<string, string> = {
  HEADER_SECRET: 'İstek başlığı',
  JSON_SECRET: 'JSON gizli alanı',
  JWT: 'JWT belirteci',
  API_KEY: 'API anahtarı',
  PRIVATE_KEY: 'Özel anahtar',
  TCKN: 'TCKN',
  IBAN: 'IBAN',
  CREDIT_CARD: 'Kart numarası',
  EMAIL: 'E-posta',
  PHONE_TR: 'Telefon',
  CUSTOM: 'Özel kural',
};

export function formatRedactionCategory(category: string): string {
  return REDACTION_CATEGORY_LABELS[category] ?? category;
}

const STEP_ACTION_LABELS: Record<UserStep['action'], string> = {
  click: 'Tıkla',
  input: 'Girdi',
  navigate: 'Sayfa',
  submit: 'Form',
  'sensitive-input-blocked': 'Engellendi',
};

function shortPathOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.pathname || '/';
  } catch {
    return url.length > 72 ? `${url.slice(0, 72)}…` : url;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

function formatNetworkCopyPayload(item: NetworkError, occurrences: number): string {
  const statusText = item.status === 0 ? 'Ağ hatası' : `HTTP ${item.status}`;
  const duration = item.durationMs !== undefined ? ` (${Math.round(item.durationMs)} ms)` : '';
  const repeat = occurrences > 1 ? ` [×${occurrences}]` : '';
  const lines = [`${item.method} ${item.url} -> ${statusText}${duration}${repeat}`];
  if (item.errorText) lines.push(`Hata: ${item.errorText}`);
  for (const id of extractCorrelationIds(item)) lines.push(`İzleme kimliği: ${id.name}: ${id.value}`);
  if (item.requestHeaders && Object.keys(item.requestHeaders).length > 0) {
    lines.push('İstek başlıkları:');
    for (const [k, v] of Object.entries(item.requestHeaders)) {
      lines.push(`  ${k}: ${v}`);
    }
  }
  if (item.requestBody) {
    lines.push('İstek gövdesi:');
    lines.push(formatMaskedBody(item.requestBody));
  }
  if (item.responseBody) {
    lines.push('Yanıt gövdesi:');
    lines.push(formatMaskedBody(item.responseBody));
  }
  return lines.join('\n');
}

function formatConsoleCopyPayload(item: ConsoleError): string {
  const loc = item.source ? ` (${item.source}${item.line !== undefined ? `:${item.line}` : ''})` : '';
  const lines = [`[${item.level === 'warn' ? 'Uyarı' : 'Hata'}] ${item.message}${loc}`];
  if (item.stack) lines.push(formatMaskedBody(item.stack));
  return lines.join('\n');
}

interface NetworkErrorGroup {
  key: string;
  primary: NetworkError;
  primaryIndex: number;
  items: { entry: NetworkError; index: number }[];
  shortPath: string;
}

export interface NetworkErrorInspectorProps {
  /** YALNIZCA redactEvidenceBundle çıktısı (maskelenmiş) listeler verilmelidir. */
  networkErrors: NetworkError[];
  consoleErrors: ConsoleError[];
  onCopyText: (text: string, label: string) => void;
  initiallyOpen?: boolean;
  splitNetworkDetails?: boolean;
  primaryNetworkErrorIndex?: number | undefined;
  onPrimaryNetworkErrorChange?: ((index: number | undefined) => void) | undefined;
}

/**
 * Adım 1 için maskelenmiş ağ ve konsol hatası inceleyici.
 * Aynı method + sunucu + path + status ağ hatalarını ×N olarak gruplar; tek tıkla kopyalama her zaman maskelenmiş veriyi kopyalar.
 */
export function NetworkErrorInspector({
  networkErrors,
  consoleErrors,
  onCopyText,
  initiallyOpen = false,
  splitNetworkDetails = false,
  primaryNetworkErrorIndex,
  onPrimaryNetworkErrorChange,
}: NetworkErrorInspectorProps) {
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});
  /** Grupta ayrıntısı açık tekrar (ağ hatası kimliği); seçilmediyse grubun ilk ya da ana hatası. */
  const [repeatIds, setRepeatIds] = useState<Record<string, string>>({});
  const detailId = useId();
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);
  const networkListRef = useRef<HTMLDivElement>(null);
  const focusDetailOnOpen = useRef(false);

  const groups = useMemo<NetworkErrorGroup[]>(() => {
    const map = new Map<string, NetworkErrorGroup>();
    for (const [index, ne] of networkErrors.entries()) {
      const sp = shortPathOf(ne.url);
      const key = `${ne.method.toUpperCase()}|${hostOf(ne.url)}|${sp}|${ne.status}`;
      const existing = map.get(key);
      if (existing) {
        existing.items.push({ entry: ne, index });
        if (index === primaryNetworkErrorIndex) {
          existing.primary = ne;
          existing.primaryIndex = index;
        }
      } else {
        map.set(key, { key, primary: ne, primaryIndex: index, items: [{ entry: ne, index }], shortPath: sp });
      }
    }
    const found = Array.from(map.values());
    // Aynı yol iki sunucuda hata verdiyse satırlar sunucu adıyla ayrılır
    const hosts = new Map<string, Set<string>>();
    for (const { shortPath, primary } of found) hosts.set(shortPath, (hosts.get(shortPath) ?? new Set()).add(hostOf(primary.url)));
    return found.map((group) => (
      hosts.get(group.shortPath)!.size > 1 ? { ...group, shortPath: hostOf(group.primary.url) + group.shortPath } : group
    ));
  }, [networkErrors, primaryNetworkErrorIndex]);

  function toggleOpen(id: string) {
    setOpenIds((prev) => ({ ...prev, [id]: !(prev[id] ?? initiallyOpen) }));
  }

  const split = splitNetworkDetails && groups.length > 0;
  const openGroup = split ? groups.find(({ key }) => openIds[key]) : undefined;
  const openGroupKey = openGroup?.key;

  useLayoutEffect(() => {
    if (openGroupKey && focusDetailOnOpen.current) {
      focusDetailOnOpen.current = false;
      detailHeadingRef.current?.focus();
    }
  }, [openGroupKey]);

  function showNetworkGroup(key?: string) {
    setOpenIds((prev) => {
      const next = { ...prev };
      for (const group of groups) next[group.key] = group.key === key;
      return next;
    });
  }

  function renderNetworkDetails(group: NetworkErrorGroup) {
    const { entry: ne, index } = group.items.find(({ entry }) => entry.id === repeatIds[group.key])
      ?? { entry: group.primary, index: group.primaryIndex };
    const isPrimary = primaryNetworkErrorIndex === index;
    const correlationIds = extractCorrelationIds(ne);
    return (
      <>
        {onPrimaryNetworkErrorChange && (networkErrors.length > 1 || isPrimary) && (
          <div className="qc-inspector-block">
            <button
              type="button"
              className="qc-link-btn"
              aria-pressed={isPrimary}
              onClick={() => onPrimaryNetworkErrorChange(isPrimary ? undefined : index)}
            >
              {isPrimary && <Check size={13} aria-hidden="true" />}
              Ana hata olarak seç
            </button>
          </div>
        )}
        <div className="qc-inspector-kv">
          <span className="qc-inspector-k">Adres</span>
          <span className="qc-mono qc-inspector-v">{ne.url}</span>
        </div>
        {split && ne.durationMs !== undefined && (
          <div className="qc-inspector-kv">
            <span className="qc-inspector-k">Süre</span>
            <span className="qc-mono qc-inspector-v">{Math.round(ne.durationMs)} ms</span>
          </div>
        )}
        {ne.errorText && (
          <div className="qc-inspector-kv">
            <span className="qc-inspector-k">Hata</span>
            <span className="qc-inspector-v">{ne.errorText}</span>
          </div>
        )}
        {correlationIds.map((id) => (
          <div className="qc-inspector-kv" key={`${id.name}:${id.value}`}>
            <span className="qc-inspector-k">İzleme kimliği</span>
            <span className="qc-mono qc-inspector-v">
              {id.name}: {id.value}
            </span>
          </div>
        ))}
        {group.items.length > 1 && (
          <label className="qc-inspector-kv">
            <span className="qc-inspector-k">Gösterilen tekrar</span>
            <select
              className="qc-select"
              value={ne.id}
              onChange={(event) => setRepeatIds((prev) => ({ ...prev, [group.key]: event.target.value }))}
            >
              {group.items.map(({ entry }, order) => (
                <option key={entry.id} value={entry.id}>
                  {order + 1}. {formatEvidenceTime(entry.timestamp)}
                  {entry.durationMs !== undefined ? `, ${Math.round(entry.durationMs)} ms` : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        <NetworkRequestDetails entry={ne} />
        <div className="qc-inspector-block">
          <button
            type="button"
            className="qc-btn qc-btn-sm qc-btn-ghost"
            onClick={() => onCopyText(buildCurl(ne), 'Maskelenmiş cURL komutu kopyalandı')}
          >
            <Copy size={13} aria-hidden="true" /> cURL olarak kopyala
          </button>
        </div>
      </>
    );
  }

  const networkRows = groups.map((group) => {
    const ne = group.primary;
    const isOpen = split ? openGroupKey === group.key : openIds[group.key] ?? initiallyOpen;
    const isPrimary = primaryNetworkErrorIndex === group.primaryIndex;
    const statusTone = ne.status === 0 || ne.status >= 500 ? 'is-danger' : ne.status >= 400 ? 'is-warn' : '';
    const statusLabel = ne.status === 0 ? 'Ağ' : String(ne.status);
    return (
      <div className="qc-inspector-item" key={group.key}>
        <div className="qc-inspector-row">
          <button
            type="button"
            className="qc-inspector-toggle"
            aria-expanded={isOpen}
            aria-controls={split ? detailId : undefined}
            onClick={(event) => {
              if (!split) {
                toggleOpen(group.key);
                return;
              }
              focusDetailOnOpen.current = !isOpen && event.detail === 0;
              showNetworkGroup(isOpen ? undefined : group.key);
            }}
          >
            {isOpen ? (
              <ChevronDown size={14} aria-hidden="true" />
            ) : (
              <ChevronRight size={14} aria-hidden="true" />
            )}
            <span className={`qc-pill ${statusTone} qc-mono`}>{statusLabel}</span>
            <span className="qc-inspector-path qc-mono">
              {ne.method} {group.shortPath}
            </span>
            {isPrimary && <span className="qc-pill">Ana hata</span>}
            {group.items.length > 1 && (
              <span className="qc-pill qc-tabular" aria-label={`${group.items.length} tekrar`}>
                ×{group.items.length}
              </span>
            )}
            {!split && ne.durationMs !== undefined && (
              <span className="qc-inspector-meta qc-tabular">{Math.round(ne.durationMs)} ms</span>
            )}
          </button>
          <button
            type="button"
            className="qc-icon-btn"
            aria-label={`Maskelenmiş isteği kopyala: ${ne.method} ${group.shortPath}`}
            title="Maskelenmiş isteği kopyala"
            onClick={() =>
              onCopyText(
                formatNetworkCopyPayload(ne, group.items.length),
                'Maskelenmiş ağ hatası kopyalandı',
              )
            }
          >
            <Copy size={13} aria-hidden="true" />
          </button>
        </div>

        {!split && isOpen && (
          <div className="qc-inspector-drawer">{renderNetworkDetails(group)}</div>
        )}
      </div>
    );
  });

  return (
    <div className="qc-detail-panel">
      {split ? (
        <div className="qc-network-split">
          <div className="qc-network-list" ref={networkListRef}>{networkRows}</div>
          <section
            className="qc-inspector-drawer qc-network-selection"
            aria-label="Ağ hatası ayrıntısı"
            id={detailId}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && openGroup) {
                event.stopPropagation();
                networkListRef.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
                showNetworkGroup();
              }
            }}
          >
            <h2 ref={detailHeadingRef} tabIndex={-1}>İstek ayrıntısı</h2>
            {openGroup ? renderNetworkDetails(openGroup) : <p>Ayrıntı için bir istek seç.</p>}
          </section>
        </div>
      ) : networkRows}

      {consoleErrors.map((ce) => {
        const isOpen = openIds[ce.id] ?? initiallyOpen;
        const tone = ce.level === 'warn' ? 'is-warn' : 'is-danger';
        const hasDetail = Boolean(ce.stack || ce.source);
        return (
          <div className="qc-inspector-item" key={ce.id}>
            <div className="qc-inspector-row">
              {hasDetail ? (
                <button
                  type="button"
                  className="qc-inspector-toggle"
                  aria-expanded={isOpen}
                  onClick={() => toggleOpen(ce.id)}
                >
                  {isOpen ? (
                    <ChevronDown size={14} aria-hidden="true" />
                  ) : (
                    <ChevronRight size={14} aria-hidden="true" />
                  )}
                  <span className={`qc-pill ${tone}`}>
                    {ce.level === 'warn' ? 'Uyarı' : 'Konsol'}
                  </span>
                  <span className="qc-inspector-path qc-mono">{ce.message}</span>
                </button>
              ) : (
                <div className="qc-inspector-static">
                  <span className={`qc-pill ${tone}`}>
                    {ce.level === 'warn' ? 'Uyarı' : 'Konsol'}
                  </span>
                  <span className="qc-inspector-path qc-mono">{ce.message}</span>
                </div>
              )}
              <button
                type="button"
                className="qc-icon-btn"
                aria-label="Maskelenmiş konsol hatasını kopyala"
                title="Maskelenmiş konsol hatasını kopyala"
                onClick={() =>
                  onCopyText(formatConsoleCopyPayload(ce), 'Maskelenmiş konsol hatası kopyalandı')
                }
              >
                <Copy size={13} aria-hidden="true" />
              </button>
            </div>

            {isOpen && hasDetail && (
              <div className="qc-inspector-drawer">
                {ce.source && (
                  <div className="qc-inspector-kv">
                    <span className="qc-inspector-k">Kaynak</span>
                    <span className="qc-mono qc-inspector-v">
                      {ce.source}
                      {ce.line !== undefined ? `:${ce.line}` : ''}
                    </span>
                  </div>
                )}
                {ce.stack && (
                  <div className="qc-inspector-block">
                    <span className="qc-inspector-k">Yığın izi (maskelenmiş)</span>
                    <pre className="qc-code qc-code-compact" tabIndex={0}>
                      {formatMaskedBody(ce.stack)}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export interface StepTimelineListProps {
  steps: UserStep[];
  onRemoveStep?: (stepId: string) => void;
}

/** Adım 1 için kompakt eylem izi listesi: eylem etiketi, saat ve isteğe bağlı tek adım çıkarma. */
export function StepTimelineList({ steps, onRemoveStep }: StepTimelineListProps) {
  return (
    <div className="qc-detail-panel">
      <ol className="qc-step-trace" aria-label="Kaydedilen kullanıcı adımları">
        {steps.map((s) => {
          const isBlocked = s.action === 'sensitive-input-blocked';
          return (
            <li className="qc-step-trace-item" key={s.id}>
              <span className={`qc-pill ${isBlocked ? 'is-safe' : ''}`}>
                {isBlocked && <Lock size={11} aria-hidden="true" />}
                {STEP_ACTION_LABELS[s.action]}
              </span>
              <span className="qc-step-trace-label">{s.label}</span>
              <time className="qc-step-trace-time qc-mono qc-tabular" title={s.timestamp}>{formatEvidenceTime(s.timestamp)}</time>
              {onRemoveStep && (
                <button
                  type="button"
                  className="qc-icon-btn"
                  aria-label={`Adımı çıkar: ${s.label}`}
                  title="Bu adımı paketten çıkar"
                  onClick={() => onRemoveStep(s.id)}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
