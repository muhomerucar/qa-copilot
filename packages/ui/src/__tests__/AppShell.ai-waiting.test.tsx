// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../AppShell.js';
import {
  DEFAULT_UI_PREFERENCES,
  type HostBridge,
  type LlmGenerateDraftResponse,
} from '../host-bridge.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const AI_RESPONSE: LlmGenerateDraftResponse = {
  draft: {
    title: '[WEB] AI önerdiği başlık',
    findingCategory: 'functional',
    severity: 'high',
    suspectedLayer: 'backend',
    triageReasoning: 'Sunucu hata döndü.',
    environmentSummary: 'Chrome 131 · macOS 15',
    preconditions: [],
    stepsToReproduce: ['Kuponu uygula'],
    expectedResult: 'İndirim uygulanır',
    actualResult: 'HTTP 500 döner',
    missingInformation: [],
    evidenceRefs: [],
    redactionsApplied: 0,
  },
  providerId: 'ollama',
  usedFallback: false,
  latencyMs: 5,
};

/** Yanıtı testin elle bitirdiği AI köprüsü: bekleme durumu gözlenebilsin. */
function setup() {
  let resolve!: (v: LlmGenerateDraftResponse) => void;
  const generateDraft = vi.fn(
    () =>
      new Promise<LlmGenerateDraftResponse>((r) => {
        resolve = r;
      }),
  );
  const bridge: HostBridge = {
    mode: 'web',
    copyText: vi.fn().mockResolvedValue(true),
    downloadBinary: vi.fn(),
    loadPreferences: () => ({ ...DEFAULT_UI_PREFERENCES, llmProvider: 'ollama' }),
    savePreferences: vi.fn(),
    llm: {
      hasSessionApiKey: vi.fn(async () => false),
      clearSessionApiKey: vi.fn(),
      generateDraft,
      summarizeSession: vi.fn(),
      testConnection: vi.fn(),
    },
  };
  return { bridge, generateDraft, finish: (v = AI_RESPONSE) => resolve(v) };
}

async function openStep3(bridge: HostBridge) {
  const user = userEvent.setup();
  render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle()} />);
  const nav = screen.getByRole('navigation', { name: 'Bulgu kaydı adımları' });
  await user.click(within(nav).getByRole('button', { name: /Bulgu Kaydı/ }));
  return user;
}

