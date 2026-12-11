// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../AppShell.js';
import { DEFAULT_UI_PREFERENCES, type HostBridge, type UiPreferences } from '../host-bridge.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

afterEach(cleanup);

const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const pngBytes = () => Uint8Array.from(atob(PNG_B64), (c) => c.charCodeAt(0));
const flush = () => new Promise((r) => setTimeout(r, 40));

function makeBridge(prefs: Partial<UiPreferences> = {}) {
  let p: UiPreferences = { ...DEFAULT_UI_PREFERENCES, ...prefs };
  const copyText = vi.fn().mockResolvedValue(true);
  const bridge: HostBridge = {
    mode: 'web',
    copyText,
    downloadBinary: vi.fn(),
    loadPreferences: () => p,
    savePreferences: (n) => {
      p = n;
    },
  };
  return { bridge, copyText };
}

function fileInputs(container: HTMLElement) {
  const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"]');
  return { any: inputs[0]!, image: inputs[1]! };
}

function pasteOn(target: EventTarget, text: string, files: File[] = []) {
  const ev = new Event('paste', { bubbles: true });
  Object.defineProperty(ev, 'clipboardData', { value: { files, getData: () => text } });
  target.dispatchEvent(ev);
}

/** Minimal geçerli yapılı JPEG: SOI, APP1 (EXIF + GPS), DQT, SOS, veri, EOI. */
function jpegWithExif(secret: string): Uint8Array<ArrayBuffer> {
  const exif = new TextEncoder().encode(`Exif\0\0${secret}`);
  const app1Len = exif.length + 2;
  return Uint8Array.from([
    0xff, 0xd8,
    0xff, 0xe1, app1Len >> 8, app1Len & 0xff, ...exif,
    0xff, 0xdb, 0x00, 0x04, 0x00, 0x01,
    0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0x33,
    0xff, 0xd9,
  ]);
}

