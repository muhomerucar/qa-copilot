#!/usr/bin/env node
/**
 * Chrome / Edge Manifest V3 Derleyici (Vite Programmatic API)
 *
 * Neden tek bir sade betik?
 * - Side Panel (React + CSS) standart ES bundle olarak derlenir.
 * - Background Service Worker (background.js) ES module olarak derlenir.
 * - Content Script (content.js) ve MAIN world Page Interceptor (page-interceptor.js)
 *   tek dosyalı, sıfır harici import'lu IIFE olarak derlenir (MV3 gereksinimi).
 * Çıktı: apps/extension/dist/ (Chrome/Edge -> "Load unpacked" ile doğrudan yüklenir)
 */

import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.resolve(rootDir, 'dist');

// Ortak derleme ayarları (dört paketin hepsi aynı tarayıcıda çalışır):
// - Hedef, manifest'teki minimum_chrome_version'dan gelir (tek kaynak). Side Panel API'si zaten Chrome/Edge 114
//   ister; daha eski tarayıcı için sözdizimi indirgemek (Vite varsayılanı) yalnızca bayt ekliyordu (≈ 4,5 KB).
// - legalComments 'eof': lisans bildirimleri korunur ama dosya sonunda bir kez yazılır. lucide-react her simge
//   dosyasına aynı ISC başlığını koyuyordu (41 kopya ≈ 6,9 KB); bildirim kaldırılmaz, tekilleştirilir.
const manifest = JSON.parse(readFileSync(path.resolve(rootDir, 'public/manifest.json'), 'utf8'));
const minChrome = Number(manifest.minimum_chrome_version);
if (!Number.isInteger(minChrome) || minChrome < 114) {
  throw new Error('manifest.json minimum_chrome_version tam sayı ve ≥ 114 olmalı (Side Panel API).');
}
const shared = { esbuild: { legalComments: 'eof' } };
const target = `chrome${minChrome}`;

// 1. Side Panel React UI + public/manifest.json
const sidePanelBuild = await build({
  configFile: false,
  ...shared,
  root: rootDir,
  base: './',
  plugins: [react()],
  publicDir: path.resolve(rootDir, 'public'),
  build: {
    target,
    outDir,
    emptyOutDir: true,
    // Dosyalar yerelden yüklenir: ön yükleme ve eski tarayıcı desteği yalnızca bayt ekliyordu (≈ 0,9 KB)
    modulePreload: false,
    rollupOptions: {
      input: {
        sidepanel: path.resolve(rootDir, 'sidepanel.html'),
      },
    },
  },
});

// 2. MV3 Service Worker (background.js — tek dosya ES module)
await build({
  configFile: false,
  ...shared,
  root: rootDir,
  publicDir: false,
  build: {
    target,
    outDir,
    emptyOutDir: false,
    lib: {
      entry: path.resolve(rootDir, 'src/background.ts'),
      formats: ['es'],
      fileName: () => 'background.js',
    },
  },
});

// 3. Isolated Content Script (content.js — tek dosya IIFE)
await build({
  configFile: false,
  ...shared,
  root: rootDir,
  publicDir: false,
  build: {
    target,
    outDir,
    emptyOutDir: false,
    lib: {
      entry: path.resolve(rootDir, 'src/content.ts'),
      name: 'QaCopilotContent',
      formats: ['iife'],
      fileName: () => 'content.js',
    },
  },
});

// 4. MAIN World Page Interceptor (page-interceptor.js — tek dosya IIFE)
await build({
  configFile: false,
  ...shared,
  root: rootDir,
  publicDir: false,
  build: {
    target,
    outDir,
    emptyOutDir: false,
    lib: {
      entry: path.resolve(rootDir, 'src/page-interceptor.ts'),
      name: 'QaCopilotPageInterceptor',
      formats: ['iife'],
      fileName: () => 'page-interceptor.js',
    },
  },
});

// 4a. MAIN World performans gözlemcisi (perf-observer.js — tek dosya IIFE, docs/15). Pasif; sayfayı sarmalamaz.
await build({
  configFile: false,
  ...shared,
  root: rootDir,
  publicDir: false,
  build: {
    target,
    outDir,
    emptyOutDir: false,
    lib: {
      entry: path.resolve(rootDir, 'src/perf-observer.ts'),
      name: 'QaCopilotPerfObserver',
      formats: ['iife'],
      fileName: () => 'perf-observer.js',
    },
  },
});

