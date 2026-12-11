/** Panelin de kullandığı saf yardımcılar: `jira-client.ts` (istek kodu ve şemaları) panel paketine girmesin. */
import type { JiraIssueTypeSummary } from './jira-read-schemas.js';

/** Kayıt tipi tercih sırası: istenen ad, sonra yaygın hata tipleri (TR/EN), sonra ilk alt görev olmayan tip. */
export const DEFAULT_ISSUE_TYPE_NAMES = ['bug', 'hata', 'defect', 'kusur'];

export function pickDefaultIssueType(
  types: readonly JiraIssueTypeSummary[],
  preferred?: string,
): JiraIssueTypeSummary | undefined {
  const usable = types.filter((t) => !t.subtask);
  const byName = (n: string) => usable.find((t) => t.name.trim().toLowerCase() === n.trim().toLowerCase());
  if (preferred?.trim()) {
    const hit = byName(preferred);
    if (hit) return hit;
  }
  for (const n of DEFAULT_ISSUE_TYPE_NAMES) {
    const hit = byName(n);
    if (hit) return hit;
  }
  return usable[0];
}

/**
 * Jira'nın 400 yanıtını okunur tek mesaja çevirir. `fieldLabels` verilirse alan kimliği yerine
 * görünen ad kullanılır (ör. customfield_10301 -> "Test Ortamı").
 */
export function describeJiraFieldErrors(
  fieldErrors: Record<string, string>,
  fieldLabels: Record<string, string> = {},
): string {
  const parts = Object.entries(fieldErrors).map(([id, msg]) => {
    const label = fieldLabels[id];
    return `${label ? `${label} (${id})` : id}: ${msg}`;
  });
  return `Jira kaydı kabul etmedi. ${parts.join(' | ')}`;
}
