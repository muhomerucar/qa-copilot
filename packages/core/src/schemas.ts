import { z } from 'zod';
import { PerformanceEvidenceSchema, PerformanceThresholdsSchema } from './performance.js';
import { FindingCategorySchema, JiraTeamConfigSchema } from './jira-schemas.js';
import {
  MAX_LIVE_NETWORK_REQUESTS, MAX_NETWORK_DETAIL_BODY_BYTES, MAX_NETWORK_DETAIL_HEADERS, MAX_NETWORK_DETAIL_QUERY_CHARS,
  MAX_NETWORK_DETAIL_HEADER_VALUE_CHARS, MAX_NETWORK_REQUEST_URL_CHARS, MAX_NETWORK_RESPONSE_PREVIEW_CHARS,
} from './network-request.js';

export const EvidenceChannelSchema = z.enum(['web', 'mobile', 'api']);
export type EvidenceChannel = z.infer<typeof EvidenceChannelSchema>;

export const UserStepActionSchema = z.enum([
  'click',
  'input',
  'navigate',
  'submit',
  'sensitive-input-blocked',
]);

export const UserStepSchema = z.object({
  id: z.string().min(1),
  timestamp: z.string().min(1),
  action: UserStepActionSchema,
  label: z.string().min(1),
  target: z.string().optional(),
  url: z.string().optional(),
  masked: z.boolean().optional(),
});
export type UserStep = z.infer<typeof UserStepSchema>;

const NetworkBodyCaptureStateSchema = z.enum(['captured', 'empty', 'unavailable', 'too-large']);
export type NetworkBodyCaptureState = z.infer<typeof NetworkBodyCaptureStateSchema>;
const NetworkBodyCaptureSchema = z.object({
  request: NetworkBodyCaptureStateSchema,
  response: NetworkBodyCaptureStateSchema,
  requestForm: z.literal(true).optional(),
  responseForm: z.literal(true).optional(),
}).strict();

const NetworkDetailHeaderMapSchema = z.record(
  z.string().max(96).regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/),
  z.string().max(MAX_NETWORK_DETAIL_HEADER_VALUE_CHARS),
).refine((headers) => Object.keys(headers).length <= MAX_NETWORK_DETAIL_HEADERS);

export const NetworkErrorSchema = z.object({
  id: z.string().min(1),
  timestamp: z.string().min(1),
  method: z.string().min(1),
  url: z.string().min(1),
  status: z.number().int().min(0).max(599),
  durationMs: z.number().nonnegative().optional(),
  requestQuery: z.string().max(MAX_NETWORK_DETAIL_QUERY_CHARS).optional(),
  requestHeaders: z.record(z.string(), z.string()).optional(),
  requestBody: z.string().optional(),
  responseHeaders: z.record(z.string(), z.string()).optional(),
  responseBody: z.string().optional(),
  bodyCapture: NetworkBodyCaptureSchema.optional(),
  errorText: z.string().optional(),
});
export type NetworkError = z.infer<typeof NetworkErrorSchema>;

