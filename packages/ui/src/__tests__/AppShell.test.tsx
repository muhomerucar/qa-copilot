// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../AppShell.js';
import {
  DEFAULT_UI_PREFERENCES,
  type HostBridge,
  type LiveSessionSnapshot,
  type LlmGenerateDraftRequest,
  type LlmGenerateDraftResponse,
  type UiPreferences,
} from '../host-bridge.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

/** Adım 3'te biçim sekmeleri ve ton katlanır satırın arkasındadır; kapalıysa açar. */
async function openFormatPanel() {
  const toggle = screen.queryByRole('button', { name: /^Biçim ve yazım tonu/, expanded: false });
  if (toggle) await userEvent.click(toggle);
}

afterEach(cleanup);

function makeWebBridge(opts: { prefs?: Partial<UiPreferences>; copyResult?: boolean } = {}) {
  let savedPrefs: UiPreferences = { ...DEFAULT_UI_PREFERENCES, ...opts.prefs };
  const copyText = vi.fn().mockResolvedValue(opts.copyResult ?? true);
  const downloadBinary = vi.fn();
  const savePreferences = vi.fn((next: UiPreferences) => {
    savedPrefs = next;
  });

  const bridge: HostBridge = {
    mode: 'web',
    copyText,
    downloadBinary,
    loadPreferences: () => savedPrefs,
    savePreferences,
  };
  return { bridge, copyText, downloadBinary, savePreferences };
}

