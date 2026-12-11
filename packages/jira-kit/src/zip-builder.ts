import { encodeTextFile } from './text-file.js';
import { strToU8, zipSync } from 'fflate';
import type { EvidenceBundle } from '@qa-copilot/core';
import {
  redactEvidenceBundle,
  redactObject,
  redactText,
  type RedactionOptions,
  type RedactionReport,
} from '@qa-copilot/redaction';
import { imageExtensionFromDataUrl, stripImageMetadata } from './image-metadata.js';
import {
  formatFindingJson,
  formatJiraWikiMarkup,
  formatPlainText,
  formatStandardMarkdown,
} from './formatters.js';
import type { BugDraft } from './schemas.js';

function decodeBase64DataUrl(dataUrl: string): Uint8Array | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(0, commaIdx);
  if (!/;base64$/i.test(header)) return null;
  const base64 = dataUrl.slice(commaIdx + 1);
  if (!base64) return null;

  if (typeof atob === 'function') {
    try {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes;
    } catch {
      return null;
    }
  }

  return null;
}

export interface CreateEvidenceZipOptions {
  /** Opsiyonel Jira Data Center Wiki Markup dosyasını da arşive ekle (varsayılan: true) */
  includeJiraArtifacts?: boolean;
  /** Son kapı maskeleme kuralları (varsa ekip customRules dahil) */
  redactionOptions?: RedactionOptions;
}

/** Yol ayracı, `..` ve özel karakterleri temizler; boş kalırsa 'attachment' döner. */
function safeAttachmentName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return cleaned.length > 0 ? cleaned.slice(0, 120) : 'attachment';
}

/** Aynı ad zaten varsa uzantıdan önce -2, -3 … ekler (sessiz ezme yok). */
function uniqueEntryName(existing: Record<string, unknown>, path: string): string {
  if (!Object.hasOwn(existing, path)) return path;
  const dot = path.lastIndexOf('.');
  const hasExt = dot > path.lastIndexOf('/');
  const stem = hasExt ? path.slice(0, dot) : path;
  const ext = hasExt ? path.slice(dot) : '';
  for (let n = 2; ; n++) {
    const candidate = `${stem}-${n}${ext}`;
    if (!Object.hasOwn(existing, candidate)) return candidate;
  }
}

/**
 * Maskelenmiş kanıt paketini araç-agnostik çekirdek bulgu dosyalarıyla
 * (finding-report.md, finding-report.txt, finding-report.json, görsel, loglar, denetim özeti)
 * tarayıcı/Node uyumlu .zip arşivi olarak paketler.
 *
 * SON KAPI (yapısal + metin, JSON bozmadan):
 * JSON.stringify ve biçimlendirmeden ÖNCE `redactEvidenceBundle` ve `redactObject` çalışır
 * (idempotent; zaten maskelenmiş nesnelerde ek maskeleme 0 olur). Böylece hem yapısal
 * başlık/query/HAR alanları kaçmaz hem de üretilen .json dosyaları asla sözdizimsel olarak bozulmaz.
 * Görsellerin EXIF/metin metadata'sı silinir; piksel içeriği yakalama katmanının (blur) sorumluluğundadır.
 */
export function createEvidenceZip(
  sanitizedBundle: EvidenceBundle,
  draft: BugDraft,
  report: RedactionReport,
  options: CreateEvidenceZipOptions = {},
): Uint8Array {
  const includeJira = options.includeJiraArtifacts !== false;
  const redactOpts = options.redactionOptions;

  // Yapısal son kapı: JSON/biçimlendirme öncesinde hem bundle hem draft taranır (idempotent)
  const gatedBundleRes = redactEvidenceBundle(sanitizedBundle, redactOpts);
  const gatedDraftRes = redactObject(draft, redactOpts);
  const gatedBundle = gatedBundleRes.sanitized;
  const gatedDraft = gatedDraftRes.sanitized;
  let finalGateRedactions =
    gatedBundleRes.report.totalRedactions + gatedDraftRes.report.totalRedactions;

  const entries: Record<string, Uint8Array> = {
    'finding-report.md': strToU8(formatStandardMarkdown(gatedDraft)),
    'finding-report.txt': encodeTextFile(formatPlainText(gatedDraft)),
    'finding-report.json': strToU8(formatFindingJson(gatedDraft)),
    'evidence-bundle-redacted.json': strToU8(
      JSON.stringify(
        {
          ...gatedBundle,
          files: gatedBundle.files.map(({ dataUrl: _omit, highlightLayer: _layer, ...rest }) => rest),
        },
        null,
        2,
      ),
    ),
  };

  if (includeJira) {
    entries['jira-wiki-markup.txt'] = encodeTextFile(formatJiraWikiMarkup(gatedDraft));
  }

  if (gatedBundle.networkErrors.length > 0) {
    entries['network-errors-redacted.json'] = strToU8(
      JSON.stringify(gatedBundle.networkErrors, null, 2),
    );
  }

  if (gatedBundle.consoleErrors.length > 0) {
    const logText = gatedBundle.consoleErrors
      .map((c) => `[${c.timestamp}] [${c.level.toUpperCase()}] ${c.message}${c.stack ? `\n${c.stack}` : ''}`)
      .join('\n\n');
    entries['console-logs-redacted.txt'] = encodeTextFile(logText);
  }

  let shotIdx = 0;
  for (const file of gatedBundle.files) {
    if (file.kind === 'screenshot' && file.dataUrl) {
      const bytes = decodeBase64DataUrl(file.dataUrl);
      if (bytes) {
        shotIdx++;
        const ext = imageExtensionFromDataUrl(file.dataUrl);
        entries[uniqueEntryName(entries, `screenshot-redacted-${shotIdx}.${ext}`)] =
          stripImageMetadata(bytes);
      }
    } else if (file.contentText) {
      const nameGate = redactText(file.name, redactOpts);
      finalGateRedactions += nameGate.report.totalRedactions;
      entries[uniqueEntryName(entries, `attachments/${safeAttachmentName(nameGate.sanitized)}`)] =
        strToU8(file.contentText);
    }
  }

  // Denetim özeti en sonda yazılır: son kapının ek maskeleme sayısını içerir
  entries['redaction-audit.json'] = strToU8(
    JSON.stringify({ ...report, finalGateRedactions }, null, 2),
  );

  return zipSync(entries, { level: 6 });
}