/** Başarılı HTTP çağrısının özeti, içe aktarılan kesiti veya oturumda açılan ayrıntıları. */
export const NetworkRequestSchema = z.object({
  id: z.string().min(1).max(120),
  timestamp: z.string().max(64).datetime({ offset: true }),
  method: z.string().regex(/^[A-Z][A-Z0-9!#$%&'*+.^_`|~-]{0,31}$/),
  url: z.string().min(1).max(MAX_NETWORK_REQUEST_URL_CHARS),
  status: z.number().int().min(200).max(399),
  durationMs: z.number().finite().nonnegative().optional(),
  responsePreview: z.string().max(MAX_NETWORK_RESPONSE_PREVIEW_CHARS).optional(),
  /** Adresten ayrılan sorgu dizesi (`a=1&b=2`); hassas parametreleri maskelenir. */
  requestQuery: z.string().max(MAX_NETWORK_DETAIL_QUERY_CHARS).optional(),
  requestHeaders: NetworkDetailHeaderMapSchema.optional(),
  responseHeaders: NetworkDetailHeaderMapSchema.optional(),
  requestBody: z.string().max(MAX_NETWORK_DETAIL_BODY_BYTES).optional(),
  responseBody: z.string().max(MAX_NETWORK_DETAIL_BODY_BYTES).optional(),
  bodyCapture: NetworkBodyCaptureSchema.optional(),
});
export type NetworkRequest = z.infer<typeof NetworkRequestSchema>;

export const LiveNetworkSnapshotSchema = z.object({
  startedAt: z.string().datetime(),
  selectedRequestIds: z.array(NetworkRequestSchema.shape.id).max(MAX_LIVE_NETWORK_REQUESTS),
  requests: z.array(NetworkRequestSchema).max(MAX_LIVE_NETWORK_REQUESTS),
  errors: z.array(NetworkErrorSchema).max(200),
}).strict();
export type LiveNetworkSnapshot = z.infer<typeof LiveNetworkSnapshotSchema>;

export const ConsoleErrorSchema = z.object({
  id: z.string().min(1),
  timestamp: z.string().min(1),
  level: z.enum(['error', 'warn']),
  message: z.string().min(1),
  source: z.string().optional(),
  line: z.number().int().nonnegative().optional(),
  stack: z.string().optional(),
});
export type ConsoleError = z.infer<typeof ConsoleErrorSchema>;

export const EvidenceFileKindSchema = z.enum([
  'screenshot',
  'har',
  'curl',
  'logcat',
  'crash-log',
  'json',
  'text',
]);

/**
 * Sonradan silinebilen vurgular. `baseDataUrl` görselin vurgusuz hâlidir; gizlenen alanlar onda da kapalıdır.
 * Yalnızca düzenleyici kullanır, paylaşılan pakete girmez (`withoutHighlightLayer`).
 */
export const HighlightLayerSchema = z.object({
  baseDataUrl: z.string().min(1),
  areas: z.array(z.object({
    x: z.number().nonnegative(), y: z.number().nonnegative(), w: z.number().positive(), h: z.number().positive(),
  })).min(1),
});
export type HighlightLayer = z.infer<typeof HighlightLayerSchema>;

export const EvidenceFileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  kind: EvidenceFileKindSchema,
  contentText: z.string().optional(),
  dataUrl: z.string().optional(),
  blurredAreasCount: z.number().int().nonnegative().optional(),
  /** İstekleri tek tek sunulan HAR eki ayrıca işaretlenerek paylaşılır. */
  requiresExplicitSelection: z.boolean().optional(),
  highlightLayer: HighlightLayerSchema.optional(),
});
export type EvidenceFile = z.infer<typeof EvidenceFileSchema>;

/** Paylaşılacak dosya: düzenleyicinin ara katmanı çıkarılır, yalnızca kaydedilen görsel kalır. */
export function withoutHighlightLayer(file: EvidenceFile): EvidenceFile {
  if (!file.highlightLayer) return file;
  const { highlightLayer: _layer, ...shared } = file;
  return shared;
}

/** Tek bir bulgu paketinde bellek, IndexedDB ve .zip sınırlarını aşmadan toplanabilecek en fazla ekran görüntüsü. */
export const MAX_BUNDLE_SCREENSHOTS = 8;

export const EnvironmentInfoSchema = z.object({
  platform: EvidenceChannelSchema,
  os: z.string().optional(),
  browser: z.string().optional(),
  device: z.string().optional(),
  appVersion: z.string().optional(),
  url: z.string().optional(),
  viewport: z.string().optional(),
  pageTitle: z.string().max(200).optional(),
  moduleName: z.string().max(200).optional(),
  dialogTitle: z.string().max(200).optional(),
});
export type EnvironmentInfo = z.infer<typeof EnvironmentInfoSchema>;

export const EvidenceBundleSchema = z.object({
  id: z.string().min(1),
  createdAt: z.string().min(1),
  channel: EvidenceChannelSchema,
  environment: EnvironmentInfoSchema,
  userNote: z.string().optional(),
  steps: z.array(UserStepSchema),
  networkErrors: z.array(NetworkErrorSchema),
  networkRequests: z.array(NetworkRequestSchema).optional(),
  /** Canlı kayıttan gelen ilk seçim. Bulgunun güncel seçimi FindingReview'da tutulur. */
  capturedNetworkRequestIds: z.array(NetworkRequestSchema.shape.id).max(MAX_LIVE_NETWORK_REQUESTS).optional(),
  consoleErrors: z.array(ConsoleErrorSchema),
  files: z.array(EvidenceFileSchema),
  noiseFilteredCount: z.number().int().nonnegative().default(0),
  /** İzleme listesi dışında kalıp kaydedilmeyen gerçek hata sayısı (yalnızca canlı kayıttan gelir). */
  untrackedCount: z.number().int().nonnegative().optional(),
  /** Kayıt sırasında ölçülen performans (docs/15). Eski paketlerde yoktur. */
  performance: PerformanceEvidenceSchema.optional(),
});
export type EvidenceBundle = z.infer<typeof EvidenceBundleSchema>;

