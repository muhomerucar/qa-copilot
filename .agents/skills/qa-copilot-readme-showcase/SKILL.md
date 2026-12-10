---
name: qa-copilot-readme-showcase
description: QA Co-Pilot'un README.md dosyasını ya da docs/assets/ altındaki README görsellerini (hero, akış, bento, açık/koyu ekran görüntüsü) yazarken, yeniden düzenlerken veya güncellerken kullan. Görsel ağırlıklı, bol boşluklu, keynote ritminde ilerleyen ve açık/koyu temaya uyan ürün vitrini düzenini; saf GFM HTML kalıplarını (picture, bento tablo, details), görsel üretim disiplinini, abartısız Türkçe iddiaları ve README teslim kontrol listesini kapsar.
---

# QA Co-Pilot — README Vitrini (Editoryal Ürün Sunumu ve Bento Izgara)

README, ürünün ilk ekranıdır. Uygulamadaki Zero-Confusion kuralı (`AGENTS.md` §4) burada da geçerlidir: okur 3 saniyede **ne olduğunu, neye benzediğini ve ilk tıklayacağı yeri** görür. Bu skill bir sunum düzeni tarif eder; metin kuralları için `qa-copilot-tr-copy`, görsel kimlik için `qa-copilot-design` §13 ve [`DESIGN.md`](../../../DESIGN.md), commit ve devir için `qa-copilot-release-verify` geçerlidir.

> README kısa bir tanıtımdır (`qa-copilot-release-verify` §3). Yeni yetenek, kapı, ortam değişkeni ve sınır ayrıntısı `docs/gelistirici-rehberi.md`'ye yazılır. README her sürümde (zorunlu, `qa-copilot-release-verify` §3), arada ise kullanıcının fark edeceği bir değişiklikte ve ekran görüntüleri eskidiğinde güncellenir.

---

## 1. Dört ilke

1. **Görsel önce, metin sonra.** Her bölüm bir sahnedir. Okur önce görseli görür, metin onu yalnızca adlandırır.
2. **Boşluk bir tasarım öğesidir.** Bölümler arasında yatay çizgi, emoji başlık ya da süs ayraç yoktur; ayrımı başlık ve boşluk yapar.
3. **Tek baskın eylem.** Açılış sahnesinde tek birincil çağrı vardır (bugün: web demosu). Diğer yollar sakin metin bağlantısıdır.
4. **Gösterilen her şey gerçektir.** Görseldeki ekran çalışan üründendir. Metindeki her iddia kodda ve yayımlanmış sürümde vardır (§6).

---

## 2. Keynote ritmi ve bilgi mimarisi

### 2.1 Açılış sahnesi (ilk ekran)

Sırası değişmez. İlk ekranda bunlardan başka öğe yoktur.

| Sıra | Öğe | Kural |
| :--- | :--- | :--- |
| 1 | Mühür / simge | `apps/extension/public/icons/icon-128.png`, `width="72"`. Çerçeve, gölge ya da arka plan kutusu eklenmez. |
| 2 | Ürün adı | `<h1 align="center">` içinde yalnızca ad. Alt başlık, sürüm, emoji yok. |
| 3 | Değer önerisi | 1–2 satır, `<b>` ile. Ne yaptığını ve okura ne kazandırdığını söyler. Sıfat yığını yok. |
| 4 | Tek baskın eylem | Bir `<b>` bağlantı (`Web demosunu aç`). En fazla 2 sakin ikincil bağlantı aynı satırda, `&nbsp;` boşluklarla ayrılır. |
| 5 | Hero sahnesi | Tek temiz ürün görseli, `<picture>` ile açık/koyu (§3.1), `width` ≤ 880. Altında bir satırlık `<sub>` altyazı olabilir. |

* **Rozet enflasyonu yok.** Açılış sahnesinde rozet yer almaz. Rozet gerekiyorsa en fazla 3 tanedir (CI, son sürüm, lisans) ve §2.3'teki "Durum" bölümünde, açılış sahnesinin hemen altında durur. Renk nötr ya da `007c85`; birden çok anlam rengi yan yana dizilmez.
* Açılış sahnesinde kurulum adımı, kod bloğu, uyarı kutusu ya da özellik listesi yer almaz.

