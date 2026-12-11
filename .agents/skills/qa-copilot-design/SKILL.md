---
name: qa-copilot-design
description: QA Exploratory Co-Pilot için Zero-Confusion tasarım sistemi, bileşen disiplini ve 4 aşamalı UI/UX öz-denetim (clarify, distill, critique, polish) skill'i. UI, tasarım token'ı veya yeni ekran oluştururken mutlaka oku.
---

# QA Exploratory Co-Pilot — Tasarım ve UI/UX Öz-Denetim Skill'i

Bu skill, açık kaynak tasarım mühendisliği pratiklerinden (`impeccable` ve `frontend-design` ilkeleri) uyarlanarak **ilk kez kullanan bir testçinin sıfır kafa karışıklığı yaşaması** için hazırlanmıştır.

---

## 1. Tasarım Felsefesi: Zero-Confusion (Sakin Çalışma Alanı)

### İki temel (kullanıcı kararı, 6 Ara 2026)

Her tasarım kararı bu iki temelden birine hizmet eder ve aşağıdaki ölçütlerden biriyle kanıtlanır. Ölçülemeyen bir iddia "bitti" sayılmaz.

**Temel 1 — İlk kez kullanan biri kafası karışmadan işini bitirir.**

| Ölçüt | Nasıl ölçülür |
| :--- | :--- |
| Boş ekrandan kopyalanmış rapora örnek vakayla **≤ 4 tıklama, 0 zorunlu karar** | e2e tıklama bütçesi (gerileme bekçisi) |
| Her ekranda **tek birincil eylem** | `ui-layout.spec.ts` alt çubuk ve ekran taraması |
| Boş ve hata durumlarında **çıkmaz yok**: her biri bir sonraki adımı söyleyen bir eylem ya da cümle taşır | Durum galerisi + bileşen testi |
| Akış ekranlarında **teknik terim ve İngilizce kelime yok** (sağlayıcı/marka adı, şema, uç nokta…) | Metin taraması (`qa-copilot-tr-copy`) ve e2e görünür metin kontrolü |
| Bir seçim **kullanıcının yazdığı alanı gizlemez** (biçim, sekme, ton değişince düzenleme yüzeyi yerinde kalır) | Bileşen testi + e2e |

**Temel 2 — Ürün özenle yapılmış görünür; aceleyle çıkarılmış izlenimi vermez.**

| Ölçüt | Nasıl ölçülür |
| :--- | :--- |
| Kontrast: metin **≥ 4,5:1**; durum göstergesi (canlı nokta, dönen gösterge, seçim, checkbox/switch kenarı) **≥ 3:1** (açık ve koyu tema). Bilgi taşımayan yüzey/çerçeve çiftleri gerekçesiyle muaf listesinde durur | `contrast-pairs.test.ts` (beyan edilmiş çiftler) + axe |
| Hizalama ve geometri: aynı sıradaki öğeler aynı `top`/`height`; **kutu içinde kutu ≤ 2** | `ui-layout.spec.ts` ölçümleri |
| Her kontrolün **üzerine gelme, odak, devre dışı, yükleniyor** durumu tasarlanmış | Bileşen testi + durum galerisi |
| **Düzen kayması yok**; metin kesilmesi, taşma ve beklenmedik satır kırılması yok (320 / 420 / 1280 px) | `ui-layout.spec.ts` |
| Açık ve koyu tema **eşit özende** | Aynı ölçümler iki temada |
| **Metin tutarlılığı**: cümle düzeni, `…` (üç nokta değil), tek terim tek anlam | Metin taraması (`qa-copilot-tr-copy`) |

Ölçüt "durum var mı?" değil, **"durum görünüyor mu?"** sorusudur: bitti demeden önce gerçek çıktıya bakılır (`qa-copilot-release-verify` §4).

* **İlk 3 Saniye Kuralı:** Uygulamayı hayatında ilk kez açan bir QA uzmanı 3 saniye içinde şu 3 sorunun cevabını zahmetsizce görmelidir:
  1. *Şu an ne oluyor / hangi aşamadayım?*
  2. *Sistem hangi bilgileri ve dosyaları topladı?*
  3. *Sırada basmam gereken tek buton hangisi?*
