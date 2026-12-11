/**
 * Bulgu deposu `@qa-copilot/ui/finding-store` içindedir (Web de kullanır). Burada yalnızca eklentiye özgü
 * anahtar kalır: ekip maskeleme kuralları chrome.storage.local'da bu anahtarla tutulur.
 */
export {
  createBundleStore,
  createIndexedDbKv,
  createRetestStore,
  createSessionScreenshotsStore,
  type KeyValueStore,
} from '@qa-copilot/ui/finding-store';

export const STORAGE_REDACTION_RULES_KEY = 'qa_copilot_storage_redaction_rules_v1';
