// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../AppShell.js';
import { DEFAULT_UI_PREFERENCES, type HostBridge, type LlmGenerateDraftResponse } from '../host-bridge.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

afterEach(cleanup);

const AI_TITLE = '[WEB] AI: Kupon uygulanınca toplam güncellenmiyor';
const DRAFT: LlmGenerateDraftResponse['draft'] = {
  title: AI_TITLE,
  findingCategory: 'functional',
  severity: 'high',
  suspectedLayer: 'backend',
  triageReasoning: 'Kupon isteği 500 döndü.',
  environmentSummary: 'Chrome 131',
  preconditions: [],
  stepsToReproduce: ['Kuponu uygula.'],
  expectedResult: '200 OK',
  actualResult: '500',
  missingInformation: [],
  evidenceRefs: [],
  redactionsApplied: 0,
};

function bridge(): HostBridge {
  return {
    mode: 'web',
    copyText: vi.fn().mockResolvedValue(true),
    downloadBinary: vi.fn(),
    loadPreferences: () => ({ ...DEFAULT_UI_PREFERENCES, llmProvider: 'ollama' }),
    savePreferences: vi.fn(),
    llm: {
      hasSessionApiKey: vi.fn(async () => false),
      clearSessionApiKey: vi.fn(),
      generateDraft: vi.fn(async () => ({ draft: DRAFT, providerId: 'ollama' as const, usedFallback: false, latencyMs: 40 })),
      summarizeSession: vi.fn(),
      testConnection: vi.fn(),
    },
  };
}

const stepper = () => within(screen.getByRole('navigation', { name: 'Bulgu kaydı adımları' }));
const title = () => screen.getByLabelText('Bulgu başlığı', { exact: true });

async function aiDraftOnStep3(b: HostBridge) {
  render(<AppShell bridge={b} initialBundle={createSampleEvidenceBundle()} />);
  await userEvent.click(stepper().getByRole('button', { name: /Bulgu Kaydı/ }));
  await userEvent.click(await screen.findByRole('button', { name: 'AI ile geliştir' }));
  expect(await screen.findByDisplayValue(AI_TITLE)).toBeInTheDocument();
}

