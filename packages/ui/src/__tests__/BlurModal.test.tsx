// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BlurModal } from '../components/BlurModal.js';

const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const INVALID_IMG = 'data:image/png;base64,INVALID';

beforeEach(() => {
  vi.stubGlobal('Image', class {
    width = 300;
    height = 150;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;

    set src(value: string) {
      queueMicrotask(() => value === INVALID_IMG ? this.onerror?.() : this.onload?.());
    }
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function drawDrag(canvas: HTMLCanvasElement, x1: number, y1: number, x2: number, y2: number) {
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 300,
    height: 150,
    right: 300,
    bottom: 150,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  fireEvent.pointerDown(canvas, { pointerId: 1, clientX: x1, clientY: y1 });
  fireEvent.pointerMove(canvas, { pointerId: 1, clientX: x2, clientY: y2 });
  fireEvent.pointerUp(canvas, { pointerId: 1, clientX: x2, clientY: y2 });
}

describe('BlurModal — klavye ve odak yönetimi (WCAG 2.1.1, 2.4.3)', () => {
  it('diyalog olarak işaretlenir (role, aria-modal) ve açılışta odak Kapat düğmesine gider', () => {
    render(<BlurModal imageDataUrl={IMG} onClose={() => {}} onSave={() => {}} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: 'Kapat' })).toHaveFocus();
  });

  it('Escape onClose çağırır', async () => {
    const onClose = vi.fn();
    render(<BlurModal imageDataUrl={IMG} onClose={onClose} onSave={() => {}} />);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('odak hapsi: Tab son öğeden ilke, Shift+Tab ilk öğeden sona sarar; odak modal dışına çıkmaz', async () => {
    render(<BlurModal imageDataUrl={IMG} onClose={() => {}} onSave={() => {}} />);
    const dialog = screen.getByRole('dialog');
    const close = screen.getByRole('button', { name: 'Kapat' });
    const keyboardHelp = screen.getByText('Klavye ile alan seçme');

    keyboardHelp.focus();
    await userEvent.tab();
    expect(close).toHaveFocus();

    await userEvent.tab({ shift: true });
    expect(keyboardHelp).toHaveFocus();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it('kapanınca odak, modalı açan öğeye geri verilir', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const { unmount } = render(<BlurModal imageDataUrl={IMG} onClose={() => {}} onSave={() => {}} />);
    expect(opener).not.toHaveFocus();
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it('REGRESYON: üst bileşen yeniden render olup onClose kimliği değişse de odak Kapat düğmesine geri sıçramaz', async () => {
    function Host() {
      const [n, setN] = useState(0);
      return (
        <>
          <button onClick={() => setN((v) => v + 1)}>yeniden-render-{n}</button>
          {/* satır içi onClose: her render'da yeni fonksiyon kimliği (hatanın asıl nedeni) */}
          <BlurModal imageDataUrl={IMG} onClose={() => void n} onSave={() => {}} />
        </>
      );
    }
    render(<Host />);
    const dialog = screen.getByRole('dialog');
    const save = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled])')).find((b) => b.getAttribute('aria-label') !== 'Kapat')!;
    expect(save).toBeDefined();
    save.focus();
    expect(save).toHaveFocus();

    // Üst bileşeni yeniden render ettir (focus-trap dışındaki düğmeyi programatik tıkla; odağı çalmamalı)
    screen.getByText(/yeniden-render-0/).click();
    expect(await screen.findByText(/yeniden-render-1/)).toBeInTheDocument();
    expect(save).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Kapat' })).not.toHaveFocus();
  });
});

describe('BlurModal — Gizle + Vurgula araçları ve Ctrl/⌘+Z geri alma (Dalga 8.2)', () => {
  it('araçların etkisini ve seçili araca göre çizim adımını gösterir', async () => {
    render(<BlurModal imageDataUrl={IMG} onClose={() => {}} onSave={() => {}} />);
    const conceal = screen.getByRole('button', { name: 'Gizle' });
    const highlight = screen.getByRole('button', { name: 'Vurgula' });
    expect(conceal).toHaveAccessibleDescription('Hassas bilgiyi kapatır.');
    expect(highlight).toHaveAccessibleDescription('Hata bölgesini çerçeveler.');
    expect(screen.getByText('Gizlemek istediğin alanı sürükleyerek seç.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();

    await userEvent.click(highlight);
    expect(highlight).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Hata bölgesinde sürükleyerek bir çerçeve çiz.')).toBeVisible();
    expect(screen.queryByText('Gizlemek istediğin alanı sürükleyerek seç.')).toBeNull();
  });

  it('varsayılan araç Gizle olur ve Vurgula seçilebilir', async () => {
    render(<BlurModal imageDataUrl={IMG} onClose={() => {}} onSave={() => {}} />);
    const blurTool = screen.getByRole('button', { name: 'Gizle' });
    const highlightTool = screen.getByRole('button', { name: 'Vurgula' });
    expect(blurTool).toHaveAttribute('aria-pressed', 'true');
    expect(highlightTool).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(highlightTool);
    expect(highlightTool).toHaveAttribute('aria-pressed', 'true');
    expect(blurTool).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('group', { name: 'Görsel alan seçimi' })).toHaveAccessibleDescription(/Enter/);
  });

  it('yüklenemeyen görseli açıklayıp kaydetme eylemini kapalı tutar', async () => {
    const onSave = vi.fn();
    render(<BlurModal imageDataUrl={INVALID_IMG} onClose={() => {}} onSave={onSave} />);
    expect(await screen.findByText('Görsel açılamadı. Görseli yeniden ekle.')).toBeVisible();
    expect(screen.queryByRole('img', { name: 'Ekran görüntüsü önizlemesi' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('yalnızca Vurgula çizilip kaydedilince blurredAreasCount 0 döner, summary highlightedAreasCount 1 olur', async () => {
    const onSave = vi.fn();
    render(<BlurModal imageDataUrl={IMG} onClose={() => {}} onSave={onSave} />);
    await userEvent.click(screen.getByRole('button', { name: 'Vurgula' }));

    const canvas = await screen.findByRole('img', { name: 'Ekran görüntüsü önizlemesi' }) as HTMLCanvasElement;
    vi.spyOn(canvas, 'toDataURL').mockReturnValue('data:image/png;base64,HIGHLIGHTED');
    drawDrag(canvas, 20, 20, 120, 90);
    expect(screen.getByText('1 alan vurgulanacak')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect(onSave).toHaveBeenCalledWith('data:image/png;base64,HIGHLIGHTED', 0, {
      blurredAreasCount: 0,
      highlightedAreasCount: 1,
      highlightLayer: { baseDataUrl: 'data:image/png;base64,HIGHLIGHTED', areas: [{ x: 20, y: 20, w: 100, h: 70 }] },
    });
  });

  it('Ctrl+Z ve Meta+Z son çizimi geri alır; hem Gizle hem Vurgula sayacı doğru güncellenir', async () => {
    const onSave = vi.fn();
    render(<BlurModal imageDataUrl={IMG} onClose={() => {}} onSave={onSave} />);
    const canvas = await screen.findByRole('img', { name: 'Ekran görüntüsü önizlemesi' }) as HTMLCanvasElement;
    vi.spyOn(canvas, 'toDataURL').mockReturnValue('data:image/png;base64,MIXED');

    // 1 blur + 1 highlight çiz
    drawDrag(canvas, 10, 10, 80, 60);
    await userEvent.click(screen.getByRole('button', { name: 'Vurgula' }));
    drawDrag(canvas, 100, 20, 190, 90);
    expect(screen.getByText('1 alan gizlenecek, 1 alan vurgulanacak')).toBeInTheDocument();

    // Ctrl+Z -> highlight geri alınır
    fireEvent.keyDown(document, { key: 'z', ctrlKey: true });
    expect(screen.getByText('1 alan gizlenecek')).toBeInTheDocument();

    // Tekrar highlight ekle ve Meta+Z ile geri al
    drawDrag(canvas, 100, 20, 190, 90);
    expect(screen.getByText('1 alan gizlenecek, 1 alan vurgulanacak')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'z', metaKey: true });
    expect(screen.getByText('1 alan gizlenecek')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect(onSave).toHaveBeenCalledWith('data:image/png;base64,MIXED', 1, {
      blurredAreasCount: 1,
      highlightedAreasCount: 0,
    });
  });
});

describe('BlurModal — gizleme güvencesi', () => {
  function stubContext(canvas: HTMLCanvasElement) {
    const fills: { color: string; area: number[] }[] = [];
    const ctx = {
      fillStyle: '', strokeStyle: '', lineWidth: 0, globalAlpha: 1,
      drawImage: vi.fn(), strokeRect: vi.fn(), save: vi.fn(), restore: vi.fn(),
      fillRect(...area: number[]) { fills.push({ color: this.fillStyle, area }); },
    };
    vi.spyOn(canvas, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D as never);
    return fills;
  }

  it('görselin kenarında kırpılınca kalmayan alan gizlendi sayılmaz; nedeni görünür', async () => {
    render(<BlurModal imageDataUrl={IMG} onClose={() => {}} onSave={() => {}} />);
    const canvas = await screen.findByRole('img', { name: 'Ekran görüntüsü önizlemesi' }) as HTMLCanvasElement;
    drawDrag(canvas, 298, 20, 360, 90);
    expect(screen.queryByText(/alan gizlenecek/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    expect(screen.getByText('Seçim çok küçük. Daha geniş bir alan sürükle.', { selector: 'p' })).toBeVisible();
  });

  it('kenardan taşan seçim görselin içinde kalan kısmıyla gizlenir', async () => {
    render(<BlurModal imageDataUrl={IMG} onClose={() => {}} onSave={() => {}} />);
    const canvas = await screen.findByRole('img', { name: 'Ekran görüntüsü önizlemesi' }) as HTMLCanvasElement;
    const fills = stubContext(canvas);
    drawDrag(canvas, 250, 100, 360, 200);
    expect(screen.getByText('1 alan gizlenecek')).toBeInTheDocument();
    expect(fills.at(-1)!.area).toEqual([250, 100, 50, 50]);
  });

  it('gizlenen alan tek renkle kapatılır; özgün piksellerden örnek taşınmaz', async () => {
    render(<BlurModal imageDataUrl={IMG} onClose={() => {}} onSave={() => {}} />);
    const canvas = await screen.findByRole('img', { name: 'Ekran görüntüsü önizlemesi' }) as HTMLCanvasElement;
    const fills = stubContext(canvas);
    drawDrag(canvas, 20, 20, 120, 90);
    // Tema değişkeni okunamasa da alan boyanır (boş renkle sessizce açık kalmaz)
    expect(fills.at(-1)).toEqual({ color: expect.stringMatching(/\S/), area: [20, 20, 100, 70] });
  });
});

/** Tuvale yazılanları kaydeder; `toDataURL` o ana kadarki dolguları ve çerçeveleri döndürür. */
function recordCanvas(canvas: HTMLCanvasElement) {
  let drawn: string[] = [];
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 0, globalAlpha: 1, save: vi.fn(), restore: vi.fn(),
    drawImage() { drawn = []; },
    fillRect(...area: number[]) { drawn.push(`dolgu:${area.join()}`); },
    strokeRect(...area: number[]) { drawn.push(`çerçeve:${area.join()}`); },
  };
  vi.spyOn(canvas, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D as never);
  vi.spyOn(canvas, 'toDataURL').mockImplementation(() => `data:image/png;base64,${drawn.join(';')}`);
}

describe('BlurModal — sonradan silinebilen vurgu', () => {
  beforeEach(() => document.documentElement.style.setProperty('--status-danger', 'red'));
  afterEach(() => document.documentElement.style.removeProperty('--status-danger'));

  it('vurgusuz taban da gizlenmiştir: gizlenen alan iki görselde de kapalı kalır', async () => {
    const onSave = vi.fn();
    render(<BlurModal imageDataUrl={IMG} onClose={() => {}} onSave={onSave} />);
    const canvas = await screen.findByRole('img', { name: 'Ekran görüntüsü önizlemesi' }) as HTMLCanvasElement;
    recordCanvas(canvas);
    drawDrag(canvas, 10, 10, 80, 60);
    await userEvent.click(screen.getByRole('button', { name: 'Vurgula' }));
    drawDrag(canvas, 100, 20, 190, 90);
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    const [dataUrl, , summary] = onSave.mock.calls[0]!;
    expect(dataUrl).toContain('dolgu:10,10,70,50');
    expect(dataUrl).toContain('çerçeve:100,20,90,70');
    expect(summary.highlightLayer.baseDataUrl).toBe('data:image/png;base64,dolgu:10,10,70,50');
    expect(summary.highlightLayer.areas).toEqual([{ x: 100, y: 20, w: 90, h: 70 }]);
  });

  it('kayıtlı vurgu silinip kaydedilir; görselde çerçeve ve katman kalmaz', async () => {
    const onSave = vi.fn();
    render(<BlurModal imageDataUrl={IMG} highlights={[{ x: 100, y: 20, w: 90, h: 70 }]} onClose={() => {}} onSave={onSave} />);
    const canvas = await screen.findByRole('img', { name: 'Ekran görüntüsü önizlemesi' }) as HTMLCanvasElement;
    recordCanvas(canvas);
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Vurgu 1, sil' }));
    expect(screen.getByText('1 vurgu silinecek')).toBeVisible();
    expect(screen.getByRole('group', { name: 'Görsel alan seçimi' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect(onSave.mock.calls[0]![0]).not.toContain('çerçeve');
    expect(onSave.mock.calls[0]![2]).not.toHaveProperty('highlightLayer');
  });

  it('silinen vurgu geri alınır', async () => {
    render(<BlurModal imageDataUrl={IMG} highlights={[{ x: 100, y: 20, w: 90, h: 70 }]} onClose={() => {}} onSave={() => {}} />);
    await screen.findByRole('img', { name: 'Ekran görüntüsü önizlemesi' });
    await userEvent.click(screen.getByRole('button', { name: 'Vurgu 1, sil' }));
    await userEvent.click(screen.getByRole('button', { name: 'Geri al' }));
    expect(screen.getByRole('button', { name: 'Vurgu 1, sil' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  });
});

describe('BlurModal — görsel boyutu', () => {
  it.each([
    [1920, 1080, 1920, 1080],
    [5120, 2880, 2560, 1440],
    [1000, 8000, 320, 2560],
  ])('%i×%i görsel %i×%i kaydedilir', async (w, h, expectedW, expectedH) => {
    vi.stubGlobal('Image', class { width = w; height = h; onload: (() => void) | null = null; set src(_: string) { queueMicrotask(() => this.onload?.()); } });
    render(<BlurModal imageDataUrl={IMG} onClose={() => {}} onSave={() => {}} />);
    const canvas = await screen.findByRole('img', { name: 'Ekran görüntüsü önizlemesi' }) as HTMLCanvasElement;
    vi.spyOn(canvas, 'getContext').mockReturnValue({ drawImage: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn() } as never);
    drawDrag(canvas, 10, 10, 11, 11);
    expect([canvas.width, canvas.height]).toEqual([expectedW, expectedH]);
  });
});

describe('BlurModal — onaylı kapatma', () => {
  it.each(['Escape', 'Kapat', 'boş alan'])('değişiklik varken %s önce sorar; vazgeçince çizim durur', async (way) => {
    const onClose = vi.fn();
    render(<BlurModal imageDataUrl={IMG} onClose={onClose} onSave={() => {}} />);
    const canvas = await screen.findByRole('img', { name: 'Ekran görüntüsü önizlemesi' }) as HTMLCanvasElement;
    drawDrag(canvas, 10, 10, 80, 60);
    const ask = async () => {
      if (way === 'Escape') fireEvent.keyDown(document, { key: 'Escape' });
      else if (way === 'Kapat') await userEvent.click(screen.getByRole('button', { name: 'Kapat' }));
      else fireEvent.click(screen.getByRole('dialog'));
    };
    await ask();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'z', ctrlKey: true });
    expect(screen.getByText('1 alan gizlenecek')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('1 alan gizlenecek')).toBeVisible();

    await ask();
    await userEvent.click(screen.getByRole('button', { name: 'Kaydetmeden kapat' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('negatif: değişiklik yoksa sormadan kapanır', () => {
    const onClose = vi.fn();
    render(<BlurModal imageDataUrl={IMG} onClose={onClose} onSave={() => {}} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('BlurModal — yakınlaştırma', () => {
  it('görünen genişliği büyütür, kaydedilen boyutu değiştirmez; uçlarda düğme kapanır', async () => {
    render(<BlurModal imageDataUrl={IMG} onClose={() => {}} onSave={() => {}} />);
    const canvas = await screen.findByRole('img', { name: 'Ekran görüntüsü önizlemesi' }) as HTMLCanvasElement;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ width: 300, height: 150 } as DOMRect);
    const zoomIn = screen.getByRole('button', { name: 'Yakınlaştır' });
    expect(screen.getByRole('button', { name: 'Uzaklaştır' })).toBeDisabled();
    await userEvent.click(zoomIn);
    expect(canvas).toHaveStyle({ width: '450px' });
    expect(screen.getByText('1,5×')).toBeVisible();
    for (let i = 0; i < 3; i++) await userEvent.click(zoomIn);
    expect(canvas).toHaveStyle({ width: '1200px' });
    expect(zoomIn).toBeDisabled();
    expect([canvas.width, canvas.height]).toEqual([300, 150]);
  });
});
