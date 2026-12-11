import { beforeAll } from 'vitest';

/** Geç yüklenen ekranlar testte hazır olsun; yükleniyor ve hata durumlarını `lazy-screen.test.tsx` sınar. */
beforeAll(async () => {
  if (typeof document === 'undefined') return;
  const { preloadScreens } = await import('../screens.js');
  await preloadScreens();
});
