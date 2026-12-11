// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { EvidenceFile } from '@qa-copilot/core';
import type { BlurModalProps } from '../components/BlurModal.js';
import { ScreenshotEditorModal } from '../components/ScreenshotEditorModal.js';

const opened = vi.hoisted(() => ({ props: null as BlurModalProps | null, layer: undefined as EvidenceFile['highlightLayer'] }));
vi.mock('../components/BlurModal.js', () => ({
  BlurModal: (props: BlurModalProps) => {
    opened.props = props;
    return (
      <button type="button" onClick={() => props.onSave('data:image/png;base64,WUVOSQ==', 1, {
        blurredAreasCount: 1, highlightedAreasCount: 0, ...(opened.layer ? { highlightLayer: opened.layer } : {}),
      })}>kaydet</button>
    );
  },
}));

afterEach(cleanup);

const file = {
  id: 'shot', name: 'a.png', kind: 'screenshot' as const, mimeType: 'image/png', sizeBytes: 3, blurredAreasCount: 2,
  dataUrl: 'data:image/png;base64,VlVSR1VMVQ==',
  highlightLayer: { baseDataUrl: 'data:image/png;base64,VEFCQU4=', areas: [{ x: 1, y: 2, w: 30, h: 40 }] },
};

function edit(layer?: EvidenceFile['highlightLayer']) {
  opened.layer = layer;
  const onSave = vi.fn();
  render(<ScreenshotEditorModal file={file} onSave={onSave} onClose={() => {}} notify={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'kaydet' }));
  return onSave.mock.calls[0]![0] as EvidenceFile;
}

it('vurgulu görselde düzenleyici vurgusuz tabanı ve silinebilir vurguları açar', () => {
  edit();
  expect(opened.props).toMatchObject({ imageDataUrl: file.highlightLayer.baseDataUrl, highlights: file.highlightLayer.areas });
});

it('vurgu silinip kaydedilince eski taban dosyada kalmaz; gizlenen alan sayısı birikir', () => {
  const saved = edit();
  expect(saved).not.toHaveProperty('highlightLayer');
  expect(saved).toMatchObject({ dataUrl: 'data:image/png;base64,WUVOSQ==', blurredAreasCount: 3 });
});

it('kalan vurgunun yeni tabanı saklanır', () => {
  const layer = { baseDataUrl: 'data:image/png;base64,WUVOSVRBQkFO', areas: [{ x: 5, y: 5, w: 10, h: 10 }] };
  expect(edit(layer).highlightLayer).toEqual(layer);
});