// 4b. Sayfa yakalayıcısı sitenin console.error ve fetch çağrılarını sarmalar; yığının tepesinde bu dosya durduğu için
//     Chrome sitenin KENDİ hatalarını eklentiye yazıyordu (chrome://extensions > Hatalar). Betik adı eklenti adresi
//     olmaktan çıkar; DevTools yığınlarında bu adla görünür. Eklentinin kendi hataları (arka plan, panel) etkilenmez.
import fs from 'node:fs';
const PAGE_INTERCEPTOR_SOURCE_URL = '//# sourceURL=qa-copilot-page-interceptor.js';
fs.appendFileSync(path.join(outDir, 'page-interceptor.js'), `\n${PAGE_INTERCEPTOR_SOURCE_URL}\n`);
fs.appendFileSync(path.join(outDir, 'perf-observer.js'), '\n//# sourceURL=qa-copilot-perf-observer.js\n');

// 5. Bekçi: content.js ve page-interceptor.js her sekmeye enjekte edilir; yanlışlıkla zod gibi
//    büyük bağımlılıklar içeri girerse (ör. @qa-copilot/core import'u) build başarısız olur.
const INJECTED_SIZE_LIMIT_BYTES = 30_000;
for (const file of ['content.js', 'page-interceptor.js', 'perf-observer.js']) {
  const size = fs.statSync(path.join(outDir, file)).size;
  if (size > INJECTED_SIZE_LIMIT_BYTES) {
    throw new Error(
      `${file} ${size} bayt (> ${INJECTED_SIZE_LIMIT_BYTES}). Sayfaya enjekte edilen betiklere büyük bağımlılık girmiş olabilir.`,
    );
  }
}

// 6. Side Panel bundle bütçesi: açılış süresi için JS/CSS/font toplamları sınırlıdır. Aşılırsa build başarısız olur;
//    önce neyin büyüdüğünü bul (yeni bağımlılık? tüm font alt kümeleri?), bütçeyi yükseltmek son çaredir.
//    Ölçülen (v0.3.1): JS ≈ 503 KB, CSS ≈ 35.6 KB, font ≈ 132 KB. CSS bütçesi 36 → 38 KB: ölü sınıf yok, yinelenen
//    kurallar birleştirildi. Pay 12 bayta inince 38 → 40 KB: 204 sınıfın hiçbiri kullanımsız (kaynakta kesin eşleşme),
//    kalan yinelenen gövdeler farklı medya sorgularında (birleştirmek ≈ 100 B). Yerel yüklenen 40 KB CSS ≈ 7,5 KB gzip.
//    Olay türü simgeli zaman çizgisi düğümleri (+≈0,2 KB) payı 113 bayta indirdi; sığmayan değil ama payı kalmayan
//    bütçe sonraki küçük değişikliği de düşürürdü → 40 → 42 KB (gzip ≈ 8,3 KB; açılış maliyeti ihmal edilebilir).
//    Tasarım Dalga B (iz şeridi + sayaç tıkı, +976 B) payı 769 bayta indirdi; kalan Dalga C–E (mühür, alan durumları,
//    kart ağırlıkları, stepper çizgisi) tahmini ≈ +1,4 KB. Ölü sınıf yok, yinelenen kural yok (Dalga A ölçümü) → 42 → 44 KB
//    (gzip ≈ +0,3 KB; yerelden yüklenir). Bu pay bilinçli olarak tasarım dalgaları içindir, başka amaçla tüketilmez.
//    JS payı 1 KB'ye inince (558.975 B) bütçe yükseltilmedi: derleme hedefi chrome114 + lisans yorumlarının
//    tekilleştirilmesi (yukarıdaki ortak ayarlar) JS'i 547.625 B'ye, CSS'i 43.789 B'ye indirdi; kod değişmedi.
//    v0.3.13 sonrası (6 Ara 2026, kullanıcı kararı: "dramatik bir sebep yoksa engeli kaldıralım"): JS 558.617 / 560.000,
//    CSS 43.918 / 44.000. Kaynak haritasıyla ölçüm: react-dom %38, packages/ui %30, zod %10, jira-kit/core/llm-adapters/
//    redaction/prompts %15, fflate/lucide/react ≈ %5; beklenmedik bağımlılık ya da kopya paket yok, büyüme özellik kodu.
//    Paket yerelden yüklenir (gzip ≈ 169 KB). JS 560 → 640 KB, CSS 44 → 48 KB. Bütçenin işi bayt saymak değil,
//    büyük bir bağımlılığın sessizce girmesini yakalamaktır; 80 KB pay tek bir orta boy kütüphaneyi bile düşürür.
//    Tasarım Dalga F öncesi (8 Ara 2026, kullanıcı kararı): CSS 47.770 / 48.000, zaten küçültülmüş (gzip ≈ 9,8 KB);
//    ölü sınıf ve kopya kural taraması önceki dalgalarda yapıldı. Pay 230 bayta indiği için 48 → 50 KB. Bu pay da
//    tasarım dalgası (adım geçişi, AI değişiklik vurgusu, yerinde onay) içindir.
//    v0.4.2 (10 Ara 2026): AI taslağının saklanması ve ağ ayrıntısı servisleri JS'i 641.910 / 640.000'e çıkardı. Yeni
//    bağımlılık yok, büyüme özellik kodu (6 Ara kararı geçerli) → JS 640 → 660 KB; pay yine orta boy bir kütüphaneyi düşürür.
//    PR #1 (Xray koşum kanıtı, 10 Ara 2026, kullanıcı kararı): Jira aktarım ekranı ilk kullanımda yüklenen ayrı bir parçaya
//    alındı. `js` artık panelin AÇILIŞTA yüklediği kodu (giriş + statik içe aktarımlar) sayar: 610.445 / 660.000.
//    Sonradan yüklenen parçaya giren büyük bir bağımlılık gözden kaçmasın diye `jsTotal` tüm Side Panel JS'ini sayar:
//    663.014 / 700.000 (pay yine orta boy bir kütüphaneyi düşürür).
//    Yeniden test Dalga 1 (11 Ara 2026, kullanıcı kararı): `RetestView` de `screens.ts` ile sonradan yüklenir;
//    açılış sınırı 660 KB kalır, yeni ekranın sığması için `jsTotal` 700 → 730 KB'a çıkarıldı.
//    İyileştirme Dalga 2 (11 Ara 2026, kullanıcı kararı): CSS 49.931 / 50.000, pay 69 bayt. Ölü sınıf yok; yinelenen
//    blokların tamamı 807 bayt, gerçekçi kazanç 300–500 bayt. Sıradaki akış ve görsel düzenleyici dalgaları ≈ +2,3 KB
//    ister → 50 → 54 KB (gzip ≈ 10 KB, yerelden yüklenir).
const BUDGETS = {
  js: Number(process.env.QA_BUDGET_JS_BYTES ?? 660_000),
  jsTotal: Number(process.env.QA_BUDGET_JS_TOTAL_BYTES ?? 730_000),
  css: Number(process.env.QA_BUDGET_CSS_BYTES ?? 54_000),
  font: Number(process.env.QA_BUDGET_FONT_BYTES ?? 240_000),
};
const assetsDir = path.join(outDir, 'assets');
const sumBy = (re) =>
  fs
    .readdirSync(assetsDir)
    .filter((f) => re.test(f))
    .reduce((n, f) => n + fs.statSync(path.join(assetsDir, f)).size, 0);
