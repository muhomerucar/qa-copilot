import {
  ConsoleErrorSchema,
  EvidenceBundleSchema,
  FINDING_LINE_MAX,
  FINDING_PRECONDITIONS_MAX,
  FINDING_STEPS_MAX,
  FINDING_REVIEW_AI_DRAFT_MAX_CHARS,
  FindingReviewSchema,
  MAX_NETWORK_DETAIL_BODY_BYTES,
  NetworkErrorSchema,
  NetworkRequestSchema,
  PageVitalsReportSchema,
  UserStepSchema,
} from '@qa-copilot/core';
import {
  LlmGenerateDraftRequestSchema,
  LlmRequestIdSchema,
  LlmSummarizeSessionRequestSchema,
  LlmTestConnectionRequestSchema,
} from '@qa-copilot/ui/llm-runtime';
import type { ExtensionRequestMessage } from './messages.js';
import { PANEL_MESSAGE_REJECTION, PANEL_MESSAGE_SCHEMAS, type PanelMessageType } from './panel-message-schemas.js';
import { z } from 'zod';

/** AGENTS.md §2: gelen her mesaj Zod şemasından geçmeden işlenmez. */
export interface SenderLike {
  id?: string | undefined;
  /**
   * Gönderen bağlamın URL'i: eklenti sayfalarında `chrome-extension://<id>/...`, content script'lerde
   * sayfanın kendi adresi. (`sender.tab` ölçüt DEĞİLDİR: eklenti sayfaları sekmede açılınca da doludur.)
   */
  url?: string | undefined;
}

export type GuardResult = { ok: true; msg: ExtensionRequestMessage } | { ok: false; reason: string };

/** Bir olay payload'ı için üst boyut (karakter); sayfa kontrollü veri sınırsız büyüyemesin. */
const MAX_PAYLOAD_CHARS = 100_000;
/** Ayrıntılı ağ kaydı iki tam gövde taşır; JSON bir karakteri en çok altı karakterle yazar. */
const MAX_NETWORK_PAYLOAD_CHARS = MAX_PAYLOAD_CHARS + MAX_NETWORK_DETAIL_BODY_BYTES * 2 * 6;
// JSON bir karakteri en çok altı karakterlik bir kaçışla yazar. Satır başına iki tırnak ve ayraç eklenir.
const MAX_REPRODUCTION_PAYLOAD_CHARS = JSON.stringify({ preconditions: [], stepsToReproduce: [] }).length
  + (FINDING_PRECONDITIONS_MAX + FINDING_STEPS_MAX) * (FINDING_LINE_MAX * 6 + 3);
const MAX_NOISE_INCREMENT = 1000;

/** Sayfa bağlamının (content script) gönderebileceği tek mesaj türleri. */
const CONTENT_SCRIPT_TYPES = new Set(['PUSH_USER_STEP', 'PUSH_CONSOLE_ERROR', 'PUSH_NETWORK_ERROR', 'PUSH_NETWORK_REQUEST', 'PUSH_PAGE_VITALS', 'INCREMENT_NOISE']);
const CapturedNetworkRequestSchema = NetworkRequestSchema.omit({ id: true, responsePreview: true }).strict();
const BasicNetworkRequestSchema = CapturedNetworkRequestSchema.omit({
  requestHeaders: true, responseHeaders: true, requestBody: true, responseBody: true, bodyCapture: true,
});
const WireNetworkErrorSchema = NetworkErrorSchema.extend({ timestamp: NetworkRequestSchema.shape.timestamp }).strict();
const BasicNetworkErrorSchema = WireNetworkErrorSchema.omit({ bodyCapture: true });
const DetailedNetworkErrorSchema = WireNetworkErrorSchema.merge(NetworkRequestSchema.pick({
  requestHeaders: true, responseHeaders: true, requestBody: true, responseBody: true, bodyCapture: true,
})).required({ bodyCapture: true }).strict();
const CaptureIdSchema = z.string().uuid().optional();

