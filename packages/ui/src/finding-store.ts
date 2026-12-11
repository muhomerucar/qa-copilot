import {
  EvidenceBundleSchema,
  EvidenceFileSchema,
  FINDING_LINE_MAX,
  FINDING_REVIEW_CHARTER_MAX,
  FINDING_REVIEW_MISSING_INFO_MAX,
  FindingReviewAiDraftSchema,
  FindingReviewSchema,
  MAX_BUNDLE_SCREENSHOTS,
  type EvidenceBundle,
  type EvidenceFile,
  type FindingReview,
  type PendingFinding,
} from '@qa-copilot/core';
import {
  MAX_RETEST_NOTE_CHARS,
  ModelBugDraftSchema,
  RetestEvidenceSchema,
  RetestReviewSchema,
  type PendingRetest,
  type RetestReview,
} from '@qa-copilot/jira-kit';
import { redactEvidenceBundle, redactFindingReproduction, redactText, type RedactionOptions } from '@qa-copilot/redaction';

/**
 * Yakalanan bulgunun (ekran görüntüsü dahil) kalıcılığı; eklenti ve Web aynı depoyu kullanır. `chrome.*` yok
 * (AGENTS.md §2). Eklentide chrome.storage.local ~10 MB ile sınırlıdır; ekran görüntüleri bunu kolayca aşar,
 * bu yüzden IndexedDB kullanılır. Paket ve bulgu düzenlemeleri yazılmadan önce maskelenir. Depolama soyut bir
 * arayüzün arkasındadır: mantık bellek içi sahtesiyle birim test edilir, gerçek IndexedDB yolu e2e'de doğrulanır.
 */
export interface KeyValueStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

const LATEST_KEY = 'latest_bundle_v1';
const REVIEW_KEY = 'latest_finding_review_v1';
const RETEST_KEY = 'latest_retest_v1';
const RETEST_REVIEW_KEY = 'latest_retest_review_v1';
const SESSION_SHOTS_KEY = 'session_screenshots_v1';
/** `FindingReviewSchema.triageReasoning` üst sınırı. */
const TRIAGE_MAX = 4000;

/**
 * Saklanacak AI taslağı: model alan sözleşmesinden geçer (testçinin seçtiği çağrılar saklanmaz, paketten gelir),
 * metin alanları maskelenir ve yeniden doğrulanır. Maskeleme sonrası sınırı aşan ya da bozuk taslak saklanmaz;
 * bulgunun diğer düzenlemeleri bundan etkilenmez.
 */
export function maskAiDraftForStorage(
  aiDraft: NonNullable<FindingReview['aiDraft']>,
  options: Pick<RedactionOptions, 'customRules'>,
): FindingReview['aiDraft'] {
  const parsed = ModelBugDraftSchema.safeParse(aiDraft.draft);
  if (!parsed.success) return undefined;
  const d = parsed.data;
  const mask = (value: string) => redactText(value, options).sanitized;
  const clip = (line: string) => line.slice(0, FINDING_LINE_MAX);
  const reproduction = redactFindingReproduction(
    { preconditions: d.preconditions, stepsToReproduce: d.stepsToReproduce },
    options,
  ).sanitized;
  const masked = ModelBugDraftSchema.safeParse({
    ...d,
    title: mask(d.title),
    triageReasoning: mask(d.triageReasoning),
    environmentSummary: mask(d.environmentSummary),
    expectedResult: mask(d.expectedResult),
    actualResult: mask(d.actualResult),
    // Liste satırı maskeyle uzayabilir (düzenlemelerdeki gibi satır sınırında kırpılır)
    preconditions: (reproduction.preconditions ?? d.preconditions).map(clip),
    stepsToReproduce: (reproduction.stepsToReproduce ?? d.stepsToReproduce).map(clip),
    missingInformation: d.missingInformation.map((line) => clip(mask(line))),
    ...(d.technicalEvidenceJson !== undefined ? { technicalEvidenceJson: mask(d.technicalEvidenceJson) } : {}),
  });
  if (!masked.success) return undefined;
  const next = FindingReviewAiDraftSchema.safeParse({ scopeKey: aiDraft.scopeKey, draft: masked.data });
  return next.success ? next.data : undefined;
}

function createQueue() {
  let tail = Promise.resolve();
  return function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = tail.then(operation);
    tail = run.then(() => undefined, () => undefined);
    return run;
  };
}