/**
 * Testçinin düzenlediği doğrulama noktaları metninin üst sınırı: BugDraft'taki en çok 30 madde × 500 karakter
 * + 29 satır sonu. Tam dolu bir listede tek düzenleme taslak kaydını reddettirmesin.
 */
export const FINDING_REVIEW_MISSING_INFO_MAX = 30 * 500 + 29;

export const FINDING_LINE_MAX = 500;
export const FINDING_PRECONDITIONS_MAX = 30;
export const FINDING_STEPS_MAX = 50;
const FindingLineSchema = z.string().max(FINDING_LINE_MAX);
export const FindingPreconditionsSchema = z.array(FindingLineSchema).max(FINDING_PRECONDITIONS_MAX);
export const FindingStepsSchema = z.array(FindingLineSchema).min(1).max(FINDING_STEPS_MAX);

/** Oturum özeti başlığının en uzun hâli (tek satırlık hedef cümlesi). */
export const FINDING_REVIEW_CHARTER_MAX = 200;

/** Saklanan AI taslağının JSON hâlinin üst sınırı (karakter). Aşan taslak saklanmaz; diğer düzenlemeler yine saklanır. */
export const FINDING_REVIEW_AI_DRAFT_MAX_CHARS = 120_000;

/**
 * Panel yeniden açılınca aynı kanıt için AI isteği tekrarlanmasın diye saklanan son AI/BYO-Chat taslağı.
 * `scopeKey` taslağın üretildiği kanıt kapsamının parmak izidir (UI `aiScopeKey`); kapsam farklıysa gösterilmez.
 * Taslağın alan sözleşmesi jira-kit'tedir (çekirdek ona bağımlı olamaz): UI hem yazarken hem okurken
 * `ModelBugDraftSchema` ile doğrular. Burada yalnızca biçim ve boyut sınırlanır.
 */
export const FindingReviewAiDraftSchema = z.object({
  scopeKey: z.string().regex(/^[0-9a-f]{16}$/),
  draft: z
    .record(z.string(), z.unknown())
    .refine((draft) => JSON.stringify(draft).length <= FINDING_REVIEW_AI_DRAFT_MAX_CHARS, 'AI taslağı çok büyük.'),
}).strict();

export const FindingReviewSchema = z.object({
  bundleId: z.string().min(1),
  step: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  selected: z.object({
    screenshot: z.boolean(),
    errors: z.boolean(),
    steps: z.boolean(),
    files: z.boolean(),
    networkRequestIds: z.array(NetworkRequestSchema.shape.id).optional(),
    explicitFileIds: z.array(EvidenceFileSchema.shape.id).optional(),
    /** Performans kanıtı pakete eklendi mi (yoksa: eski kayıt, ölçüm yok sayılır). */
    performance: z.boolean().optional(),
  }).strict(),
  title: z.string().nullable(),
  category: FindingCategorySchema.nullable(),
  expected: z.string().nullable(),
  actual: z.string().nullable(),
  /** Alan yoksa rapor otomatik listeyi kullanır. Boş ön koşul listesi açık bir tercihtir. */
  preconditions: FindingPreconditionsSchema.optional(),
  stepsToReproduce: FindingStepsSchema.optional(),
  /** Testçinin düzenlediği ön değerlendirme ve doğrulama maddeleri (isteğe bağlı, eski kayıtlarla uyumlu). */
  triageReasoning: z.string().max(4000).nullable().optional(),
  missingInformation: z.string().max(FINDING_REVIEW_MISSING_INFO_MAX).nullable().optional(),
  /**
   * Testçinin değiştirdiği önem ve olası kaynak (null/yok = kanıttan çıkarılan değer). Değer kümeleri
   * jira-kit `BugSeveritySchema` / `SuspectedLayerSchema` ile aynıdır (çekirdek jira-kit'e bağımlı olamaz; test eşitler).
   */
  severity: z.enum(['critical', 'high', 'medium', 'low']).nullable().optional(),
  suspectedLayer: z.enum(['frontend', 'backend', 'mobile', 'data', 'unknown']).nullable().optional(),
  /** Maskelenmiş ağ hatası dizisindeki yerel taslak tercihi. */
  primaryNetworkErrorIndex: z.number().int().nonnegative().optional(),
  /** Gizlilik kontrolünün yapıldığı kapsamın parmak izi (UI `reviewScopeKey`); yoksa kontrol yapılmadı. */
  reviewedKey: z.string().max(64).optional(),
  /** Yazım tonu (yok = standart). Değerler jira-kit `DraftTone` ile aynıdır. */
  tone: z.enum(['standard', 'short', 'technical']).optional(),
  /** Testçinin yazdığı oturum özeti başlığı (null/yok = bulgu başlığı kullanılır). Saklanırken maskelenir. */
  sessionCharterTitle: z.string().max(FINDING_REVIEW_CHARTER_MAX).nullable().optional(),
  /** Son AI/BYO-Chat taslağı (maskelenmiş). Yoksa yerel taslak kullanılır. */
  aiDraft: FindingReviewAiDraftSchema.optional(),
}).strict();
export type FindingReview = z.infer<typeof FindingReviewSchema>;
export type FindingReproductionEdits = Pick<FindingReview, 'preconditions' | 'stepsToReproduce'>;

