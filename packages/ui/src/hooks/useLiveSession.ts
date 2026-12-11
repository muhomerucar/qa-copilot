import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { MAX_BUNDLE_SCREENSHOTS, type EvidenceBundle, type EvidenceFile, type FindingReview } from '@qa-copilot/core';
import { screenshotIssueMessage } from '../capture-hints.js';
import { captureShortcutLabel } from '../platform.js';
import type { EvidenceSelection, FlowStep } from '../flow-types.js';
import type { HostBridge, LiveSessionSnapshot } from '../host-bridge.js';
import { dedupeBundleEvidenceIds } from '../ingest.js';

export interface InlineAlertState {
  text: string;
  tone: 'warn' | 'danger';
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
}

export interface UseLiveSessionArgs {
  bridge: HostBridge;
  bundle: EvidenceBundle | null;
  review: FindingReview | null;
  restoreReview: (review: FindingReview) => void;
  /** Şema doğrulamalı paket kurucusu (AGENTS.md §2) — ham `setState` değildir. */
  setBundle: (update: SetStateAction<EvidenceBundle | null>) => void;
  setSelected: Dispatch<SetStateAction<EvidenceSelection>>;
  setInlineAlert: Dispatch<SetStateAction<InlineAlertState | null>>;
  setStep: Dispatch<SetStateAction<FlowStep>>;
  closeSettings: () => void;
  notify: (message: string) => void;
  resetDraftOverrides: () => void;
}

/**
 * Canlı eklenti kayıt oturumu + yakalanan/saklanan paketin yaşam döngüsü.
 *
 * Davranış AppShell'den birebir taşındı (DOM eşitliği kanıtlı). Kritik değişmezler:
 * - `lastAppliedCaptureIdRef`: aynı yakalama paketi hem RPC yanıtı hem BUG_CAPTURED yayınıyla gelirse bir kez uygulanır
 *   (aksi hâlde ikinci uygulama `resetDraftOverrides` ile satır içi uyarıyı siler).
 * - `lastAppliedShotIdRef`: aynı ekran görüntüsü hem yanıt hem yayınla gelirse bir kez eklenir.
 * - `skipNextPersistRef`: geri yüklenen/yakalanan paket hemen geri yazılmaz.
 * - Efekt sırası: bekleyen paketi geri yükle → paketi kalıcılaştır → eklenti abonelikleri.
 */