* **Sadelik Testi:** *"Eğer bir ekranı anlatmak için koca bir bilgi kutusu yazmak zorunda kalıyorsan, ekran yeterince sade değildir — kutuyu sil ve akışı sadeleştir."*

---

## 2. Beş Bağlayıcı Görsel Kural

1. **Renk Kısıtı (Tek Vurgu Rengi, bkz. §13 ve `AGENTS.md` §4.2):**
   * Yüzeyler, etiketler, sayaçlar ve meta bilgiler sakin nötr tonlarda kalır.
   * Tek vurgu rengi `--accent` (petrol yeşili) yalnızca (a) tek birincil eylemde, (b) aktif durumda (canlı kayıt, geçerli adım), (c) seçimde ve (d) gizlendi/güvenli onayında kullanılır. Kırmızı yalnızca gerçek hatadır.
   * Aynı görünümde birden çok anlam rengini (kırmızı + sarı + yeşil + mavi) rozet olarak yan yana dizmek **yasaktır**.
2. **Kontrol Öğesi Netliği (Buton / Switch / Checkbox):**
   * **Switch:** Yalnızca anında devreye giren ayarlar (*Koyu Tema*, *Otomatik Hata Yakalama*).
   * **Checkbox:** Listeden pakete dahil edilecek dosya/kanıt seçimi.
   * **Aksiyon Hiyerarşisi:** Her görünümde en fazla **1 birincil (solid)** + **1 ikincil (ghost/outline)** aksiyon. Aynı satırda hem akordeon oku hem switch hem ekstra buton yığılmaz.
3. **Akış ve Yapılandırmanın Keskin Ayrımı:**
   * Günlük test akışı ekranlarında `Azure OpenAI`, `REST API v2`, `JSON Schema`, `Mock Mode` gibi teknik yapılandırma rozetleri gösterilmez; bunların tamamı **Ayarlar** görünümünde yaşar.
4. **Progresif Açıklama (Progressive Disclosure):**
   * Görsel blur editörü, ham JSON/log gövdesi ve detaylı maskeleme farkı (diff) ana ekranı boğmaz; kullanıcı incelemek istediğinde odaklı çekmece/modal olarak açılır.
   * **Temel alan / ayrıntı ayrımı (kullanıcı geri bildirimi, 9 Ara 2026):** Akış ekranında testçinin her bulguda takip ettiği **temel alanlar** her zaman açıktır. Geri kalan **ayrıntı bölümleri** başlık satırına katlanır ve tıklanınca açılır. Adım 3'te temel alanlar: Bulgu başlığı, Bulgu türü ve Önem, Ön koşullar ve Yeniden üretme adımları, Beklenen ve Gerçekleşen. Ayrıntılar: Ön değerlendirme, Doğrulanması önerilen noktalar, Ortam ve maskeleme, Biçim ve yazım tonu, Teknik kanıt özeti.
   * **Katlanır bölüm deseni (`DisclosureSection`):** başlık satırının tamamı tek `<button aria-expanded aria-controls>` (gerçek düğme, ≥ 32px), solda dönen `ChevronRight`, ardından başlık. Kapalıyken başlığın altında **tek satırlık özet** görünür (ne bulunduğunu söyler: "Sunucu veya API", "2 nokta", "Markdown, standart ton"); açıkken özet gizlenir, içerik zaten görünür. Alanın kaynak göstergesi ve sınır uyarısı **kapalıyken de** başlık satırının sağında kalır; AI'nın değiştirdiği bölüm kapalı olsa da fark edilir. İçerik `hidden` ile DOM'da kalır (yazılan değer kaybolmaz). Açık/kapalı tercihi kullanıcı tercihlerinde saklanır (`openReportSections`), varsayılan kapalıdır. Kutu içinde kutu açmaz: bölümler kart içinde ayraç çizgisiyle ayrılır.
5. **5 Zorunlu Durum:**
   * Her ekran mutlaka **Boş (İlk Açılış), Aktif/Dolu, Yükleniyor, Hata/Yedek ve Maskelendi** durumlarıyla tasarlanır ve bileşen testi ile e2e'de (bkz. §10) doğrulanır. Storybook şimdilik yoktur.

---

## 3. Her UI Görevi Sonrası Zorunlu 4 Aşamalı Öz-Denetim (Self-Audit)

