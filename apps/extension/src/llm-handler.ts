import {
  LLM_KEY_REQUIRED_CODE,
  LlmSessionCredentialSchema,
  createLlmSessionCredentials,
  runLlmConnectionTest,
  runLlmDraftGeneration,
  runLlmSessionSummary,
  type LlmConnectionTarget,
  type LlmSessionCredential,
} from '@qa-copilot/ui/llm-runtime';
import type { LlmTestConnectionResponse } from '@qa-copilot/ui';
import type { ExtensionRequestMessage, JiraRpcResponse } from './messages.js';

export interface SessionStorageLike {
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

export type ExtensionLlmMessage = Extract<
  ExtensionRequestMessage,
  | { type: 'LLM_HAS_KEY' }
  | { type: 'LLM_SAVE_KEY' }
  | { type: 'LLM_CLEAR_KEY' }
  | { type: 'LLM_ABORT' }
  | { type: 'LLM_TEST_CONNECTION' }
  | { type: 'LLM_TEST_API_KEY' }
  | { type: 'LLM_GENERATE_DRAFT' }
  | { type: 'LLM_SUMMARIZE_SESSION' }
>;

export function isExtensionLlmMessage(msg: ExtensionRequestMessage): msg is ExtensionLlmMessage {
  return (
    msg.type === 'LLM_HAS_KEY' ||
    msg.type === 'LLM_SAVE_KEY' ||
    msg.type === 'LLM_CLEAR_KEY' ||
    msg.type === 'LLM_ABORT' ||
    msg.type === 'LLM_TEST_CONNECTION' ||
    msg.type === 'LLM_TEST_API_KEY' ||
    msg.type === 'LLM_GENERATE_DRAFT' ||
    msg.type === 'LLM_SUMMARIZE_SESSION'
  );
}

function extractErrorCode(err: unknown): string | undefined {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    return err.code;
  }
  return undefined;
}

/**
 * Eklenti Service Worker tarafındaki hedefe bağlı LLM oturum kimlik deposu ve RPC işleyicisi.
 * Hedefsiz/eski kayıtları geçersiz sayar ve tüm AI çağrılarından önce hedef eşleşmesini zorunlu tutar.
 */
export function createExtensionLlmHandler(
  storage: SessionStorageLike,
  sessionKey = 'qaLlmApiKey',
) {
  const activeControllers = new Map<string, AbortController>();

  const credentials = createLlmSessionCredentials(
    async (): Promise<LlmSessionCredential | null> => {
      const res = await storage.get(sessionKey);
      const parsed = LlmSessionCredentialSchema.safeParse(res[sessionKey]);
      return parsed.success ? parsed.data : null;
    },
    async (credential) => {
      if (credential) await storage.set({ [sessionKey]: credential });
      else await storage.remove(sessionKey);
    },
  );

  async function handle(
    msg: ExtensionLlmMessage,
    sendResponse: (response: unknown) => void,
  ): Promise<void> {
    switch (msg.type) {
      case 'LLM_HAS_KEY': {
        const target: LlmConnectionTarget = msg.target;
        const has = await credentials.has(target);
        sendResponse({ ok: true, data: has } satisfies JiraRpcResponse<boolean>);
        return;
      }
      case 'LLM_SAVE_KEY': {
        try {
          await credentials.save(msg.target, msg.apiKey);
          sendResponse({ ok: true, data: true } satisfies JiraRpcResponse<boolean>);
        } catch (err) {
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) } satisfies JiraRpcResponse<never>);
        }
        return;
      }
      case 'LLM_CLEAR_KEY': {
        await credentials.clear();
        sendResponse({ ok: true, data: true } satisfies JiraRpcResponse<boolean>);
        return;
      }
      case 'LLM_ABORT': {
        const ctrl = activeControllers.get(msg.requestId);
        if (ctrl) {
          ctrl.abort();
          activeControllers.delete(msg.requestId);
        }
        sendResponse(true);
        return;
      }
      case 'LLM_TEST_CONNECTION':
      case 'LLM_TEST_API_KEY': {
        try {
          const data = await credentials.test(
            msg.payload,
            (apiKey) => runLlmConnectionTest(msg.payload, apiKey),
            msg.type === 'LLM_TEST_API_KEY' ? msg.apiKey : undefined,
          );
          sendResponse({ ok: true, data } satisfies JiraRpcResponse<LlmTestConnectionResponse>);
        } catch (err) {
          const code = extractErrorCode(err);
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
            ...(code ? { code } : {}),
          } satisfies JiraRpcResponse<never>);
        }
        return;
      }
      case 'LLM_GENERATE_DRAFT': {
        const controller = new AbortController();
        activeControllers.set(msg.requestId, controller);
        try {
          const apiKey = await credentials.resolveKeyFor(msg.payload);
          const data = await runLlmDraftGeneration(
            { ...msg.payload, signal: controller.signal },
            apiKey,
          );
          sendResponse({ ok: true, data } satisfies JiraRpcResponse<typeof data>);
        } catch (err) {
          const aborted =
            controller.signal.aborted || (err instanceof Error && err.name === 'AbortError');
          const code = aborted ? undefined : extractErrorCode(err) ?? (err instanceof Error && err.name === 'LlmKeyRequiredError' ? LLM_KEY_REQUIRED_CODE : undefined);
          sendResponse({
            ok: false,
            error: aborted ? 'İstek iptal edildi.' : err instanceof Error ? err.message : String(err),
            ...(aborted ? { aborted: true } : {}),
            ...(code ? { code } : {}),
          } satisfies JiraRpcResponse<never>);
        } finally {
          activeControllers.delete(msg.requestId);
        }
        return;
      }
      case 'LLM_SUMMARIZE_SESSION': {
        const controller = new AbortController();
        activeControllers.set(msg.requestId, controller);
        try {
          const apiKey = await credentials.resolveKeyFor(msg.payload);
          const data = await runLlmSessionSummary(
            { ...msg.payload, signal: controller.signal },
            apiKey,
          );
          sendResponse({ ok: true, data } satisfies JiraRpcResponse<typeof data>);
        } catch (err) {
          const aborted =
            controller.signal.aborted || (err instanceof Error && err.name === 'AbortError');
          const code = aborted ? undefined : extractErrorCode(err) ?? (err instanceof Error && err.name === 'LlmKeyRequiredError' ? LLM_KEY_REQUIRED_CODE : undefined);
          sendResponse({
            ok: false,
            error: aborted ? 'İstek iptal edildi.' : err instanceof Error ? err.message : String(err),
            ...(aborted ? { aborted: true } : {}),
            ...(code ? { code } : {}),
          } satisfies JiraRpcResponse<never>);
        } finally {
          activeControllers.delete(msg.requestId);
        }
        return;
      }
    }
  }

  return { credentials, handle };
}