describe('AppShell — 3 adımlı uçtan uca akış ve güvenlik sözleşmesi', () => {
  it('ilk açılışta başlık, kanıt alanı ve örnek vaka düğmesini gösterir', () => {
    const { bridge } = makeWebBridge();
    render(<AppShell bridge={bridge} />);
    expect(screen.getByRole('heading', { name: 'Yeni bulgu kaydı oluştur' })).toBeInTheDocument();
    const filePicker = screen.getByRole('button', { name: 'Dosya seç' });
    expect(filePicker.tagName).toBe('BUTTON');
    expect(filePicker).toHaveAccessibleDescription(/ekran görüntüsü, HAR, cURL veya mobil log/i);
    expect(screen.getByText('Yakala → Kontrol Et → Bulgu Kaydı')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Örnek vakayla dene' })).toBeInTheDocument();
  });

  it('Adım 1: tam satır tıklaması checkbox’ı tersler; içindeki İncele düğmesi seçimi bozmaz', async () => {
    const { bridge } = makeWebBridge();
    render(<AppShell bridge={bridge} />);
    await userEvent.click(screen.getByRole('button', { name: 'Örnek vakayla dene' }));

    const errorsChk = screen.getByRole('checkbox', { name: /Ağ & konsol hataları/ });
    expect(errorsChk).toBeChecked();

    // Satırdaki "İncele" düğmesine basınca detay açılır ama checkbox işareti değişmez
    await userEvent.click(screen.getByRole('button', { name: 'Ağ ve konsol hatalarını incele' }));
    expect(errorsChk).toBeChecked();
    expect(screen.getByRole('button', { name: 'Ağ ve konsol hatalarını gizle' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );

    // Satırın açıklama metnine tıklayınca tam satır checkbox hedefi çalışır
    await userEvent.click(screen.getByText(/hata yakalandı/));
    expect(errorsChk).not.toBeChecked();
    await userEvent.click(screen.getByText(/hata yakalandı/));
    expect(errorsChk).toBeChecked();
  });

  it('Adım 2 → Adım 3: yerel PII maskeleme ham veriyi gizler, varsayılan araç-agnostik akış Jira’yı gizli tutar ve .zip/kopyalama çalışır', async () => {
    const { bridge, copyText, downloadBinary } = makeWebBridge();
    render(<AppShell bridge={bridge} />);
    await userEvent.click(screen.getByRole('button', { name: 'Örnek vakayla dene' }));

    // Adım 2: Kontrol Et (alt çubuktaki tek birincil CTA)
    await userEvent.click(within(screen.getByRole('contentinfo')).getByRole('button', { name: /Kontrol Et/ }));
    expect(screen.getByRole('heading', { name: 'Temizlenen hassas verileri kontrol et' })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('10000000146');
    expect(document.body.textContent).not.toContain('ahmet.ornek@test.internal');
    expect(document.body.textContent).toContain('[REDACTED:EMAIL_1]');

    // ? ipucu açılıp Escape ile kapanır
    const tipBtn = screen.getByRole('button', { name: 'Yerel gizlilik kontrolü hakkında' });
    await userEvent.click(tipBtn);
    expect(screen.getByRole('tooltip')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();

    // Adım 3: Bulgu Kaydı (Jira varsayılan kapalı)
    await userEvent.click(screen.getByRole('button', { name: /Bulgu kaydını hazırla/ }));
    expect(screen.getByRole('heading', { name: 'Bulgu kaydı' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Jira'ya aktar/ })).toBeNull();

    // Markdown kopyalama biçimi + kopyalama + .zip indirme
    await openFormatPanel();
    await userEvent.click(screen.getByRole('button', { name: 'Markdown' }));
    await userEvent.click(screen.getByRole('button', { name: /Raporu kopyala/ }));
    expect(copyText).toHaveBeenCalledTimes(1);
    expect(copyText.mock.calls[0]![0]).not.toContain('10000000146');

    await userEvent.click(screen.getByRole('button', { name: /\.zip indir/ }));
    expect(downloadBinary).toHaveBeenCalledWith(
      expect.stringMatching(/^qa-evidence-.*\.zip$/),
      expect.any(Uint8Array),
      'application/zip',
    );
  });

  it('.zip indirince düğme yerinde onaylar ("İndirildi", tik) ve 2 sn sonra eski hâline döner', async () => {
    const { bridge, downloadBinary } = makeWebBridge();
    render(<AppShell bridge={bridge} />);
    await userEvent.click(screen.getByRole('button', { name: 'Örnek vakayla dene' }));
    await userEvent.click(screen.getByRole('button', { name: /Bulgu Kaydı/ }));

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      act(() => {
        screen.getByRole('button', { name: /\.zip indir/ }).click();
      });
      expect(downloadBinary).toHaveBeenCalledTimes(1);
      const done = screen.getByRole('button', { name: 'İndirildi' });
      expect(done.querySelector('.qc-pop')).not.toBeNull(); // tik bir kez yerine oturur
      expect(screen.queryByRole('button', { name: /\.zip indir/ })).toBeNull();
      // Kopyalama düğmesi etkilenmez: iki onay birbirine karışmaz
      expect(screen.getByRole('button', { name: /Raporu kopyala/ })).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(screen.getByRole('button', { name: /\.zip indir/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'İndirildi' })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('copyText başarısızsa "Kopyalandı" demez ve satır içi uyarı gösterir', async () => {
    const { bridge } = makeWebBridge({ copyResult: false });
    render(<AppShell bridge={bridge} />);
    await userEvent.click(screen.getByRole('button', { name: 'Örnek vakayla dene' }));
    await userEvent.click(screen.getByRole('button', { name: /Bulgu Kaydı/ }));

    await userEvent.click(screen.getByRole('button', { name: /Raporu kopyala/ }));
    expect(screen.getByRole('alert')).toHaveTextContent('Panoya kopyalanamadı');
    expect(screen.queryByRole('button', { name: 'Kopyalandı' })).toBeNull();
  });

  it('Ayarlar’da Jira adresi girilince Adım 3’te Jira’ya Aktar geçişi belirir (ayrı anahtar yok)', async () => {
    const { bridge } = makeWebBridge();
    render(<AppShell bridge={bridge} />);
    await userEvent.click(screen.getByRole('button', { name: 'Örnek vakayla dene' }));
    await userEvent.click(screen.getByRole('button', { name: /Bulgu Kaydı/ }));

    expect(screen.queryByRole('button', { name: /Jira'ya aktar/ })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Ayarlar' }));
    await userEvent.click(screen.getByRole('button', { name: "Jira'yı bağla" }));
    await userEvent.type(screen.getByLabelText('Jira adresi'), 'https://jira.example.test');
    await userEvent.click(screen.getByRole('button', { name: /Teste dön/ }));

    expect(screen.getByRole('button', { name: /Jira'ya aktar/ })).toBeInTheDocument();

    // Stepper tamamlanan adımlarda ekran okuyucu metni taşır
    const nav = screen.getByRole('navigation', { name: 'Bulgu kaydı adımları' });
    expect(within(nav).getByRole('button', { name: /Yakala.*tamamlandı/ })).toBeInTheDocument();
  });
});

describe('AppShell — eklenti: canlı kayıt, sekme bağlamı ve yakalama sonrası uyarı', () => {
  const IMG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const live = (over: Partial<LiveSessionSnapshot> = {}): LiveSessionSnapshot => ({
    recording: true,
    tabTitle: 'Mağaza',
    tabUrl: 'https://shop.test/odeme',
    stepsCount: 2,
    errorsCount: 1,
    noiseFilteredCount: 0,
    startedAt: '2026-12-04T10:00:00.000Z',
    ...over,
  });

  function makeExtensionBridge(
    initial: LiveSessionSnapshot,
    afterCapture?: LiveSessionSnapshot,
    customBundle?: import('@qa-copilot/core').EvidenceBundle,
  ) {
    let captured = false;
    let shotSeq = 0;
    let sessionShots: import('@qa-copilot/core').EvidenceFile[] = [];
    let bugListener: ((b: import('@qa-copilot/core').EvidenceBundle) => void) | null = null;
    let shotListener:
      | ((ev: { file: import('@qa-copilot/core').EvidenceFile; target: 'session' | 'bundle' }) => void)
      | null = null;
    const base = makeWebBridge().bridge;
    const focusRecordedTab = vi.fn().mockResolvedValue(undefined);
    const savePendingBundle = vi.fn(async () => undefined);
    const captureScreenshot = vi.fn(async (opts?: { addToSession?: boolean }) => {
      shotSeq += 1;
      const file: import('@qa-copilot/core').EvidenceFile = {
        id: `live-shot-${shotSeq}`,
        name: `ekran-${shotSeq}.png`,
        mimeType: 'image/png',
        sizeBytes: 68,
        kind: 'screenshot',
        dataUrl: `${IMG}#${shotSeq}`,
        blurredAreasCount: 0,
      };
      if (opts?.addToSession !== false) sessionShots = [...sessionShots, file];
      return { file };
    });
    const removeSessionScreenshot = vi.fn(async (id: string) => {
      sessionShots = sessionShots.filter((s) => s.id !== id);
      return sessionShots;
    });
    const bridge: HostBridge = {
      ...base,
      mode: 'extension',
      getSessionState: vi.fn(async () => ({
        ...(captured && afterCapture ? afterCapture : initial),
        screenshotsCount: sessionShots.length,
      })),
      startSession: vi.fn(async () => initial),
      stopSession: vi.fn(async () => ({ ...initial, recording: false })),
      captureScreenshot,
      loadSessionScreenshots: vi.fn(async () => sessionShots),
      removeSessionScreenshot,
      captureBugNow: vi.fn(async () => {
        captured = true;
        if (customBundle) return customBundle;
        const sample = createSampleEvidenceBundle(IMG);
        return sessionShots.length > 0
          ? { ...sample, files: [...sessionShots, ...sample.files.filter((f) => f.kind !== 'screenshot')] }
          : sample;
      }),
      loadPendingBundle: vi.fn(async () => null),
      savePendingBundle,
      clearPendingBundle: vi.fn(async () => {
        sessionShots = [];
      }),
      subscribeSessionUpdates: () => () => {},
      subscribeBugCaptured: (fn) => {
        bugListener = fn;
        return () => {
          bugListener = null;
        };
      },
      subscribeScreenshotCaptured: (fn) => {
        shotListener = fn;
        return () => {
          shotListener = null;
        };
      },
      focusRecordedTab,
    };
    return {
      bridge,
      focusRecordedTab,
      captureScreenshot,
      removeSessionScreenshot,
      savePendingBundle,
      emitBugCaptured: (b: import('@qa-copilot/core').EvidenceBundle) => {
        captured = true;
        bugListener?.(b);
      },
      emitScreenshotCaptured: (
        file: import('@qa-copilot/core').EvidenceFile,
        target: 'session' | 'bundle',
      ) => {
        shotListener?.({ file, target });
      },
    };
  }

  it('kayıtlı sekme arka plandayken "Sekmeye dön" köprüyü çağırır', async () => {
    const { bridge, focusRecordedTab } = makeExtensionBridge(live({ tabContext: 'background' }));
    render(<AppShell bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Sekmeye dön' }));
    expect(focusRecordedTab).toHaveBeenCalledTimes(1);
  });

  it('kayıt sürerken yapıştırma paket açmaz; canlı kayıt ekranda kalır ve nedeni söylenir', async () => {
    const { bridge } = makeExtensionBridge(live());
    const ev = new Event('paste', { bubbles: true });
    Object.defineProperty(ev, 'clipboardData', { value: { files: [], getData: () => "curl 'https://api.shop.test/v1/x' -X POST" } });
    // Kayıt ekranı görünür görünmez yapıştırılır: engel, ekranla aynı anda devrede olmalı
    const pasted = new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (!screen.queryByRole('button', { name: 'Kaydı durdur' })) return;
        observer.disconnect();
        window.dispatchEvent(ev);
        resolve();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    render(<AppShell bridge={bridge} />);
    await pasted;
    expect(await screen.findByText('Kayıt sürüyor; dosyayı bulguyu incelerken ekle')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kaydı durdur' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Bulgu kaydı adımları' })).toBeNull();
  });

  it('P1: Kaydı durdur dendiğinde toplanmış kanıt varsa doğrudan Adım 1 incelemesine taşır', async () => {
    const { bridge } = makeExtensionBridge(live({ stepsCount: 2, errorsCount: 1 }));
    render(<AppShell bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Kaydı durdur' }));
    expect(bridge.stopSession).toHaveBeenCalledTimes(1);
    expect(bridge.captureBugNow).toHaveBeenCalledTimes(1);
    // Durdurmak habersiz yeni ekran görüntüsü almaz (O3)
    expect(bridge.captureBugNow).toHaveBeenCalledWith({ skipNewScreenshot: true });
    expect(await screen.findByRole('navigation', { name: 'Bulgu kaydı adımları' })).toBeInTheDocument();
  });

  it('Y2: Kaydı durdur çift tıklanınca kayıt bir kez durdurulur ve tek paket açılır (toplananlar ezilmez)', async () => {
    const { bridge } = makeExtensionBridge(live({ stepsCount: 2, errorsCount: 1 }));
    render(<AppShell bridge={bridge} />);
    const stop = await screen.findByRole('button', { name: 'Kaydı durdur' });
    await userEvent.dblClick(stop);
    expect(await screen.findByRole('navigation', { name: 'Bulgu kaydı adımları' })).toBeInTheDocument();
    expect(bridge.stopSession).toHaveBeenCalledTimes(1);
    expect(bridge.captureBugNow).toHaveBeenCalledTimes(1);
  });

  it('Kaydı sil: onaydan sonra kayıt incelemeye alınmadan silinir; Vazgeç kaydı korur', async () => {
    const { bridge } = makeExtensionBridge(live({ stepsCount: 2, errorsCount: 1 }));
    bridge.discardSession = vi.fn(async () => ({ recording: false, stepsCount: 0, errorsCount: 0, noiseFilteredCount: 0, screenshotsCount: 0 }));
    render(<AppShell bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Kaydı sil' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Kayıt silinsin mi?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    expect(bridge.discardSession).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Kaydı durdur' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Kaydı sil' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Kaydı sil' }));
    expect(await screen.findByRole('button', { name: 'Kaydı başlat' })).toBeInTheDocument();
    expect(bridge.captureBugNow).not.toHaveBeenCalled();
    expect(screen.getByText('Kayıt silindi')).toBeInTheDocument();
  });

  it('Kaydı sil başarısızsa kayıt ekranda kalır ve nedeni söylenir', async () => {
    const { bridge } = makeExtensionBridge(live({ stepsCount: 2 }));
    bridge.discardSession = vi.fn(async () => { throw new Error('yanıt yok'); });
    render(<AppShell bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Kaydı sil' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Kaydı sil' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Kayıt silinemedi; tekrar dene.');
    expect(screen.getByRole('button', { name: 'Kaydı durdur' })).toBeInTheDocument();
  });

  it('P1: Kaydı durdur dendiğinde hiç kanıt toplanmadıysa başlangıç ekranına döner ve paket açmaz', async () => {
    const { bridge } = makeExtensionBridge(live({ stepsCount: 0, errorsCount: 0, screenshotsCount: 0 }));
    render(<AppShell bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Kaydı durdur' }));
    expect(bridge.stopSession).toHaveBeenCalledTimes(1);
    expect(bridge.captureBugNow).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Kaydı başlat' })).toBeInTheDocument();
  });

  it('P1/P3: paket zaten açıkken üst çubuktaki "Canlı kaydı durdur" açık paketi ezmez, yalnızca kaydı kapatır', async () => {
    const { bridge } = makeExtensionBridge(live({ stepsCount: 2, errorsCount: 1 }));
    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle(IMG)} />);
    const stopBtn = await screen.findByRole('button', { name: 'Canlı kaydı durdur' });
    await userEvent.click(stopBtn);
    expect(bridge.stopSession).toHaveBeenCalledTimes(1);
    expect(bridge.captureBugNow).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Canlı kaydı durdur' })).toBeNull();
  });

  it('P3: Bulguyu incele sonrası üst çubukta canlı kayıt göstergesi kapanır; Adım 1 "+ Görüntü çek" hâlâ çalışır', async () => {
    const { bridge, captureScreenshot } = makeExtensionBridge(live(), live({ recording: false }));
    render(<AppShell bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: /Bulguyu incele/ }));
    expect(await screen.findByRole('navigation', { name: 'Bulgu kaydı adımları' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Canlı kaydı durdur' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '+ Görüntü çek' }));
    expect(captureScreenshot).toHaveBeenCalledWith({ addToSession: false });
  });

  it('canlı kayıtta birden fazla ekran görüntüsü kayıt ekranından çıkmadan toplanır ve "Bulguyu incele" ile Adım 1’e taşınır', async () => {
    const { bridge, captureScreenshot, removeSessionScreenshot, emitScreenshotCaptured } =
      makeExtensionBridge(live());
    render(<AppShell bridge={bridge} />);

    const addShotBtn = await screen.findByRole('button', { name: /Ekran görüntüsü ekle/ });
    await userEvent.click(addShotBtn);
    await userEvent.click(addShotBtn);
    expect(captureScreenshot).toHaveBeenCalledTimes(2);
    // Kayıt ekranından çıkılmaz (stepper henüz görünmez), 2/8 önizleme şeridi görünür
    expect(screen.queryByRole('navigation', { name: 'Bulgu kaydı adımları' })).toBeNull();
    expect(screen.getByText('2/8')).toBeInTheDocument();

    // 1. kareyi kaldır -> 1/8, ardından kısayol yayınıyla 2. kareyi tekrar ekle
    await userEvent.click(screen.getByRole('button', { name: 'Ekran görüntüsü 1 kaldır' }));
    expect(removeSessionScreenshot).toHaveBeenCalledWith('live-shot-1');
    expect(await screen.findByText('1/8')).toBeInTheDocument();

    emitScreenshotCaptured(
      {
        id: 'shortcut-shot-1',
        name: 'kisayol.png',
        mimeType: 'image/png',
        sizeBytes: 68,
        kind: 'screenshot',
        dataUrl: `${IMG}#sc`,
        blurredAreasCount: 0,
      },
      'session',
    );
    expect(await screen.findByText('2/8')).toBeInTheDocument();

    // Şimdi "Bulguyu incele" -> Adım 1’de iki görsel de hazır ve "+ Görüntü çek" 3. görseli ekler
    await userEvent.click(screen.getByRole('button', { name: /Bulguyu incele/ }));
    expect(await screen.findByRole('navigation', { name: 'Bulgu kaydı adımları' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '+ Görüntü çek' }));
    expect(await screen.findByText(/Ekran görüntüleri \(2\)|Ekran görüntüleri \(3\)/)).toBeInTheDocument();
  });

  it('yakalama sonrası ekran görüntüsü alınamadıysa neden Adım 1’de satır içi görünür kalır', async () => {
    const noShotBundle = { ...createSampleEvidenceBundle(IMG), files: [] };
    const { bridge } = makeExtensionBridge(
      live(),
      live({ screenshotIssue: 'background-tab' }),
      noShotBundle,
    );
    render(<AppShell bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: /Bulguyu incele/ }));
    expect(await screen.findByText('Ekran görüntüsü alınamadı; sekme arka planda.')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Bulgu kaydı adımları' })).toBeInTheDocument();
  });

  it('sorun yoksa yakalama sonrası uyarı çıkmaz', async () => {
    const { bridge } = makeExtensionBridge(live(), live());
    render(<AppShell bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: /Bulguyu incele/ }));
    await screen.findByRole('navigation', { name: 'Bulgu kaydı adımları' });
    expect(screen.queryByText(/Ekran görüntüsü alınamadı/)).toBeNull();
  });

  it('klavye kısayolu (BUG_CAPTURED yayını) yolunda da ekran görüntüsü uyarısı Adım 1’de görünür', async () => {
    const { bridge, emitBugCaptured } = makeExtensionBridge(
      live({ tabContext: 'background' }),
      live({ tabContext: 'background', screenshotIssue: 'background-tab' }),
    );
    render(<AppShell bridge={bridge} />);
    await screen.findByRole('button', { name: /Bulguyu incele/ });

    const bundle = { ...createSampleEvidenceBundle(IMG), id: 'shortcut-bundle-1', files: [] };
    emitBugCaptured(bundle);

    expect(await screen.findByText('Ekran görüntüsü alınamadı; sekme arka planda.')).toBeInTheDocument();
    expect(screen.getByText(/ekran görüntüsü yok/i)).toBeInTheDocument();
  });

  it('aynı yakalama paketi hem düğme yanıtı hem geç BUG_CAPTURED yayınıyla gelirse satır içi uyarı silinmez', async () => {
    const sharedBundle = { ...createSampleEvidenceBundle(IMG), id: 'race-bundle-1', files: [] };
    const { bridge, emitBugCaptured } = makeExtensionBridge(
      live({ tabContext: 'background' }),
      live({ tabContext: 'background', screenshotIssue: 'background-tab' }),
      sharedBundle,
    );

    render(<AppShell bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: /Bulguyu incele/ }));
    expect(await screen.findByText('Ekran görüntüsü alınamadı; sekme arka planda.')).toBeInTheDocument();

    // Geç gelen aynı ID'li yayın resetDraftOverrides ile uyarıyı silmemeli
    const stateCallsBefore = vi.mocked(bridge.getSessionState!).mock.calls.length;
    emitBugCaptured(sharedBundle);
    expect(screen.getByText('Ekran görüntüsü alınamadı; sekme arka planda.')).toBeInTheDocument();
    // İkinci uygulama son durumu yeniden kursa da araya sıfırlama girer; asıl kanıt: yinelenen paket hiç işlenmez
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(screen.getByText('Ekran görüntüsü alınamadı; sekme arka planda.')).toBeInTheDocument();
    expect(vi.mocked(bridge.getSessionState!).mock.calls.length).toBe(stateCallsBefore);
  });

  it('önceki oturumdan geri yüklenen bulgu hemen geri kaydedilmez, kullanıcı düzenleyince kaydedilir', async () => {
    const pending = { ...createSampleEvidenceBundle(IMG), id: 'pending-restore-1' };
    const { bridge, savePendingBundle } = makeExtensionBridge(live());
    bridge.loadPendingBundle = vi.fn(async () => ({ bundle: pending }));
    render(<AppShell bridge={bridge} />);
    expect(await screen.findByText('Son yakalanan bulgu geri yüklendi')).toBeInTheDocument();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(savePendingBundle).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: '+ Görüntü çek' }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(savePendingBundle).toHaveBeenCalled();
  });
});

describe('AppShell — Dalga 8.3 maskelenmiş kanıt inceleyici, kategori filtresi ve teknik JSON', () => {
  const SAMPLE_IMG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  it('Adım 1 inceleyici ham PII göstermez/kopyalamaz ve detay paneline tıklamak checkbox’ı değiştirmez', async () => {
    const { bridge, copyText } = makeWebBridge();
    const sample = createSampleEvidenceBundle(SAMPLE_IMG);
    render(<AppShell bridge={bridge} initialBundle={sample} />);

    const errCheckbox = document.getElementById('chk-errors') as HTMLInputElement;
    expect(errCheckbox.checked).toBe(true);

    // İncele -> detay çekmecesini aç
    await userEvent.click(screen.getByRole('button', { name: 'Ağ ve konsol hatalarını incele' }));
    const detailBtn = screen.getByRole('button', { name: /^500 POST \/api\/cart\/coupon/i });
    await userEvent.click(detailBtn);

    // Maskelenmiş yer tutucular görünür, detay panelinde ham TCKN/e-posta/Bearer asla görünmez
    const detailPanel = document.querySelector('.qc-detail-panel')!;
    expect(detailPanel).toBeTruthy();
    expect(detailPanel.textContent).toContain('[REDACTED:HEADER_SECRET_1]');
    expect(detailPanel.textContent).toContain('[REDACTED:EMAIL_1]');
    expect(detailPanel.textContent).not.toContain('10000000146');
    expect(detailPanel.textContent).not.toContain('ahmet.ornek@test.internal');

    // Detay panelindeki metne tıklamak üst satırın checkbox'ını kapatmamalı
    await userEvent.click(screen.getByRole('tab', { name: 'Başlıklar' }));
    await userEvent.click(screen.getByText('İstek başlıkları'));
    expect(errCheckbox.checked).toBe(true);

    // Tek tıkla kopyalama maskelenmiş metin kopyalar
    await userEvent.click(
      screen.getByRole('button', { name: /Maskelenmiş isteği kopyala: POST \/api\/cart\/coupon/i }),
    );
    expect(copyText).toHaveBeenCalledTimes(1);
    const copied = copyText.mock.calls[0]?.[0] as string;
    expect(copied).toContain('[REDACTED:HEADER_SECRET_1]');
    expect(copied).not.toContain('10000000146');
    expect(copied).not.toContain('ahmet.ornek@test.internal');

    // Hata kategorisi işaretsizken bile inceleyici ham PII göstermemeli
    await userEvent.click(errCheckbox);
    expect(errCheckbox.checked).toBe(false);
    const detailPanelAfterUncheck = document.querySelector('.qc-detail-panel')!;
    expect(detailPanelAfterUncheck.textContent).toContain('[REDACTED:HEADER_SECRET_1]');
    expect(detailPanelAfterUncheck.textContent).not.toContain('10000000146');
    expect(detailPanelAfterUncheck.textContent).not.toContain('ahmet.ornek@test.internal');
  });

  it('Adım 2 kategori filtresi ve Adım 3 açılır teknik JSON özeti çalışır', async () => {
    const { bridge, copyText } = makeWebBridge();
    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle(SAMPLE_IMG)} />);

    // Adım 2: kategori özet çipleri ve filtreleme
    await userEvent.click(screen.getAllByRole('button', { name: /Kontrol Et/ })[0]!);
    expect(screen.getByRole('group', { name: 'Maskeleme kategori özeti' })).toBeInTheDocument();
    const emailChip = screen.getByRole('button', { name: /E-posta \(/ });
    await userEvent.click(emailChip);
    expect(emailChip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByText('[REDACTED:EMAIL_1]').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('[REDACTED:HEADER_SECRET_1]')).toBeNull();

    // Tümü filtresine dön ve Adım 3'e geç
    await userEvent.click(screen.getByRole('button', { name: /Tümü \(/ }));
    expect(screen.getByText('[REDACTED:HEADER_SECRET_1]')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Bulgu kaydını hazırla/ }));
    const techToggle = screen.getByRole('button', { name: /^Teknik kanıt özeti/ });
    expect(techToggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(techToggle);
    expect(techToggle).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(screen.getByRole('button', { name: "JSON'u kopyala" }));
    expect(copyText).toHaveBeenCalledTimes(1);
    const copiedJson = copyText.mock.calls[0]?.[0] as string;
    expect(copiedJson).not.toContain('10000000146');
    expect(copiedJson).not.toContain('ahmet.ornek@test.internal');
  });
});

describe('AppShell — Aşama 3 canlı LLM geliştirme, iptal, yedekleme ve Oturum özeti', () => {
  const SAMPLE_IMG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  it('canlı sağlayıcı (ollama) ile AI ile geliştir taslağı günceller ve Yerel taslağa dön eski hâli getirir', async () => {
    const { bridge } = makeWebBridge({ prefs: { llmProvider: 'ollama' } });
    const generateDraft = vi.fn(async () => ({
      draft: {
        title: '[WEB] AI geliştirilmiş kupon 500 başlığı',
        findingCategory: 'functional' as const,
        severity: 'high' as const,
        suspectedLayer: 'backend' as const,
        triageReasoning: 'Sunucu null discountPolicy döndürdü.',
        environmentSummary: 'Chrome 131 · macOS 15',
        preconditions: ['Sepette ürün var'],
        stepsToReproduce: ['Kuponu uygula'],
        expectedResult: 'İndirim uygulanır.',
        actualResult: 'HTTP 500 döner.',
        missingInformation: [],
        evidenceRefs: [],
        redactionsApplied: 4,
      },
      providerId: 'ollama' as const,
      usedFallback: false,
      latencyMs: 120,
    }));
    bridge.llm = {
      hasSessionApiKey: vi.fn(async () => false),
      clearSessionApiKey: vi.fn(),
      generateDraft,
      summarizeSession: vi.fn(),
      testConnection: vi.fn(),
    };

    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle(SAMPLE_IMG)} />);
    await userEvent.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);
    await userEvent.click(screen.getByRole('button', { name: 'AI ile geliştir' }));

    expect(generateDraft).toHaveBeenCalledTimes(1);
    const titleInput = screen.getByLabelText('Bulgu başlığı') as HTMLInputElement;
    expect(titleInput.value).toBe('[WEB] AI geliştirilmiş kupon 500 başlığı');

    await userEvent.click(screen.getByRole('button', { name: 'Yerel taslağa dön' }));
    expect(titleInput.value).toContain('/api/cart/coupon');
  });

  it('AI anahtarını Ayarlar’da doğrular ve kanıt göndermeden düzenlenmiş bulguya döner', async () => {
    const { bridge, savePreferences } = makeWebBridge({ prefs: { llmProvider: 'openai' } });
    const user = userEvent.setup();
    const candidate = ['örnek', 'oturum', 'değeri'].join('-');
    let sessionKey = '';
    const generateDraft = vi.fn();
    const testConnection = vi.fn<NonNullable<HostBridge['llm']>['testConnection']>()
      .mockResolvedValueOnce({ ok: false, message: 'Anahtar reddedildi.', latencyMs: 12 })
      .mockImplementationOnce(async (req, candidateApiKey) => {
        if (candidateApiKey && req.provider === 'openai') sessionKey = candidateApiKey;
        return { ok: true, message: 'Bağlantı başarılı.', latencyMs: 12 };
      });
    bridge.llm = {
      hasSessionApiKey: async (target) => target.provider === 'openai' && Boolean(sessionKey),
      clearSessionApiKey: vi.fn(),
      generateDraft,
      summarizeSession: vi.fn(),
      testConnection,
    };

    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle(SAMPLE_IMG)} />);
    await user.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);
    await user.clear(screen.getByLabelText('Gerçekleşen'));
    await user.type(screen.getByLabelText('Gerçekleşen'), 'Kupon uygulanmadı.');

    await user.click(screen.getByRole('button', { name: /Ayarlar'dan API anahtarı gir/i }));
    expect(screen.getByRole('heading', { name: 'Ayarlar' })).toBeInTheDocument();
    const keyInput = screen.getByLabelText(/AI API anahtarı/i);
    expect(keyInput).toHaveFocus();
    expect(screen.queryByRole('switch', { name: 'Koyu tema' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Zaman aşımı (sn)')).not.toBeInTheDocument();

    const testButton = screen.getByRole('button', { name: 'Bağlantıyı test et' });
    await user.type(keyInput, candidate);
    await user.click(testButton);
    expect(await screen.findByRole('alert')).toHaveTextContent('Anahtar reddedildi.');
    expect(keyInput).toHaveValue(candidate);
    expect(sessionKey).toBe('');
    await user.click(testButton);

    expect(await screen.findByRole('heading', { name: 'Bulgu kaydı' })).toHaveFocus();
    expect(screen.getByLabelText('Gerçekleşen')).toHaveValue('Kupon uygulanmadı.');
    expect(await screen.findByRole('button', { name: 'AI ile geliştir' })).toBeEnabled();
    expect(screen.getByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' })).not.toBeChecked();
    expect(sessionKey).toBe(candidate);
    expect(testConnection.mock.calls).toEqual([[{ provider: 'openai' }, candidate], [{ provider: 'openai' }, candidate]]);
    expect(generateDraft).not.toHaveBeenCalled();
    expect(JSON.stringify(savePreferences.mock.calls)).not.toContain(candidate);
  });

  it('canlı LLM yedekleme (usedFallback) uyarısını ve İptal (AbortSignal) akışını doğru yönetir', async () => {
    let capturedSignal: AbortSignal | undefined;
    let firstCall = true;
    const { bridge } = makeWebBridge({ prefs: { llmProvider: 'ollama' } });
    const generateDraft = vi.fn(
      (req: { signal?: AbortSignal | undefined }) => {
        if (firstCall) {
          firstCall = false;
          return new Promise<never>((_resolve, reject) => {
            capturedSignal = req.signal;
            req.signal?.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError')),
            );
          });
        }
        return Promise.resolve({
          draft: {
            title: '[WEB] Yerel yedek taslak',
            findingCategory: 'functional' as const,
            severity: 'high' as const,
            suspectedLayer: 'backend' as const,
            triageReasoning: 'Yedek taslak kullanıldı.',
            environmentSummary: 'Chrome 131',
            preconditions: [],
            stepsToReproduce: ['Adım 1'],
            expectedResult: '200 OK',
            actualResult: '500',
            missingInformation: [],
            evidenceRefs: [],
            redactionsApplied: 4,
          },
          providerId: 'mock' as const,
          usedFallback: true,
          fallbackReason: 'HTTP 503',
          latencyMs: 80,
        });
      },
    );
    bridge.llm = {
      hasSessionApiKey: vi.fn(async () => false),
      clearSessionApiKey: vi.fn(),
      generateDraft,
      summarizeSession: vi.fn(),
      testConnection: vi.fn(),
    };

    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle(SAMPLE_IMG)} />);
    await userEvent.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);

    // 1. İptal akışı
    await userEvent.click(screen.getByRole('button', { name: 'AI ile geliştir' }));
    const cancelBtn = await screen.findByRole('button', { name: 'İptal' });
    await userEvent.click(cancelBtn);
    expect(capturedSignal?.aborted).toBe(true);

    // 2. Fallback akışı
    await userEvent.click(await screen.findByRole('button', { name: 'AI ile geliştir' }));
    expect(await screen.findByText('AI yanıt vermedi. Mevcut taslak korundu.')).toBeInTheDocument();
  });

  function makePendingLlmBridge() {
    const { bridge } = makeWebBridge({ prefs: { llmProvider: 'ollama' } });
    const signals: AbortSignal[] = [];
    bridge.llm = {
      hasSessionApiKey: vi.fn(async () => false),
      clearSessionApiKey: vi.fn(),
      // Hiç çözülmez: istek "askıda" kalır; yalnızca iptal sinyali sonlandırır
      generateDraft: vi.fn(
        (req: { signal?: AbortSignal | undefined }) =>
          new Promise<never>((_resolve, reject) => {
            if (req.signal) signals.push(req.signal);
            req.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          }),
      ),
      summarizeSession: vi.fn(),
      testConnection: vi.fn(),
    };
    return { bridge, signals };
  }

  it('bekleyen AI isteği varken "Yeni kayıt" istek sinyalini iptal eder (eski yanıt yeni kaydı ezmez)', async () => {
    const { bridge, signals } = makePendingLlmBridge();
    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle(SAMPLE_IMG)} />);
    await userEvent.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);
    await userEvent.click(screen.getByRole('button', { name: 'AI ile geliştir' }));
    await screen.findByRole('button', { name: 'İptal' });
    expect(signals).toHaveLength(1);
    expect(signals[0]!.aborted).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: 'Yeni kayıt' }));
    await userEvent.click(screen.getByRole('button', { name: /Sil ve yeni kayıt/ }));
    expect(signals[0]!.aborted).toBe(true);
  });

  it('bekleyen AI isteği varken bileşen kaldırılırsa istek iptal edilir', async () => {
    const { bridge, signals } = makePendingLlmBridge();
    const { unmount } = render(
      <AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle(SAMPLE_IMG)} />,
    );
    await userEvent.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);
    await userEvent.click(screen.getByRole('button', { name: 'AI ile geliştir' }));
    await screen.findByRole('button', { name: 'İptal' });
    expect(signals[0]!.aborted).toBe(false);

    unmount();
    expect(signals[0]!.aborted).toBe(true);
  });

  it('canlı LLM yedeklemesinde neden (fallbackMessage) AI uyarısında gösterilir', async () => {
    const { bridge } = makeWebBridge({ prefs: { llmProvider: 'ollama' } });
    bridge.llm = {
      hasSessionApiKey: vi.fn(async () => false),
      clearSessionApiKey: vi.fn(),
      generateDraft: vi.fn(async () => ({
        draft: {
          title: '[WEB] Yerel yedek taslak',
          findingCategory: 'functional' as const,
          severity: 'high' as const,
          suspectedLayer: 'backend' as const,
          triageReasoning: 'Yedek taslak kullanıldı.',
          environmentSummary: 'Chrome 131',
          preconditions: [],
          stepsToReproduce: ['Adım 1'],
          expectedResult: '200 OK',
          actualResult: '500',
          missingInformation: [],
          evidenceRefs: [],
          redactionsApplied: 4,
        },
        providerId: 'mock' as const,
        usedFallback: true,
        fallbackReason: 'ollama HTTP 503',
        fallbackKind: 'server' as const,
        fallbackMessage: 'Sağlayıcı şu an yanıt vermiyor (503); biraz sonra tekrar dene.',
        latencyMs: 80,
      })),
      summarizeSession: vi.fn(),
      testConnection: vi.fn(),
    };
    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle(SAMPLE_IMG)} />);
    await userEvent.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);
    await userEvent.click(await screen.findByRole('button', { name: 'AI ile geliştir' }));
    expect(
      await screen.findByText('Sağlayıcı şu an yanıt vermiyor (503); biraz sonra tekrar dene. Mevcut taslak korundu.'),
    ).toBeInTheDocument();
  });

  it('Adım 3 Oturum özeti çevrimdışı modda bile maskelenmiş SessionReport üretir ve kopyalar', async () => {
    const { bridge, copyText } = makeWebBridge();
    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle(SAMPLE_IMG)} />);
    await userEvent.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);

    await userEvent.click(screen.getByRole('button', { name: 'Kanıtı göster' }));
    await userEvent.click(screen.getByRole('button', { name: 'Oturum özeti' }));
    await userEvent.click(screen.getByRole('button', { name: 'Özet oluştur' }));

    const copySummaryBtn = await screen.findByRole('button', { name: 'Özeti kopyala' });
    await userEvent.click(copySummaryBtn);
    expect(copyText).toHaveBeenCalledTimes(1);
    const md = copyText.mock.calls[0]?.[0] as string;
    expect(md).toContain('# Keşif Oturumu Özeti');
    expect(md).not.toContain('10000000146');
    expect(md).not.toContain('ahmet.ornek@test.internal');
  });
});