export function useLiveSession({
  bridge,
  bundle,
  review,
  restoreReview,
  setBundle,
  setSelected,
  setInlineAlert,
  setStep,
  closeSettings,
  notify,
  resetDraftOverrides,
}: UseLiveSessionArgs) {
  const [liveSession, setLiveSession] = useState<LiveSessionSnapshot>({
    recording: false,
    stepsCount: 0,
    errorsCount: 0,
    noiseFilteredCount: 0,
    screenshotsCount: 0,
  });
  const [liveScreenshots, setLiveScreenshotsState] = useState<EvidenceFile[]>([]);
  const liveScreenshotsRef = useRef<EvidenceFile[]>([]);
  function setLiveScreenshots(next: EvidenceFile[]) {
    liveScreenshotsRef.current = next;
    setLiveScreenshotsState(next);
  }
  function addLiveScreenshot(file: EvidenceFile) {
    const shots = liveScreenshotsRef.current;
    if (shots.some((f) => f.id === file.id) || shots.length >= MAX_BUNDLE_SCREENSHOTS) return;
    setLiveScreenshots([...shots, file]);
    notify(`Ekran görüntüsü eklendi (${shots.length + 1}/${MAX_BUNDLE_SCREENSHOTS})`);
  }
  const [capturingLive, setCapturingLive] = useState(false);
  const bundleRef = useRef<EvidenceBundle | null>(bundle);
  bundleRef.current = bundle;
  const skipNextPersistRef = useRef(false);
  const lastSavedReview = useRef<string | null>(null);
  const lastAppliedCaptureIdRef = useRef<string | null>(null);
  const lastAppliedShotIdRef = useRef<string | null>(null);
  /** "Kaydı durdur" sürüyor: çift tıklama ikinci kez durdurup paketlemez; yakalanan paket Ayarlar'ı kapatmaz. */
  const stoppingRef = useRef(false);
  /** Son paket / düzenleme yazması başarısız: açık bulgu yenilemede geri gelmez (W5 kapatma uyarısı). */
  const [bundleSaveFailed, setBundleSaveFailed] = useState(false);
  const [reviewSaveFailed, setReviewSaveFailed] = useState(false);
  const screenshotFilesCount = bundle ? bundle.files.filter((f) => f.kind === 'screenshot').length : 0;

  // Panel kapalıyken (kısayol) veya önceki oturumda yakalanan son bulgu geri yüklenir; canlı bulgu varsa ezilmez
  useEffect(() => {
    if (!bridge.loadPendingBundle) return;
    let cancelled = false;
    bridge
      .loadPendingBundle()
      .then((restored) => {
        if (cancelled || !restored || bundleRef.current) return;
        skipNextPersistRef.current = true;
        setBundle(dedupeBundleEvidenceIds(restored.bundle));
        if (restored.review) {
          lastSavedReview.current = JSON.stringify(restored.review);
          restoreReview(restored.review);
        } else if (restored.bundle.capturedNetworkRequestIds?.length) {
          setSelected((current) => ({ ...current, networkRequestIds: restored.bundle.capturedNetworkRequestIds }));
        }
        notify('Son yakalanan bulgu geri yüklendi');
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  // Açık paketteki yerel düzenlemeler (yeni görsel, çıkarma, alan gizleme) yenilemede kaybolmasın
  useEffect(() => {
    if (!bundle || !bridge.savePendingBundle) return;
    if (skipNextPersistRef.current) {
      skipNextPersistRef.current = false;
      return;
    }
    void bridge.savePendingBundle(bundle).then(
      () => {
        if (bundleRef.current?.id === bundle.id) setBundleSaveFailed(false);
      },
      () => {
        if (bundleRef.current?.id === bundle.id) {
          setBundleSaveFailed(true);
          setInlineAlert({ text: 'Kanıt paketi kaydedilemedi.', tone: 'warn' });
        }
      },
    );
  }, [bundle, bridge, setInlineAlert]);

  useEffect(() => {
    if (!review || !bridge.saveFindingReview) return;
    const snapshot = JSON.stringify(review);
    if (lastSavedReview.current === snapshot) return;
    lastSavedReview.current = snapshot;
    void bridge.saveFindingReview(review).then(
      () => {
        if (lastSavedReview.current === snapshot) setReviewSaveFailed(false);
      },
      () => {
        if (lastSavedReview.current !== snapshot || bundleRef.current?.id !== review.bundleId) return;
        lastSavedReview.current = null;
        setReviewSaveFailed(true);
        setInlineAlert({ text: 'Bulgu taslağı kaydedilemedi.', tone: 'warn' });
      },
    );
  }, [review, bridge, setInlineAlert]);

  // Kaydedilemeyen açık bulgu: konak sayfa kapatılırken uyarır. Bulgu kalkınca (Yeni kayıt) uyarı da kalkar.
  const unsavedWork =
    bundle !== null && (!bridge.savePendingBundle || bundleSaveFailed || reviewSaveFailed);
  useEffect(() => {
    if (bundle === null) {
      setBundleSaveFailed(false);
      setReviewSaveFailed(false);
    }
  }, [bundle]);
  useEffect(() => {
    bridge.setUnsavedWork?.(unsavedWork);
  }, [bridge, unsavedWork]);
  useEffect(() => () => bridge.setUnsavedWork?.(false), [bridge]);

  async function applyCapturedLiveBundle(captured: EvidenceBundle) {
    if (lastAppliedCaptureIdRef.current === captured.id) return;
    lastAppliedCaptureIdRef.current = captured.id;
    // Yayın (BUG_CAPTURED) yanıttan önce gelebilir: "durduruldu" bağlamı ref'ten okunur, iki yol aynı davranır
    const stopped = stoppingRef.current;
    skipNextPersistRef.current = true;
    setBundle(dedupeBundleEvidenceIds(captured));
    setLiveScreenshots([]);
    resetDraftOverrides();
    if (captured.capturedNetworkRequestIds?.length) {
      setSelected((current) => ({ ...current, networkRequestIds: captured.capturedNetworkRequestIds }));
    }
    setStep(1);
    // Ayarlar'dayken üst çubuktan durdurulduysa kullanıcı Ayarlar'dan atılmaz; kapatınca Adım 1'i bulur
    if (!stopped) closeSettings();
    const shotCount = captured.files.filter((f) => f.kind === 'screenshot').length;
    // Ekran görüntüsü alınamadıysa neden kaybolmasın: hem düğme hem kısayol (BUG_CAPTURED) yolunda Adım 1'de kalır
    const after = await bridge.getSessionState?.().catch(() => undefined);
    if (after) setLiveSession(after);
    const issue = after?.screenshotIssue;
    const issueText = shotCount === 0 ? screenshotIssueMessage(issue) : '';
    if (issueText) {
      setInlineAlert({
        text: issueText,
        tone: 'warn',
        ...(issue === 'permission-required' && bridge.requestSitePermission
          ? { actionLabel: 'Site izni ver', onAction: () => void handleRequestSitePermission() }
          : {}),
      });
      notify('Adımlar ve hatalar yakalandı (ekran görüntüsü yok)');
    } else if (stopped) {
      notify('Kayıt durduruldu; kanıtlar incelemeye hazır');
    } else if (shotCount > 1) {
      notify(`${shotCount} ekran görüntüsü, adımlar ve hatalar hazır`);
    } else {
      notify(shotCount === 1 ? 'Ekran görüntüsü, adımlar ve hatalar yakalandı' : 'Adımlar ve hatalar yakalandı');
    }
  }

  useEffect(() => {
    if (bridge.mode !== 'extension') return;
    bridge.getSessionState?.().then((snap) => setLiveSession(snap)).catch(() => {});
    bridge.loadSessionScreenshots?.().then((shots) => setLiveScreenshots(shots)).catch(() => {});
    const unsubSession = bridge.subscribeSessionUpdates?.((snap) => {
      setLiveSession(snap);
      if (snap.screenshotsCount === 0) setLiveScreenshots([]);
    });
    const unsubBug = bridge.subscribeBugCaptured?.((captured) => {
      void applyCapturedLiveBundle(captured);
    });
    const unsubShot = bridge.subscribeScreenshotCaptured?.(({ file, target }) => {
      if (lastAppliedShotIdRef.current === file.id) return;
      lastAppliedShotIdRef.current = file.id;
      if (target === 'retest') return addLiveScreenshot(file);
      if (target === 'bundle' || bundleRef.current !== null) {
        let addedCount = 0;
        let wasDuplicate = false;
        skipNextPersistRef.current = target === 'bundle';
        setBundle((prev) => {
          if (!prev) return prev;
          const existing = prev.files.filter((f) => f.kind === 'screenshot');
          if (existing.some((f) => f.id === file.id)) {
            wasDuplicate = true;
            return prev;
          }
          if (existing.length >= MAX_BUNDLE_SCREENSHOTS) return prev;
          addedCount = existing.length + 1;
          return { ...prev, files: [...prev.files, file] };
        });
        if (!wasDuplicate && addedCount > 0) {
          setSelected((s) => (s.screenshot ? s : { ...s, screenshot: true }));
          notify(`Ekran görüntüsü eklendi (${addedCount}/${MAX_BUNDLE_SCREENSHOTS})`);
        }
        return;
      }
      addLiveScreenshot(file);
    });
    return () => {
      unsubSession?.();
      unsubBug?.();
      unsubShot?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  // Paketlenmeden durmuş yeniden test kaydı (ör. panel kapanırken) kaybolmasın
  const unpackedRetest = Boolean(liveSession.retestIssueKey) && !liveSession.recording;
  useEffect(() => {
    if (unpackedRetest) void bridge.retest?.finish().catch(() => undefined);
  }, [bridge, unpackedRetest]);

  /** Yeniden test kaydının uyarısı bulgu sekmesinde görünmez: bildirim olarak verilir. */
  function alertUser(text: string, tone: InlineAlertState['tone'], retest = Boolean(liveSession.retestIssueKey)) {
    if (retest) notify(text);
    else setInlineAlert({ text, tone });
  }

  async function handleStartLiveSession(retestIssueKey?: string) {
    if (!bridge.startSession) return;
    if (!retestIssueKey) setInlineAlert(null);
    const retest = Boolean(retestIssueKey);
    try {
      const snap = await bridge.startSession(retestIssueKey);
      setLiveSession(snap);
      setLiveScreenshots([]);
      if (!snap.recording || snap.retestIssueKey !== retestIssueKey) {
        alertUser('Canlı kayıt başlatılamadı; aktif sekmeyi kontrol edip tekrar dene.', 'warn', retest);
        return;
      }
      notify('Canlı kayıt başladı — normal testine devam edebilirsin');
    } catch {
      alertUser('Canlı kayıt başlatılamadı; eklenti iznini veya aktif sekmeyi kontrol et.', 'danger', retest);
    }
  }

  async function handleRequestSitePermission() {
    if (!bridge.requestSitePermission) return;
    setInlineAlert(null);
    try {
      const granted = await bridge.requestSitePermission();
      const after = await bridge.getSessionState?.().catch(() => undefined);
      if (after) setLiveSession(after);
      if (granted) {
        notify('Site erişim izni verildi');
      } else {
        alertUser(`Site erişim izni verilmedi; görüntü için ${captureShortcutLabel()} kısayolunu kullan.`, 'warn');
      }
    } catch {
      alertUser(`Site erişim izni istenemedi; görüntü için ${captureShortcutLabel()} kısayolunu kullan.`, 'warn');
    }
  }

  async function handleStopLiveSession() {
    if (!bridge.stopSession || stoppingRef.current) return;
    stoppingRef.current = true;
    setInlineAlert(null);
    try {
      if (liveSession.retestIssueKey) {
        // Yeniden test bulgu paketine dönüşmez: arka plan kendi yerine yazıp `retest.onCaptured` ile bildirir
        setCapturingLive(true);
        await bridge.retest?.finish();
        notify('Kayıt durduruldu');
        return;
      }
      const snap = await bridge.stopSession();
      setLiveSession(snap);
      const hasCapturedData =
        snap.stepsCount + snap.errorsCount + (snap.networkRequestsCount ?? 0) + (snap.screenshotsCount ?? liveScreenshots.length) > 0;
      if (bundleRef.current === null && hasCapturedData && bridge.captureBugNow) {
        setCapturingLive(true);
        try {
          // Durdurmak habersiz yeni ekran görüntüsü almaz; yalnızca toplananlar pakete girer
          const captured = await bridge.captureBugNow({ skipNewScreenshot: true });
          if (captured) {
            await applyCapturedLiveBundle(captured);
            return;
          }
          // Paket başka yoldan (yayın) zaten açıldıysa uyarı gösterilmez
          if (bundleRef.current !== null) return;
          setInlineAlert({
            text: 'Kayıt durduruldu ancak kanıtlar incelemeye açılamadı; dosya bırakarak devam edebilirsin.',
            tone: 'warn',
          });
          return;
        } catch {
          setInlineAlert({
            text: 'Kayıt durduruldu ancak kanıtlar incelemeye açılamadı; tekrar dene.',
            tone: 'warn',
          });
          return;
        } finally {
          setCapturingLive(false);
        }
      }
      notify('Canlı kayıt durduruldu');
    } catch {
      alertUser('Kayıt durdurulurken bağlantı hatası oluştu.', 'warn');
    } finally {
      setCapturingLive(false);
      stoppingRef.current = false;
    }
  }

  /** "Kaydı sil": toplananlar incelemeye alınmadan atılır. */
  async function handleDiscardLiveSession() {
    if (!bridge.discardSession || stoppingRef.current) return;
    stoppingRef.current = true;
    setInlineAlert(null);
    try {
      setLiveSession(await bridge.discardSession());
      setLiveScreenshots([]);
      notify('Kayıt silindi');
    } catch {
      alertUser('Kayıt silinemedi; tekrar dene.', 'warn');
    } finally {
      stoppingRef.current = false;
    }
  }

  async function handleCaptureLiveScreenshot() {
    if (!bridge.captureScreenshot) return;
    if (liveScreenshots.length >= MAX_BUNDLE_SCREENSHOTS) {
      notify(`En fazla ${MAX_BUNDLE_SCREENSHOTS} ekran görüntüsü eklenebilir`);
      return;
    }
    setInlineAlert(null);
    setCapturingLive(true);
    try {
      const res = await bridge.captureScreenshot({ addToSession: true });
      const after = await bridge.getSessionState?.().catch(() => undefined);
      if (after) setLiveSession(after);
      if (res.limitReached) {
        notify(`En fazla ${MAX_BUNDLE_SCREENSHOTS} ekran görüntüsü eklenebilir`);
        return;
      }
      if (!res.file) {
        const issue = res.issue ?? after?.screenshotIssue;
        if (issue && !after) {
          setLiveSession((prev) => ({ ...prev, screenshotIssue: issue }));
        }
        const msg = screenshotIssueMessage(issue) || 'Ekran görüntüsü alınamadı.';
        notify(msg);
        return;
      }
      const capturedFile = res.file;
      lastAppliedShotIdRef.current = capturedFile.id;
      addLiveScreenshot(capturedFile);
    } catch {
      notify('Ekran görüntüsü alınamadı; tekrar dene');
    } finally {
      setCapturingLive(false);
    }
  }

  async function handleRemoveLiveScreenshot(id: string) {
    if (bridge.removeSessionScreenshot) {
      try {
        const remaining = await bridge.removeSessionScreenshot(id);
        setLiveScreenshots(remaining);
        setLiveSession((prev) => ({ ...prev, screenshotsCount: remaining.length }));
        notify('Ekran görüntüsü kaldırıldı');
        return;
      } catch {
        // yerel listeden yine de çıkar
      }
    }
    setLiveScreenshots(liveScreenshotsRef.current.filter((f) => f.id !== id));
    notify('Ekran görüntüsü kaldırıldı');
  }

  async function handleCaptureBundleScreenshot() {
    if (!bridge.captureScreenshot || !bundle) return;
    if (screenshotFilesCount >= MAX_BUNDLE_SCREENSHOTS) {
      setInlineAlert({
        text: `En fazla ${MAX_BUNDLE_SCREENSHOTS} ekran görüntüsü eklenebilir; öncekilerden birini çıkarıp yenisini ekleyebilirsin.`,
        tone: 'warn',
      });
      return;
    }
    setInlineAlert(null);
    setCapturingLive(true);
    try {
      const res = await bridge.captureScreenshot({ addToSession: false });
      const after = await bridge.getSessionState?.().catch(() => undefined);
      if (after) setLiveSession(after);
      if (!res.file) {
        const issue = res.issue ?? after?.screenshotIssue;
        const msg = screenshotIssueMessage(issue) || 'Ekran görüntüsü alınamadı.';
        setInlineAlert({
          text: msg,
          tone: 'warn',
          ...(issue === 'permission-required' && bridge.requestSitePermission
            ? { actionLabel: 'Site izni ver', onAction: () => void handleRequestSitePermission() }
            : {}),
        });
        return;
      }
      const capturedFile = res.file;
      lastAppliedShotIdRef.current = capturedFile.id;
      let nextCount = screenshotFilesCount + 1;
      setBundle((prev) => {
        if (!prev) return prev;
        const existing = prev.files.filter((f) => f.kind === 'screenshot');
        if (existing.some((f) => f.id === capturedFile.id) || existing.length >= MAX_BUNDLE_SCREENSHOTS) {
          return prev;
        }
        nextCount = existing.length + 1;
        return { ...prev, files: [...prev.files, capturedFile] };
      });
      setSelected((s) => (s.screenshot ? s : { ...s, screenshot: true }));
      notify(`Ekran görüntüsü eklendi (${nextCount}/${MAX_BUNDLE_SCREENSHOTS})`);
    } catch {
      setInlineAlert({ text: 'Ekran görüntüsü alınamadı; tekrar dene.', tone: 'warn' });
    } finally {
      setCapturingLive(false);
    }
  }

  async function handleCaptureLiveBug() {
    if (!bridge.captureBugNow) return;
    setInlineAlert(null);
    setCapturingLive(true);
    try {
      const captured = await bridge.captureBugNow();
      if (!captured) {
        setInlineAlert({
          text: 'Aktif sekmeden bulgu yakalanamadı; dosya bırakarak devam edebilirsin.',
          tone: 'warn',
        });
        return;
      }
      await applyCapturedLiveBundle(captured);
    } catch {
      setInlineAlert({
        text: 'Bulgu yakalama sırasında hata oluştu; tekrar dene veya dosya ekle.',
        tone: 'danger',
      });
    } finally {
      setCapturingLive(false);
    }
  }

  /** "Yeni kayıt": önceki yakalama/görsel kimlikleri unutulur ve oturum görselleri atılır. */
  function resetLiveForNewRecord() {
    lastSavedReview.current = null;
    lastAppliedCaptureIdRef.current = null;
    lastAppliedShotIdRef.current = null;
    // Süren kaydın kareleri silinen pakete değil kayda aittir
    if (!liveSession.recording) setLiveScreenshots([]);
  }

  return {
    liveSession,
    liveScreenshots,
    capturingLive,
    handleStartLiveSession,
    handleStopLiveSession,
    handleDiscardLiveSession,
    handleRequestSitePermission,
    handleCaptureLiveScreenshot,
    handleRemoveLiveScreenshot,
    handleCaptureBundleScreenshot,
    handleCaptureLiveBug,
    resetLiveForNewRecord,
  };
}
