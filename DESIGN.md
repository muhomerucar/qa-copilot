# DESIGN.md — QA Exploratory Co-Pilot Tasarım Sistemi ("İz")

Bu belge, **QA Exploratory Co-Pilot** arayüzünün görsel dilini, yüzey katmanlarını, ikon/form kurallarını ve otomatik doğrulanan düzen sınırlarını tanımlar. Uygulamadaki tek kaynak gerçek [tokens.css](packages/ui/src/styles/tokens.css) ve [ui.css](packages/ui/src/styles/ui.css) dosyalarıdır; kurallar [design-tokens.test.ts](packages/ui/src/__tests__/design-tokens.test.ts) ve [ui-layout.spec.ts](apps/web/e2e/ui-layout.spec.ts) ile CI'da zorunlu denetlenir.

> **Öncelik sırası:** Bağlayıcı kurallar [AGENTS.md](AGENTS.md) §4 ve [tasarım skill'i §13](.agents/skills/qa-copilot-design/SKILL.md) içindedir. Bu belge onların insan okuru için ayrıntılı başvurusudur; çelişki olursa onlar geçerlidir. Aşağıdaki tablodaki renk değerleri `tokens.css` ile otomatik karşılaştırılır (`design-tokens.test.ts`).

---

## 1. Tasarım Karakteri: "İz" (Sakin Çalışma Alanı)

Ürün bir test oturumunun **olay izini** tutar. Arayüz sakin, yüksek okunaklılıkta ve gürültüsüzdür:

* **Tek Odak:** Her ekranda tek bir birincil görev ve tek baskın birincil eylem (`.qc-btn-primary`) bulunur.
* **Tek Vurgu Rengi:** `--accent` (petrol yeşili, ~184°) yalnızca birincil eylem, aktif durum (canlı kayıt, geçerli adım), seçim ve "gizlendi/güvenli" onayında kullanılır.
* **Süs Amaçlı Renk Yok:** Kırmızı yalnızca gerçek hata (`--status-danger`), sarı yalnızca gerçek dikkat uyarısı (`--status-warn`) içindir. Aynı kartta birden fazla anlam rengini yan yana dizmek yasaktır.
* **İz Motifi:** Simetrik aşama çubuğu (düğüm merkezinden merkeze çizgi), dikey olay zaman çizgisi (her olay türü kendi simgesini taşır — tıklama, giriş, gezinme, gönderim, gizli alan, ağ, konsol, uyarı; hata düğümü dolu kırmızı ve haleli, uyarı dolu sarı, gizlilik koruması yeşil; renk tek başına bilgi taşımaz, tür adı ekran okuyucuya okunur; birden çok grup varsa Tümü/Adımlar/Ağ/Konsol süzgeci), canlı kayıt nabız noktası ve boş durum nabız sembolü.

---

## 2. Renk, Yüzey ve Katman Mimarisi (Light & Dark)

Nötr yüzeyler petrol yeşili vurguyla uyumlu çok hafif serin alt-tonlu 3 katman halinde kurulur (Radix Colors Slate/Teal + OKLCH algısal merdiven disiplini; kontrast testleri için 6 haneli `#rrggbb` değerleri korunur):

| Katman | Token | Açık Tema | Koyu tema | Kullanım |
| :--- | :--- | :--- | :--- | :--- |
| 0 — Zemin | `--bg-canvas` | `#f4f7f9` | `#0a1218` | Uygulama arka planı |
| 1 — Yüzey | `--bg-surface` | `#ffffff` | `#111b24` | Kart, üst/alt bar, modal gövdesi |
| 1b — Alt Yüzey | `--bg-subtle` | `#ecf1f4` | `#182530` | İkon yuvası, alt kutu (`qc-subbox`), kod bloğu |
| 1c — Cam Yüzey | `--bg-glass` | `rgba(255,255,255,0.88)` | `rgba(17,27,36,0.86)` | Yapışkan üst ve alt bar (`backdrop-filter: blur(8px)`) |
| Kenarlık | `--border-subtle` / `--border-strong` | `#dbe3e9` / `#c0cdd7` | `#1f2e3b` / `#34495a` | Kart sınırı / form kontrol çerçevesi |

### Derinlik ve Işık Kuralları
* **Açık Tema:** Çift katmanlı yumuşak gölge (`--shadow-sm`, `--shadow-modal`): kısa temas gölgesi + geniş ortam gölgesi.
* **Koyu tema:** Derinlik gölgeyle değil **yüzey aydınlanması ve üst kenar ışığı** (`inset 0 1px 0`) ile verilir.
* **Birincil CTA Malzemesi:** `--shadow-btn` ile ince üst iç ışık + tıklamada `translateY(0.5px)` geri bildirimi.
* **Kontrast Garantileri (otomatik testli):** Metin `≥ 4.5:1` (`--text-muted` koyu temada `--text-secondary`'den ayrı ve `≥ 4.5:1`), kontrol kenarlıkları `≥ 3:1`, çift halkalı klavye odağı (`--focus-ring` / `--focus-ring-gap`) `≥ 7:1`.

---

## 3. Tipografi ve Biçimleme

* **Fontlar (self-host, OFL-1.1, sıfır CDN):** Gövde `IBM Plex Sans Variable`, kod/maskelenmiş etiket/adres `JetBrains Mono Variable` (`latin` + `latin-ext` Türkçe alt kümeleri).
* **7 Kademeli Ölçek:** `--fs-2xs` (11), `--fs-xs` (12), `--fs-sm` (13, Side Panel gövde alt sınırı), `--fs-md` (14), `--fs-lg` (15), `--fs-xl` (18), `--fs-2xl` (28). Ham `px` font boyutu yasaktır.
* **Metin Dili:** Cümle düzeni (`text-transform: uppercase` yasak). Orta nokta (`·`) ile birleştirilmiş meta satırları yerine virgül, parantez veya ayrı satır/sütun kullanılır. Sayısal sayaçlarda `.qc-tabular` (`tabular-nums`) zorunludur.

---

## 4. İkonlar, Semboller ve Form Kontrolleri

* **Tek İkon Ailesi:** Yalnızca `lucide-react` (`ISC`). İkon yuvası ve başlık sembolü gibi 13–14px ikonlarda `strokeWidth={1.8}`, diğer ikonlarda lucide varsayılanı (2) kullanılır. Dekoratif ikonlarda `aria-hidden="true"`, yalnızca ikonlu butonlarda `aria-label` zorunludur.
* **Nötr İkon Yuvası (`.qc-icon-well`):** Kanıt kategorilerini renk karmaşası yaratmadan görsel olarak çapalamak için `22×22px` `--bg-subtle` dolgulu, `--border-subtle` kenarlıklı mini yuva (320px dar ekranda tek satır bütünlüğü için gizlenir).
* **Başlık Sembolleri Nötrdür:** Adım 3'te `Beklenen` (tik) ve `Gerçekleşen` (ünlem) ayrımını **biçim** taşır, renk değil; ikisi de `--text-secondary` (`.qc-h3-icon`). Kırmızı yalnızca gerçek hata içindir.
* **Tutarlı Eylem Dili:** Tüm 3 adımda görsel gizleme eylemi tek Türkçe etiketle çağrılır (`Alan gizle` / `Alanı düzenle`; İngilizce "Blur" kullanılmaz).
* **Özel Çapraz-Platform Form Kontrolleri (sıfır SVG veri URI'si, Light/Dark uyumlu):**
  * `.qc-select`: `appearance: none`, `var(--text-secondary)` saf CSS ok göstergesi ve `38px` sabit yükseklik (yanındaki `.qc-input` ile birebir hizalı).
  * `.qc-checkbox`: `16×16px` özel kontrol, `var(--action-primary-fg)` saf CSS tik işareti; seçilebilir kanıt satırlarında başlıkla dikey merkez hizalı (`≤ 2px` sapma).
  * `Switch` yalnızca Ayarlar'da anında devreye giren tercihler, `Checkbox` ise pakete öğe seçimi içindir.

---

## 5. Hareket, Bütçe ve Otomatik Geometri Bekçileri

* **Hareket:** Yalnızca CSS `transition`/`animation`: anlık geri bildirim `≤ 160ms` (`--dur-fast`, `--dur-base`, `--dur-ease`); **tek seferlik "an" `≤ 400ms`** (`--dur-moment`, yay eğrisi `--ease-spring`, yalnızca `transform`/`opacity`, olay başına bir kez, izinli seçici listesi `design-tokens.test.ts`'te; bugün yalnızca mühür); harici animasyon kütüphanesi yasaktır. `prefers-reduced-motion: reduce` tüm geçiş ve animasyonları bastırır. Adım içeriği yalnızca opaklıkla belirir (`qc-fade`; konum kaydırılmaz, ölçüm testleri kararlı kalır); toast ayrıca 4px yükselir (`qc-enter`). Başarı anı (rapor kopyalandı) ikonu `qc-pop` ile .6→1 ölçeklenir; Paket özeti'nde maskelenen veri sayısı `.qc-summary-hero` ile ilk okunan rakamdır (sıfırken yeşil vurgu yok).
* **Bildirim (Toast):** Yükseltilmiş nötr yüzey (`--bg-surface` + `--border-strong`) ve 6px vurgu noktası. Dolu `--accent` yalnızca birincil eylemindir; bildirim onunla yarışmaz.
* **Sistem Ayrıntıları:** `::selection`, `accent-color`, `caret-color` ve ince kaydırma çubuğu vurgu rengine bağlıdır; başlıklarda `text-wrap: balance`, açıklamalarda `pretty`.
* **Giriş Animasyonu ve Testler:** axe, geçiş bitmeden ölçerse ara opaklığı kontrast ihlali sanır. e2e'de `settleAnimations` (sonsuz olmayan tüm animasyonların bitmesini bekler) axe'ten önce çağrılır; yeni giriş animasyonu eklerken bu yardımcıyı kullan.
* **Side Panel Bundle Bütçesi:** açılışta `JS ≤ 660 KB` (sonradan yüklenenlerle `≤ 700 KB`), **`CSS ≤ 54 KB`**, `font ≤ 240 KB`, enjekte betikler `≤ 30 KB`.
* **Zorunlu Geometri & Erişilebilirlik Kapıları (`320px–1280px`, Light & Dark):**
  1. Sıfır yatay taşma ve sıfır WCAG 2.1 AA ihlali (`@axe-core/playwright`).
  2. Aşama çubuğu simetrisi (2. adım ortalı, 1. ve 3. adım kenarlardan eşit uzaklıkta).
  3. Adım 1 kanıt satırlarında checkbox dikey merkezi = başlık dikey merkezi (`±2px`) ve sağ aksiyonlar aynı sağ kenarda.
  4. Adım 2 `[REDACTED:...]` rozetleri tek sol eksende.
  5. Adım 3 rapor kartı (başlık + biçim satırı) kanıt kartından önce ve ilk ekranda görünür; kopyalama biçimi seçimi düzenleme alanlarını gizlemez.

### İz imzaları (kayıt anı ve mühür)

* **İz şeridi** (`LiveTrace`): canlı kayıt kartında zamanlayıcı ile sayaçlar arasında 24 px, `aria-hidden` çizgi. Sayaç artışı sağdan bir tık olarak girer: adım normal (`--accent`), hata uzun (`--status-danger`), süzülen gürültü kısa ve soluk (`--accent-border`). Güncelleme başına tür başına ≤ 3 tık, şeritte ≤ 24 tık; açılışta boş, olay başına anons yok. Sayaç rakamı değişince `qc-bump` ile bir kez oturur (≤ 120 ms).
* **Mühür** (`.qc-seal`): kontrol edilmiş kapsamla Bulgu Kaydı ilk kez hazır olunca başlık yanında sıkıştırılmış iz + uç işareti (`qc-seal-in`, `--dur-moment`, yay eğrisi `@supports (animation-timing-function: linear(0, 1))` altında). Aynı kapsam için bir kez oynar; kontrol atlandıysa ya da kapsam değiştiyse mühür yoktur. Geri yüklenen kayıtta hareketsiz gelir.
* **Kart ağırlıkları:** `sakin` (varsayılan), `odak` (`.qc-card.is-focus`: `--accent-border` + `--hero-wash`; her adımın tek ana görevi, ekranda en fazla 1), `mühürlü` (`.qc-card.is-sealed`: `--bg-subtle`, gölgesiz, `.qc-sealed-mark` onay işareti; yalnızca kontrol tamamlandığında Paylaşılacaklar özeti).
* **Stepper çizgisi:** atlanan ya da kapsamı değişen Kontrol Et adımı (`.is-attention`) kesikli `--status-warn` çizgi + `!` simgesi ile işaretlenir (renk tek başına taşımaz; ekran okuyucu notu ayrıca vardır).
* **Alan durumları** (`FieldMeta`, `field-state.ts`): Başlık/Beklenen/Gerçekleşen altında `aria-describedby` ile bağlı durum satırı: kaynak rozeti (otomatik / AI önerisi / düzenlendi) + geri alma bağlantısı, `qc-pill is-safe is-masked` kilit rozeti (yalnızca düzenlenmiş metinde, sayı > 0; değer gösterilmez), `is-limit` sayaç (≥ %90 `is-warn`, %100 `is-danger`; tabular rakam + metin + simge). Girdi geçişi `--dur-fast`; canlı bölge yok.
* **Yüksek kontrast** (`tokens.css` sonu, `@media (prefers-contrast: more)`): metin ve kenarlık token'ları `--text-primary`'ye, vurgu `--accent-strong`'a, vurgu/anlam kenarlıkları opak ana renge bağlanır (yeni hex yalnızca `--status-danger` ve `--status-warn`: açık `#8f1a20`/`#78350f`, koyu `#fecaca`). Blok koyu tema tabanından **sonra** gelmek zorundadır (eşit özgüllük). Ölçüm: `high-contrast.test.ts` (7:1 metin, 3:1 kenarlık) + Chromium'da axe `color-contrast-enhanced`.
* **Paylaşılacaklar** (`ShareSummary`): gönderilecek maskelenmiş paketin sayıları; gizlenmeyen görselde "alan gizlenmedi" der (yanlış güvence yok).
