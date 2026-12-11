import { useId, useState } from 'react';
import type { NetworkBodyCaptureState, NetworkRequest } from '@qa-copilot/core';
import { tabPanelProps, ViewTabs } from './ViewTabs.js';

type NetworkDetails = Pick<NetworkRequest, 'url' | 'status' | 'requestQuery' | 'requestHeaders' | 'responseHeaders' | 'requestBody' | 'responseBody' | 'bodyCapture'>;

const BODY_STATUS: Record<NetworkBodyCaptureState, string> = {
  captured: 'Gövde görüntülenemedi.',
  empty: 'Gövde boş.',
  unavailable: 'Gövdeye erişilemedi.',
  'too-large': 'Gövde boyut sınırını aştı.',
};

/** Yakalanan en büyük JSON gövdesi girintilenince de tam görünür. */
const MAX_DETAIL_BODY_CHARS = 600_000;

export function formatMaskedBody(raw: string, limit = 1500): string {
  const trimmed = raw.trim();
  let formatted = trimmed;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      formatted = JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      formatted = trimmed;
    }
  }
  return formatted.length > limit ? `${formatted.slice(0, limit)}\n… (kısaltıldı)` : formatted;
}

/** Form ve sorgu alanları ayrı satırda ve okunur yazılır. */
function formatFields(fields: string): string {
  return [...new URLSearchParams(fields)].map(([name, value]) => `${name}=${value}`).join('\n');
}

/** Hata ve HAR kaydında sorgu ayrı saklanmaz, adresin içindedir. */
function queryOf({ requestQuery, url }: NetworkDetails): string {
  return requestQuery ?? /\?([^#]+)/.exec(url)?.[1] ?? '';
}

function formatDetailBody(body: string, form: boolean | undefined): string {
  return form
    ? formatFields(body)
    : formatMaskedBody(body, MAX_DETAIL_BODY_CHARS);
}

type DetailTab = 'headers' | 'request' | 'response';
// 320 px panelde tek satırda kalan kısa adlar; gövdenin tam adı sekmenin içindedir
const DETAIL_TABS = [
  ['headers', 'Başlıklar'], ['request', 'İstek'], ['response', 'Yanıt'],
] as const satisfies readonly (readonly [DetailTab, string])[];

/** Bir isteğin maskelenmiş başlık ve gövdeleri; geliştirici araçları açılmadan sekmelerde okunur. */
export function NetworkRequestDetails({ entry }: { entry: NetworkDetails }) {
  const idBase = useId();
  // Açılışta testçinin en çok baktığı dolu bölüm görünür: hatada yanıt, gönderimde istek gövdesi
  const [tab, setTab] = useState<DetailTab>(() => {
    if (entry.requestBody && !(entry.responseBody && entry.status >= 400)) return 'request';
    return entry.responseBody ? 'response' : 'headers';
  });
  const query = queryOf(entry);

  const headers = (label: string, values: Record<string, string> | undefined) => (
    <div className="qc-inspector-block">
      <span className="qc-inspector-k">{label}</span>
      {values && Object.keys(values).length > 0 ? (
        <pre className="qc-code qc-code-compact" tabIndex={0} aria-label={label}>
          {Object.entries(values).map(([name, value]) => `${name}: ${value}`).join('\n')}
        </pre>
      ) : <span className="qc-row-meta">{entry.bodyCapture ? 'Sayfanın görebildiği başlık yok.' : 'Başlık kaydedilmedi.'}</span>}
    </div>
  );
  const body = (label: string, text: string | undefined, state: NetworkBodyCaptureState | undefined, form: boolean | undefined) => (
    <div className="qc-inspector-block">
      <span className="qc-inspector-k">{label}</span>
      {text && <pre className="qc-code qc-code-compact" tabIndex={0} aria-label={label}>{formatDetailBody(text, form)}</pre>}
      {text && state === 'too-large' && <span className="qc-row-meta">Gövde boyut sınırını aştı, başı gösteriliyor.</span>}
      {!text && <span className="qc-row-meta">{state ? BODY_STATUS[state] : text === '' ? BODY_STATUS.empty : 'Gövde kaydedilmedi.'}</span>}
    </div>
  );

  return (
    <div className="qc-stack qc-gap-3">
      <div><ViewTabs inline label="İstek ayrıntısı" idBase={idBase} value={tab} options={DETAIL_TABS} onChange={setTab} /></div>
      <div {...tabPanelProps(idBase, 'headers')} hidden={tab !== 'headers'}>
        <div className="qc-stack qc-gap-3">
          {headers('İstek başlıkları', entry.requestHeaders)}
          {headers('Yanıt başlıkları', entry.responseHeaders)}
        </div>
      </div>
      <div {...tabPanelProps(idBase, 'request')} hidden={tab !== 'request'}>
        <div className="qc-stack qc-gap-3">
          {query && (
            <div className="qc-inspector-block">
              <span className="qc-inspector-k">Sorgu parametreleri</span>
              <pre className="qc-code qc-code-compact" tabIndex={0} aria-label="Sorgu parametreleri">{formatFields(query)}</pre>
            </div>
          )}
          {body('İstek gövdesi', entry.requestBody, entry.bodyCapture?.request, entry.bodyCapture?.requestForm)}
        </div>
      </div>
      <div {...tabPanelProps(idBase, 'response')} hidden={tab !== 'response'}>
        {body('Yanıt gövdesi', entry.responseBody, entry.bodyCapture?.response, entry.bodyCapture?.responseForm)}
      </div>
    </div>
  );
}
