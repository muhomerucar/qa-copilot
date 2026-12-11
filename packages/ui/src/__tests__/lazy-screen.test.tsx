// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lazyScreen } from '../lazy-screen.js';

afterEach(cleanup);

const Hello = ({ name }: { name: string }) => <h1>Merhaba {name}</h1>;

describe('geç yüklenen ekran', () => {
  it('ilk açılışta durumunu söyler, sonra ekranı gösterir; ikinci açılışta beklemez', async () => {
    const load = vi.fn(async () => Hello);
    const Screen = lazyScreen('Deneme ekranı', load);
    const { unmount } = render(<Screen name="dünya" />);
    expect(screen.getByRole('status')).toHaveTextContent('Deneme ekranı yükleniyor…');
    expect(await screen.findByRole('heading', { name: 'Merhaba dünya' })).toBeInTheDocument();
    unmount();

    render(<Screen name="yeniden" />);
    expect(screen.getByRole('heading', { name: 'Merhaba yeniden' })).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('önceden yüklenmişse ilk açılışta da beklemez', async () => {
    const Screen = lazyScreen('Deneme ekranı', async () => Hello);
    await Screen.preload();
    render(<Screen name="hazır" />);
    expect(screen.getByRole('heading', { name: 'Merhaba hazır' })).toBeInTheDocument();
  });

  it('yüklenemezse uygulama çökmez: nedeni görünür, "Tekrar dene" yeniden yükler', async () => {
    const load = vi.fn(async () => Hello).mockRejectedValueOnce(new Error('ağ yok'));
    const Screen = lazyScreen('Deneme ekranı', load);
    render(<><p>açık paket</p><Screen name="dünya" /></>);
    expect(await screen.findByRole('alert')).toHaveTextContent('Deneme ekranı yüklenemedi');
    expect(screen.getByText('açık paket')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
    expect(await screen.findByRole('heading', { name: 'Merhaba dünya' })).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('pencere yüklenemezse çağıran haberdar edilir (pencere kapanır); sessiz ön yükleme hatası yutulur', async () => {
    const Screen = lazyScreen('Deneme ekranı', async (): Promise<typeof Hello> => { throw new Error('ağ yok'); });
    await expect(Screen.preload()).resolves.toBeUndefined();
    const onLoadError = vi.fn();
    render(<Screen name="dünya" onLoadError={onLoadError} />);
    await vi.waitFor(() => expect(onLoadError).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
