import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { HighlightLayer } from '@qa-copilot/core';
import { Check, EyeOff, Square, Undo2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { isMacPlatform } from '../platform.js';
import { ConfirmDialog } from './ConfirmDialog.js';

export type AnnotationTool = 'blur' | 'highlight';

export interface CanvasAnnotation {
  tool: AnnotationTool;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BlurModalSaveSummary {
  blurredAreasCount: number;
  /** Bu düzenlemede eklenen vurgular. */
  highlightedAreasCount: number;
  /** Görselde vurgu kaldıysa vurgusuz (ama gizlenmiş) hâli ve çerçeveleri. */
  highlightLayer?: HighlightLayer;
}

export interface BlurModalProps {
  /** Önceki vurgular verildiyse görselin vurgusuz hâli. */
  imageDataUrl: string;
  /** Daha önce kaydedilen, silinebilir vurgular. */
  highlights?: HighlightLayer['areas'] | undefined;
  onClose: () => void;
  /**
   * 2. parametre geriye dönük uyumluluk için YALNIZCA gizlenen (blur) alan sayısını döner;
   * vurgulanan çerçeveler gizlilik sayacını şişirmez (özet 3. parametrede verilir).
   */
  onSave: (redactedDataUrl: string, blurredAreasCount: number, summary?: BlurModalSaveSummary) => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const MIN_SELECTION_SIDE = 6;
/** Kaydedilen görselin uzun kenarı bunu aşmaz; daha küçük görsel özgün boyutunda kalır. */
const MAX_IMAGE_SIDE = 2560;
const ZOOM_LEVELS = [1, 1.5, 2, 3, 4] as const;
const TOO_SMALL = 'Seçim çok küçük. Daha geniş bir alan sürükle.';
const IMAGE_TOOLS = [
  {
    id: 'blur', label: 'Gizle', description: 'Hassas bilgiyi kapatır.',
    instruction: 'Gizlemek istediğin alanı sürükleyerek seç.', icon: EyeOff,
  },
  {
    id: 'highlight', label: 'Vurgula', description: 'Hata bölgesini çerçeveler.',
    instruction: 'Hata bölgesinde sürükleyerek bir çerçeve çiz.', icon: Square,
  },
] as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function formatZoom(value: number): string {
  return `${value.toLocaleString('tr-TR')}×`;
}

function readThemeToken(name: string): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') return '';
  return window.getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * Odaklı Görsel Düzenleme (Gizle & Vurgula) Modalı.
 * - "Gizle": seçilen alan HTML5 Canvas üzerinde geri alınamaz biçimde tek renkle kapatılır
 *   ve yeni PNG olarak dışa aktarılır (EXIF metadata otomatik silinir).
 * - "Vurgula": hata bölgesini çift halkalı yüksek kontrastlı çerçeveyle işaretler.
 * - İşaretçiyle sürükleme, klavyeyle alan seçimi, Tab odak hapsi ve Ctrl/⌘+Z geri alma destekli.
 * - Sıfır sabit hex renk: tüm çizim renkleri tokens.css değişkenlerinden okunur.
 */
export function BlurModal({ imageDataUrl, highlights, onClose, onSave }: BlurModalProps) {
  const editorId = useId();
  const modalRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [imageStatus, setImageStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [tool, setTool] = useState<AnnotationTool>('blur');
  const [savedHighlights] = useState<CanvasAnnotation[]>(() =>
    (highlights ?? []).map((area) => ({ tool: 'highlight', ...area })));
  const [{ annotations, past }, setEdits] = useState<{ annotations: CanvasAnnotation[]; past: CanvasAnnotation[][] }>(
    { annotations: savedHighlights, past: [] },
  );
  const [zoomIndex, setZoomIndex] = useState(0);
  const [confirmClose, setConfirmClose] = useState(false);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const zoom = ZOOM_LEVELS[zoomIndex]!;
  /** Pencereye sığan genişlik; yakınlaştırma bunun katıdır. */
  const fitWidth = useRef(0);
  const [draftRect, setDraftRect] = useState<CanvasAnnotation | null>(null);
  const [keyboardRect, setKeyboardRect] = useState<CanvasAnnotation | null>(null);
  const [announcement, setAnnouncement] = useState('');
  /** Son sürükleme kullanılamayacak kadar küçüktü: yönerge satırı bunu söyler. */
  const [tooSmall, setTooSmall] = useState(false);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const undoShortcutLabel = isMacPlatform() ? '⌘Z' : 'Ctrl+Z';

  // onClose çoğu zaman satır içi bir fonksiyondur (her render'da yeni kimlik). Efekt ona bağlanırsa üst bileşenin
  // her yeniden render'ında (ör. toast kapanışı) odak yeniden Kapat düğmesine sıçrar: güncel değeri ref'te tut.
  // Kaydedilmemiş değişiklik varsa pencere sormadan kapanmaz.
  const changed = annotations.length !== savedHighlights.length
    || annotations.some((item, index) => item !== savedHighlights[index]);
  const requestClose = () => changed ? setConfirmClose(true) : onClose();
  const requestCloseRef = useRef(requestClose);
  const confirmCloseRef = useRef(confirmClose);
  useEffect(() => {
    requestCloseRef.current = requestClose;
    confirmCloseRef.current = confirmClose;
  });

  // Odak yönetimi: açılışta modal içine odaklan, Escape ile kapat, Tab ile odak hapsi kur,
  // Ctrl/⌘+Z ile son işlemi geri al, kapanışta eski odağı geri ver. Yalnızca mount/unmount'ta çalışır.
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();

    function onKeyDown(e: KeyboardEvent) {
      // Kapatma onayı açıkken klavye onundur
      if (confirmCloseRef.current) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        requestCloseRef.current();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (e.key === 'Tab' && modalRef.current) {
        const focusables = Array.from(
          modalRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        );
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus?.();
    };
  }, []);

  useEffect(() => {
    imgRef.current = null;
    setImageStatus('loading');
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setImageStatus('ready');
    };
    img.onerror = () => setImageStatus('unavailable');
    img.src = imageDataUrl;
    return () => {
      img.onload = null;
      img.onerror = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageDataUrl]);

  useEffect(() => {
    drawCanvas(annotations, draftRect ?? keyboardRect);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annotations, draftRect, keyboardRect, imageStatus]);

  function scrollToCenter(center: { x: number; y: number }) {
    const frame = frameRef.current;
    if (!frame) return;
    frame.scrollLeft = center.x * frame.scrollWidth - frame.clientWidth / 2;
    frame.scrollTop = center.y * frame.scrollHeight - frame.clientHeight / 2;
  }

  // Yakınlaştırınca görünümün ortası, klavyeyle seçerken seçim görünür kalır
  const viewCenter = useRef({ x: 0.5, y: 0.5 });
  useLayoutEffect(() => scrollToCenter(viewCenter.current), [zoom]);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !keyboardRect) return;
    scrollToCenter({
      x: (keyboardRect.x + keyboardRect.w / 2) / canvas.width,
      y: (keyboardRect.y + keyboardRect.h / 2) / canvas.height,
    });
  }, [keyboardRect]);

  function changeZoom(delta: 1 | -1) {
    const next = clamp(zoomIndex + delta, 0, ZOOM_LEVELS.length - 1);
    const frame = frameRef.current;
    const canvas = canvasRef.current;
    if (next === zoomIndex || !frame || !canvas) return;
    if (zoom === 1) {
      fitWidth.current = canvas.getBoundingClientRect().width;
      viewCenter.current = { x: 0.5, y: 0.5 };
    } else {
      viewCenter.current = {
        x: (frame.scrollLeft + frame.clientWidth / 2) / frame.scrollWidth,
        y: (frame.scrollTop + frame.clientHeight / 2) / frame.scrollHeight,
      };
    }
    setZoomIndex(next);
    setAnnouncement(`Yakınlaştırma ${formatZoom(ZOOM_LEVELS[next]!)}`);
  }

  function drawHighlightRect(
    ctx: CanvasRenderingContext2D,
    cw: number,
    r: CanvasAnnotation,
    isPreview: boolean,
  ) {
    const danger = readThemeToken('--status-danger');
    const halo = readThemeToken('--focus-ring-gap');
    const lineWidth = Math.max(3, Math.round(cw / 260));

    if (isPreview && danger) {
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = danger;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.restore();
    }
    if (halo) {
      ctx.strokeStyle = halo;
      ctx.lineWidth = lineWidth + 2;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    }
    if (danger) {
      ctx.strokeStyle = danger;
      ctx.lineWidth = lineWidth;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    }
  }

  function drawCanvas(current: CanvasAnnotation[], preview: CanvasAnnotation | null) {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.width, img.height));
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));

    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    // Önce tüm kalıcı gizlemeler, ardından vurgu çerçeveleri çizilir. Alan tek renkle kapatılır: blok bulanıklaştırma
    // büyük yazıda okunabilir iz bırakıyordu. Tema değişkeni okunamasa da alan açık kalmaz.
    ctx.fillStyle = readThemeToken('--canvas-conceal') || 'black';
    for (const item of current) {
      if (item.tool === 'blur') {
        ctx.fillRect(item.x, item.y, item.w, item.h);
      }
    }
    for (const item of current) {
      if (item.tool === 'highlight') {
        drawHighlightRect(ctx, canvas.width, item, false);
      }
    }

    if (preview) {
      if (preview.tool === 'highlight') {
        drawHighlightRect(ctx, canvas.width, preview, true);
      } else {
        const overlay = readThemeToken('--canvas-overlay');
        const stroke = readThemeToken('--canvas-stroke');
        if (overlay) {
          ctx.fillStyle = overlay;
          ctx.fillRect(preview.x, preview.y, preview.w, preview.h);
        }
        if (stroke) {
          ctx.strokeStyle = stroke;
          ctx.lineWidth = Math.max(2, Math.round(canvas.width / 400));
          ctx.strokeRect(preview.x, preview.y, preview.w, preview.h);
        }
      }
    }
  }

  /** Seçimin görselin içinde kalan kısmı; işlenemeyecek kadar küçükse null (gizlendi sayılmaz). */
  function clipToImage(area: CanvasAnnotation): CanvasAnnotation | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const x = clamp(Math.round(area.x), 0, canvas.width);
    const y = clamp(Math.round(area.y), 0, canvas.height);
    const w = clamp(Math.round(area.x + area.w), 0, canvas.width) - x;
    const h = clamp(Math.round(area.y + area.h), 0, canvas.height) - y;
    return w < MIN_SELECTION_SIDE || h < MIN_SELECTION_SIDE ? null : { tool: area.tool, x, y, w, h };
  }

  function getPoint(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const box = canvas.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return { x: 0, y: 0 };
    return {
      x: (e.clientX - box.left) * (canvas.width / box.width),
      y: (e.clientY - box.top) * (canvas.height / box.height),
    };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    cancelKeyboardSelection();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const pt = getPoint(e);
    dragStart.current = pt;
    setTooSmall(false);
    setDraftRect({ tool, x: pt.x, y: pt.y, w: 0, h: 0 });
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!dragStart.current) return;
    const pt = getPoint(e);
    setDraftRect({
      tool,
      x: Math.min(dragStart.current.x, pt.x),
      y: Math.min(dragStart.current.y, pt.y),
      w: Math.abs(pt.x - dragStart.current.x),
      h: Math.abs(pt.y - dragStart.current.y),
    });
  }

  function finishPointerDrag(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!dragStart.current) return;
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      // Zaten bırakılmışsa yoksay
    }
    dragStart.current = null;
    const area = draftRect && clipToImage(draftRect);
    if (area) {
      addAnnotation(area);
    } else {
      setTooSmall(true);
      setAnnouncement(TOO_SMALL);
    }
    setDraftRect(null);
  }

  function edit(next: CanvasAnnotation[]) {
    setEdits((prev) => ({ annotations: next, past: [...prev.past, prev.annotations] }));
  }

  function removeHighlight(item: CanvasAnnotation) {
    edit(annotations.filter((other) => other !== item));
    setAnnouncement('Vurgu silindi.');
    frameRef.current?.focus();
  }

  function addAnnotation(area: CanvasAnnotation) {
    edit([...annotations, area]);
    setTooSmall(false);
    setAnnouncement(area.tool === 'blur' ? 'Gizlenecek alan eklendi.' : 'Vurgu çerçevesi eklendi.');
  }

  function cancelKeyboardSelection() {
    if (!keyboardRect) return;
    setKeyboardRect(null);
    setAnnouncement('Seçim iptal edildi.');
  }

  function handleSelectionKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey || dragStart.current) return;
    const canvas = canvasRef.current;
    if (!canvas || !imgRef.current) return;
    const { width, height } = canvas;
    if (width < MIN_SELECTION_SIDE || height < MIN_SELECTION_SIDE) return;

    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;
      if (keyboardRect) {
        addAnnotation(keyboardRect);
        setKeyboardRect(null);
      } else {
        const w = Math.max(MIN_SELECTION_SIDE, Math.round(width / 4));
        const h = Math.max(MIN_SELECTION_SIDE, Math.round(height / 4));
        setKeyboardRect({ tool, x: Math.floor((width - w) / 2), y: Math.floor((height - h) / 2), w, h });
        setAnnouncement('Seçim başladı.');
      }
      return;
    }
    if (!keyboardRect) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancelKeyboardSelection();
      return;
    }

    const stepX = Math.max(1, Math.round(width / 60));
    const stepY = Math.max(1, Math.round(height / 60));
    const dx = e.key === 'ArrowLeft' ? -stepX : e.key === 'ArrowRight' ? stepX : 0;
    const dy = e.key === 'ArrowUp' ? -stepY : e.key === 'ArrowDown' ? stepY : 0;
    if (dx === 0 && dy === 0) return;
    e.preventDefault();

    if (e.shiftKey) {
      setKeyboardRect({
        ...keyboardRect,
        w: clamp(keyboardRect.w + dx, MIN_SELECTION_SIDE, width - keyboardRect.x),
        h: clamp(keyboardRect.h + dy, MIN_SELECTION_SIDE, height - keyboardRect.y),
      });
    } else {
      setKeyboardRect({
        ...keyboardRect,
        x: clamp(keyboardRect.x + dx, 0, width - keyboardRect.w),
        y: clamp(keyboardRect.y + dy, 0, height - keyboardRect.h),
      });
    }
  }

  function handleUndo() {
    setEdits((prev) => {
      const previous = prev.past.at(-1);
      if (!previous) return prev;
      setAnnouncement('Son işlem geri alındı.');
      return { annotations: previous, past: prev.past.slice(0, -1) };
    });
  }

  const blurAreas = annotations.filter((a) => a.tool === 'blur');
  const highlightAreas = annotations.filter((a) => a.tool === 'highlight');
  const blurredCount = blurAreas.length;
  const highlightedCount = highlightAreas.filter((a) => !savedHighlights.includes(a)).length;
  const removedCount = savedHighlights.filter((a) => !annotations.includes(a)).length;
  const canSave = imageStatus === 'ready' && changed;
  const pendingSummary = [
    blurredCount > 0 ? `${blurredCount} alan gizlenecek` : '',
    highlightedCount > 0 ? `${highlightedCount} alan vurgulanacak` : '',
    removedCount > 0 ? `${removedCount} vurgu silinecek` : '',
  ].filter(Boolean).join(', ');

  function handleSave() {
    const canvas = canvasRef.current;
    if (!canvas || !canSave) return;
    const exportWith = (items: CanvasAnnotation[]) => {
      drawCanvas(items, null);
      return canvas.toDataURL('image/png');
    };
    // Vurgusuz taban da gizlenmiş görseldir: silinen vurgunun altından özgün piksel çıkmaz
    const baseDataUrl = highlightAreas.length > 0 ? exportWith(blurAreas) : '';
    const dataUrl = exportWith(annotations);
    onSave(dataUrl, blurredCount, {
      blurredAreasCount: blurredCount,
      highlightedAreasCount: highlightedCount,
      ...(baseDataUrl ? { highlightLayer: { baseDataUrl, areas: highlightAreas.map(({ x, y, w, h }) => ({ x, y, w, h })) } } : {}),
    });
  }

  return (
    <div
      className="qc-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${editorId}-title`}
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div className="qc-modal" ref={modalRef}>
        <div className="qc-modal-head">
          <h2 id={`${editorId}-title`} className="qc-h2">Görseli düzenle</h2>
          <button
            ref={closeBtnRef}
            type="button"
            className="qc-btn qc-btn-sm qc-btn-ghost"
            onClick={requestClose}
            aria-label="Kapat"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="qc-modal-body">
          <div className="qc-image-tools" role="group" aria-label="Görsel araçları">
            {IMAGE_TOOLS.map(({ id, label, description, icon: Icon }) => {
              const selected = tool === id;
              const labelId = `${editorId}-${id}-label`;
              const descriptionId = `${editorId}-${id}-description`;
              return (
                <button
                  key={id}
                  type="button"
                  className="qc-image-tool"
                  aria-pressed={selected}
                  aria-labelledby={labelId}
                  aria-describedby={descriptionId}
                  onClick={() => {
                    setTool(id);
                    setTooSmall(false);
                    setAnnouncement(`${label} aracı seçildi.`);
                  }}
                >
                  <span className="qc-row-title" id={labelId}>
                    <Icon size={16} aria-hidden="true" /> {label}
                    {selected && <Check size={14} className="qc-image-tool-check" aria-hidden="true" />}
                  </span>
                  <span className="qc-image-hint" id={descriptionId}>{description}</span>
                </button>
              );
            })}
          </div>

          <div className="qc-image-editor-bar">
            <p id={`${editorId}-instruction`} className="qc-image-hint">
              {tooSmall ? TOO_SMALL : IMAGE_TOOLS.find((option) => option.id === tool)?.instruction}
            </p>
            <div className="qc-row-center" role="group" aria-label="Yakınlaştırma">
              <button type="button" className="qc-icon-btn" aria-label="Uzaklaştır" title="Uzaklaştır"
                disabled={imageStatus !== 'ready' || zoomIndex === 0} onClick={() => changeZoom(-1)}>
                <ZoomOut size={16} aria-hidden="true" />
              </button>
              <span className="qc-num qc-image-hint">{formatZoom(zoom)}</span>
              <button type="button" className="qc-icon-btn" aria-label="Yakınlaştır" title="Yakınlaştır"
                disabled={imageStatus !== 'ready' || zoomIndex === ZOOM_LEVELS.length - 1} onClick={() => changeZoom(1)}>
                <ZoomIn size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div
            ref={frameRef}
            className="qc-canvas-frame"
            role="group"
            aria-label="Görsel alan seçimi"
            aria-describedby={`${editorId}-instruction ${editorId}-keys`}
            tabIndex={imageStatus === 'ready' ? 0 : undefined}
            onKeyDown={handleSelectionKeyDown}
            onBlur={cancelKeyboardSelection}
          >
            {imageStatus !== 'ready' && (
              <p className="qc-image-hint qc-card-pad" role="status">
                {imageStatus === 'loading' ? 'Görsel yükleniyor…' : 'Görsel açılamadı. Görseli yeniden ekle.'}
              </p>
            )}
            <canvas
              ref={canvasRef}
              className={`qc-canvas${zoom > 1 ? ' qc-canvas-zoomed' : ''}`}
              style={zoom > 1 ? { width: fitWidth.current * zoom } : undefined}
              hidden={imageStatus !== 'ready'}
              role="img"
              aria-label="Ekran görüntüsü önizlemesi"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishPointerDrag}
              onPointerCancel={() => {
                dragStart.current = null;
                setDraftRect(null);
              }}
            />
          </div>

          {highlightAreas.length > 0 && (
            <div className="qc-wrap-row" role="group" aria-label="Vurgular">
              {highlightAreas.map((item, index) => (
                <button key={`${item.x}-${item.y}-${item.w}-${item.h}-${index}`} type="button" className="qc-btn qc-btn-sm"
                  aria-label={`Vurgu ${index + 1}, sil`} onClick={() => removeHighlight(item)}>
                  Vurgu {index + 1} <X size={14} aria-hidden="true" />
                </button>
              ))}
            </div>
          )}

          <details className="qc-image-editor-keys">
            <summary className="qc-image-hint" tabIndex={0}>Klavye ile alan seçme</summary>
            <p id={`${editorId}-keys`} className="qc-image-hint">
              Görüntüye Tab ile geç. Enter ile seçime başla, oklarla taşı ve Shift + oklarla boyutlandır. Enter ile alanı ekle.
            </p>
          </details>
        </div>

        <div className="qc-image-editor-footer qc-wrap-row">
          {pendingSummary && (
            <div className="qc-image-edit-summary">
              <p className="qc-m-0">{pendingSummary}</p>
              {blurredCount > 0 && <p className="qc-image-hint">Kaydedilen gizleme kalıcıdır.</p>}
            </div>
          )}
          <div className="qc-wrap-row">
            <button
              type="button"
              className="qc-btn qc-btn-ghost"
              disabled={past.length === 0}
              onClick={handleUndo}
              title={`Son işlemi geri al (${undoShortcutLabel})`}
            >
              <Undo2 size={14} aria-hidden="true" /> Geri al
            </button>
            <button type="button" className="qc-btn qc-btn-primary" disabled={!canSave} onClick={handleSave}>
              Kaydet
            </button>
          </div>
        </div>
        <div className="qc-sr-only" role="status" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>
      </div>
      {confirmClose && (
        <ConfirmDialog
          title="Kaydetmeden kapatılsın mı?"
          description="Bu görselde yaptığın değişiklikler silinir."
          confirmLabel="Kaydetmeden kapat"
          onCancel={() => setConfirmClose(false)}
          onConfirm={onClose}
        />
      )}
    </div>
  );
}