export const PendingFindingSchema = z.object({
  bundle: EvidenceBundleSchema,
  review: FindingReviewSchema.optional(),
}).strict().refine(({ bundle, review }) => !review || review.bundleId === bundle.id);
export type PendingFinding = z.infer<typeof PendingFindingSchema>;

export const RedactionCustomRuleSchema = z.object({
  name: z.string().min(1),
  pattern: z.string().min(1),
  placeholderPrefix: z.string().min(1),
});
export type RedactionCustomRule = z.infer<typeof RedactionCustomRuleSchema>;

const FORBIDDEN_SECRET_KEY_RE =
  /^(pat|jiraPat|apiKey|api_key|token|accessToken|refreshToken|password|secret|authorization|cookie)$/i;
const FORBIDDEN_SECRET_VALUE_RE =
  /\b(?:Bearer\s+[A-Za-z0-9._-]{12,}|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,})\b|[?&](?:api[-_]?key|key|access_?token|token|sig)=[^&\s]+/i;

function findSecretViolations(node: unknown, path: string[] = []): string[] {
  if (typeof node === 'string') {
    return FORBIDDEN_SECRET_VALUE_RE.test(node) ? [path.join('.')] : [];
  }
  if (Array.isArray(node)) {
    return node.flatMap((item, idx) => findSecretViolations(item, [...path, String(idx)]));
  }
  if (node && typeof node === 'object') {
    const hits: string[] = [];
    for (const [k, v] of Object.entries(node)) {
      if (FORBIDDEN_SECRET_KEY_RE.test(k)) hits.push([...path, k].join('.'));
      hits.push(...findSecretViolations(v, [...path, k]));
    }
    return hits;
  }
  return [];
}

export const TeamConfigSchema = z
  .object({
    $schema: z.string().optional(),
    version: z.string().min(1),
    teamName: z.string().min(1),
    notes: z.string().optional(),
    /** Opsiyonel: Jira kullanmayan ekipler bu bloğu hiç tanımlamadan genel bulgu modunda çalışır */
    jira: JiraTeamConfigSchema.optional(),
    llm: z.object({
      provider: z.enum([
        'mock',
        'byo-chat',
        'azure-openai',
        'azure-claude',
        'vertex-ai',
        'aws-bedrock',
        'github-models',
        'anthropic',
        'openai',
        'gemini-api',
        'ollama',
        'openai-compatible',
      ]),
      mode: z.enum(['serverless', 'gateway']),
      endpoint: z.string().optional(),
      model: z.string().optional(),
      maxImageWidthPx: z.number().int().positive().default(1600),
      maxLogChars: z.number().int().positive().default(12000),
    }),
    capture: z.object({
      ringBufferSteps: z.number().int().positive().default(50),
      ringBufferErrors: z.number().int().positive().default(30),
      ignoredDomains: z.array(z.string()),
      ignoredExtensions: z.array(z.string()),
      trackedEndpoints: z.array(z.string()).default([]),
      /** Anahtar: kapalıyken liste saklanır ama uygulanmaz (tüm servisler izlenir). */
      trackedEndpointsEnabled: z.boolean().default(false),
      /** Performans eşikleri (docs/15); verilmeyen alan varsayılanı kullanır. */
      performance: PerformanceThresholdsSchema.optional(),
    }),
    redaction: z.object({
      enableBuiltinTckn: z.boolean().default(true),
      enableBuiltinIban: z.boolean().default(true),
      enableBuiltinCreditCard: z.boolean().default(true),
      enableBuiltinJwt: z.boolean().default(true),
      enableBuiltinEmail: z.boolean().default(true),
      enableBuiltinPhoneTr: z.boolean().default(true),
      customRules: z.array(RedactionCustomRuleSchema).default([]),
    }),
  })
  .superRefine((cfg, ctx) => {
    const leaked = findSecretViolations(cfg);
    if (leaked.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `team-config.json gizli anahtar/PAT içeremez: ${leaked.join(', ')}`,
      });
    }
  });
export type TeamConfig = z.infer<typeof TeamConfigSchema>;