// Giriş dosyasını ve açılışta çekilen tüm statik JS parçalarını bir kez say.
const outputs = (Array.isArray(sidePanelBuild) ? sidePanelBuild : [sidePanelBuild]).flatMap(({ output }) => output);
const chunks = new Map(outputs.filter((output) => output.type === 'chunk').map((chunk) => [chunk.fileName, chunk]));
const startupFiles = new Set([...chunks.values()].filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName));
for (const file of startupFiles) {
  for (const imported of chunks.get(file).imports) {
    if (chunks.has(imported)) startupFiles.add(imported);
  }
}
const startupJs = [...startupFiles].reduce((size, file) => size + fs.statSync(path.join(outDir, file)).size, 0);
const jsTotal = [...chunks.keys()].reduce((size, file) => size + fs.statSync(path.join(outDir, file)).size, 0);
const measured = { js: startupJs, jsTotal, css: sumBy(/\.css$/), font: sumBy(/\.woff2$/) };
const over = Object.entries(BUDGETS).filter(([k, limit]) => measured[k] > limit);
console.log(
  `Bundle bütçesi: JS açılış ${measured.js}/${BUDGETS.js}, JS toplam ${measured.jsTotal}/${BUDGETS.jsTotal}, CSS ${measured.css}/${BUDGETS.css}, font ${measured.font}/${BUDGETS.font} bayt`,
);
if (over.length > 0) {
  throw new Error(
    `Side Panel bundle bütçesi aşıldı: ${over.map(([k]) => `${k} ${measured[k]} > ${BUDGETS[k]}`).join(', ')}`,
  );
}
console.log('✅ Chrome/Edge MV3 eklenti paketi hazır:', outDir);