### 2.2 Bölüm ritmi

Her bölüm aynı ölçüdedir: **1 ana fikir → 1 görsel sahne → en fazla 2–3 cümle.**

* **Başlık** 2–4 kelime, cümle düzeninde, bir fikir: `Nasıl çalışır?`, `Gizlilik varsayılan`. Emoji yok.
* **Görsel sahne** bir ekran görüntüsü, bir akış görseli ya da bir bento ızgaradır (§3.2). Görselsiz bölüm yalnızca kapanış bölümleridir (Durum, Lisans).
* **Metin** en fazla 3 cümle. Daha fazlası gerekiyorsa bölüm ikiye bölünür ya da ayrıntı `<details>` ve `docs/` bağlantısına iner.
* Madde listesi bir bölümde en fazla 4 maddedir ve her madde kalın 2–4 kelimelik bir başlıkla başlar. 4'ten fazla eşdeğer madde varsa bento ızgara kullanılır.
* **Metin duvarı yok.** Art arda iki paragraf ancak arada görsel varsa olur.

### 2.3 Önerilen iskelet

En fazla 8 adet `##` başlığı. Sıra keynote akışını izler: vaat → durum → nasıl → neden → kanıt → kurulum. **Durum ilk `##` bölümüdür** (kullanıcı kararı, 10 Aralık 2026): okur ürünün hangi aşamada olduğunu ve neyin henüz denenmediğini kurulumdan önce görür.

| # | Bölüm | Sahne | Not |
| :--- | :--- | :--- | :--- |
| 0 | Açılış sahnesi | Hero | §2.1 |
| 1 | Durum | — | Sakin, erişilebilir (§6.3). Rozetler buradadır. Sürüm notlarına bağlantı. |
| 2 | Kurulum yapmadan dene | — | 1–2 cümle, demo bağlantısı ve **Örnek vakayla dene** düğmesinin adı. |
| 3 | Nasıl çalışır? | Akış görseli ya da 3 sütunlu bento | Adım adları: **Yakala → Kontrol Et → Bulgu Kaydı** (`qa-copilot-tr-copy` §1). |
| 4 | Neden QA Co-Pilot? | 2×2 bento | Gizlilik, araç bağımsızlığı, isteğe bağlı AI, açık kaynak. |
| 5 | Odak sahnesi | Bulgu kaydı, `<picture>` açık/koyu | Ürünün en olgun ekranı. |
| 6 | Jira kullanıyorsan | Küçük görsel ya da yok | 2–3 cümle; kurulum `<details>` ya da kılavuz bağlantısı. Jira aktarımı akışın isteğe bağlı devamıdır (`AGENTS.md` §4.5). |
| 7 | Eklentiyi kur | — | Kısa özet + `<details>` içinde adımlar. |
| 8 | Geliştirmek istersen + Lisans | — | Komutlar `<details>` içinde. MIT tek cümle. |

### 2.4 Ana anlatıma girmeyenler

Uzun kurulum, CLI komutları, ortam değişkenleri, kalite kapıları, proje yapısı, mimari diyagram ve sağlayıcı yapılandırması ana anlatıma girmez. Bunlar:

* kısaysa `<details><summary>…</summary>…</details>` bloğuna,
* uzunsa `docs/gelistirici-rehberi.md`, `docs/kullanim-kilavuzu.md` ya da `docs/pilot-rehberi.md` bağlantısına iner.

`<summary>` metni bir eylem ya da sorudur: `Eklentiyi elle kur (3 adım)`, `Geliştirme ortamı`. `<details>` içinde de en fazla bir kod bloğu ve 5 madde olur.

---

## 3. GFM kalıpları

GitHub README'de dış CSS ve JS çalıştırmaz; `style` ve `class` özniteliklerini siler. Yalnızca saf GFM ve GitHub'ın izin verdiği HTML kullanılır: `p`, `h1`–`h6`, `img`, `picture`, `source`, `table`, `tr`, `td`, `th`, `b`, `sub`, `br`, `a`, `details`, `summary`. Hizalama `align`, boyut `width` / `height`, hücre hizası `valign` ile verilir.

