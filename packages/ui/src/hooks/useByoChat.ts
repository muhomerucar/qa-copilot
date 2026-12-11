import { useCallback, useState } from 'react';
import type { EvidenceBundle } from '@qa-copilot/core';
import { countMaskedValues, redactEvidenceBundle, type RedactionOptions } from '@qa-copilot/redaction';
import { formatEnvironmentSummary, type BugDraft, type DraftTone } from '@qa-copilot/jira-kit';
import { buildCopyableByoChatPrompt, parseByoChatResponse, type ByoChatGrounding } from '@qa-copilot/llm-adapters';
import type { HostBridge } from '../host-bridge.js';

export interface UseByoChatArgs {
  bridge: HostBridge;
  filteredBundle: EvidenceBundle | null;
  /** Testçinin seçtiği ana ağ hatası (kimlik); kopyalanan isteme API yolundaki gibi taşınır. */
  primaryNetworkErrorId?: string | undefined;
  tone: DraftTone;
  redactionOptions: RedactionOptions;
  setExternalDraft: (draft: BugDraft | null, tone?: DraftTone) => void;
  notify: (message: string) => void;
}

/**
 * "Kendi sohbetini getir" akışı: maskelenmiş istemi panoya kopyala, sohbetten dönen JSON'u doğrulayıp taslağa uygula.
 *
 * Davranış AppShell'den birebir taşındı. Güvenlik: panoya YALNIZCA maskelenmiş (`filteredBundle` + `redactionOptions`)
 * istem gider; dönen yanıt `parseByoChatResponse` ile şema ve maskeleme doğrulamasından geçmeden taslağa girmez.
 * Yanıttaki `evidenceRefs` kopyalama anında istemde duran kimliklerle (ve paketin hâlâ taşıdıklarıyla)
 * kesiştirilir; bu panelde kopyalama yapılmadıysa hiçbir referans kabul edilmez.
 */
export function useByoChat({
  bridge,
  filteredBundle,
  primaryNetworkErrorId,
  tone,
  redactionOptions,
  setExternalDraft,
  notify,
}: UseByoChatArgs) {
  const [copiedByo, setCopiedByo] = useState(false);
  const [showByoImport, setShowByoImport] = useState(false);
  const [byoJsonInput, setByoJsonInput] = useState('');
  const [byoError, setByoError] = useState<string | null>(null);
  // Kopyalama kaydı hangi pakete ait olduğunu da taşır: başka paket yüklenince eski kimlikler geçersizdir
  const [copiedGrounding, setCopiedGrounding] = useState<(ByoChatGrounding & { bundleId: string }) | null>(null);

  const resetByoImport = useCallback(() => {
    setByoJsonInput('');
    setShowByoImport(false);
    setByoError(null);
  }, []);

  async function handleCopyByoPrompt() {
    if (!filteredBundle) return;
    setByoError(null);
    const { fullPrompt, redactionsCount, sentEvidenceIds, environmentSummary } = buildCopyableByoChatPrompt(filteredBundle, {
      tone,
      redactionOptions,
      ...(primaryNetworkErrorId === undefined ? {} : { primaryNetworkErrorId }),
    });
    const ok = await bridge.copyText(fullPrompt).catch(() => false);
    if (ok) {
      setCopiedGrounding({ sentEvidenceIds, redactionsCount, environmentSummary, bundleId: filteredBundle.id });
      setCopiedByo(true);
      window.setTimeout(() => setCopiedByo(false), 2000);
      notify(`Maskelenmiş istem kopyalandı (${redactionsCount} hassas veri temiz)`);
    } else {
      setByoError('Panoya kopyalanamadı. Tarayıcının pano iznini kontrol et.');
    }
  }

  /**
   * Sohbet kopyalanan istemi gördü: referanslar o anki kimliklerle sınırlanır. Kopyalamadan sonra kayıt
   * çıkarıldıysa o kimlik de düşer. Kopyalama yoksa ya da başka bir pakete aitse küme boştur (fail-closed).
   */
  function currentGrounding(): ByoChatGrounding {
    if (!filteredBundle) return { sentEvidenceIds: [], redactionsCount: 0, environmentSummary: '' };
    const present = new Set(
      [filteredBundle.steps, filteredBundle.networkErrors, filteredBundle.networkRequests ?? [], filteredBundle.consoleErrors, filteredBundle.files].flatMap(
        (list) => list.map((item) => item.id),
      ),
    );
    if (copiedGrounding && copiedGrounding.bundleId === filteredBundle.id) {
      return {
        sentEvidenceIds: copiedGrounding.sentEvidenceIds.filter((id) => present.has(id)),
        redactionsCount: copiedGrounding.redactionsCount,
        environmentSummary: copiedGrounding.environmentSummary,
      };
    }
    // Kopyalama yoksa ortam yine yakalanan (maskelenmiş) paketten gelir; sohbetin yazdığına güvenilmez
    const { sanitized, report } = redactEvidenceBundle(filteredBundle, redactionOptions);
    return {
      sentEvidenceIds: [],
      redactionsCount: countMaskedValues(report),
      environmentSummary: formatEnvironmentSummary(sanitized),
    };
  }

  function handleApplyByoResponse() {
    try {
      const parsed = parseByoChatResponse(byoJsonInput, currentGrounding(), redactionOptions);
      setExternalDraft(parsed, tone);
      resetByoImport();
      notify('Sohbetten gelen bulgu taslağı doğrulandı');
    } catch {
      setByoError('Geçerli taslak JSON biçimi bulunamadı. Sohbetin tam yanıtını yapıştır.');
    }
  }

  return {
    copiedByo,
    showByoImport,
    setShowByoImport,
    byoJsonInput,
    byoError,
    setByoJsonInput,
    resetByoImport,
    handleCopyByoPrompt,
    handleApplyByoResponse,
  };
}
