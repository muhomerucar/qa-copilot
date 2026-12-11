import { useEffect, useRef, useState, type ComponentType } from 'react';

/**
 * İlk kullanımda yüklenen ekran: açılış JS'ini küçültür. `React.lazy` yerine, çünkü:
 * - Parça indirilemezse (ör. web'de yeni sürüm yayınlandı) lazy tüm uygulamayı düşürür ve açık kanıt kaybolur; burada
 *   ekran "Tekrar dene" gösterir, pencereler `onLoadError` ile kapanır.
 * - `preload` sonrası ilk açılışta bekleme metni görünmez.
 */
export function lazyScreen<P extends object>(label: string, load: () => Promise<ComponentType<P>>) {
  let Loaded: ComponentType<P> | undefined;
  let pending: Promise<void> | undefined;
  const ensure = () =>
    (pending ??= load().then(
      (component) => {
        Loaded = component;
      },
      (error: unknown) => {
        pending = undefined; // sonraki deneme yeniden yüklesin
        throw error;
      },
    ));

  function Screen({ onLoadError, ...props }: P & { onLoadError?: (() => void) | undefined }) {
    const [, setReady] = useState(false);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const errorHandler = useRef(onLoadError);
    errorHandler.current = onLoadError;
    const waiting = Loaded === undefined;

    useEffect(() => {
      if (!waiting) return;
      let mounted = true;
      ensure().then(
        () => mounted && setReady(true),
        () => {
          if (!mounted) return;
          if (errorHandler.current) errorHandler.current();
          else setFailed(true);
        },
      );
      return () => {
        mounted = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [attempt]);

    if (Loaded) return <Loaded {...(props as unknown as P)} />;
    if (!failed) return <p role="status">{`${label} yükleniyor…`}</p>;
    return (
      <div className="qc-inline-alert is-danger" role="alert">
        <span>{`${label} yüklenemedi. Bağlantını kontrol et.`}</span>
        <button
          type="button"
          className="qc-link-btn"
          onClick={() => {
            setFailed(false);
            setAttempt((n) => n + 1);
          }}
        >
          Tekrar dene
        </button>
      </div>
    );
  }
  Screen.preload = () => ensure().catch(() => undefined);
  return Screen;
}
