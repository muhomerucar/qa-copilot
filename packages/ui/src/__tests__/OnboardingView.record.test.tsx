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
    expect(btn).toHaveAccessibleDescription('Bu sekmedeki adımlar, ağ istekleri ve hatalar maskelenerek kaydedilir.');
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

describe('Ağ kaydı ayar gerektirmez', () => {
  it('kayıttan önce işaretlenecek kutu yoktur; kayıt sürerken çağrı listesi panelde gelir', () => {
    const { rerender } = render(<OnboardingView {...props({ networkInspector: <div>canlı ağ</div> })} />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    rerender(<OnboardingView {...props({ networkInspector: <div>canlı ağ</div>, liveSession: live })} />);
    expect(screen.getByText('canlı ağ')).toBeInTheDocument();
  });
});