Bir ekran veya bileşen tamamlandı sayılmadan önce şu 4 denetimden geçirilmelidir:

1. **`CLARIFY` (Anlaşılırlık Denetimi):**
   * Teknik jargon (ör. *HAR 1.2, REST v2, Ring Buffer*) günlük testçi diline çevrildi mi?
   * Her alanın neyi temsil ettiği ve kullanıcının şu an ne yapması gerektiği tek bakışta belli mi?
2. **`DISTILL` (Yalınlaştırma Denetimi):**
   * Bu ekrandan silindiğinde hiçbir işlev kaybettirmeyen gereksiz kutu, çerçeve, rozet veya açıklama var mı? Varsa **sil**.
   * "Kutu içinde kutu" derinliği en fazla 2 katmanla sınırlı mı?
3. **`CRITIQUE` (İlk Kullanıcı Eleştirisi):**
   * Hiç doküman okumamış bir testçi bu ekrana baktığında hangi butona basacağında 1 saniye bile tereddüt eder mi?
   * **320px–420px** Side Panel genişliğinde yatay taşma veya sıkışan metin var mı (WCAG 1.4.10 Reflow)?
4. **`POLISH & VERIFY` (Otomatik Test Doğrulaması):**
   * Sabit hex renk yok; yalnızca `tokens.css` değişkenleri kullanıldı (Light & Dark doğrulandı).
   * `Playwright` (`420px` ve `1280px` viewport) + `@axe-core/playwright` (WCAG 2.1 AA kontrast, `aria-label`, klavye navigasyonu) 0 kritik ihlalle geçti.
   * `pnpm --filter @qa-copilot/ui test` (bileşen testleri + `design-tokens.test.ts` tasarım lint'i) ve `pnpm build && pnpm test:e2e` (ölçüm tabanlı düzen testleri dahil) yeşil. **e2e derlenmiş paketi sunar; kaynağı değiştirdiysen önce `pnpm build`.**

---

## 4. Token Envanteri ve Kurallar (`packages/ui/src/styles/tokens.css`)

| Grup | Token'lar | Ne için |
| :--- | :--- | :--- |
| Yüzey | `--bg-canvas`, `--bg-surface`, `--bg-subtle`, `--bg-hover` | Sayfa zemini, kart, hafif vurgu, hover |
| Kenarlık | `--border-subtle`, `--border-strong` | Kart/ayraç çizgisi, form kontrol çerçevesi |
| Metin | `--text-primary`, `--text-secondary`, `--text-muted` | Ana metin, açıklama, en sönük meta. Koyu temada `secondary` ile `muted` **ayrı** değerdedir (hiyerarşi korunur) |
| Aksiyon | `--action-primary-bg`, `-hover`, `-fg` | Sayfadaki TEK baskın birincil buton |
| Anlamlı | `--status-safe/danger/warn` (+ `-soft`, `-border`) | Yalnızca gerçek hata, uyarı ve gizlilik onayı |
| Kontrol | `--switch-off-*`, `--focus-ring`, `--focus-ring-gap`, `--backdrop`, `--canvas-overlay`, `--canvas-stroke` | Switch kapalı hali, çift halkalı odak, modal arka planı, blur seçimi |
| Boşluk | `--space-1` (4px) … `--space-8` (32px), `--container-max` | 4px tabanlı boşluk ölçeği ve 1280px ortak dikey hiza rayı |
| Hareket | `--dur-fast` (120ms), `--dur-base` (160ms), `--dur-ease` | Anlık ≤ 200ms; tek seferlik "an" ≤ 400ms (`--dur-moment`, bkz. §7) |
| Katman | `--z-bar` (20) < `--z-tooltip` (40) < `--z-modal` (60) < `--z-toast` (80) | Ham sayısal `z-index` yasaktır; `design-tokens.test.ts` denetler |
| Şekil | `--radius-sm/md/lg/pill`, `--shadow-sm`, `--shadow-modal` | Köşe ve gölge |
| Tipografi | `--font-sans`, `--font-mono`, `--fs-2xs … --fs-xl` | Bkz. §5 |
| Yerleşim | `--footer-h` | Sabit alt çubuk yüksekliği payı; toast buna göre konumlanır |

* **Ortak Durum ve İpucu Bileşenleri:** Boş / yükleniyor (skeleton) / hata durumları için `StateView`, banner yığını yerine odaklı `?` yardımı için `HelpTip` bileşenini kullan (`AGENTS.md §4.3`).
* **Kural:** Yeni değer gerekiyorsa önce `tokens.css`'e (Light **ve** Dark) token ekle, sonra kullan. `ui.css` ve bileşenlerde sabit hex/rgb, ham `font-size` ya da ham sayısal `z-index` yazılmaz; `design-tokens.test.ts` bunu otomatik denetler ve ihlal eden satırı gösterir.

---

## 4b. Aralık, Yardımcı Sınıf ve Satır İçi Stil

* **Aralık ızgarası:** `ui.css` içindeki ham px `gap/padding/margin` değerleri **2 px ızgarasında** (çift sayı; 1 px yalnızca ince çizgi telafisi) olmalıdır. Tek sayı (3, 5, 7, 9, 13…) `design-tokens.test.ts` ile reddedilir. Ham px'i `var(--space-*)`'a çevirme: bayt maliyeti görsel kazancı aşar.
* **Yardımcı sınıflar** (`ui.css` SONUNDA; aynı özgüllükte sıra belirler): `qc-m-0`, `qc-mt-0`, `qc-minw-0`, `qc-fw-600`, `qc-text-1`, `qc-text-2`, `qc-gap-14`, `qc-wrap-row`. Yeni yardımcı yalnızca ≥ 4 yerde tekrarlanan desen için eklenir. Bir bileşen kuralı yardımcıyı eziyorsa (özgüllük) `apps/web/e2e/utility-classes.spec.ts` hesaplanmış stille yakalar.
* **Satır içi `style={{…}}`:** yeni eklenmez; önce yardımcı/bileşen sınıfı. `design-tokens.test.ts` sayıyı bir **çıtayla** (`MAX_INLINE_STYLES`) sınırlar; azalttıkça çıtayı da düşür. Dinamik değerler (hesaplanan genişlik, koşullu renk) satır içi kalabilir.

---

## 5. Tipografi ve Font

* **Fontlar:** gövde `IBM Plex Sans Variable`, yalnızca maskelenmiş değerler/kod/kimlik için `JetBrains Mono Variable`. İkisi de **self-host** (`fonts.css`, OFL-1.1) ve yalnızca `latin` + `latin-ext` alt kümelerini yükler (Türkçe: ş, ğ, İ, ı, ö, ü, ç). Uzak font/CDN isteği **yasaktır** (MV3). Yeni font adı yalnızca `tokens.css`'te geçer.
* **Ölçek (7 kademe):** `--fs-2xs` 11 (yalnızca rozet/sayaç rakamı) · `--fs-xs` 12 (meta, alt başlık) · `--fs-sm` 13 (gövde ve açıklama; Side Panel'de **minimum**) · `--fs-md` 14 (ana metin) · `--fs-lg` 15 (bölüm başlığı) · `--fs-xl` 18 (sayfa başlığı) · `--fs-2xl` 28 (yalnızca canlı sayaç gibi tek bir vurgu rakamı). Yarım piksel ara değer (12.5px vb.) eklenmez; en yakın kademeyi kullan.
* Font gerçekten yükleniyor mu `apps/web/e2e/fonts.spec.ts` ile doğrulanır (`document.fonts.check` bilinmeyen aileler için de `true` döndüğünden `FontFace` durumuna bakılır).

---

## 6. Klavye, Odak ve Ekran Okuyucu

* Odak halkası `--focus-ring` ile global `:focus-visible` kuralından gelir. **`outline: none` yazma**; özel bir bileşende halka kırpılıyorsa `outline-offset` ile çöz.
* Tüm eylemler klavyeyle erişilebilir ve **gerçek `<button>`** olur (gizli `<input>` içeren `<label>` değil).
* **Modal/diyalog:** `role="dialog"` + `aria-modal="true"`; açılışta odak diyalog içine girer, `Escape` kapatır, `Tab`/`Shift+Tab` diyalog içinde sarar, kapanınca odak açan öğeye döner. **Odak efektini yalnızca açılış/kapanışa bağla:** `onClose` çoğu zaman satır içi (her render'da yeni kimlik) olduğundan `ref`'te tut, efekt bağımlılığına koyma (aksi halde üst bileşen her yeniden render olduğunda odak çalınır; `BlurModal.test.tsx` bunu korur).
* **Görsel düzenleyici (`BlurModal`) sınırı:** Yalnızca 2 araç (**Gizle / Blur** varsayılan + **Vurgula / Kutu**); ok, metin, serbest çizim veya dış çizim SDK'sı eklenmez. `blurredAreasCount` yalnızca gerçekten kapatılan alanları sayar (vurgu kutusu gizlenmiş sayılmaz). Pencereyi açan her düğmenin adı **Görseli düzenle**'dir. Gizleme kalıcıdır; vurgu `highlightLayer` ile saklanır ve sonradan silinebilir. `highlightLayer.baseDataUrl` vurgusuz ama **gizlenmiş** görseldir ve paylaşılan pakete girmez (`withoutHighlightLayer`). Kaydedilmemiş değişiklik varken kapatma onay ister. Geri alma `Ctrl+Z` / `⌘+Z` iledir; WCAG 2.1.4 gereği modifier'sız tek harfli kısayol eklenmez.
* Bildirimler kalıcı bir `aria-live` bölgesinde gösterilir; hata mesajı geçici toast'a değil, satır içi `role="alert"` alanına yazılır.
* Stepper: `<ol>`, geçerli adım `aria-current="step"`, tamamlanan adım ekran okuyucuya "(tamamlandı)" der (yalnızca renk/ikonla anlatma).

---

## 7. Hareket

* Yalnızca CSS `transition`/`animation`. **Anlık geri bildirim ≤ 200ms** (`--dur-fast`/`--dur-base`). **Tek seferlik "an" animasyonu ≤ 400ms** (`--dur-moment`, `--ease-spring`): olay başına bir kez, yalnızca `transform`/`opacity`, yalnızca izinli seçici (bugün: mühür `.qc-seal-end.is-new`, kayıt daveti `.qc-rec-mark::after`, kaydın düğmeyle başladığı an canlı noktanın yanması `.qc-live-dot.is-new::after`, AI'nın değiştirdiği alanın vurgusu `.is-ai-changed::after`; izin listesi `design-tokens.test.ts`'te; gecikmeli an reduced-motion altında `animation: none` ile tamamen kapanır), yeniden render/sekme/kopyalama tekrarlamaz. Sonsuz döngü yalnızca canlı kayıt noktası, iskelet ve **ağ isteği bekleme göstergesi** (`.qc-spin`: AI isteği, bağlantı testi; kullanıcı isteği, 5 Ara 2026) içindir; izin listesi `design-tokens.test.ts`'tedir. Dönen gösterge `prefers-reduced-motion` altında açıkça durur (0,01 ms'lik süre kısaltması onu titretir); bekleme durumunu metin de söyler. Ağa istek atan her eylemin dört durumu tasarlanır: boşta, sürüyor (gösterge + metin, uzun işte geçen süre), başarılı, başarısız; gösterge en az 3:1 kontrastla seçilebilir olmalı (iskelet çizgisi yüzeye karşı ≈ 1,1:1 kaldığı için AI beklemesinde fark edilmiyordu). (Kural değişikliği kullanıcı onayıyla, docs/09 §9.1.) Giriş animasyonları (`qc-fade` adım içeriği: yalnızca opaklık; `qc-enter` toast: opaklık + 4px) eklenirse e2e'de axe'ten önce animasyonların bitmesi beklenir (`settleAnimations`); aksi hâlde axe ara opaklığı kontrast ihlali sanar. Hareket kütüphanesi (`motion`, `framer-motion` vb.) **eklenmez**. Adım geçişinde View Transitions **kullanılmaz**: DOM güncellemesini bir kare geciktirir, tıklamadan hemen sonra ölçen testleri ve odağı bozar (Dalga F'de denendi, 11 e2e düştü); adımlar arası süreklilik adım çizgisinin dolmasıyla verilir. Hareket tek başına bilgi taşımaz.
* `prefers-reduced-motion: reduce` kuralı `ui.css` içindedir; yeni animasyon eklerken `transform`/`opacity` dışındakini de bastırdığını doğrula.

---

## 8. İkon

* Yalnızca `lucide-react`. İkon-only butonlarda `aria-label`, dekoratif ikonlarda `aria-hidden="true"`.

---

## 9. 320px–420px Side Panel Yerleşim & Eklenti Bağlam Kuralları

* **320px alt sınır dayanıklılığı (WCAG 1.4.10 Reflow):** Yatay taşma yok. Sabit alt çubukta **en fazla 1 birincil + 1 ikincil** eylem vardır ve hiçbiri çok satıra kırılmaz (≤ 44px yükseklik; PAT bağlı Jira aktarımında ikincil kopyala dar ekranda ikon-butona iner). Üçüncü bir yol gerekiyorsa sayfa içine, ilgili cümlenin içine bağlantı olarak koy (`.qc-text-link`).
* Alt çubuk `--footer-h` içine sığar; toast her zaman alt çubuğun **üstünde** durur ve ekran genişliğine sığar.
* **Üst çubuk eylemleri** (Yeni kayıt, Kılavuz, Ayarlar): hedef `--header-btn` (40px), ikon 20px; yalnızca ≤ 359px'te 32px'e iner. Bu düğmeler `qc-btn-sm` ile birlikte kullanıldığından, ikon-only durumda yan dolgu `.qc-header-actions .qc-btn-collapse` ile sıfırlanır (aksi halde ikon flex'te ezilir). Ölçüm: `ui-layout.spec.ts` "Üst çubuk eylemleri".
* Dokunma hedefi ≥ 32px: bağımsız eylemler `.qc-link-btn`, segmentli kontroller ve stepper öğeleri bu yüksekliği korur. Cümle içi bağlantı için `.qc-text-link` kullan (satır yüksekliğini bozmaz).
* Uzun URL/metin/placeholder satır kırar veya ellipsis alır; kartı taşırmaz. Satır içi inceleme paneline (`.qc-detail-panel`) tıklamak üstteki seçim checkbox'ını değiştirmez ve Adım 1'de açılan/kopyalanan her hata detayı **yalnızca maskelenmiş paketten** okunur.
* **Eklenti yüzeyi & bağlamı:** Test edilen sayfaya yüzer araç çubuğu (floating DOM widget) enjekte edilmez; kayıt durumu Side Panel'de (`LiveSessionPanel`) ve tarayıcı araç çubuğu rozetinde (`chrome.action`) gösterilir. Kayıtlı sekme arka plandaysa veya kapandıysa bu durum tek satırda açıkça belirtilir; farklı sekmelerin kanıtları asla karıştırılmaz.

## 9b. Geniş Web’de Kanıt İnceleme (Zero-Confusion v2)

* Kullanıcının incelerken birden çok kayıt arasında geçiş yaptığı listelerde, yeterli genişlik varsa listeyi solda ve tek açık ayrıntıyı sağda göster. Ayrıntı açıldığında listedeki satırlar yerini korusun. 320–420 px’te ayrıntıyı kendi satırının altında aç.
* Satırı açmak incelemedir. Pakete dahil etme ve ana kanıtı belirleme kendi kontrollerinden yapılır. Klavyeyle açışta odak ayrıntı başlığına, Escape ile açan satıra döner.
* Pilot, Adım 1’de ağ hataları için 1100 px’den itibaren açılır. Yerleşim CSS’i `apps/web` altında ve ortak token’ları kullanır. `apps/web/e2e/network-inspector.spec.ts` açık/koyu temada satır konumunu, klavye akışını, maskelenmiş kopyayı ve ana hatanın rapora ulaşmasını denetler.

---

## 10. Test Piramidi (hangi durumda hangisi yazılır)

| Katman | Araç | Ne için | Nerede |
| :--- | :--- | :--- | :--- |
| Saf mantık | Vitest (node) | Ayrıştırıcılar, ipucu metinleri, tercih doğrulama | `packages/ui/src/__tests__/*.test.ts` |
| **Bileşen** | Vitest + happy-dom + Testing Library | Klavye, odak, semantik (modal, switch vs checkbox, durumlar). Dosya başına `// @vitest-environment happy-dom` | `packages/ui/src/__tests__/*.test.tsx` |
| Tasarım lint | Vitest (dosya tarama) | Tipografi ölçeği, sabit renk yasağı | `design-tokens.test.ts` |
| Erişilebilirlik | Playwright + axe | WCAG 2.1 AA (420 / 1280, Light / Dark) | `apps/web/e2e/ui-quality.spec.ts` |
| **Düzen (ölçüm)** | Playwright | Footer eylem sayısı, kırılma, toast çakışması, dokunma hedefi | `apps/web/e2e/ui-layout.spec.ts` |
| Font | Playwright | Fontlar gerçekten yükleniyor, uzak istek yok | `apps/web/e2e/fonts.spec.ts` |

* **Piksel karşılaştırması (`toHaveScreenshot`) kullanılmaz:** baseline işletim sistemi ve font render farkına bağlıdır; CI'da kararsızdır. Düzen sorunları **ölçümle** yakalanır.
* **Hata düzeltirken önce başarısız testi yaz.** Bileşen testinin gerçekten hatayı yakaladığını, hatalı koda geçici dönerek (mutasyon kontrolü) doğrula.
* Storybook yoktur; gerekirse bileşen testleri oturduktan sonra değerlendirilir.

---

## 11. Bundle Bütçesi

* Side Panel: açılışta JS ≤ 660 KB (sonradan yüklenenlerle ≤ 730 KB), CSS ≤ 54 KB, font ≤ 240 KB; sayfaya enjekte edilen betikler ≤ 30 KB (`apps/extension/scripts/build-extension.mjs`, aşılırsa build düşer). Güncel ölçüm `pnpm build:ext` çıktısındadır. Bütçe büyük bir bağımlılığın sessizce girmesini yakalamak içindir; özellik kodu için bayt pazarlığı yapılmaz, ama yeni bağımlılık eklerken boyutuna bak.
* Derleme hedefi `manifest.json` `minimum_chrome_version`'dan gelir (114, Side Panel API) ve lisans yorumları dosya sonunda tekilleştirilir (`legalComments: 'eof'`); bu iki ayar ≈ 11 KB JS kazandırır, geri alma.
* Aşılırsa önce neyin büyüdüğünü bul (yeni bağımlılık? tüm font alt kümeleri? ölü/yinelenen kural?). Bütçeyi yükseltmek son çaredir ve **kullanıcı kararıdır**; gerekçesi `build-extension.mjs` içindeki bütçe yorumuna yazılır (geçmiş artışlar orada ve git log'da).

---

## 12. Harici Araç Sınırı

* Figma gibi ticari/SaaS tasarım araçları repoya **bağımlılık, token senkronu veya CI adımı olarak eklenmez** (AGENTS.md §1). Penpot (MPL-2.0, self-host) ve Excalidraw (MIT) yalnızca repo dışı çizim araçları olarak kullanılabilir; çıktıları kaynak gerçek (`tokens.css`) yerine geçmez.

---

## 13. "İz" Tasarım Dili (kullanıcı kararı: B yönü)

Ürün bir **olay izi** tutar: ne yaptığını ve ne zaman yaptığını gösteren şey çizgi üzerindeki düğümlerdir.

* **Tek vurgu rengi:** `--accent` (petrol yeşili). Yalnızca birincil eylem, aktif durum (canlı kayıt, geçerli adım), seçim ve "gizlendi/güvenli" onayında kullanılır. Hata kırmızısı yalnızca gerçek hata içindir. "Güvenli" yeşili ayrı bir renk değildir; `--accent-strong` ailesine bağlıdır (petrol ile zümrüt birbirine çok yakın görünüp karışırdı).
* **İz motifi:** stepper (çizgi üstünde noktalar), zaman çizgisi (dikey iz, olay türüne göre simgeli 20px düğüm: hata dolu ve haleli, uyarı dolu sarı, gizlilik yeşil; tür adı sr-only; grup süzgeci `.qc-filter-chip`), canlı kayıt göstergesi (nabız atan nokta). Yeni bir "sıra/akış" gösterimi bu motifi kullanır; numaralı işaret yalnızca içerik gerçekten bir sıra ise kullanılır.
* **Doku:** `--grid-dot` nokta ızgarası (bırakma alanı, kanıt çerçevesi), `--hero-wash` vurgu yıkaması (canlı kayıt kartı). Başka dekoratif gradyan eklenmez.
* **Etiket dili:** cümle düzeni; **büyük harfli, aralıklı etiket yok** (`design-tokens.test.ts` bunu denetler). Orta noktayla birleştirilmiş meta satırı yerine ayrı satır/sütun. Mono yazı yalnızca gerçek veri (adres, kod, kimlik) içindir.
* **Sekme ve segment:** sekme yalnızca gerçekten ayrı **görünümler** içindir (WAI-ARIA `tablist`, `ViewTabs`). Bugün iki örnek var: **Bulgu kaydı / Koşum kanıtı** (Ayarlar dışında her zaman görünür; bağlantı eksikse boş durum ayara götürür, `docs/16-xray-kosum-kaniti-tasarim-ve-uyumluluk.md`) ve istek ayrıntısındaki **Başlıklar / İstek / Yanıt** (`inline`). Bir çıktının biçimi ya da tonu gibi küçük seçenekler segment kontroldür (`qc-seg`, `aria-pressed`) ve ekrandaki düzenleme yüzeyini değiştirmez: Adım 3'te *Kopyalama biçimi* yalnızca panoya gideni seçer, ham metin ayrı bir *Kopyalanacak metni göster* açılırıyla görülür.
* **Hizalama kanıtı:** her yeni ekran/bileşen için `ui-layout.spec.ts` (web) ya da `extension.spec.ts` ölçüm testine eklenir: aynı sıradaki öğeler aynı `top`/`height`, sayaç sütunları eşit, hiçbir şey taşmaz/kırılmaz (**320–1280px**, Dalga 8.1 ile 320px dahil). "Tüm ekranlar" taraması yeni ekranı da kapsamalıdır.
* **Dar ekran:** etiketli düğme ≤ 559px'te (`qc-btn-collapse`) ya da ≤ 399px'te (`qc-btn-collapse-sm`) yalnızca simgeye iner; erişilebilir ad `aria-label`'dan gelir.
* **Ayrıntılı başvuru:** yüzey katmanları, gölge/ışık, özel `select`/`checkbox`, ikon yuvası ve geometri bekçilerinin insan okuru için açıklaması [`DESIGN.md`](../../../DESIGN.md) içindedir. Kural değişikliği önce bu bölüme ve `AGENTS.md`'ye yazılır; `DESIGN.md` onu izler (renk tablosu `design-tokens.test.ts` ile `tokens.css`'e bağlıdır).
* **Alan kaynağı göstergesi (otomatik / AI / düzenlendi):** rozet (`qc-pill`) değil, etiket satırının sağında simge + kısa metin (`.qc-source`, `--fs-xs`, `--text-secondary`, çerçevesiz): `Wand2` + "Kanıttan dolduruldu", `Sparkles` + "AI önerisi" / "AI güncelledi", `PencilLine` + "Düzenlendi". Etiketle aynı dikey merkezde hizalanır. Alanın kendisi de kaynağını söyler: kanıttan ya da AI'dan dolan alanın sol kenarında 2px nötr iz çizgisi (`--border-strong`, iz motifi) vardır; testçi düzenleyince çizgi kalkar. Renk tek başına anlam taşımaz; metin her zaman vardır. Rozet yalnızca sayı taşıyan durumlar içindir (maskeli veri, sınır). Katlanan bölüm başlığında gösterge yalnız simgedir (metin `qc-sr-only` + `title` ipucu; anlamı temel alanlardaki yazılı halinden öğrenilir), dar panelde başlık satırını bozmasın diye; "AI güncelledi" gibi bir değişiklik yine yazıyla görünür. Boş alan kaynak söylemez ("Henüz nokta eklenmedi" özetiyle "Kanıttan dolduruldu" çelişir); testçi yazdıysa "Düzenlendi" görünür.
* **Başlık sembolleri nötrdür:** bir başlığa sembol eklenirse anlamı biçim taşır, renk `--text-secondary` kalır (`.qc-h3-icon`); aynı kartta yeşil ve kırmızı yan yana gelmez.
* **Yüksek çözünürlük:** marka mührü ve tüm simgeler vektördür (SVG); raster süs görseli yoktur. Kanıt ekran görüntüsü kendi çözünürlüğünde gösterilir (`object-fit: contain`).
