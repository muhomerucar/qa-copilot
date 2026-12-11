// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GuideModal } from '../components/GuideModal.js';

afterEach(cleanup);

describe('GuideModal — klavye, odak yönetimi ve erişilebilirlik (WCAG 2.1 AA)', () => {
  it('diyalog olarak işaretlenir (role, aria-modal, aria-labelledby) ve açılışta odak Kapat düğmesine gider', () => {
    render(<GuideModal mode="web" onClose={() => {}} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'guide-modal-title');
    expect(screen.getByRole('heading', { name: 'Kullanım kılavuzu' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kapat' })).toHaveFocus();
  });

  it('Escape, Anladım düğmesi ve arka plan tıklaması onClose çağırır', async () => {
    const onClose = vi.fn();
    render(<GuideModal mode="web" onClose={onClose} />);

    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Anladım' }));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('odak hapsi: Tab son öğeden ilke, Shift+Tab ilk öğeden sona sarar; odak modal dışına çıkmaz', async () => {
    render(<GuideModal mode="web" onClose={() => {}} />);
    const dialog = screen.getByRole('dialog');
    const closeBtn = screen.getByRole('button', { name: 'Kapat' });
    const doneBtn = screen.getByRole('button', { name: 'Anladım' });

    doneBtn.focus();
    expect(doneBtn).toHaveFocus();
    await userEvent.tab();
    expect(closeBtn).toHaveFocus();

    await userEvent.tab({ shift: true });
    expect(doneBtn).toHaveFocus();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it('kapanınca odak modalı açan öğeye geri verilir', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const { unmount } = render(<GuideModal mode="web" onClose={() => {}} />);
    expect(opener).not.toHaveFocus();
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it('REGRESYON: üst bileşen yeniden render olup onClose kimliği değişse de odak Kapat düğmesine sıçramaz', async () => {
    function Host() {
      const [n, setN] = useState(0);
      return (
        <>
          <button onClick={() => setN((v) => v + 1)}>yeniden-render-{n}</button>
          <GuideModal mode="web" onClose={() => void n} />
        </>
      );
    }
    render(<Host />);
    const doneBtn = screen.getByRole('button', { name: 'Anladım' });
    doneBtn.focus();
    expect(doneBtn).toHaveFocus();

    screen.getByText(/yeniden-render-0/).click();
    expect(await screen.findByText(/yeniden-render-1/)).toBeInTheDocument();
    expect(doneBtn).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Kapat' })).not.toHaveFocus();
  });

  it('eklenti modunda canlı web kaydı ve kısayol bilgisi gösterilir; web modunda gizlenir', () => {
    const { unmount } = render(<GuideModal mode="extension" onClose={() => {}} />);
    for (const topic of ['Ağ istekleri:', 'Performans:', 'Alan kaynağı:', 'Keşif oturumu özeti:', 'Koşum kanıtı:', 'Kaydı sil']) {
      expect(screen.getByText(topic)).toBeInTheDocument();
    }
    expect(screen.getByText(/Canlı web kaydı:/)).toBeInTheDocument();
    expect(screen.getByText(/Sekmeye dön/)).toBeInTheDocument();
    unmount();

    render(<GuideModal mode="web" onClose={() => {}} />);
    expect(screen.queryByText(/Canlı web kaydı:/)).toBeNull();
    expect(screen.getByText(/Dosya ve pano:/)).toBeInTheDocument();
    expect(screen.getByText(/Ekran görüntüsü AI'ya varsayılan olarak gönderilmez/)).toBeInTheDocument();
  });
});