export function createBundleStore(
  kv: KeyValueStore,
  getOptions: () => Promise<Pick<RedactionOptions, 'customRules'>> = async () => ({}),
) {
  const enqueue = createQueue();
  let currentId: string | null | undefined;

  async function writeBundle(bundle: EvidenceBundle): Promise<EvidenceBundle> {
    const { sanitized } = redactEvidenceBundle(bundle, await getOptions());
    await kv.set(LATEST_KEY, { bundle: sanitized });
    currentId = bundle.id;
    return sanitized;
  }

  async function readBundle(): Promise<EvidenceBundle | null> {
    const raw = await kv.get(LATEST_KEY);
    if (raw == null) {
      currentId = null;
      return null;
    }
    const payload = typeof raw === 'object' && 'bundle' in raw ? raw.bundle : raw;
    const parsed = EvidenceBundleSchema.safeParse(payload);
    if (!parsed.success) {
      await kv.delete(LATEST_KEY);
      currentId = null;
      return null;
    }
    // Önceki sürüm paketi doğrudan, maskeleme öncesindeki biçimiyle tutuyordu.
    if (payload === raw) return writeBundle(parsed.data);
    currentId = parsed.data.id;
    return parsed.data;
  }

  return {
    save(bundle: EvidenceBundle): Promise<void> {
      return enqueue(async () => { await writeBundle(bundle); });
    },
    loadLatest(): Promise<EvidenceBundle | null> {
      return enqueue(readBundle);
    },
    loadPending(): Promise<PendingFinding | null> {
      return enqueue(async () => {
        const bundle = await readBundle();
        if (!bundle) return null;
        const raw = await kv.get(REVIEW_KEY);
        if (raw == null) return { bundle };
        const review = FindingReviewSchema.safeParse(raw);
        if (review.success && review.data.bundleId === bundle.id) return { bundle, review: review.data };
        await kv.delete(REVIEW_KEY);
        return { bundle };
      });
    },
    saveReview(review: FindingReview): Promise<boolean> {
      return enqueue(async () => {
        if (currentId === undefined) await readBundle();
        if (currentId !== review.bundleId) return false;
        const options = await getOptions();
        // Maskeleme metni uzatabilir (TCKN 11 → `[REDACTED:TCKN_1]` 17): şema sınırı maskeden SONRA uygulanır,
        // yoksa okumada şema reddeder ve tüm düzenleme sessizce silinir.
        const mask = (value: string | null, max = Infinity) =>
          value === null ? null : redactText(value, options).sanitized.slice(0, max);
        const maskOptional = (value: string | null | undefined, max: number) =>
          value === undefined ? {} : { value: mask(value, max) };
        const {
          preconditions,
          stepsToReproduce,
          triageReasoning,
          missingInformation,
          sessionCharterTitle,
          aiDraft,
          ...reviewFields
        } = review;
        const maskedAiDraft = aiDraft ? maskAiDraftForStorage(aiDraft, options) : undefined;
        const reproduction = redactFindingReproduction({ preconditions, stepsToReproduce }, options).sanitized;
        const clipLines = (lines: string[] | undefined) => lines?.map((line) => line.slice(0, FINDING_LINE_MAX));
        const triage = maskOptional(triageReasoning, TRIAGE_MAX);
        // Çok satırlı sır (ör. özel anahtar bloğu) satır satır maskelemede ham kalır: metin bütün olarak maskelenir
        const missing = maskOptional(missingInformation, FINDING_REVIEW_MISSING_INFO_MAX);
        const charter = maskOptional(sessionCharterTitle, FINDING_REVIEW_CHARTER_MAX);
        const next = FindingReviewSchema.safeParse({
          ...reviewFields,
          ...(reproduction.preconditions !== undefined ? { preconditions: clipLines(reproduction.preconditions) } : {}),
          ...(reproduction.stepsToReproduce !== undefined
            ? { stepsToReproduce: clipLines(reproduction.stepsToReproduce) }
            : {}),
          title: mask(review.title),
          expected: mask(review.expected),
          actual: mask(review.actual),
          ...('value' in triage ? { triageReasoning: triage.value } : {}),
          ...('value' in missing ? { missingInformation: missing.value } : {}),
          ...('value' in charter ? { sessionCharterTitle: charter.value } : {}),
          ...(maskedAiDraft ? { aiDraft: maskedAiDraft } : {}),
        });
        // Okumada reddedilecek kayıt hiç yazılmaz: çağıran "kaydedilemedi" uyarısını gösterir
        if (!next.success) return false;
        await kv.set(REVIEW_KEY, next.data);
        return true;
      });
    },
    clear(): Promise<void> {
      return enqueue(async () => {
        await kv.delete(LATEST_KEY);
        currentId = null;
        await kv.delete(REVIEW_KEY);
      });
    },
  };
}

/**
 * Yarım kalan yeniden test. Bulgudan ayrı anahtarda durur: ikisi birbirinin üzerine yazmaz (docs/18 §4.2).
 * Büyük kanıt ile sık değişen girdiler ayrı yazılır; farklı hatalara aitlerse kanıt geçerlidir.
 */