describe('AI ile geliştir: ne yapacağı ve beklerken ne olduğu belli', () => {
  it('boştayken tek cümleyle ne yapacağını ve neyin korunacağını söyler', async () => {
    const { bridge } = setup();
    await openStep3(bridge);
    expect(screen.getByText('Maskelenmiş kanıtla taslağı yeniden yazar; düzenlediğin alanlar korunur.')).toBeInTheDocument();
  });

  it('günlük akışta sağlayıcı adı yoktur (teknik yapılandırma Ayarlar\'da yaşar; SKILL §2.3, Temel 1)', async () => {
    const { bridge } = setup();
    const user = await openStep3(bridge);
    const main = screen.getByRole('main');
    expect(within(main).getByRole('button', { name: /AI ile geliştir/ })).toBeInTheDocument();
    expect(within(main).queryByText(/Ollama|LM Studio|Offline/)).toBeNull();
    // Kanıt bölümündeki keşif oturumu özeti de sağlayıcıyı yazmaz
    await user.click(screen.getByRole('button', { name: 'Kanıtı göster' }));
    await user.click(screen.getByRole('button', { name: 'Oturum özeti' }));
    expect(within(main).getByRole('button', { name: /Özet oluştur/ })).toBeInTheDocument();
    expect(within(main).queryByText(/Sağlayıcı:|Ollama|LM Studio/)).toBeNull();
  });

  it('AI yanıtı geldikten sonra da akış sağlayıcı adını ve teknik terimi yazmaz', async () => {
    const { bridge, finish } = setup();
    const user = await openStep3(bridge);
    await user.click(screen.getByRole('button', { name: /AI ile geliştir/ }));
    await act(async () => finish());
    const main = screen.getByRole('main');
    expect(await within(main).findByText(/^AI \d+ alanı güncelledi: .+\.$/)).toBeInTheDocument();
    expect(within(main).queryByText(/Ollama|LM Studio|Offline|Mock/)).toBeNull();
  });

  it('istek sürerken: dönen gösterge, "AI yanıtı bekleniyor", geçen süre ve İptal; rapor meşgul işaretlidir', async () => {
    const { bridge, finish } = setup();
    const user = await openStep3(bridge);
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    await user.click(screen.getByRole('button', { name: 'AI ile geliştir' }));

    const status = screen.getByRole('status', { name: 'AI yanıtı bekleniyor' });
    expect(status.querySelector('.qc-spin')).not.toBeNull();
    expect(within(status).getByText(/^0 sn$/)).toHaveAttribute('aria-hidden', 'true'); // süre anons yağmuru yapmaz
    expect(screen.getByRole('button', { name: 'İptal' })).toBeInTheDocument();
    expect(document.querySelector('.qc-report')).toHaveAttribute('aria-busy', 'true');
    // Geçen süre ilerler (yavaş sağlayıcıda "takıldı mı?" sorusunu yanıtlar)
    // İki tık: tek seferlik zamanlayıcı (setTimeout) 1'de takılı kalırdı
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(within(status).getByText(/^1 sn$/)).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(within(status).getByText(/^2 sn$/)).toBeInTheDocument();

    await act(async () => finish());
    expect(screen.queryByRole('status', { name: 'AI yanıtı bekleniyor' })).toBeNull();
    expect(document.querySelector('.qc-report')).not.toHaveAttribute('aria-busy', 'true');
  });

  it('İptal durum satırının sonunda durur; odak İptal\'e geçer ve yanıt gelince "AI ile geliştir"e döner', async () => {
    const { bridge, finish } = setup();
    const user = await openStep3(bridge);
    await user.click(screen.getByRole('button', { name: 'AI ile geliştir' }));

    const status = screen.getByRole('status', { name: 'AI yanıtı bekleniyor' });
    const cancel = screen.getByRole('button', { name: 'İptal' });
    // Okuma sırası: önce ne olduğu, sonra nasıl durdurulacağı; ikisi aynı satırda
    expect(status.compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(cancel.parentElement).toBe(status.parentElement);
    expect(within(status).queryByRole('button')).toBeNull(); // canlı bölge düğme metnini duyurmaz
    expect(cancel).toHaveFocus();

    finish();
    await waitFor(() => expect(screen.queryByRole('status', { name: 'AI yanıtı bekleniyor' })).toBeNull());
    expect(screen.getByRole('button', { name: 'AI ile geliştir' })).toHaveFocus();
  });

  it('elle düzenlenen başlık AI yanıtıyla silinmez; "Öneriye dön" AI başlığını getirir', async () => {
    const { bridge, finish } = setup();
    const user = await openStep3(bridge);
    const title = screen.getByLabelText('Bulgu başlığı') as HTMLInputElement;
    await user.clear(title);
    await user.type(title, 'Benim başlığım');
    await user.click(screen.getByRole('button', { name: 'AI ile geliştir' }));
    finish();
    await waitFor(() => expect(screen.queryByRole('status', { name: 'AI yanıtı bekleniyor' })).toBeNull());
    expect(title.value).toBe('Benim başlığım');
    await user.click(screen.getByRole('button', { name: 'Bulgu başlığı: öneriye dön' }));
    expect(title.value).toBe('[WEB] AI önerdiği başlık');
  });

  it('sonuç tek kez duyurulur: yalnız bildirim canlı bölgedir, paneldeki satır sessizdir', async () => {
    const { bridge, finish } = setup();
    const user = await openStep3(bridge);
    await user.click(screen.getByRole('button', { name: 'AI ile geliştir' }));
    await act(async () => finish());
    await screen.findByText(/^AI \d+ alanı güncelledi: .+\.$/);
    const announced = [...document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')]
      .filter((el) => /AI \d+ alanı güncelledi/.test(el.textContent ?? ''));
    expect(announced).toHaveLength(1);
    expect(announced[0]).toHaveClass('qc-toast-region');
  });
});
