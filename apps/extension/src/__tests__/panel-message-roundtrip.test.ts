import type { JiraConnectionSettings } from '@qa-copilot/ui';
import { createSampleEvidenceBundle } from '@qa-copilot/ui';
import type { z } from 'zod';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createExtensionHostBridge } from '../extension-bridge.js';
import { validateIncomingMessage } from '../message-guard.js';
import { PANEL_MESSAGE_SCHEMAS, type JiraConnectionSettingsSchema } from '../panel-message-schemas.js';

/**
 * Panelin bütün mesajları `extension-bridge.ts`'ten çıkar. Köprünün her mesajlaşma yöntemini gerçek
 * argümanlarla çağırıp üretilen her mesajı servis çalışanının sınırından geçiririz: şema fazla sıkıysa
 * (geçerli isteği reddediyorsa) burada düşer. Chrome mesajlaşması `undefined` alanları düşürür; JSON
 * gidiş-dönüşüyle taklit edilir.
 */
const RUNTIME = 'ext-panel-roundtrip';
const PANEL = { id: RUNTIME, url: `chrome-extension://${RUNTIME}/sidepanel.html` };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function stubChrome() {
  const sent: Array<{ type: string }> = [];
  vi.stubGlobal('chrome', {
    runtime: {
      id: RUNTIME,
      lastError: undefined,
      getManifest: () => ({ version: '0.0.0-test' }),
      sendMessage: (msg: unknown, cb: (res: unknown) => void) => {
        sent.push(JSON.parse(JSON.stringify(msg)) as { type: string });
        cb({ ok: false, error: 'test: yanıt gerekmiyor' });
      },
    },
    permissions: { contains: async () => true, request: async () => true },
    tabs: { query: async () => [] },
    storage: { local: { set: async () => undefined, get: async () => ({}) } },
  });
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

const conn: JiraConnectionSettings = {
  target: 'cloud',
  baseUrl: 'https://kurum.atlassian.net',
  gatewayUrl: undefined,
  email: 'qa@kurum.test',
};
const attachment = { id: 'a1', filename: 'kanit.zip', mimeType: 'application/zip', base64Content: 'UEsDBA==', sizeBytes: 4 };
const link = { targetIssueKey: 'PAY-1420', linkTypeName: 'Relates', direction: 'outward' as const };

describe('Panel köprüsü → mesaj sınırı: köprünün ürettiği her mesaj şemadan geçer', () => {
  it('Jira, anahtar, oturum, ekran görüntüsü ve paket mesajları', async () => {
    const sent = stubChrome();
    const bridge = createExtensionHostBridge();
    const jira = bridge.jira!;
    const llm = bridge.llm!;
    const calls: Array<() => Promise<unknown>> = [
      () => jira.hasSessionPat(),
      () => jira.setSessionPat('pat-degeri'),
      () => jira.clearSessionPat(),
      () => jira.testConnection(conn),
      () => jira.listProjects!({ ...conn, gatewayUrl: 'http://127.0.0.1:8787' }),
      () => jira.listIssueTypes!(conn, 'QA'),
      () => jira.fetchCreateMeta(conn, 'QA', 'Bug'),
      () =>
        jira.submitIssue(conn, {
          target: 'cloud',
          projectKey: 'QA',
          issueTypeName: 'Bug',
          idempotencyKey: 'ext-1',
          issueBody: { fields: { summary: '[WEB] Ödeme 503' } },
          attachments: [attachment],
          issueLinks: [link],
          redactionsApplied: 2,
        }),
      () => jira.retryArtifacts(conn, 'QA-12', [attachment], [link]),
      () => jira.listExecutionTests!({ ...conn, target: 'data-center' }, 'QA-12'),
      () => jira.listExecutionStatuses!({ ...conn, target: 'data-center' }),
      () => jira.getExecutionRunStatus!({ ...conn, target: 'data-center' }, { executionId: 'QA-12', scenarioId: 'QA-13' }),
      () => jira.listRetestStatuses!({ ...conn, target: 'data-center' }, 'QA', 'Bug'),
      () => jira.listRetestIssues!({ ...conn, target: 'data-center' }, { projectKey: 'QA', statusId: '10100', onlyMine: true }),
      () => jira.getRetestIssue!({ ...conn, target: 'data-center' }, 'QA-12'),
      () => jira.submitRetest!({ ...conn, target: 'data-center' }, {
        retestId: 'a1b2c3',
        issueKey: 'QA-12',
        expectedStatusId: '10100',
        outcome: 'fixed',
        comment: '*Yeniden test: Düzelmiş*\n\n_Test kimliği: yeniden-test-a1b2c3_',
        screenshots: [{ filename: 'yeniden-test-a1b2c3-1.png', data: PNG.split(',')[1]! }],
      }),
      () => jira.saveExecutionEvidence!({ ...conn, target: 'data-center' }, {
        executionId: 'QA-12', scenarioId: 'QA-13', outcome: { status: 'Blocked/QA' },
        screenshots: [{ filename: 'qa-evidence-12345678-1234-1234-1234-123456789012.png', capturedOn: '2026-12-08', data: PNG.split(',')[1]! }],
        files: [{
          filename: 'qa-evidence-12345678-1234-1234-1234-123456789015.zip',
          contentType: 'application/zip',
          data: attachment.base64Content,
        }],
      }),
      () => jira.getSessionUser!(conn),
      () => jira.searchUsers!(conn, { query: 'omer', projectKey: 'PAY' }),
      () => jira.searchEpics!(conn, { query: 'auth', projectKey: 'PAY', includeAllProjects: false }),
      () => jira.searchIssues!(conn, { query: 'PAY', projectKey: 'PAY' }),
      () => jira.searchTeams!(conn, { query: 'core' }),
      () => jira.queryFieldAutoComplete!(conn, '/rest/acme/1.0/opt?q=', 'x'),
      () => llm.hasSessionApiKey({ provider: 'openai' }),
      () => llm.saveSessionApiKey!({ provider: 'openai' }, 'sentetik-değer'),
      () => llm.clearSessionApiKey(),
      () => llm.testConnection({ provider: 'ollama' }),
      () => llm.testConnection({ provider: 'openai' }, 'sentetik-değer'),
      () => bridge.getSessionState!(),
      () => bridge.startSession!(),
      () => bridge.startSession!('QA-12'),
      () => bridge.retest!.finish(),
      () => bridge.retest!.load(),
      () => bridge.retest!.saveEvidence('QA-12', createSampleEvidenceBundle()),
      () => bridge.retest!.saveReview({
        issueKey: 'QA-12', retestId: 'a1b2c3', testedAt: '2026-12-11T16:40:00.000Z', outcome: 'fixed', note: 'Kupon uygulandı',
        steps: true, requestIds: ['req-1'], uploaded: ['yeniden-test-a1b2c3-1.png', 'yeniden-test-a1b2c3.zip'], commentAttempted: false,
      }),
      () => bridge.retest!.clear(),
      () => bridge.stopSession!(),
      () => bridge.discardSession!(),
      () => bridge.getLiveNetwork!('2026-12-09T12:00:00Z'),
      () => bridge.setLiveNetworkRequestIncluded!('2026-12-09T12:00:00Z', 'req-1', true),
      () => bridge.focusRecordedTab!(),
      () => bridge.requestSitePermission!(),
      () => bridge.captureBugNow!({ skipNewScreenshot: true }),
      () => bridge.captureScreenshot!(),
      () => bridge.captureScreenshot!({ addToSession: false }),
      () => bridge.captureExecutionScreenshot!(),
      () => bridge.loadSessionScreenshots!(),
      () => bridge.removeSessionScreenshot!('shot-1'),
      () => bridge.captureBugNow!(),
      () => bridge.loadPendingBundle!(),
      () => bridge.savePendingBundle!(createSampleEvidenceBundle(PNG)),
      () => bridge.clearPendingBundle!(),
    ];
    for (const call of calls) await call().catch(() => undefined);

    // İptal mesajı: üretim sırasında sinyal tetiklenince köprü LLM_ABORT gönderir
    const ctrl = new AbortController();
    const pending = llm
      .generateDraft({ provider: 'mock', bundle: createSampleEvidenceBundle(PNG), tone: 'standard', signal: ctrl.signal })
      .catch(() => undefined);
    ctrl.abort();
    await pending;

    const types = new Set(sent.map((m) => m.type));
    // Şeması olan her tür gerçek köprüden en az bir kez üretilmeli: test boşuna geçmesin
    const missing = Object.keys(PANEL_MESSAGE_SCHEMAS).filter((type) => !types.has(type));
    expect(missing, 'köprüde üretilmeyen şemalı tür').toEqual([]);
    for (const msg of sent) {
      const verdict = validateIncomingMessage(msg, PANEL, RUNTIME);
      expect(verdict.ok, `${msg.type}: ${verdict.ok ? '' : verdict.reason}`).toBe(true);
    }
  });

  it('bağlantı ayarı şeması JiraConnectionSettings ile iki yönde eşittir', () => {
    expectTypeOf<z.infer<typeof JiraConnectionSettingsSchema>>().toEqualTypeOf<JiraConnectionSettings>();
  });

  it('koşum kanıtında panel, ZIP ve PNG için ortak boyut sınırını uygular', () => {
    const file = {
      filename: 'qa-evidence-12345678-1234-1234-1234-123456789015.zip',
      contentType: 'application/zip',
      data: 'UEsDBAAA' + 'A'.repeat(20 * 1024 * 1024 - 8),
    };
    const message = {
      type: 'JIRA_SAVE_EXECUTION_EVIDENCE',
      conn: { target: 'data-center', baseUrl: 'https://jira.example.test' },
      payload: { executionId: 'QA-12', scenarioId: 'QA-13', outcome: 'keep', screenshots: [], files: [file] },
    };
    expect(validateIncomingMessage(message, PANEL, RUNTIME)).toEqual({ ok: true, msg: message });
    expect(validateIncomingMessage(message, { ...PANEL, url: 'https://shop.example.test' }, RUNTIME).ok).toBe(false);
    const screenshot = { filename: 'qa-evidence-12345678-1234-1234-1234-123456789012.png', data: PNG.split(',')[1]! };
    expect(validateIncomingMessage({ ...message, payload: { ...message.payload, screenshots: [screenshot] } }, PANEL, RUNTIME).ok)
      .toBe(false);
  });

  it('koşum testlerini yalnız panelden gelen güvenli Jira kimliğiyle listeler', () => {
    const message = {
      type: 'JIRA_LIST_EXECUTION_TESTS',
      conn: { target: 'data-center', baseUrl: 'https://jira.example.test' },
      executionId: 'qa-12',
    };
    expect(validateIncomingMessage(message, PANEL, RUNTIME)).toEqual({
      ok: true, msg: { ...message, executionId: 'QA-12' },
    });
    expect(validateIncomingMessage({ ...message, executionId: '../QA-12' }, PANEL, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage(message, { ...PANEL, url: 'https://shop.example.test' }, RUNTIME).ok).toBe(false);
  });

  it('statü okumasında Data Center bağlantısı, güvenli kimlikler ve panel göndereni gerekir', () => {
    const conn = { target: 'data-center', baseUrl: 'https://jira.example.test' };
    const catalog = { type: 'JIRA_LIST_EXECUTION_STATUSES', conn };
    const run = { type: 'JIRA_GET_EXECUTION_RUN_STATUS', conn, executionId: 'qa-12', scenarioId: '10013' };
    expect(validateIncomingMessage(catalog, PANEL, RUNTIME)).toEqual({ ok: true, msg: catalog });
    expect(validateIncomingMessage(run, PANEL, RUNTIME)).toEqual({ ok: true, msg: { ...run, executionId: 'QA-12' } });
    expect(validateIncomingMessage({ ...run, scenarioId: '../QA-13' }, PANEL, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ ...catalog, conn: { ...conn, target: 'cloud' } }, PANEL, RUNTIME).ok).toBe(false);
    for (const message of [catalog, run]) {
      expect(validateIncomingMessage({ ...message, pat: 'ek-alan' }, PANEL, RUNTIME).ok).toBe(false);
      expect(validateIncomingMessage(message, { ...PANEL, url: 'https://shop.example.test' }, RUNTIME).ok).toBe(false);
    }
  });

  it('yeniden test okumaları izin penceresi açmaz ve geçersiz/Cloud mesajları reddedilir', async () => {
    const requestPermission = vi.fn(async () => true);
    vi.stubGlobal('chrome', {
      runtime: {
        id: RUNTIME,
        lastError: undefined,
        getManifest: () => ({ version: '0.0.0-test' }),
        sendMessage: (_msg: unknown, cb: (res: unknown) => void) => cb({ ok: false, error: 'test' }),
      },
      permissions: { contains: async () => false, request: requestPermission },
      tabs: { query: async () => [] },
      storage: { local: { set: async () => undefined, get: async () => ({}) } },
    });
    const bridge = createExtensionHostBridge();
    const dc = { target: 'data-center' as const, baseUrl: 'https://jira.example.test' };
    await expect(bridge.jira!.listProjects!(dc, { requestPermission: false })).rejects.toThrow('site izni gerekiyor');
    await expect(bridge.jira!.listRetestStatuses!(dc, 'QA')).rejects.toThrow('site izni gerekiyor');
    await expect(bridge.jira!.listRetestIssues!(dc, { projectKey: 'QA', statusId: '10100' })).rejects.toThrow('site izni gerekiyor');
    await expect(bridge.jira!.getRetestIssue!(dc, 'QA-12')).rejects.toThrow('site izni gerekiyor');
    expect(requestPermission).not.toHaveBeenCalled();

    const valid = {
      type: 'JIRA_SUBMIT_RETEST',
      conn: dc,
      payload: {
        retestId: 'a1b2c3',
        issueKey: 'qa-12',
        outcome: 'not-fixed',
        comment: '*Yeniden test: Düzelmemiş*\n\n_Test kimliği: yeniden-test-a1b2c3_',
        screenshots: [],
      },
    };
    expect(validateIncomingMessage(valid, PANEL, RUNTIME).ok).toBe(true);
    expect(validateIncomingMessage({ ...valid, conn: { ...dc, target: 'cloud' } }, PANEL, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ ...valid, pat: 'ek' }, PANEL, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage(valid, { ...PANEL, url: 'https://shop.example.test' }, RUNTIME).ok).toBe(false);
  });
});
