# 15 — Performans kanıtı (tasarım)

**Durum:** Uygulandı, v0.4.4 ile yayımlandı · 10 Aralık 2026. Commit'ler: `46b7895` (sözleşme), `16beaa0` (ölçüm, maskeleme, Yakala satırı, rapor/Jira, HAR), `5604e9a` (istem 1.4.0 ve eval).
**Sorun:** "Sayfa yavaş", "butona basınca bekletiyor" bulguları bugün testçinin sözüne dayanıyor. Geliştirici "bende hızlı" der, bulgu kapanır. Eklenti zaten istek sürelerini topluyor ama bunları performans kanıtı olarak sunmuyor.
**Hedef:** Kayıt sırasında ölçülen sayıları, kimin baktığından bağımsız okunabilir bir kanıta çevirmek: *ne yavaştı, ne kadar, hangi adımda*.

## 1. Alınan kararlar (kullanıcı, 10 Aralık 2026)

| Konu | Karar |
|---|---|
| Kapsam (v1) | Yavaş istekler + adım bekleme süresi + sayfa ölçümleri (LCP, CLS, INP). Uzun görevler v1'de yok. |
| AI | Testçi performans kanıtını pakete eklediyse 3–5 satırlık sayısal özet AI'a gider. Eklemediyse istem birebir aynı kalır. |
| Eşikler | Varsayılanlar aşağıda. Ekip ayar dosyasıyla değiştirilebilir; arayüzde ayrı ayar yok. |

## 2. Testçi ne görür

