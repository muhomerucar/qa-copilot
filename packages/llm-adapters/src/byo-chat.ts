import type { EvidenceBundle } from '@qa-copilot/core';
import { formatEnvironmentSummary, type BugDraft, type DraftTone } from '@qa-copilot/jira-kit';
import { buildBugDraftPrompt } from '@qa-copilot/prompts';
import { countMaskedValues, redactEvidenceBundle, type RedactionOptions } from '@qa-copilot/redaction';
import { finalizePromptForModel } from './final-prompt.js';
import { parseJsonBugDraft, redactBugDraftTextFields } from './json-guard.js';

export interface CopyableByoChatPromptOptions {
  tone?: DraftTone;
  redactionOptions?: RedactionOptions;
  /** Testçinin seçtiği ana ağ hatası; API yolundaki gibi bütçe kırpmasından korunur ve odak yönergesi alır. */
  primaryNetworkErrorId?: string;
}

/**
 * Kopyalama anının kaydı. Yapıştırılan yanıt yalnızca bu kayıtla doğrulanır: kullanıcının sohbeti
 * bu istemi gördü, paketin o anki hâlini değil.
 */
export interface ByoChatGrounding {
  /** Kopyalanan istemin kanıt bloğunda (son maskeleme sonrası) gerçekten duran kimlikler. */
  sentEvidenceIds: readonly string[];
  /** Kopyalama anındaki yerel maskeleme sayısı; sohbetin yazdığı `redactionsApplied` yerine geçer. */
  redactionsCount: number;
  /**
   * Kopyalama anındaki maskelenmiş paketin ortam satırı; sohbetin yazdığı `environmentSummary` yerine geçer
   * (sohbet sürümü/işletim sistemini kısaltabilir ya da uydurabilir). Boşsa yanıttaki değer kalır.
   */
  environmentSummary: string;
}

export interface CopyableByoChatPrompt extends ByoChatGrounding {
  fullPrompt: string;
  sentEvidenceIds: string[];
}

/**
 * BYO-Chat ("Kendi AI Sohbetim") Modu:
 * Kişisel ChatGPT Plus, Claude Pro, Gemini veya GitHub Copilot Chat üyeliği olan kullanıcıların
 * API anahtarı veya ToS riski olmadan tek tıkla kopyalayıp kendi sohbet penceresinde
 * çalıştırabileceği maskelenmiş & injection-korumalı tam prompt metnini üretir.
 * API yoluyla aynı son maskelemeden geçer ve yanıtı doğrulamak için gönderilen kimlikleri döndürür.
 */
export function buildCopyableByoChatPrompt(
  rawBundle: EvidenceBundle,
  options: CopyableByoChatPromptOptions = {},
): CopyableByoChatPrompt {
  const { sanitized, report } = redactEvidenceBundle(rawBundle, options.redactionOptions);
  const built = buildBugDraftPrompt(sanitized, report, {
    ...(options.tone ? { tone: options.tone } : {}),
    ...(typeof options.primaryNetworkErrorId === 'string'
      ? { primaryNetworkErrorId: options.primaryNetworkErrorId }
      : {}),
  });
  const { prompt, sentEvidenceIds } = finalizePromptForModel(built, options.redactionOptions);

  // Yanıt sözleşmesi sistem isteminin içindedir (tek kaynak: @qa-copilot/prompts contract)
  const fullPrompt = [prompt.systemPrompt, '', prompt.userPrompt].join('\n');

  return {
    fullPrompt,
    redactionsCount: countMaskedValues(report),
    sentEvidenceIds,
    environmentSummary: formatEnvironmentSummary(sanitized),
  };
}

/**
 * Kullanıcının kendi ChatGPT / Claude / Copilot sohbetinden kopyalayıp yapıştırdığı
 * yanıt içinden ilk dengeli JSON nesnesini çıkarır, Zod şemasıyla doğrular ve tüm metin
 * alanlarında PII maskelemesi uygulayarak güvenli BugDraft nesnesine çevirir.
 *
 * `grounding` zorunludur: `evidenceRefs` yalnızca kopyalanan istemde duran kimliklerle kesiştirilir
 * (uydurma, bütçede elenmiş veya ekran görüntüsü kimliği kalmaz) ve `redactionsApplied` yerel sayıyla
 * ezilir; ortam satırı da kopyalama anındaki yakalanan ortamla ezilir. Kopyalama bilgisi yoksa boş küme
 * ver: hiçbir referans kabul edilmez.
 */
export function parseByoChatResponse(
  rawResponse: string,
  grounding: ByoChatGrounding,
  redactionOptions?: RedactionOptions,
): BugDraft {
  const parsed = parseJsonBugDraft(rawResponse);
  const allowed = new Set(grounding.sentEvidenceIds);
  const evidenceRefs = [...new Set(parsed.evidenceRefs)].filter((ref) => allowed.has(ref)).slice(0, 100);
  return redactBugDraftTextFields(
    {
      ...parsed,
      evidenceRefs,
      redactionsApplied: grounding.redactionsCount,
      ...(grounding.environmentSummary.trim() ? { environmentSummary: grounding.environmentSummary } : {}),
    },
    redactionOptions,
  );
}
