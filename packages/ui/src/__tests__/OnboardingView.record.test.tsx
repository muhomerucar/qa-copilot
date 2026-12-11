// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OnboardingView, type OnboardingViewProps } from '../components/OnboardingView.js';

afterEach(cleanup);

const idle = { recording: false, stepsCount: 0, errorsCount: 0, noiseFilteredCount: 0 };
const live = { ...idle, recording: true, startedAt: new Date().toISOString() };

function props(over: Partial<OnboardingViewProps> = {}): OnboardingViewProps {
  return {
    isExtension: true,
    liveSession: idle,
    liveScreenshots: [],
    capturingLive: false,
    onCaptureScreenshot: undefined,
    onFocusTab: undefined,
    onRemoveScreenshot: undefined,
    onCaptureBug: vi.fn(),
    onStopLive: vi.fn(),
    onStartLive: vi.fn(),
    networkDetails: false,
    onNetworkDetailsChange: vi.fn(),
    isDragOver: false,
    onDragOverChange: vi.fn(),
    onFilesDropped: vi.fn(),
    onOpenFilePicker: vi.fn(),
    pasteShortcut: '⌘V',
    onStartSample: vi.fn(),
    ...over,
  };
}

describe('Kaydı başlat düğmesi (eklenti ilk açılış)', () => {
  it('etiket kısa ve eylem odaklı; hangi sekmenin kaydedileceğini açıklama satırı söyler', () => {
    render(<OnboardingView {...props()} />);
    const btn = screen.getByRole('button', { name: 'Kaydı başlat' });
    expect(btn).toHaveClass('qc-btn-primary', 'qc-rec-btn');
    expect(btn).toHaveAccessibleDescription('Bu sekmedeki adımlar, ağ ve konsol hataları kayda alınır.');
    // Kayıt işareti CSS ile çizilir (halka + nokta): hover/davet hareketi ona bağlıdır, ekran okuyucudan gizlidir
    const mark = btn.querySelector('.qc-rec-mark');
    expect(mark).not.toBeNull();
    expect(mark).toHaveAttribute('aria-hidden', 'true');
  });

  it('düğmeyle başlayan kayıtta canlı nokta bir kez "yanar"; panel kayıt sürerken açılırsa yanmaz', async () => {
    const user = userEvent.setup();
    const p = props();
    const { rerender, unmount } = render(<OnboardingView {...p} />);
    await user.click(screen.getByRole('button', { name: 'Kaydı başlat' }));
    expect(p.onStartLive).toHaveBeenCalledTimes(1);
    rerender(<OnboardingView {...p} liveSession={live} />);
    expect(document.querySelector('.qc-live-dot')).toHaveClass('is-new');
    unmount();

    // Kayıt zaten açıkken panel yeniden açıldı: başlatma anı yaşanmadı, yanma anı da oynamaz
    render(<OnboardingView {...props({ liveSession: live })} />);
    expect(document.querySelector('.qc-live-dot')).not.toBeNull();
    expect(document.querySelector('.qc-live-dot')).not.toHaveClass('is-new');
  });

  it('web yüzeyinde kayıt düğmesi yoktur', () => {
    render(<OnboardingView {...props({ isExtension: false })} />);
    expect(screen.queryByRole('button', { name: 'Kaydı başlat' })).toBeNull();
  });
});

describe('Kayıt sürerken başka kanıt açılmaz', () => {
  it('örnek vaka ve dosya alanı gizlenir; kayıt durunca geri gelir', () => {
    const { rerender } = render(<OnboardingView {...props({ liveSession: live })} />);
    expect(screen.queryByRole('button', { name: 'Örnek vakayla dene' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Dosya seç' })).toBeNull();
    rerender(<OnboardingView {...props()} />);
    expect(screen.getByRole('button', { name: 'Örnek vakayla dene' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dosya seç' })).toBeInTheDocument();
  });
});

describe('Ağ ayrıntılarını kaydet (son seçim hatırlanır)', () => {
  const inspector = <div>canlı ağ</div>;

  it('kutu tercihten gelir; işaretlemek tercihi değiştirir, kayıt başlatmak seçimi sıfırlamaz', async () => {
    const user = userEvent.setup();
    const p = props({ networkInspector: inspector, networkDetails: true });
    render(<OnboardingView {...p} />);
    const box = screen.getByRole('checkbox', { name: 'Ağ ayrıntılarını kaydet' });
    expect(box).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Kaydı başlat' }));
    expect(p.onStartLive).toHaveBeenCalledWith(true);
    expect(p.onNetworkDetailsChange).not.toHaveBeenCalled();
    await user.click(box);
    expect(p.onNetworkDetailsChange).toHaveBeenCalledWith(false);
  });

  it('ilk açılışta (tercih yok) kapalı gelir: başlık ve gövde kaydı açık onay ister', () => {
    render(<OnboardingView {...props({ networkInspector: inspector })} />);
    expect(screen.getByRole('checkbox', { name: 'Ağ ayrıntılarını kaydet' })).not.toBeChecked();
  });
});