Yakala adımında, diğer kanıt gruplarının yanında **Performans** grubu (pakete ekleme `Checkbox`'ı):

```
☑ Performans                                   2 sorun
  En uzun bekleme   "Ödemeyi tamamla" → 6,3 sn   kötü
  En yavaş istek    POST /api/odeme 6,1 sn        kötü
  Sayfa açılışı     LCP 4,8 sn · CLS 0,02 · INP 180 ms
```

* Grup yalnızca ölçüm varsa çıkar. Eşiği aşan bir şey varsa **varsayılan işaretli**, yoksa işaretsiz gelir (gürültü pakete kendiliğinden girmesin).
* Değerin yanında tek kelimelik derece: **iyi / iyileştirilmeli / kötü**. Renk yalnızca "kötü"de anlam taşır (hata rengi); diğerleri nötr (AGENTS.md §4 renk disiplini).
* Kısa açıklama `?` ipucunda: "Bu oturumda, bu makinede ölçüldü."
* Raporda ve Jira'da **Performans** bölümü, aynı satırlarla deterministik tablo (jira-kit). LLM Jira biçimi yazmaz (AGENTS.md §2).
* Yerel taslak: hata yokken yalnızca performans sorunu varsa bulgu türü önerisi **Performans** (`performance`, enum'da zaten var).

## 3. Ölçümler ve eşikler

| Ölçüm | Ne demek | İyi | Kötü | Kaynak |
|---|---|---|---|---|
| Yavaş istek | Bir isteğin başlangıçtan yanıta süresi | ≤ 1 sn | > 3 sn (`slowRequestMs`) | Mevcut `durationMs` (yeni yakalama yok) |
| Adım bekleme süresi | Tıklama/gönderim/gezinmeden, sonraki 1 sn içinde (ve bir sonraki adımdan önce) başlayan isteklerin en geç bitenine kadar | ≤ 1 sn | > 3 sn | Adım zamanı + istek başlangıcı + süre (saf hesap) |
| LCP | Sayfanın ana içeriğinin çizilmesi | ≤ 2,5 sn | > 4 sn | `largest-contentful-paint` |
| CLS | Sayfa içeriğinin kayması | ≤ 0,1 | > 0,25 | `layout-shift` (oturum pencereleri) |
| INP | Tıklamaya ekranın tepki vermesi | ≤ 200 ms | > 500 ms | `event` (Event Timing) |
| TTFB, DOMContentLoaded, load | Yükleme aşamaları (yalnızca bağlam, derecesiz) | — | — | `navigation` |

Web Vitals eşikleri Google'ın yayımladığı değerlerdir. Kural tek: **iyi** = iyi eşiği ve altı, **kötü** = kötü eşiğinin üstü, arası **iyileştirilmeli**. İyi eşiğinin altındaki istek ve beklemeler listelenmez (gürültü).

**Adım bekleme süresi neden böyle:** Event Timing yalnızca bir sonraki çizime kadar ölçer; testçinin yaşadığı "bastım, sonuç 4 sn sonra geldi" ağ beklemesidir. Bu yüzden iki sayı ayrı tutulur: INP (arayüz donması) ve bekleme süresi (ağ). Eşleştirme sezgiseldir; raporda "adımdan sonra başlayan istekler" diye adlandırılır, nedensellik iddia edilmez.

## 4. Veri sözleşmesi (Zod, `packages/core`)

```ts
PerformanceRating = 'good' | 'needs-improvement' | 'poor'

PageVitals = {                 // belge (tam sayfa gezinme) başına bir kayıt, en fazla 10
  id, url, capturedAt,
  ttfbMs?, domContentLoadedMs?, loadMs?,
  lcpMs?, lcpElement?,         // yalnızca etiket + id/data-testid; metin OKUNMAZ, 6+ hane maskelenir
  cls?, inpMs?, inpTarget?,
}
SlowRequest = { id, method, url, status?, durationMs, timestamp }   // en yavaş 10, hata olsa da
StepWait   = { stepId, waitMs, requestCount, slowestRequestId? }   // en uzun 10

EvidenceBundle.performance?: { pages: PageVitals[]; slowRequests: SlowRequest[]; stepWaits: StepWait[] }
FindingReview.selected.performance?: boolean     // isteğe bağlı: eski kayıtlarla uyumlu
TeamConfig.capture.performance?: { slowRequestMs?, lcpMs?: {good, poor}, cls?: {good, poor}, inpMs?: {good, poor} }
```

Saf fonksiyonlar (`packages/core/src/performance.ts`, tarayıcı ve Node'da çalışır):
`ratePerformance(metric, value, thresholds)`, `computeCls(shifts)`, `pickSlowRequests(requests, errors, n)`, `computeStepWaits(steps, requests, errors)`, `summarizePerformance(perf, thresholds)` (rapor ve AI için aynı satırlar).

## 5. Veri yolu (eklenti)

1. **Ölçüm:** Kayıtta sayfaya ayrı, küçük bir betik enjekte edilir (`perf-observer.js`, MAIN dünya). `PerformanceObserver` `buffered: true` ile açılır; böylece kayıt sayfa yüklendikten sonra başlasa da o sayfanın LCP'si ve yükleme aşamaları okunur. Betik `__qaCopilotCaptureActive` işaretini izler: kayıt bitince susar (v0.4.3 kuralı).
   * Ayrı dosya: `page-interceptor.js` 26,5/30 KB; ölçüm kodu oraya sığmaz ve sorumluluk ayrı kalır.
   * Sayfa ile iletişim mevcut özel olay kanalıyla (`qa-copilot:page-event`), yeni tür `performance`.
2. **Toplama:** `content.ts` → arka plan `PUSH_PAGE_VITALS`; oturumda belge başına son değer tutulur.
3. **İstek süreleri:** Canlı istek listesi son 50 isteği tutar; eski yavaş istek düşebilir. Oturumda ayrıca **küçük bir süre halkası** (son 300 istek: kimlik, yöntem, adres, başlangıç, süre) tutulur. Adım bekleme ve en yavaş istekler bundan hesaplanır.
4. **Paket:** `capture-guard` paketi kurarken `performance` alanını saf fonksiyonlarla doldurur. Maskeleme diğer kanıtlarla aynı yerde (`redactBundle`) adreslerden geçer.
5. **Web paneli:** Canlı kayıt yok; HAR içe aktarmada `durationMs` zaten var. v1'de webde yalnızca **yavaş istekler** gösterilir (adım ve Web Vitals yok).

## 6. AI'a giden özet

* Yalnızca `selected.performance` açıksa. Kanıt bloğu içinde `performance` listesi, en fazla 5 satır, kimlikli (`perf-1`…). Örnek: `"Ödemeyi tamamla" öğesine tıklandı; ardından 6,3 sn bekleme (2 istek)` (derece ayrı alan: `rating: poor`).
* `PROMPT_VERSION` 1.3.0 → 1.4.0. Seçim yokken istem metni birebir aynı (test).
* Eval: yavaş ödeme fikstürü; beklenen `category: performance` ve `evidenceRefs` içinde `perf-*`.
* Tahmini etki: ≈ 60–120 token (özet satırları), ölçüm sonrası rapora yazılır.

## 7. Gizlilik ve sayfaya etki

* Sayfa metni ve alan değeri okunmaz. LCP öğesi yalnızca `tag#id` / `data-testid` olarak tanımlanır (tıklama adımlarıyla aynı kural).
* Adresler diğer kanıtlarla aynı maskelemeden geçer.
* Gözlemciler pasiftir: sayfanın işlevlerini sarmalamaz, olay durdurmaz. Kayıt bitince bağlantı kesilir. `page-isolation` testi bu betiği de kapsar.
* Gizli (arka plandaki) sekmede tarayıcı LCP üretmez; bu durumda değer "ölçülemedi" yazılır, sıfır yazılmaz.

## 8. Sınırlar (testçiye ve rapora dürüstçe yazılır)

* Ölçüm testçinin makinesi ve ağıyla yapılır; laboratuvar ölçümü değildir. Raporda "bu oturumda ölçüldü" ibaresi.
* Başka alan adındaki kaynakların ayrıntılı zamanlaması (`Timing-Allow-Origin` yoksa) eksik olabilir; istek süresi yine ölçülür.
* SPA içi sayfa geçişlerinde LCP yeniden ölçülmez (tarayıcı kısıtı); CLS ve INP sürer.
* Gözlemci en fazla saniyede bir yayın yapar; kayıt durdurulmadan önceki son ~1 sn içinde gelen ölçüm pakete girmeyebilir.
* Chrome tek renkli ya da çok düşük içerikli görselleri LCP adayı saymaz; bu durumda LCP öğesi en büyük metin bloğu olur (gerçek eklenti e2e'sinde görüldü).
* Adım etiketi çoğu zaman kendi tırnağını taşıdığı için özet satırı `<adım>; ardından 3,5 sn bekleme (1 istek)` biçimindedir.

## 9. Bütçe

* Enjekte betik: `perf-observer.js` **1,96 KB** (30 KB sınırı; çekirdek ve zod içine alınmadı).
* Panel JS: 653.180 / 660.000 bayt.
* CSS: **değişmedi** (49.849 / 50.000). Performans satırı mevcut adım izi ve rozet sınıflarını kullanır; bütçe artışı gerekmedi.

## 10. Test planı

| Katman | Test |
|---|---|
| Çekirdek (saf) | Derece eşikleri (sınır değerler dahil, pozitif/negatif); CLS oturum penceresi (1 sn boşluk, 5 sn tavan, `hadRecentInput` hariç); INP = en kötü etkileşim; adım eşleştirme penceresi (1 sn içi var, 1,1 sn yok); en yavaş N (hata da girer, kronoloji raporda korunur); ekip eşiği varsayılanı ezer |
| Şema | Eski paket ve eski `FindingReview` (alan yok) geçer; sınır dışı değer reddedilir |
| İstem | Seçimsiz istem birebir aynı; seçiliyken özet kanıt bloğu içinde ve kimlikleri `sentEvidenceIds`'te |
| UI | Grup ölçüm yokken görünmez; sorun varsa işaretli gelir; 320 px'te taşma yok; axe temiz |
| Gerçek eklenti e2e | Yerel sayfada 3,5 sn geciktirilen `POST /api/odeme`, geç yüklenen büyük görsel (LCP) ve bir içerik kayması: panelde "kötü" bekleme ve LCP satırı, rapor bölümü, kayıt bitince gözlemci susar, eklenti Hatalar listesi boş |
| Mutasyon | Eşik karşılaştırması `>=` → `>`, pencere 1 sn → 2 sn, susturma kaldırma: her biri bir testi kırmalı |

## 11. Uygulama sırası

1. Çekirdek sözleşme + saf fonksiyonlar + testler.
2. Eklenti ölçümü (`perf-observer.js`), olay kanalı, oturum süre halkası, paket kurulumu.
3. UI grubu, rapor ve jira-kit bölümü.
4. İstem özeti, `PROMPT_VERSION`, eval.
5. Gerçek eklenti e2e, kapılar, kılavuz ve sürüm notu.

## 12. Açık sorular

* Adım eşleştirme penceresi 1 sn: SPA'larda tıklamadan sonra isteğin daha geç başladığı durumlar olabilir; ilk saha kullanımında gözden geçirilir.
* Web panelinde HAR'dan adım bekleme hesabı (HAR'da adım yok) v1 dışında.
