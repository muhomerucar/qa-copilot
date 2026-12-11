import { describe, expect, it } from 'vitest';
import type { EvidenceBundle } from '@qa-copilot/core';
import { redactEvidenceBundle } from '@qa-copilot/redaction';
import { BUG_DRAFT_JSON_CONTRACT } from '@qa-copilot/prompts';
import { buildCopyableByoChatPrompt, parseByoChatResponse } from '../byo-chat.js';
import { parseJsonBugDraft, sanitizeBugDraftOutput } from '../json-guard.js';

/**
 * Ortam satırı (tarayıcı, sürüm, işletim sistemi, adres) yakalanmış bir olgudur; model onu yeniden yazmaz.
 * Model sürümü/OS'u atlayabilir, uydurabilir ya da alanı hiç yazmayabilir: AI ve BYO taslağında ortam
 * her zaman maskelenmiş paketten yerel olarak gelir.
 */
const secretToken = ['tok', 'abc123', 'secret'].join('_');

function bundle(): EvidenceBundle {
  return {
    id: 'b-env',
    createdAt: '2026-12-06T10:00:00Z',
    channel: 'web',
    environment: {
      platform: 'web',
      browser: 'Edge 131',
      os: 'Windows 11',
      viewport: '1440×900',
      url: `https://shop.test/checkout?token=${secretToken}`,
    },
    steps: [{ id: 's1', timestamp: '10:00:01', action: 'click', label: 'Öde düğmesine tıklandı' }],
    networkErrors: [],
    consoleErrors: [],
    files: [],
    noiseFilteredCount: 0,
  };
}

const MODEL_DRAFT = {
  title: 'Ödeme düğmesi tepki vermiyor',
  findingCategory: 'functional',
  severity: 'medium',
  suspectedLayer: 'frontend',
  triageReasoning: 'Tıklama sonrası istek yok.',
  environmentSummary: 'Chrome 120 · Windows', // model sürümü ve tarayıcıyı yanlış yazdı
  preconditions: [],
  stepsToReproduce: ['Öde düğmesine tıkla'],
  expectedResult: 'Ödeme başlar',
  actualResult: 'Hiçbir şey olmaz',
  missingInformation: [],
  evidenceRefs: ['s1'],
  redactionsApplied: 0,
};

describe('AI taslağı: ortam satırı yakalanan ortamdan gelir', () => {
  it('modelin yazdığı ortam yerine maskelenmiş paketteki tarayıcı, sürüm ve işletim sistemi yazılır', () => {
    const { sanitized, report } = redactEvidenceBundle(bundle());
    const draft = sanitizeBugDraftOutput(parseJsonBugDraft(JSON.stringify(MODEL_DRAFT)), sanitized, report);
    expect(draft.environmentSummary).toMatch(/^Edge 131, Windows 11, 1440×900, https:\/\/shop\.test\/checkout/);
    expect(draft.environmentSummary).not.toContain('Chrome 120');
    expect(draft.environmentSummary).not.toContain(secretToken); // adresteki gizli değer maskeli kalır
  });

  it('model ortam alanını hiç yazmasa da taslak reddedilmez ve ortam yerelden dolar', () => {
    const { environmentSummary: _drop, ...withoutEnv } = MODEL_DRAFT;
    const parsed = parseJsonBugDraft(JSON.stringify(withoutEnv));
    const { sanitized, report } = redactEvidenceBundle(bundle());
    expect(sanitizeBugDraftOutput(parsed, sanitized, report).environmentSummary).toContain('Edge 131, Windows 11');
  });

  it('yanıt sözleşmesi ortamı modelden istemez; yazmamasını söyler', () => {
    expect(BUG_DRAFT_JSON_CONTRACT).not.toContain('"environmentSummary": ');
    expect(BUG_DRAFT_JSON_CONTRACT).toMatch(/environmentSummary[^\n]*yazma/);
  });
});

describe('BYO-Chat: ortam kopyalama anındaki maskelenmiş paketten gelir', () => {
  it('kopyalanan istem ortam satırını kayda geçirir; yapıştırılan yanıtın ortamı onunla değişir', () => {
    const copied = buildCopyableByoChatPrompt(bundle());
    expect(copied.environmentSummary).toMatch(/^Edge 131, Windows 11/);
    expect(copied.environmentSummary).not.toContain(secretToken);

    const draft = parseByoChatResponse(JSON.stringify(MODEL_DRAFT), copied);
    expect(draft.environmentSummary).toBe(copied.environmentSummary);
  });
});
