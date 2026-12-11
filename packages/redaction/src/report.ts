import type { RedactionFinding, RedactionReport } from './types.js';

/** Kayıt sırasında maskelenip depodan etiketiyle gelen değer; özgün kuralı bilinmez. */
export const PREVIOUSLY_MASKED_RULE = 'Daha önce maskelenmiş değer';

export interface RedactionFindingGroup {
  finding: RedactionFinding;
  count: number;
  /** Verinin geçtiği farklı yerler. */
  places: string[];
}

/** Aynı etikete çevrilen aynı veri tek gruptur; 100 istekte geçen TCKN 100 ayrı veri sayılmaz. */
export function groupRedactionFindings(findings: readonly RedactionFinding[]): RedactionFindingGroup[] {
  const groups = new Map<string, RedactionFindingGroup>();
  for (const finding of findings) {
    const key = [finding.category, finding.ruleName, finding.placeholder].join('|');
    const group = groups.get(key) ?? { finding, count: 0, places: [] };
    group.count += 1;
    if (!group.places.includes(finding.location)) group.places.push(finding.location);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Kaç farklı hassas verinin maskelendiği (`totalRedactions` her geçişi ayrı sayar). Testçiye ve rapora bu sayı yazılır. */
export function countMaskedValues(report: RedactionReport): number {
  return report.findings.length > 0 ? groupRedactionFindings(report.findings).length : report.totalRedactions;
}