describe('AppShell — kanıt alımı (dosya, yapıştırma) güvenlik ve hata sözleşmesi', () => {
  it('dosya seçici iOS çökme raporlarını ve Android logcat dosyalarını listeler', () => {
    const { bridge } = makeBridge();
    const { container } = render(<AppShell bridge={bridge} />);
    expect(fileInputs(container).any.accept.split(',')).toEqual(expect.arrayContaining(['.ips', '.crash', '.logcat']));
  });

  it('Yakala adımında sayfanın herhangi bir yerine bırakılan dosya eklenir; diğer adımda eklenmez', async () => {
    const user = userEvent.setup();
    const { bridge } = makeBridge();
    const { container } = render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle()} />);
    const drag = (type: string, file?: File) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      const dataTransfer = { types: ['Files'], files: file ? [file] : [], dropEffect: '' };
      Object.defineProperty(ev, 'dataTransfer', { value: dataTransfer });
      fireEvent(screen.getByRole('main'), ev);
      return { ev, dataTransfer };
    };
    const over = drag('dragover');
    expect(over.ev.defaultPrevented).toBe(true);
    expect(over.dataTransfer.dropEffect).toBe('copy');
    expect(screen.getByText('Eklemek için dosyayı bırak.')).toBeVisible();
    expect(container.querySelector('.qc-card.is-dragover')).not.toBeNull();
    drag('drop', new File(['sepet notu'], 'birakilan.txt', { type: 'text/plain' }));
    expect(await screen.findByText('birakilan.txt')).toBeVisible();
    expect(screen.queryByText('Eklemek için dosyayı bırak.')).toBeNull();

    await user.click(screen.getAllByRole('button', { name: /^Kontrol Et/ })[0]!);
    const blocked = drag('dragover');
    expect(blocked.ev.defaultPrevented).toBe(true); // dosya sekmede açılıp paneli kapatmaz
    expect(blocked.dataTransfer.dropEffect).toBe('none');
    drag('drop', new File(['x'], 'ikinci.txt', { type: 'text/plain' }));
    await user.click(screen.getByRole('button', { name: /^Yakala/ }));
    await flush();
    expect(screen.queryByText('ikinci.txt')).toBeNull();
  });

  it('yapıştırma kutusundaki "Kanıta ekle" birincil değildir ve boşken kapalıdır', async () => {
    const user = userEvent.setup();
    const { bridge } = makeBridge();
    const { container } = render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle()} />);
    await user.click(screen.getByRole('button', { name: 'cURL veya log metni yapıştır' }));
    const add = screen.getByRole('button', { name: 'Kanıta ekle' });
    expect(add).toBeDisabled();
    expect(container.querySelectorAll('.qc-btn-primary')).toHaveLength(1);
    await user.type(screen.getByLabelText('cURL, HAR JSON veya Logcat metni'), 'bir not');
    expect(add).toBeEnabled();
  });

  it('HAR istek seçimi, dosya özellikle seçilene kadar diğer çağrıları isteme taşımaz', async () => {
    const user = userEvent.setup();
    const { bridge, copyText } = makeBridge({ llmProvider: 'byo-chat' });
    const { container } = render(<AppShell bridge={bridge} />);
    const entries = ['ignore-this-call', 'selected-stock'].map((path) => ({
      request: { method: 'GET', url: `https://test.example/api/${path}` },
      response: { status: 200, content: { text: JSON.stringify({ item: path, email: 'testci@example.test' }) } },
    }));
    fireEvent.change(fileInputs(container).any, {
      target: { files: [new File([JSON.stringify({ log: { entries } })], 'stock.har', { type: 'application/json' })] },
    });
    const file = await screen.findByRole('checkbox', { name: 'stock.har dosyasını pakete ekle' });
    expect(file).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Ağ isteklerini incele' }));
    await user.click(screen.getByRole('checkbox', { name: /GET.*selected-stock/ }));
    await user.click(screen.getByRole('button', { name: /^Bulgu Kaydı/ }));
    await user.click(screen.getByRole('button', { name: 'İstem kopyala' }));
    const selectedPrompt = copyText.mock.lastCall?.[0];
    expect(selectedPrompt).toContain('selected-stock');
    expect(selectedPrompt).toContain('[REDACTED:EMAIL_1]');
    expect(selectedPrompt).not.toContain('ignore-this-call');
    expect(selectedPrompt).not.toContain('testci@example.test');

    await user.click(screen.getByRole('button', { name: /^Yakala/ }));
    await user.click(screen.getByRole('checkbox', { name: 'stock.har dosyasını pakete ekle' }));
    await user.click(screen.getByRole('button', { name: /^Bulgu Kaydı/ }));
    await user.click(screen.getByRole('button', { name: /^(İstem kopyala|Kopyalandı)$/ }));
    const withFile = copyText.mock.lastCall?.[0];
    expect(withFile).toContain('ignore-this-call');
    expect(withFile).not.toContain('testci@example.test');
  });

  it('yüklenen görselden EXIF/GPS yüklenir yüklenmez silinir, görselin kendisi korunur', async () => {
    const gpsMarker = 'GPS konum isareti ve cihaz bilgisi';
    const { bridge } = makeBridge();
    const { container } = render(<AppShell bridge={bridge} />);
    fireEvent.change(fileInputs(container).image, {
      target: { files: [new File([jpegWithExif(gpsMarker)], 'foto.jpg', { type: 'image/jpeg' })] },
    });
    await waitFor(() => expect(container.querySelector('img[src^="data:image/jpeg"]')).not.toBeNull());
    const src = container.querySelector('img[src^="data:image/jpeg"]')!.getAttribute('src')!;
    const decoded = atob(src.split(',')[1]!);
    expect(decoded).not.toContain('Exif');
    expect(decoded).not.toContain(gpsMarker);
    // piksel/tarama verisi (SOS ... EOI) dokunulmadan kalır
    expect(decoded.endsWith('\x11\x22\x33\xff\xd9')).toBe(true);
  });

  it('ekran görüntüsü üst sınırı (8) aşılınca yeni görsel eklenmez ve uyarı verir', async () => {
    const { bridge } = makeBridge();
    const { container } = render(<AppShell bridge={bridge} />);
    const { image } = fileInputs(container);
    for (let i = 1; i <= 8; i++) {
      fireEvent.change(image, { target: { files: [new File([pngBytes()], `s${i}.png`, { type: 'image/png' })] } });
      await flush();
    }
    expect(screen.getByText(/Ekran görüntüleri \(8\)/)).toBeInTheDocument();
    fireEvent.change(image, { target: { files: [new File([pngBytes()], 's9.png', { type: 'image/png' })] } });
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('En fazla 8 ekran görüntüsü eklenebilir');
    expect(screen.getByText(/Ekran görüntüleri \(8\)/)).toBeInTheDocument();
    expect(screen.queryByText(/Ekran görüntüleri \(9\)/)).toBeNull();
  });

  it('aynı anda seçilen görsellerin hepsi eklenir; sınır dolmadıkça uyarı çıkmaz', async () => {
    const { bridge } = makeBridge();
    const { container } = render(<AppShell bridge={bridge} />);
    const files = ['a', 'b', 'c'].map((name) => new File([pngBytes()], `${name}.png`, { type: 'image/png' }));
    fireEvent.change(fileInputs(container).image, { target: { files } });
    expect(await screen.findByText('Ekran görüntüleri (3)')).toBeInTheDocument();
    await flush();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('tek seçimde sınır aşılırsa ilk sekiz görsel eklenir ve uyarı bir kez görünür', async () => {
    const { bridge } = makeBridge();
    const { container } = render(<AppShell bridge={bridge} />);
    const files = Array.from({ length: 10 }, (_, i) => new File([pngBytes()], `s${i}.png`, { type: 'image/png' }));
    fireEvent.change(fileInputs(container).image, { target: { files } });
    expect(await screen.findByText('Ekran görüntüleri (8)')).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('En fazla 8 ekran görüntüsü eklenebilir');
  });

  it('Kontrol Et ve Bulgu Kaydı adımlarında yapıştırma paketi değiştirmez; nereye ekleneceği söylenir', async () => {
    const { bridge } = makeBridge();
    const bundle = createSampleEvidenceBundle();
    render(<AppShell bridge={bridge} initialBundle={bundle} />);
    for (const name of [/^Kontrol Et/, /Bulgu kaydını hazırla/]) {
      await userEvent.click(screen.getAllByRole('button', { name }).at(-1)!);
      const heading = screen.getByRole('heading', { level: 1 }).textContent;
      pasteOn(document.body, `curl 'https://api.shop.test/v1/yeni' -H 'Accept: application/json'`);
      await flush();
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(heading);
      expect(screen.getByText('Kanıt eklemek için ilk adıma dön')).toBeInTheDocument();
    }
  });

  it('Yeni kayıt onayı açıkken yapıştırma yok sayılır', async () => {
    const { bridge } = makeBridge();
    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Yeni kayıt' }));
    pasteOn(window, `curl 'https://api.shop.test/v1/yeni' -X POST`);
    await flush();
    await userEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    expect(screen.queryByText(/^\d+ ek dosya$/)).toBeNull();
  });

  it('boş dosya sessizce yutulmaz: adıyla birlikte uyarı verilir', async () => {
    const { bridge } = makeBridge();
    const { container } = render(<AppShell bridge={bridge} />);
    fireEvent.change(fileInputs(container).any, { target: { files: [new File([''], 'bos.txt', { type: 'text/plain' })] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('"bos.txt" dosyası boş; eklenmedi.');
  });

  it('üst sınırı aşan metin dosyası belleğe okunmadan reddedilir ve nedeni (boyut + sınır) gösterilir', async () => {
    const { bridge } = makeBridge();
    const { container } = render(<AppShell bridge={bridge} />);
    const big = new File(['x'], 'dev.har', { type: 'application/json' });
    Object.defineProperty(big, 'size', { value: 150 * 1024 * 1024 });
    const readSpy = vi.spyOn(FileReader.prototype, 'readAsText');
    fireEvent.change(fileInputs(container).any, { target: { files: [big] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('"dev.har" çok büyük (150 MB; üst sınır 100 MB)');
    expect(readSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Yeni bulgu kaydı oluştur' })).toBeInTheDocument();
    readSpy.mockRestore();
  });

  it('sınır değerindeki dosya kabul edilir (sınır dahil)', async () => {
    const { bridge } = makeBridge();
    const { container } = render(<AppShell bridge={bridge} />);
    const edge = new File(['curl https://api.shop.test/v1/e -X DELETE'], 'sinir.txt', { type: 'text/plain' });
    Object.defineProperty(edge, 'size', { value: 100 * 1024 * 1024 });
    fireEvent.change(fileInputs(container).any, { target: { files: [edge] } });
    expect(await screen.findByRole('navigation', { name: 'Bulgu kaydı adımları' })).toBeInTheDocument();
  });

  it('yalnızca boşluktan oluşan içerik kanıta dönüşmez; neden gösterilir ve paket oluşmaz', async () => {
    const { bridge } = makeBridge();
    const { container } = render(<AppShell bridge={bridge} />);
    fireEvent.change(fileInputs(container).any, {
      target: { files: [new File(['   \n \t  \n'], 'bosluk.txt', { type: 'text/plain' })] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('boş; eklenmedi');
    expect(screen.getByRole('heading', { name: 'Yeni bulgu kaydı oluştur' })).toBeInTheDocument();
  });

  it('global yapıştırma: cURL metni kanıt olur; kısa metin ve düzenlenebilir alan hedefi yok sayılır', async () => {
    const { bridge } = makeBridge();
    render(<AppShell bridge={bridge} />);
    pasteOn(window, 'kısa');
    await flush();
    expect(screen.getByRole('heading', { name: 'Yeni bulgu kaydı oluştur' })).toBeInTheDocument();

    // Bir metin alanına yapıştırma (ör. not yazarken) yakalanmaz
    const input = document.createElement('textarea');
    document.body.appendChild(input);
    pasteOn(input, `curl 'https://api.shop.test/v1/x' -H 'Accept: application/json'`);
    await flush();
    expect(screen.getByRole('heading', { name: 'Yeni bulgu kaydı oluştur' })).toBeInTheDocument();
    input.remove();

    pasteOn(window, `curl 'https://api.shop.test/v1/x' -H 'Accept: application/json'`);
    expect(await screen.findByRole('navigation', { name: 'Bulgu kaydı adımları' })).toBeInTheDocument();
  });

  it('P4: Adım 1 ekranında yapıştırma ipucu görünür; checkbox odaklıyken veya clipboardData.items üzerinden görsel yapıştırılır', async () => {
    const { bridge } = makeBridge();
    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle()} />);

    // Adım 1 alt başlığı yapıştırma kısayolunu söyler
    expect(screen.getByText(/yapıştır\./)).toBeInTheDocument();

    // Checkbox (metin olmayan input) odaklıyken Ctrl+V / Cmd+V yok sayılmaz
    const checkbox = screen.getByRole('checkbox', { name: 'Ağ & konsol hataları' });
    checkbox.focus();
    const imgFile = new File([pngBytes()], 'pano-1.png', { type: 'image/png' });
    pasteOn(checkbox, '', [imgFile]);
    expect(await screen.findByRole('img', { name: 'Yakalanan ekran görüntüsü' })).toBeInTheDocument();

    // clipboardData.files boş olup clipboardData.items içinde dosya varsa da görsel eklenir
    const imgFile2 = new File([pngBytes()], 'pano-2.png', { type: 'image/png' });
    const ev = new Event('paste', { bubbles: true });
    Object.defineProperty(ev, 'clipboardData', {
      value: {
        files: [],
        items: [{ kind: 'file', getAsFile: () => imgFile2 }],
        getData: () => '',
      },
    });
    window.dispatchEvent(ev);
    expect(await screen.findByText('Ekran görüntüleri (2)')).toBeInTheDocument();
  });

  it('Ayarlar açıkken global yapıştırma yok sayılır (kullanıcı başka bir işte)', async () => {
    const { bridge } = makeBridge();
    render(<AppShell bridge={bridge} />);
    await userEvent.click(screen.getByRole('button', { name: 'Ayarlar' }));
    pasteOn(window, `curl 'https://api.shop.test/v1/y' -d 'z=1'`);
    await flush();
    await userEvent.click(screen.getByRole('button', { name: /Teste dön/ }));
    expect(screen.getByRole('heading', { name: 'Yeni bulgu kaydı oluştur' })).toBeInTheDocument();
  });
});

describe('AppShell — BYO-Chat: maskelenmiş istem ve doğrulamalı yanıt', () => {
  const BYO_JSON = JSON.stringify({
    title: '[WEB] BYO başlık',
    findingCategory: 'functional',
    severity: 'high',
    suspectedLayer: 'backend',
    triageReasoning: 'Sunucu hata döndü.',
    environmentSummary: 'Chrome 131',
    preconditions: ['Sepet dolu'],
    stepsToReproduce: ['Öde'],
    expectedResult: '200',
    actualResult: '500',
    missingInformation: [],
    evidenceRefs: [],
    redactionsApplied: 0,
  });
  const IMG = `data:image/png;base64,${PNG_B64}`;

  async function openByoStep3() {
    const h = makeBridge({ llmProvider: 'byo-chat' });
    render(<AppShell bridge={h.bridge} initialBundle={createSampleEvidenceBundle(IMG)} />);
    await userEvent.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);
    return h;
  }

  it('panoya giden istem maskelenmiştir: ham TCKN ve e-posta yok, maskeleme yer tutucuları var', async () => {
    const { copyText } = await openByoStep3();
    await userEvent.click(screen.getByRole('button', { name: 'İstem kopyala' }));
    expect(copyText).toHaveBeenCalledTimes(1);
    const prompt = copyText.mock.calls[0]![0] as string;
    expect(prompt).not.toContain('10000000146');
    expect(prompt).not.toContain('ahmet.ornek@test.internal');
    expect(prompt).toContain('[REDACTED:');
    expect(await screen.findByRole('button', { name: 'Kopyalandı' })).toBeInTheDocument();
  });

  it('geçersiz yanıt taslağa girmez ve neden gösterilir; geçerli yanıt doğrulanıp uygulanır', async () => {
    await openByoStep3();
    await userEvent.click(screen.getByRole('button', { name: 'Yanıtı yapıştır' }));
    const ta = screen.getByLabelText('AI JSON yanıtı');
    await userEvent.click(ta);
    await userEvent.paste('bu bir JSON değil');
    await userEvent.click(screen.getByRole('button', { name: 'Taslağa uygula' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Geçerli taslak JSON biçimi bulunamadı');
    expect(screen.queryByDisplayValue('[WEB] BYO başlık')).toBeNull();

    await userEvent.clear(ta);
    await userEvent.click(ta);
    await userEvent.paste(`Sohbet yanıtı:\n\`\`\`json\n${BYO_JSON}\n\`\`\``);
    await userEvent.click(screen.getByRole('button', { name: 'Taslağa uygula' }));
    expect(await screen.findByDisplayValue('[WEB] BYO başlık')).toBeInTheDocument();
    expect(screen.queryByLabelText('AI JSON yanıtı')).toBeNull(); // içe aktarma alanı kapanır
  });
});
