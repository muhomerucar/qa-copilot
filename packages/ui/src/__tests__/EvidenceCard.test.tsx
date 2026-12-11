// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { EvidenceFile } from '@qa-copilot/core';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EvidenceCard } from '../components/EvidenceCard.js';

afterEach(cleanup);

const IMG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const shot = (over: Partial<EvidenceFile> = {}): EvidenceFile => ({
  id: 'f1',
  name: 'screenshot.png',
  mimeType: 'image/png',
  sizeBytes: 68,
  kind: 'screenshot',
  dataUrl: IMG,
  ...over,
});

describe('EvidenceCard', () => {
  it('gerçek ekran görüntüsünü erişilebilir alternatif metinle gösterir', () => {
    render(<EvidenceCard screenshot={shot()} facts={{ network: 1, console: 2, steps: 3 }} />);
    const img = screen.getByRole('img', { name: /ekran görüntüsü/i });
    expect(img).toHaveAttribute('src', IMG);
  });

  it('gizlenen alan sayısını yazar; yoksa "gizlenen alan yok" der', () => {
    const { rerender } = render(
      <EvidenceCard screenshot={shot({ blurredAreasCount: 3 })} facts={{ network: 0, console: 0, steps: 0 }} />,
    );
    expect(screen.getByText('3 alan gizlendi')).toBeInTheDocument();
    rerender(<EvidenceCard screenshot={shot()} facts={{ network: 0, console: 0, steps: 0 }} />);
    expect(screen.getByText('Görselde gizlenen alan yok')).toBeInTheDocument();
  });

  it('ekran görüntüsü yoksa boş durum gösterir, resim çizmez', () => {
    render(<EvidenceCard facts={{ network: 0, console: 0, steps: 2 }} />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('Ekran görüntüsü eklenmedi')).toBeInTheDocument();
  });

  it('sayaçları etiketleriyle verir; hata varsa vurgular', () => {
    render(<EvidenceCard screenshot={shot()} facts={{ network: 2, console: 0, steps: 5 }} />);
    const list = screen.getByRole('list', { name: 'Kanıt özeti' });
    const cells = within(list).getAllByRole('listitem');
    expect(cells.map((c) => c.textContent)).toEqual(['2ağ hatası', '0konsol hatası', '5adım']);
    expect(cells[0]).toHaveClass('has-error');
    expect(cells[1]).not.toHaveClass('has-error');
  });

  it('görseldeki iki araç, ilk düzenleme öncesi ve sonrasında aynı eylemle keşfedilir', async () => {
    const onHideAreas = vi.fn();
    const { rerender } = render(
      <EvidenceCard screenshot={shot()} facts={{ network: 0, console: 0, steps: 0 }} onHideAreas={onHideAreas} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Görseli düzenle' }));
    expect(onHideAreas).toHaveBeenCalledTimes(1);

    rerender(
      <EvidenceCard
        screenshot={shot({ blurredAreasCount: 2 })}
        facts={{ network: 0, console: 0, steps: 0 }}
        onHideAreas={onHideAreas}
      />,
    );
    const editBtn = screen.getByRole('button', { name: 'Görseli düzenle' });
    expect(editBtn).toHaveTextContent('Görseli düzenle');
    expect(editBtn).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(editBtn);
    expect(onHideAreas).toHaveBeenCalledTimes(2);
  });

  it('görsel yoksa ya da eylem verilmediyse düzenleme düğmesi görünmez', () => {
    const { rerender } = render(
      <EvidenceCard facts={{ network: 0, console: 0, steps: 0 }} onHideAreas={() => {}} />,
    );
    expect(screen.queryByRole('button', { name: 'Görseli düzenle' })).toBeNull();
    rerender(<EvidenceCard screenshot={shot()} facts={{ network: 0, console: 0, steps: 0 }} />);
    expect(screen.queryByRole('button', { name: 'Görseli düzenle' })).toBeNull();
  });

  it('çoklu ekran görüntüsünde galeri seçicisi gösterir, aktif kareyi değiştirir ve onHideAreas’a aktif görselin ID’sini iletir', async () => {
    const onHideAreas = vi.fn();
    const s1 = shot({ id: 'shot-a', name: 'bir.png', blurredAreasCount: 0 });
    const s2 = shot({ id: 'shot-b', name: 'iki.png', blurredAreasCount: 2, dataUrl: `${IMG}#2` });
    const s3 = shot({ id: 'shot-c', name: 'uc.png', blurredAreasCount: 0, dataUrl: `${IMG}#3` });

    const { rerender } = render(
      <EvidenceCard
        screenshots={[s1, s2, s3]}
        facts={{ network: 1, console: 0, steps: 2 }}
        onHideAreas={onHideAreas}
      />,
    );

    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    expect(screen.getByText('Görselde gizlenen alan yok')).toBeInTheDocument();
    const group = screen.getByRole('group', { name: 'Ekran görüntüsü seçimi' });
    const thumbs = within(group).getAllByRole('button');
    expect(thumbs).toHaveLength(3);
    expect(thumbs[0]).toHaveAttribute('aria-pressed', 'true');

    // 2. görsele geç -> gizlenen alan rozeti güncellenir ve onHideAreas 'shot-b' ile çağrılır
    await userEvent.click(thumbs[1]!);
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    expect(thumbs[1]).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('2 alan gizlendi')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Yakalanan ekran görüntüsü 2 / 3' })).toHaveAttribute('src', s2.dataUrl);

    await userEvent.click(screen.getByRole('button', { name: 'Görseli düzenle, görsel 2' }));
    expect(onHideAreas).toHaveBeenCalledWith('shot-b');

    // Liste küçülünce aktif indeks güvenle sınırlanır (çökmez)
    rerender(
      <EvidenceCard screenshots={[s1]} facts={{ network: 1, console: 0, steps: 2 }} onHideAreas={onHideAreas} />,
    );
    expect(screen.queryByRole('group', { name: 'Ekran görüntüsü seçimi' })).toBeNull();
    expect(screen.getByRole('img', { name: 'Yakalanan ekran görüntüsü' })).toHaveAttribute('src', s1.dataUrl);
  });
});