describe('AI taslağı kanıt kapsamına bağlıdır, nesne kimliğine değil', () => {
  it('Yakala adımına dönüp gelince taslak yerinde; kanıt çıkarılınca gizlenir, geri konunca istek olmadan döner', async () => {
    const b = bridge();
    await aiDraftOnStep3(b);

    await userEvent.click(stepper().getByRole('button', { name: /Yakala/ }));
    await userEvent.click(stepper().getByRole('button', { name: /Bulgu Kaydı/ }));
    expect(title()).toHaveValue(AI_TITLE);

    await userEvent.click(stepper().getByRole('button', { name: /Yakala/ }));
    const steps = screen.getByRole('checkbox', { name: 'Kullanıcı adımları' });
    await userEvent.click(steps);
    await userEvent.click(stepper().getByRole('button', { name: /Bulgu Kaydı/ }));
    expect(title()).not.toHaveValue(AI_TITLE);
    expect(screen.queryByRole('button', { name: 'Yerel taslağa dön' })).toBeNull();

    await userEvent.click(stepper().getByRole('button', { name: /Yakala/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Kullanıcı adımları' }));
    await userEvent.click(stepper().getByRole('button', { name: /Bulgu Kaydı/ }));
    expect(title()).toHaveValue(AI_TITLE);
    expect(b.llm!.generateDraft).toHaveBeenCalledTimes(1);
  });

  it('"Yerel taslağa dön" taslağı kalıcı olarak bırakır; kapsam gidip gelince geri gelmez', async () => {
    await aiDraftOnStep3(bridge());
    await userEvent.click(screen.getByRole('button', { name: 'Yerel taslağa dön' }));
    expect(title()).not.toHaveValue(AI_TITLE);
    await userEvent.click(stepper().getByRole('button', { name: /Yakala/ }));
    await userEvent.click(stepper().getByRole('button', { name: /Bulgu Kaydı/ }));
    expect(title()).not.toHaveValue(AI_TITLE);
  });
});

describe('yazım tonu AI taslağını düşürmez (K1)', () => {
  const tones = () => within(screen.getByRole('group', { name: 'Yazım tonu' }));
  const openFormat = () => userEvent.click(screen.getByRole('button', { name: /^Biçim ve yazım tonu/ }));

  it('ton değişince taslak ve istek sayısı aynı kalır; yeni ton sonraki istekte gider', async () => {
    const b = bridge();
    await aiDraftOnStep3(b);
    await openFormat();
    expect(screen.queryByText('Yeni ton sonraki AI taslağında uygulanır.')).toBeNull();
    await userEvent.click(tones().getByRole('button', { name: 'Kısa' }));
    expect(title()).toHaveValue(AI_TITLE);
    expect(b.llm!.generateDraft).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Yeni ton sonraki AI taslağında uygulanır.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'AI ile geliştir' }));
    expect(vi.mocked(b.llm!.generateDraft).mock.lastCall![0].tone).toBe('short');
    expect(screen.queryByText('Yeni ton sonraki AI taslağında uygulanır.')).toBeNull();
  });

  it('bekleyen istek ton değişince iptal edilmez', async () => {
    const b = bridge();
    let finish!: () => void;
    let signal: AbortSignal | undefined;
    vi.mocked(b.llm!.generateDraft).mockImplementation((req) => {
      signal = req.signal;
      return new Promise((resolve) => {
        finish = () => resolve({ draft: DRAFT, providerId: 'ollama' as const, usedFallback: false, latencyMs: 40 });
      });
    });
    render(<AppShell bridge={b} initialBundle={createSampleEvidenceBundle()} />);
    await userEvent.click(stepper().getByRole('button', { name: /Bulgu Kaydı/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'AI ile geliştir' }));
    await openFormat();
    await userEvent.click(tones().getByRole('button', { name: 'Teknik' }));
    expect(signal!.aborted).toBe(false);
    finish();
    expect(await screen.findByDisplayValue(AI_TITLE)).toBeInTheDocument();
  });

  it('Kısa tonla alınan taslak ve ton, panel yeniden açılınca geri gelir', async () => {
    const bundle = createSampleEvidenceBundle();
    const b = bridge();
    const saveFindingReview = vi.fn<NonNullable<HostBridge['saveFindingReview']>>(async () => undefined);
    const { unmount } = render(<AppShell bridge={{ ...b, saveFindingReview }} initialBundle={bundle} />);
    await userEvent.click(stepper().getByRole('button', { name: /Bulgu Kaydı/ }));
    await openFormat();
    await userEvent.click(tones().getByRole('button', { name: 'Kısa' }));
    await userEvent.click(await screen.findByRole('button', { name: 'AI ile geliştir' }));
    await screen.findByDisplayValue(AI_TITLE);
    const review = saveFindingReview.mock.lastCall![0];
    expect(review.tone).toBe('short');
    unmount();

    render(<AppShell bridge={{ ...bridge(), loadPendingBundle: async () => ({ bundle, review }) }} />);
    expect(await screen.findByDisplayValue(AI_TITLE)).toBeInTheDocument();
    if (!screen.queryByRole('group', { name: 'Yazım tonu' })) await openFormat();
    expect(tones().getByRole('button', { name: 'Kısa' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('Görselin vurgusuz ara hâli', () => {
  it('kayıtta durur; AI isteğine ve indirilen pakete girmez', async () => {
    const b = bridge();
    b.savePendingBundle = vi.fn(async () => undefined);
    const bundle = createSampleEvidenceBundle('data:image/png;base64,iVBORw0KGgo=');
    bundle.files = bundle.files.map((file) => file.kind === 'screenshot' ? {
      ...file, highlightLayer: { baseDataUrl: 'data:image/png;base64,VGFiYW4=', areas: [{ x: 1, y: 1, w: 9, h: 9 }] },
    } : file);
    render(<AppShell bridge={b} initialBundle={bundle} />);
    await userEvent.click(stepper().getByRole('button', { name: /Bulgu Kaydı/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'AI ile geliştir' }));
    await screen.findByDisplayValue(AI_TITLE);
    const request = JSON.stringify(vi.mocked(b.llm!.generateDraft).mock.calls[0]![0]);
    expect(request).toContain('iVBORw0KGgo=');
    expect(request).not.toContain('VGFiYW4=');
    expect(JSON.stringify(vi.mocked(b.savePendingBundle).mock.calls)).toContain('VGFiYW4=');
  });
});