### 3.1 Açık/koyu tema: `<picture>`

```html
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/bulgu-kaydi-koyu.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/bulgu-kaydi.png">
    <img src="docs/assets/bulgu-kaydi.png" alt="Bulgu kaydı ekranı: başlık, bulgu türü, yeniden üretme adımları, beklenen ve gerçekleşen sonuç, yanda paket özeti" width="860">
  </picture>
  <br><sub>Bulgu kaydı, masaüstü web panelinde. Açık ve koyu tema sistem ayarına uyar.</sub>
</p>
```

* Yedek `<img>` her zaman açık tema dosyasıdır ve `alt` yalnızca ona yazılır.
* İki dosya aynı piksel boyutunda ve aynı kadrajdadır; yalnızca tema değişir. Ad kuralı: `<ad>.png` ve `<ad>-koyu.png`.
* Tek dosyalı görsel (çifti olmayan) iki zeminde de çalışmak zorundadır (§4.4). Açık zeminli tek görsel koyu GitHub'da parlak bir dikdörtgen olarak görünür; bunu bilerek seç ya da çiftini üret.
* `#gh-dark-mode-only` gibi URL parçası hileleri kullanılmaz; `<picture>` hem GitHub'da hem çoğu ayna sitede çalışır.

### 3.2 Bento ızgara: HTML `<table>`

Özellik vurguları için 2×2 ya da 3 sütunlu tablo. Her hücre: **kalın kısa başlık** (2–4 kelime) + 1–2 cümle + isteğe bağlı küçük görsel.

```html
<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/bento-gizlilik.png" alt="Kontrol Et adımında maskelenmiş e-posta ve istek başlığı etiketleri" width="400"><br>
      <b>Gizlilik varsayılan</b><br>
      Maskeleme tarayıcında yapılır. Şifre ve kart alanlarının değeri hiç okunmaz.
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/bento-arac.png" alt="Markdown, düz metin ve JSON biçim seçimi" width="400"><br>
      <b>Araç bağımsız</b><br>
      Rapor Markdown, düz metin ya da JSON olarak her takip aracına yapıştırılır.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">…</td>
    <td width="50%" valign="top">…</td>
  </tr>
</table>
```

* **Sütun dengesi:** tüm hücrelerde eşit `width` yüzdesi (2 sütun `50%`, 3 sütun `33%`) ve `valign="top"`. Görsel varsa hepsinde aynı boyutta ve aynı oranda olur (2 sütun `width="400"`, 3 sütun `width="260"`); biri görselliyse hepsi görsellidir.
* **Metin uzunluğu eşit:** hücre metinleri birbirine yakın uzunlukta tutulur (en uzun hücre en kısanın iki katını geçmez), yoksa satır yükseklikleri dengesizleşir.
* **Dar ekran:** GitHub tabloyu içerik genişliğinde çizer ve dar ekranda yatay kaydırır. Bu yüzden 3 sütunda hücre görseli 260 px'i, 2 sütunda 400 px'i geçmez; dar görünümde (≈ 375 px) bir sütunun ezilip diğerlerinin geniş kalmadığı gözle kontrol edilir (§7).
* **Satır zemini:** GitHub tablo satırlarına dönüşümlü hafif zemin verebilir. 2×2'de bu kabul edilir; kusursuz eş zemin gerekiyorsa tek satırlık iki ayrı `<table>` kullan.
* Başlık satırı (`<th>`) ve hücre içinde ikinci bir tablo yoktur (kutu içinde kutu ≤ 2, `qa-copilot-design` §1).
* Bento en fazla 4 hücredir (2×2) ya da 3 hücredir (1×3). Daha fazlası vitrin değil listedir.

### 3.3 Hizalama, boyut, alt metin ve altyazı