/** Dedike `case` ile doğrulanan türler; geri kalan panel mesajları `PANEL_MESSAGE_SCHEMAS` ile doğrulanır. */
type DedicatedType =
  | 'PUSH_USER_STEP'
  | 'PUSH_CONSOLE_ERROR'
  | 'PUSH_NETWORK_ERROR'
  | 'PUSH_NETWORK_REQUEST'
  | 'INCREMENT_NOISE'
  | 'PUSH_PAGE_VITALS'
  | 'REMOVE_SESSION_SCREENSHOT'
  | 'SAVE_PENDING_BUNDLE'
  | 'SAVE_FINDING_REVIEW'
  | 'LLM_TEST_CONNECTION'
  | 'LLM_GENERATE_DRAFT'
  | 'LLM_SUMMARIZE_SESSION';
/** Derleme bekçisi: yeni mesaj türü ne dedike `case`'e ne şemaya eklenirse burası `never` olmaz ve derleme düşer. */
type UncoveredType = Exclude<ExtensionRequestMessage['type'], DedicatedType | PanelMessageType>;
const ALL_TYPES_COVERED: [UncoveredType] extends [never] ? true : UncoveredType = true;
void ALL_TYPES_COVERED;

function isPanelMessageType(type: string): type is PanelMessageType {
  return Object.prototype.hasOwnProperty.call(PANEL_MESSAGE_SCHEMAS, type);
}

/** Panelin `{ ok, error }` yanıtı beklediği istekler (`sendJiraRpc`): reddedilince neden panele iletilir. */
const RPC_TYPES = new Set([
  'LLM_TEST_CONNECTION',
  'LLM_TEST_API_KEY',
  'LLM_GENERATE_DRAFT',
  'LLM_SUMMARIZE_SESSION',
  'LLM_HAS_KEY',
  'LLM_SAVE_KEY',
  'LLM_CLEAR_KEY',
  'JIRA_HAS_PAT',
  'JIRA_SET_PAT',
  'JIRA_CLEAR_PAT',
  'JIRA_GET_SESSION_USER',
  'JIRA_TEST_CONNECTION',
  'JIRA_SAVE_EXECUTION_EVIDENCE',
  'JIRA_LIST_EXECUTION_TESTS',
  'JIRA_LIST_EXECUTION_STATUSES',
  'JIRA_GET_EXECUTION_RUN_STATUS',
  'JIRA_LIST_PROJECTS',
  'JIRA_LIST_ISSUE_TYPES',
  'JIRA_FETCH_CREATEMETA',
  'JIRA_SUBMIT_ISSUE',
  'JIRA_RETRY_ARTIFACTS',
  'JIRA_SEARCH_USERS',
  'JIRA_SEARCH_EPICS',
  'JIRA_SEARCH_ISSUES',
  'JIRA_SEARCH_TEAMS',
  'JIRA_FIELD_AUTOCOMPLETE',
]);

/**
 * Reddedilen mesaja verilecek yanıt. Yalnızca eklentinin kendi sayfasından gelen LLM/Jira isteğine Türkçe neden
 * döner; yanıtsız kalırsa panel Chrome'un İngilizce "message port closed" hatasını gösterirdi.
 * Diğer her durumda `undefined`: sayfa bağlamına ve bilinmeyen göndericiye bilgi verilmez.
 */
export function rejectionResponse(
  raw: unknown,
  sender: SenderLike,
  runtimeId: string,
  reason: string,
): { ok: false; error: string } | undefined {
  if (sender.id !== runtimeId) return undefined;
  if (typeof sender.url !== 'string' || !sender.url.startsWith(`chrome-extension://${runtimeId}/`)) return undefined;
  const type = raw !== null && typeof raw === 'object' ? (raw as { type?: unknown }).type : undefined;
  return typeof type === 'string' && RPC_TYPES.has(type) ? { ok: false, error: reason } : undefined;
}

function tooLarge(value: unknown, maxChars = MAX_PAYLOAD_CHARS): boolean {
  try {
    return JSON.stringify(value).length > maxChars;
  } catch {
    return true;
  }
}