describe('AppShell — ekran görüntüsü AI’ya yalnızca kullanıcı onayıyla gider', () => {
  const IMG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  function setup(provider: 'openai' | 'ollama', withScreenshot = true) {
    const { bridge } = makeWebBridge({ prefs: { llmProvider: provider } });
    const generateDraft = vi.fn(async (_req: LlmGenerateDraftRequest): Promise<LlmGenerateDraftResponse> => {
      throw new Error('test: yanıt gerekmez');
    });
    bridge.llm = {
      hasSessionApiKey: vi.fn(async () => true),
      clearSessionApiKey: vi.fn(),
      generateDraft,
      summarizeSession: vi.fn(),
      testConnection: vi.fn(),
    };
    const initial = createSampleEvidenceBundle(IMG);
    if (!withScreenshot) initial.files = initial.files.filter((f) => f.kind !== 'screenshot');
    render(<AppShell bridge={bridge} initialBundle={initial} />);
    return { generateDraft };
  }

  async function openStep3() {
    await userEvent.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);
  }

  it('varsayılan: kutu işaretsiz ve istek includeScreenshots:false ile gider', async () => {
    const { generateDraft } = setup('openai');
    await openStep3();
    const box = await screen.findByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' });
    expect(box).not.toBeChecked();
    expect(screen.queryByText(/okunur veriler gönderilebilir/)).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'AI ile geliştir' }));
    expect(generateDraft).toHaveBeenCalledTimes(1);
    expect(generateDraft.mock.calls[0]?.[0]).toMatchObject({ includeScreenshots: false });
  });

  it('işaretlenince istek includeScreenshots:true gider ve gizlenen alan yoksa uyarı çıkar', async () => {
    const { generateDraft } = setup('openai');
    await openStep3();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' }));
    expect(screen.getByText('Görselde gizlenen alan yok; okunur veriler gönderilebilir.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'AI ile geliştir' }));
    expect(generateDraft.mock.calls[0]?.[0]).toMatchObject({ includeScreenshots: true });
  });

  it('uyarıdaki "Görseli düzenle" görsel düzenleme penceresini açar', async () => {
    setup('openai');
    await openStep3();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' }));
    await userEvent.click(screen.getByRole('button', { name: 'Gönderilecek görseli düzenle' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('ekran görüntüsü yoksa kutu hiç görünmez', async () => {
    setup('openai', false);
    await openStep3();
    await screen.findByRole('button', { name: 'AI ile geliştir' });
    expect(screen.queryByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' })).toBeNull();
  });

  it('yerel Ollama için kutu görünmez (görsel zaten gönderilmez)', async () => {
    setup('ollama');
    await openStep3();
    await screen.findByRole('button', { name: 'AI ile geliştir' });
    expect(screen.queryByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' })).toBeNull();
  });

  it('API anahtarı henüz girilmemiş bulut sağlayıcıda onay kutusu gösterilmez', async () => {
    const { bridge } = makeWebBridge({ prefs: { llmProvider: 'openai' } });
    bridge.llm = {
      hasSessionApiKey: vi.fn(async () => false),
      clearSessionApiKey: vi.fn(),
      generateDraft: vi.fn(),
      summarizeSession: vi.fn(),
      testConnection: vi.fn(),
    };
    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle(IMG)} />);
    await openStep3();
    await screen.findByRole('button', { name: /Ayarlar'dan API anahtarı gir/i });
    expect(screen.queryByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' })).toBeNull();
  });

  it('istek tamamlanınca ekran görüntüsü rızası sıfırlanır (her istekte açık onay gerekir)', async () => {
    const { bridge } = makeWebBridge({ prefs: { llmProvider: 'openai' } });
    const generateDraft = vi.fn(
      async (_req: LlmGenerateDraftRequest): Promise<LlmGenerateDraftResponse> => ({
        draft: {
          title: '[WEB] AI taslak',
          findingCategory: 'functional',
          severity: 'high',
          suspectedLayer: 'backend',
          triageReasoning: 'Sunucu 500 döndü.',
          environmentSummary: 'Chrome 131',
          preconditions: [],
          stepsToReproduce: ['Adım 1'],
          expectedResult: '200 OK',
          actualResult: '500',
          missingInformation: [],
          evidenceRefs: [],
          redactionsApplied: 4,
        },
        providerId: 'openai',
        usedFallback: false,
        latencyMs: 50,
      }),
    );
    bridge.llm = {
      hasSessionApiKey: vi.fn(async () => true),
      clearSessionApiKey: vi.fn(),
      generateDraft,
      summarizeSession: vi.fn(),
      testConnection: vi.fn(),
    };
    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle(IMG)} />);
    await openStep3();

    const checkbox = await screen.findByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' });
    await userEvent.click(checkbox);
    expect(checkbox).toBeChecked();

    await userEvent.click(screen.getByRole('button', { name: 'AI ile geliştir' }));
    expect(generateDraft.mock.calls[0]?.[0]).toMatchObject({ includeScreenshots: true });
    expect(checkbox).not.toBeChecked();

    await userEvent.click(screen.getByRole('button', { name: 'AI ile geliştir' }));
    expect(generateDraft.mock.calls[1]?.[0]).toMatchObject({ includeScreenshots: false });
  });

  it('sağlayıcı değiştiğinde önceki sağlayıcıya verilen görsel rızası sıfırlanır', async () => {
    setup('openai');
    await openStep3();
    const checkbox = await screen.findByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' });
    await userEvent.click(checkbox);
    expect(checkbox).toBeChecked();

    await userEvent.click(screen.getByRole('button', { name: 'Ayarlar' }));
    const providerSelect = document.getElementById('pref-llm-provider') as HTMLSelectElement;
    await userEvent.selectOptions(providerSelect, 'gemini-api');
    await userEvent.click(screen.getByRole('button', { name: /Teste dön/i }));

    expect(await screen.findByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' })).not.toBeChecked();
  });

  it('yeni ekran görüntüsü yüklendiğinde öncekini silmeden ekler ve eski görsele verilen rıza yeni görsele taşınmaz', async () => {
    setup('openai');
    await openStep3();
    const checkbox = await screen.findByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' });
    await userEvent.click(checkbox);
    expect(checkbox).toBeChecked();

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const newImage = new File([new Uint8Array([137, 80, 78, 71])], 'yeni-ekran.png', {
      type: 'image/png',
    });
    await userEvent.upload(fileInput, newImage);
    await screen.findByText('yeni-ekran.png eklendi');

    // Eski ekran görüntüsü korunur; Adım 1'de 2 görsel listelenir
    expect(screen.getByText('Ekran görüntüleri (2)')).toBeInTheDocument();

    // Adım 2'de çoklu görsel gizlilik özeti ve her kare için düzenleme eylemi bulunur
    await userEvent.click(screen.getAllByRole('button', { name: /Kontrol Et/ })[0]!);
    expect(screen.getByText('Görsel gizliliği (2 görsel)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Görseli düzenle, görsel 2' })).toBeInTheDocument();

    await openStep3();
    expect(
      await screen.findByRole('checkbox', { name: 'Ekran görüntülerini de gönder (2)' }),
    ).not.toBeChecked();
  });
});

describe('AppShell — Kullanım kılavuzu (GuideModal) erişimi ve dar ekran uyumu', () => {
  it('üst çubuktaki Kılavuz düğmesi modalı açar, açıkken global pano yapıştırmasını engeller ve Escape ile kapatır', async () => {
    const { bridge } = makeWebBridge();
    render(<AppShell bridge={bridge} />);

    const guideBtn = screen.getByRole('button', { name: 'Kullanım kılavuzu' });
    await userEvent.click(guideBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Kullanım kılavuzu' })).toBeInTheDocument();

    // Kılavuz açıkken global paste olayı arka planda kanıt eklememeli
    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: {
        files: [],
        getData: () => 'curl https://api.test.internal/v1/orders -H "Authorization: Bearer secret"',
      },
    });
    window.dispatchEvent(pasteEvent);
    expect(screen.queryByRole('heading', { name: 'Pakete dahil edilecek kanıtları seç' })).toBeNull();

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('eklenti canlı kayıt + paket açıkken üst çubuğu daraltmaz; kılavuz Ayarlar üzerinden erişilebilir kalır', async () => {
    const { bridge } = makeWebBridge();
    const liveSession: LiveSessionSnapshot = {
      recording: true,
      startedAt: new Date(Date.now() - 5000).toISOString(),
      tabUrl: 'https://app.test.internal/checkout',
      tabTitle: 'Ödeme',
      stepsCount: 3,
      errorsCount: 1,
      noiseFilteredCount: 0,
    };
    const extBridge: HostBridge = {
      ...bridge,
      mode: 'extension',
      getSessionState: vi.fn(async () => liveSession),
      subscribeSessionUpdates: () => () => {},
    };

    render(<AppShell bridge={extBridge} initialBundle={createSampleEvidenceBundle('data:image/png;base64,AA==')} />);

    // Canlı kayıt kapsülü üst çubukta görünürken Kılavuz düğmesi üst çubukta yer kaplamaz
    await screen.findByRole('button', { name: 'Canlı kaydı durdur' });
    const header = screen.getByRole('banner');
    expect(within(header).queryByRole('button', { name: 'Kullanım kılavuzu' })).toBeNull();

    // Ayarlar üzerinden her zaman açılabilir
    await userEvent.click(within(header).getByRole('button', { name: 'Ayarlar' }));
    const settingsGuideBtn = within(screen.getByRole('main')).getByRole('button', { name: 'Kullanım kılavuzu' });
    await userEvent.click(settingsGuideBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Canlı web kaydı:/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Anladım' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('oturum özeti akışı anahtar gerektiğinde Ayarlar\'a gider; dönüşte adımlar, seçim, kanıt ve özel başlık korunur', async () => {
    const { bridge } = makeWebBridge({ prefs: { llmProvider: 'openai' } });
    const user = userEvent.setup();
    const candidate = ['dummy', 'summary', 'key'].join('-');
    let sessionKey = '';
    const generateDraft = vi.fn();
    const summarizeSession = vi.fn();
    const testConnection = vi.fn<NonNullable<HostBridge['llm']>['testConnection']>(async (req, apiKey) => {
      if (apiKey && req.provider === 'openai') sessionKey = apiKey;
      return { ok: true, message: 'Bağlantı başarılı.', latencyMs: 12 };
    });
    bridge.llm = {
      hasSessionApiKey: async (target) => target.provider === 'openai' && Boolean(sessionKey),
      clearSessionApiKey: vi.fn(),
      generateDraft,
      summarizeSession,
      testConnection,
    };

    const bundle = createSampleEvidenceBundle('data:image/png;base64,AA==');
    bundle.networkErrors.push({
      ...bundle.networkErrors[0]!,
      id: 'extra-err-2',
      status: 502,
      url: 'https://shop.example.test/api/payment',
    });
    render(<AppShell bridge={bridge} initialBundle={bundle} />);

    // Adım 1: Ağ & konsol hataları seçimini kapat ve bulgu adımına geç
    await user.click(screen.getByRole('checkbox', { name: /Ağ.*konsol hataları/i }));
    await user.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);

    // Adım 3: Gerçekleşen alanı ve yeniden üretme adımlarını düzenle, Özet kartında özel başlık gir
    await user.clear(screen.getByLabelText('Gerçekleşen'));
    await user.type(screen.getByLabelText('Gerçekleşen'), 'Ödeme geçidi 502 döndü.');
    await user.click(screen.getByRole('button', { name: 'Adımları düzenle' }));
    const editor = within(await screen.findByRole('dialog'));
    const stepsInput = editor.getByLabelText('Yeniden üretme adımları');
    await user.clear(stepsInput);
    await user.type(stepsInput, 'Özel adım: ödeme ekranını yenile.');
    await user.click(editor.getByRole('button', { name: 'Adımları kaydet' }));

    await user.click(screen.getByRole('button', { name: 'Kanıtı göster' }));
    await user.click(screen.getByRole('button', { name: 'Oturum özeti' }));
    const charterInput = screen.getByLabelText('Oturum hedefi');
    await user.clear(charterInput);
    await user.type(charterInput, 'Kupon ve ödeme keşfi');

    // Özet kartındaki Ayarlar bağlantısından AI bağlantı ekranına git
    const summaryButtons = screen.getAllByRole('button', { name: "Ayarlar'dan API anahtarı gir" });
    expect(summaryButtons.length).toBeGreaterThanOrEqual(2);
    await user.click(summaryButtons[summaryButtons.length - 1]!);

    expect(screen.getByRole('heading', { name: 'Ayarlar' })).toBeInTheDocument();
    await user.type(screen.getByLabelText(/AI API anahtarı/), candidate);
    await user.click(screen.getByRole('button', { name: 'Bağlantıyı test et' }));

    // Dönüşte Adım 3, bulgu alanı, düzenlenen adım, ekran görüntüsü onaysızlığı ve özet başlığı korunur; otomatik AI çağrısı yapılmaz
    expect(await screen.findByRole('heading', { name: 'Bulgu kaydı' })).toBeInTheDocument();
    expect(screen.getByLabelText('Gerçekleşen')).toHaveValue('Ödeme geçidi 502 döndü.');
    expect(screen.getByText('Özel adım: ödeme ekranını yenile.')).toBeInTheDocument();
    expect(screen.getByLabelText('Oturum hedefi')).toHaveValue('Kupon ve ödeme keşfi');
    expect(screen.getByRole('button', { name: 'AI ile geliştir' })).toBeEnabled();
    expect(screen.getByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Özet oluştur' })).toBeEnabled();
    expect(generateDraft).not.toHaveBeenCalled();
    expect(summarizeSession).not.toHaveBeenCalled();

    // Adım 1 seçimi korundu: Ağ & konsol hataları kutusu hâlâ işaretsiz
    await user.click(screen.getAllByRole('button', { name: /Yakala/ })[0]!);
    expect(screen.getByRole('checkbox', { name: /Ağ.*konsol hataları/i })).not.toBeChecked();
  });

  it('hedef değişince önceki hedefin geç gelen hasSessionApiKey yanıtı yeni hedefi hazır göstermez', async () => {
    let resolveOld!: (v: boolean) => void;
    const oldPromise = new Promise<boolean>((resolve) => {
      resolveOld = resolve;
    });
    const hasSessionApiKey = vi.fn(
      async (target: { provider: string; endpoint?: string | undefined }) =>
        target.provider === 'openai' ? oldPromise : false,
    );
    const { bridge } = makeWebBridge({ prefs: { llmProvider: 'openai' } });
    bridge.llm = {
      hasSessionApiKey,
      clearSessionApiKey: vi.fn(),
      generateDraft: vi.fn(),
      summarizeSession: vi.fn(),
      testConnection: vi.fn(),
    };

    const user = userEvent.setup();
    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle('data:image/png;base64,AA==')} />);
    await user.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);

    // Ayarlar'a girip OpenAI kontrolü beklemedeyken hedefi Anthropic'e değiştir
    await user.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Ayarlar' }));
    await user.selectOptions(screen.getByLabelText('AI sağlayıcı profili'), 'anthropic');
    await user.click(screen.getByRole('button', { name: 'Teste dön' }));

    // Eski OpenAI sorgusu sonradan true dönse bile Anthropic anahtarsız kalmalı
    await act(async () => resolveOld(true));
    expect(await screen.findByRole('button', { name: "Ayarlar'dan API anahtarı gir" })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'AI ile geliştir' })).toBeNull();
  });

  it('model ve yazım tonu değişikliği doğrulanmış oturum anahtarını geçersiz kılmaz', async () => {
    const hasSessionApiKey = vi.fn(async () => true);
    const { bridge } = makeWebBridge({ prefs: { llmProvider: 'openai', llmModel: 'gpt-4o-mini' } });
    bridge.llm = {
      hasSessionApiKey,
      clearSessionApiKey: vi.fn(),
      generateDraft: vi.fn(),
      summarizeSession: vi.fn(),
      testConnection: vi.fn(),
    };

    const user = userEvent.setup();
    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle('data:image/png;base64,AA==')} />);
    await user.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);
    expect(await screen.findByRole('button', { name: 'AI ile geliştir' })).toBeEnabled();

    // Biçim ve yazım tonu bölümünü aç
    await user.click(screen.getByRole('button', { name: /^Biçim ve yazım tonu/ }));
    await user.click(screen.getByRole('button', { name: 'Teknik' }));

    // Ayarlar'da model adını değiştir
    await user.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Ayarlar' }));
    const modelInput = screen.getByLabelText(/Model/);
    await user.clear(modelInput);
    await user.type(modelInput, 'gpt-4.1');
    expect(screen.getByText(/Oturumda aktif/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Teste dön' }));

    expect(await screen.findByRole('button', { name: 'AI ile geliştir' })).toBeEnabled();
  });
});