* `<p align="center">` yalnızca açılış sahnesi, hero ve tekil odak görselleri içindir. Gövde metni sola dayalıdır.
* **Boyut:** görsel kaynağı 2× çözünürlüktedir, README'de `width` ile yarıya indirilir. Tam genişlik sahne `width="860"`–`880`, bento hücresi §3.2'deki gibi. `height` yazılmaz (oran korunur); yalnızca simge için `width` ve `height` birlikte yazılır.
* **`alt` metni Türkçe ve anlamlıdır:** görselin ne gösterdiğini ve okurun ne öğrenmesi gerektiğini söyler, "ekran görüntüsü" ya da dosya adı değildir. Ekrandaki görünür düğme adları aynen yazılır. Dekoratif görsel README'de yoktur.
* **`<sub>` altyazı** en fazla bir cümledir; görselin bağlamını söyler (hangi yüzey, hangi tema). Görseldeki metni tekrar etmez.
* Markdown görsel sözdizimi (`![alt](yol)`) yalnızca ortalanmayan, tek temalı tam genişlik görselde kullanılabilir.

---

## 4. Görsel üretim disiplini (`docs/assets/`)

### 4.1 Ekran görüntüleri uydurulmaz

* Her ekran görüntüsü **çalışan** Web paneli ya da eklenti arayüzünden alınır. Elle çizilmiş, düzenlenmiş ya da AI ile üretilmiş "ürün ekranı" yoktur.
* Önerilen yöntem: derlenmiş uygulamayı Playwright ile sürmek. `pnpm build` sonrası web paneli `pnpm --filter @qa-copilot/web preview` ile `http://localhost:4173` adresinde sunulur; eklenti `apps/extension/dist` klasöründen yüklenir.
* **Genişlikler:** masaüstü web 1280 px, yan panel 420 px. `deviceScaleFactor: 2` ile çekilir.
* **Tema:** uygulama ilk açılışta `prefers-color-scheme`'i izler (`host-bridge.ts`), kaydedilmiş tercih yoksa. Her çekim temiz bir tarayıcı bağlamında `colorScheme: 'light'` ve `colorScheme: 'dark'` ile ayrı ayrı yapılır.
* **Hareket:** çekimden önce animasyonların bitmesi beklenir (e2e'deki `settleAnimations` mantığı) ya da `reducedMotion: 'reduce'` kullanılır; yarı saydam ara kare çekilmez.
* **Örnek:** 8 Aralık 2026'da `akis.png`, `bulgu-kaydi.png` ve `bulgu-kaydi-koyu.png` derlenmiş web uygulamasından bu yöntemle yeniden çekildi. Çekim betiği repoda değildir; repoya eklenirse geliştirme aracı olarak kalır ve CI'a bağlanmaz.

### 4.2 Veri gerçekçi ama sentetiktir

* Ekrandaki veri **Örnek vakayla dene** akışından ya da `apps/web/e2e/fixtures` gibi sentetik fikstürlerden gelir: `shop.test.internal`, `KAMPANYA50`, `tr-991a` gibi açıkça uydurma değerler.
* Gerçek kişi adı, e-posta, telefon, TCKN, IBAN, kart numarası, iç alan adı, Jira adresi, erişim anahtarı ya da şirket verisi görünmez. Maskelenmiş etiket (`[REDACTED:EMAIL_1]`) görünebilir; önizlemedeki kısmi değer de sentetik olmalıdır.
* Tarayıcı çubuğu, işletim sistemi kullanıcı adı, sekme başlıkları ve bildirimler kadraja girmez.

### 4.3 Kavramsal görseller: "Teknik Çalışma Tezgâhı" kimliği

Hero kompozisyonu, bento illüstrasyonu ve akış diyagramı `DESIGN.md` §1–2 kimliğini korur:

* Sakin nötr yüzeyler (`--bg-canvas`, `--bg-surface`, `--bg-subtle` değerleri) ve **tek vurgu rengi** petrol yeşili `#007c85`. Kırmızı yalnızca gerçek bir hata gösteriliyorsa görünür.
* İz motifi (çizgi üstünde düğüm, nokta ızgarası `--grid-dot`) kullanılabilir; başka dekoratif gradyan, parıltı, 3B nesne ya da stok illüstrasyon kullanılmaz.
* Yazı tipi IBM Plex Sans (gövde) ve JetBrains Mono (yalnızca gerçek veri). Kavramsal görselde yazı az ve büyüktür: README genişliğinde okunduğunda 12 px'in altına düşen yazı yoktur.
* Kavramsal görsel **gerçek ekran parçalarından** kurulur (çekilmiş görüntülerin kırpılıp yerleştirilmesi). Üründe olmayan düğme, ekran, entegrasyon ya da sayı gösterilmez.
* Kaynak dosya (SVG ya da düzenleme dosyası) tutulacaksa repo dışı açık kaynak çizim aracı kullanılır (`qa-copilot-design` §12); repoya yalnızca dışa aktarılmış PNG girer.

### 4.4 Görsel kontrol listesi

| Kontrol | Ölçüt |
| :--- | :--- |
| Biçim | PNG. Fotoğraf yoksa JPEG kullanılmaz; animasyon gerekiyorsa önce kısa bir tek kare düşünülür. |
| Çözünürlük | README'de gösterilen genişliğin 2 katı (tam genişlik sahne 1600–1800 px). 2000 px'i geçmez. |
| Dosya boyutu | Hedef ≤ 400 KB, üst sınır 800 KB; `docs/assets/` toplamı ≤ 3 MB. Aşarsa önce kadraj ve ölçek küçültülür, sonra kayıpsız sıkıştırma (repo dışı izin verici lisanslı bir araçla; bağımlılık eklenmez). |
| Açık zemin | GitHub açık zeminde (`#ffffff`) görselin kenarı belli ama sert değil; beyaz kart beyaz zemine karışmıyor. |
| Koyu zemin | GitHub koyu zeminde (`#0d1117`) açık temalı tek görsel bilinçli bir seçim; şeffaf alanda açık renkli hale ya da gri gölge kalıntısı yok. |
| Kenar | Gölge kadraj kenarında kesilmiyor; yuvarlatılmış köşe varsa köşe dışı ya tam şeffaf ya da tam zemin rengi. |
| Kontrast | Görseldeki metin, README genişliğinde okunur (≥ 12 px eşdeğeri) ve ürünün kendi kontrast kurallarını taşır. |
| Veri | §4.2: kişisel veri, sır, gerçek alan adı yok. |
| Güncellik | Görseldeki arayüz `main`'deki ve son yayımlanmış sürümdeki arayüzle aynı (düğme adları, adım adları). |
| Çift | `<picture>` kullanılıyorsa açık ve koyu dosya aynı boyutta ve kadrajda. |

---

## 5. Türkçe ve ton

* Cümle düzeni, `…` tek karakter, adım adları özel ad: **Yakala → Kontrol Et → Bulgu Kaydı** (`qa-copilot-tr-copy` §1–2). Arayüzdeki düğme adı README'de aynen ve kalın yazılır: **Raporu kopyala**.
* Okura "sen" diye hitap edilir, kısa ve etken cümlelerle. Pazarlama sıfatı (devrim niteliğinde, mükemmel, akıllı, sihirli) yoktur.
* İngilizce terim yalnızca biçim ve ürün adlarında (HAR, cURL, JSON, Markdown, Jira, AI, API) kalır; diğerleri Türkçeleşir.

---

## 6. Doğruluk: yalnızca var olan yazılır

### 6.1 İddia değil mekanizma

`%100 güvenli`, `tamamen gizli`, `hiçbir veri sızmaz` gibi mutlak iddialar yazılmaz. Yerine mekanizma ve sınırı yazılır:

| Yazma | Yaz | Dayanak |
| :--- | :--- | :--- |
| %100 güvenli | Hassas metin tarayıcında maskelenir; AI ya da Jira'yı sen açmadıkça veri dışarı gitmez. | `packages/redaction`, `AGENTS.md` §2–3 |
| Hassas verileri asla görmez | Şifre, kart ve tek kullanımlık kod alanlarının değeri hiç okunmaz. | `apps/extension/src/capture-guard.ts`, `sensitive-fields.test.ts` |
| Ekran görüntüleri güvende | Ekran görüntüsü AI'ya varsayılan olarak gitmez; her istekte sen işaretlersen gider. Görseldeki yazı otomatik okunmaz. | `includeScreenshots`, `AGENTS.md` §3 |
| Akıllı AI raporu | AI isteğe bağlıdır; yerel model, kendi sohbet aboneliğin ya da kurumunun bulut sağlayıcısı kullanılabilir. | `packages/ui/src/llm-runtime.ts` |

### 6.2 Doğrulama yolu

* Yazılan her yetenek için bir dayanak bulunur: kodda bir yol, bir test ya da `docs/surum-notlari/v<sürüm>.md` içinde bir satır. Bulunamıyorsa yazılmaz.
* Yalnızca `main`'de olan ama yayımlanmamış bir yetenek "yakında" diye yazılmaz; yayımlanınca eklenir.
* Desteklenen tarayıcılar, kısayollar (`Alt+Shift+B` / `⌥⇧B`) ve dosya türleri koddan ve kullanım kılavuzundan doğrulanır.
* Sürüm numarası README'de yalnızca Durum bölümündeki `**Son sürüm: …**` satırında yazılır ve her sürümde güncellenir (`pnpm release:check` denetler; `qa-copilot-release-verify` §3). Başka yerde `v<sürüm>` biçimi kullanılır.

### 6.3 Durum, Bilinen sınırlar ve Lisans

* **Durum** sakin bir paragraftır: aşama (ör. pilot öncesi), her değişikliğin hangi kapılardan geçtiği, henüz canlı ortamda denenmeyenler. Sınır saklanmaz ve büyütülmez; tam liste `docs/gelistirici-rehberi.md#bilinen-sınırlar` bağlantısındadır.
* Uyarı kutusu (`> [!WARNING]`) yalnızca veri kaybı ya da güvenlik riski için kullanılır; durum bilgisi için kullanılmaz.
* **Lisans** tek satırdır: `[MIT](LICENSE)` ve projenin kâr amacı gütmeyen, öğretici açık kaynak olduğu.

---

## 7. README teslim kontrol listesi

Bir README değişikliği teslim edilmeden önce sırayla:

1. **Bağlantılar:** README'deki tüm yerel dosya yolları, görseller ve çapraz bağlantılar var olan bir hedefe gidiyor. Yerel dosyalar için hızlı kontrol (çıktı yalnızca `eksik:` satırı verirse sorun vardır):

   ```bash
   grep -oE '(src|srcset|href)="[^"#]+' README.md | cut -d'"' -f2 | grep -v '://' | sort -u | while read -r p; do [ -e "$p" ] || echo "eksik: $p"; done
   grep -oE '\]\([^)#]+' README.md | cut -c3- | grep -v '://' | sort -u | while read -r p; do [ -e "$p" ] || echo "eksik: $p"; done
   ```

   Başlık çapaları (ör. `docs/gelistirici-rehberi.md#bilinen-sınırlar`) hedef dosyadaki başlıkla karşılaştırılır. Dış bağlantılar (demo, Release, CI) tarayıcıda bir kez açılarak doğrulanır.
2. **Açık/koyu görünüm:** README GitHub önizlemesinde ya da yerel bir GFM önizlemesinde açık ve koyu temada açılır. `<picture>` doğru dosyayı seçiyor, bento sütunları dengeli, dar görünümde (≈ 375 px) tablo bir sütunu ezmiyor, görsellerin kenarında sorun yok (§4.4).
3. **Ritim denetimi:** açılış sahnesinde tek baskın eylem ve rozet yok; her bölümde ≤ 3 cümle ve bir görsel sahne; `##` sayısı ≤ 8; kurulum ve CLI ayrıntısı `<details>` ya da `docs/` içinde.
4. **Doğruluk denetimi:** her iddianın §6.2'deki dayanağı var; ekran görüntüleri güncel arayüzle aynı.
5. **Sır taraması:**

   ```bash
   pnpm secrets:check --redact=100
   ```

6. **Boşluk hatası:**

   ```bash
   git diff --check
   ```

7. Commit tek amaçlıdır (`docs(readme): …`), devir notu `qa-copilot-release-verify` §3'e göre güncellenir; kullanıcı istemedikçe push yapılmaz.