export function validateIncomingMessage(raw: unknown, sender: SenderLike, runtimeId: string): GuardResult {
  if (sender.id !== runtimeId) return { ok: false, reason: 'Bilinmeyen gönderici.' };
  if (raw === null || typeof raw !== 'object' || typeof (raw as { type?: unknown }).type !== 'string') {
    return { ok: false, reason: 'Geçersiz mesaj biçimi.' };
  }

  const msg = raw as { type: string; payload?: unknown; count?: unknown; captureId?: unknown };
  const fromExtensionPage = typeof sender.url === 'string' && sender.url.startsWith(`chrome-extension://${runtimeId}/`);
  const fromPage = !fromExtensionPage;

  if (fromPage && !CONTENT_SCRIPT_TYPES.has(msg.type)) {
    return { ok: false, reason: 'Sayfa bağlamı bu mesajı gönderemez.' };
  }

  switch (msg.type) {
    case 'PUSH_USER_STEP': {
      if (tooLarge(msg.payload)) return { ok: false, reason: 'Payload çok büyük.' };
      const parsed = UserStepSchema.safeParse(msg.payload);
      return parsed.success ? { ok: true, msg: { type: msg.type, payload: parsed.data } } : { ok: false, reason: 'Geçersiz adım.' };
    }
    case 'PUSH_CONSOLE_ERROR': {
      if (tooLarge(msg.payload)) return { ok: false, reason: 'Payload çok büyük.' };
      const parsed = ConsoleErrorSchema.safeParse(msg.payload);
      return parsed.success ? { ok: true, msg: { type: msg.type, payload: parsed.data } } : { ok: false, reason: 'Geçersiz konsol hatası.' };
    }
    case 'PUSH_NETWORK_ERROR': {
      if (tooLarge(msg.payload, msg.captureId ? MAX_NETWORK_PAYLOAD_CHARS : undefined)) return { ok: false, reason: 'Payload çok büyük.' };
      const scope = CaptureIdSchema.safeParse(msg.captureId);
      const parsed = (scope.success && scope.data ? DetailedNetworkErrorSchema : BasicNetworkErrorSchema).safeParse(msg.payload);
      return scope.success && parsed.success
        ? { ok: true, msg: { type: msg.type, payload: parsed.data, ...(scope.data ? { captureId: scope.data } : {}) } }
        : { ok: false, reason: 'Geçersiz ağ hatası.' };
    }
    case 'PUSH_NETWORK_REQUEST': {
      if (tooLarge(msg.payload, msg.captureId ? MAX_NETWORK_PAYLOAD_CHARS : undefined)) return { ok: false, reason: 'Payload çok büyük.' };
      const scope = CaptureIdSchema.safeParse(msg.captureId);
      const parsed = (scope.success && scope.data ? CapturedNetworkRequestSchema : BasicNetworkRequestSchema).safeParse(msg.payload);
      return scope.success && parsed.success
        ? { ok: true, msg: { type: msg.type, payload: parsed.data, ...(scope.data ? { captureId: scope.data } : {}) } }
        : { ok: false, reason: 'Geçersiz ağ isteği.' };
    }
    case 'PUSH_PAGE_VITALS': {
      if (tooLarge(msg.payload)) return { ok: false, reason: 'Payload çok büyük.' };
      const parsed = PageVitalsReportSchema.safeParse(msg.payload);
      return parsed.success ? { ok: true, msg: { type: msg.type, payload: parsed.data } } : { ok: false, reason: 'Geçersiz performans ölçümü.' };
    }
    case 'INCREMENT_NOISE': {
      const n = typeof msg.count === 'number' && Number.isFinite(msg.count) ? Math.trunc(msg.count) : 1;
      return { ok: true, msg: { type: 'INCREMENT_NOISE', count: Math.min(MAX_NOISE_INCREMENT, Math.max(1, n)) } };
    }
    case 'REMOVE_SESSION_SCREENSHOT': {
      const id = (raw as { id?: unknown }).id;
      if (typeof id !== 'string' || id.trim().length === 0) {
        return { ok: false, reason: 'Geçersiz ekran görüntüsü kimliği.' };
      }
      return { ok: true, msg: { type: 'REMOVE_SESSION_SCREENSHOT', id } };
    }
    case 'SAVE_PENDING_BUNDLE': {
      const parsed = EvidenceBundleSchema.safeParse(msg.payload);
      return parsed.success
        ? { ok: true, msg: { type: 'SAVE_PENDING_BUNDLE', payload: parsed.data } }
        : { ok: false, reason: 'Geçersiz bulgu paketi.' };
    }
    case 'SAVE_FINDING_REVIEW': {
      const payload = msg.payload;
      if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
        // AI taslağının kendi bütçesi var (şema da sınırlar): uzun taslak diğer düzenlemelerin bütçesini yemez
        const { preconditions, stepsToReproduce, aiDraft, ...review } = payload as Record<string, unknown>;
        if (
          tooLarge(review) ||
          tooLarge({ preconditions, stepsToReproduce }, MAX_REPRODUCTION_PAYLOAD_CHARS) ||
          tooLarge(aiDraft ?? null, FINDING_REVIEW_AI_DRAFT_MAX_CHARS + 200)
        ) {
          return { ok: false, reason: 'Bulgu taslağı çok büyük.' };
        }
      }
      const parsed = FindingReviewSchema.safeParse(payload);
      return parsed.success
        ? { ok: true, msg: { type: msg.type, payload: parsed.data } }
        : { ok: false, reason: 'Geçersiz bulgu taslağı.' };
    }
    case 'LLM_TEST_CONNECTION': {
      if (fromPage) return { ok: false, reason: 'Sayfa bağlamı bu mesajı gönderemez.' };
      const parsed = LlmTestConnectionRequestSchema.safeParse(msg.payload);
      return parsed.success
        ? { ok: true, msg: { type: 'LLM_TEST_CONNECTION', payload: parsed.data } }
        : { ok: false, reason: 'Geçersiz bağlantı testi isteği.' };
    }
    case 'LLM_GENERATE_DRAFT': {
      // Kanıt paketi ve maskeleme kuralları burada doğrulanır: işleyici yükü olduğu gibi LLM hattına verir
      const requestId = LlmRequestIdSchema.safeParse((raw as { requestId?: unknown }).requestId);
      const parsed = LlmGenerateDraftRequestSchema.safeParse(msg.payload);
      return requestId.success && parsed.success
        ? { ok: true, msg: { type: 'LLM_GENERATE_DRAFT', requestId: requestId.data, payload: parsed.data } }
        : { ok: false, reason: 'Geçersiz AI taslak isteği.' };
    }
    case 'LLM_SUMMARIZE_SESSION': {
      const requestId = LlmRequestIdSchema.safeParse((raw as { requestId?: unknown }).requestId);
      const parsed = LlmSummarizeSessionRequestSchema.safeParse(msg.payload);
      return requestId.success && parsed.success
        ? { ok: true, msg: { type: 'LLM_SUMMARIZE_SESSION', requestId: requestId.data, payload: parsed.data } }
        : { ok: false, reason: 'Geçersiz oturum özeti isteği.' };
    }
    default: {
      // Panel mesajları: tam mesaj `.strict()` şemadan geçer; işleyiciye yalnız ayrıştırılmış veri gider
      if (!isPanelMessageType(msg.type)) return { ok: false, reason: 'Bilinmeyen mesaj türü.' };
      const parsed = PANEL_MESSAGE_SCHEMAS[msg.type].safeParse(raw);
      if (!parsed.success) {
        return { ok: false, reason: PANEL_MESSAGE_REJECTION[msg.type] ?? 'Geçersiz panel mesajı.' };
      }
      const validated: ExtensionRequestMessage = parsed.data;
      return { ok: true, msg: validated };
    }
  }
}