export function createRetestStore(
  kv: KeyValueStore,
  getOptions: () => Promise<Pick<RedactionOptions, 'customRules'>> = async () => ({}),
) {
  const enqueue = createQueue();
  async function read<T>(key: string, schema: { safeParse(raw: unknown): { success: true; data: T } | { success: false } }) {
    const raw = await kv.get(key);
    if (raw == null) return null;
    const parsed = schema.safeParse(raw);
    if (parsed.success) return parsed.data;
    await kv.delete(key);
    return null;
  }
  return {
    saveEvidence(issueKey: string, bundle: EvidenceBundle): Promise<void> {
      return enqueue(async () => {
        const { sanitized } = redactEvidenceBundle(bundle, await getOptions());
        await kv.set(RETEST_KEY, { issueKey, bundle: sanitized });
      });
    },
    saveReview(review: RetestReview): Promise<void> {
      return enqueue(async () => {
        // Maskeleme metni uzatabilir: sınır maskeden sonra uygulanır, yoksa okumada şema reddeder
        const note = redactText(review.note, await getOptions()).sanitized.slice(0, MAX_RETEST_NOTE_CHARS);
        await kv.set(RETEST_REVIEW_KEY, { ...review, note });
      });
    },
    load(): Promise<PendingRetest | null> {
      return enqueue(async () => {
        const evidence = await read(RETEST_KEY, RetestEvidenceSchema);
        const review = await read(RETEST_REVIEW_KEY, RetestReviewSchema);
        const issueKey = evidence?.issueKey ?? review?.issueKey;
        if (!issueKey) return null;
        return {
          issueKey,
          ...(evidence ? { bundle: evidence.bundle } : {}),
          ...(review?.issueKey === issueKey ? { review } : {}),
        };
      });
    },
    clear(): Promise<void> {
      return enqueue(async () => {
        await kv.delete(RETEST_KEY);
        await kv.delete(RETEST_REVIEW_KEY);
      });
    },
  };
}

/**
 * Canlı oturumda biriktirilen çoklu ekran görüntüleri (IndexedDB'de tutulur; chrome.storage.session 10 MB kotasını aşmaz).
 * Eşzamanlı kısayol basışlarında kayıp yaşanmaması için tüm yazmalar sıraya alınır.
 */
export function createSessionScreenshotsStore(kv: KeyValueStore) {
  const enqueue = createQueue();

  async function readValidated(): Promise<EvidenceFile[]> {
    const raw = await kv.get(SESSION_SHOTS_KEY);
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) {
      await kv.delete(SESSION_SHOTS_KEY).catch(() => undefined);
      return [];
    }
    const valid: EvidenceFile[] = [];
    for (const item of raw) {
      const parsed = EvidenceFileSchema.safeParse(item);
      if (!parsed.success) {
        await kv.delete(SESSION_SHOTS_KEY).catch(() => undefined);
        return [];
      }
      if (parsed.data.kind === 'screenshot') valid.push(parsed.data);
    }
    return valid;
  }

  return {
    loadAll(): Promise<EvidenceFile[]> {
      return enqueue(readValidated);
    },

    append(
      file: EvidenceFile,
      maxCount = MAX_BUNDLE_SCREENSHOTS,
    ): Promise<{ added: boolean; files: EvidenceFile[] }> {
      return enqueue(async () => {
        const validated = EvidenceFileSchema.parse(file);
        const current = await readValidated();
        if (current.length >= maxCount) {
          return { added: false, files: current };
        }
        const next = [...current, validated];
        await kv.set(SESSION_SHOTS_KEY, next);
        return { added: true, files: next };
      });
    },

    remove(id: string): Promise<EvidenceFile[]> {
      return enqueue(async () => {
        const current = await readValidated();
        const next = current.filter((f) => f.id !== id);
        if (next.length === 0) {
          await kv.delete(SESSION_SHOTS_KEY);
        } else {
          await kv.set(SESSION_SHOTS_KEY, next);
        }
        return next;
      });
    },

    clear(): Promise<void> {
      return enqueue(() => kv.delete(SESSION_SHOTS_KEY));
    },
  };
}

/** Tarayıcı IndexedDB üzerinde tek tablolu anahtar-değer deposu (service worker'da da çalışır). */
export function createIndexedDbKv(dbName = 'qa_copilot_bundles', storeName = 'kv'): KeyValueStore {
  const open = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(storeName);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB açılamadı'));
    });

  async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const req = fn(tx.objectStore(storeName));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB işlemi başarısız'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB işlemi iptal edildi'));
      });
    } finally {
      db.close();
    }
  }

  return {
    get: (key) => run('readonly', (s) => s.get(key)),
    set: async (key, value) => {
      await run('readwrite', (s) => s.put(value, key));
    },
    delete: async (key) => {
      await run('readwrite', (s) => s.delete(key));
    },
  };
}
