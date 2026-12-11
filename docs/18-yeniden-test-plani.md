# Yeniden test: ister analizi ve geliştirme planı

**Tarih:** 11 Aralık 2026 · **Kaynak:** kullanıcı talebi · **Hedef sürüm:** v0.6.0 · **Durum:** Dalga 1 ve 2 v0.6.0 ile yayımlandı; gerçek kurumsal Jira doğrulaması ve Dalga 3'ün sağlamlaştırma maddeleri bekliyor

## 1. İster analizi

### 1.1 Talep

> "Yeni bir özellik aynı bug kaydı, koşum kanıtı gibi ayrı bir sekmede 'Yeniden Test' sekmesi olsun. İlgili bugı seçeyim test adımına geldiğinde. Ben bug kaydının retestini eklenti üzerinden yapayım kısaca. Bulgu kaydı düzelmişse koşum esnasında topladığım kanıtları/ekran görüntüleri/logları vs. yorum ve attachment olarak ekleyelim."

### 1.2 Çözdüğü sorun

Hata düzeltilip teste döndüğünde testçi bugün Jira'da kaydı arar, ayrı araçla görüntü alır, günlükleri elle toplar, kişisel veriyi elle siler, yorumu yazar ve dosyaları tek tek yükler. Eklenti hatayı **açarken** bu işi üstleniyor, **kapatırken** hiçbir şey yapmıyor.

### 1.3 Cümleden gereksinime

| # | Kullanıcının sözü | Gereksinim |
|---|---|---|
| G1 | "ayrı bir sekmede" | Üçüncü çalışma sekmesi: **Yeniden test**. Diğer iki sekmenin işini bozmaz. |
| G2 | "ilgili bugı seçeyim test adımına geldiğinde" | Jira'da test durumundaki hatalar listelenir, biri seçilir. |
| G3 | "retestini eklenti üzerinden yapayım" | Canlı kayıt bu hata için başlatılır ve biter. |
| G4 | "düzelmişse" | Testçi sonucu kendisi işaretler; eklenti karar vermez. |
| G5 | "kanıtları/ekran görüntüleri/logları vs." | Görüntü, ağ istekleri, konsol kayıtları, adımlar; hangisinin gideceğini testçi seçer. |
| G6 | "yorum ve attachment olarak ekleyelim" | Seçilen hata kaydına bir yorum ve dosya ekleri yazılır. Yeni kayıt açılmaz. |

Söylenmeyen ama zorunlu olanlar:

| # | Gereksinim | Neden |
|---|---|---|
| G7 | Giden her şey maskelenir, göndermeden önce önizlenir. | AGENTS.md §3; yorum Jira'da kalıcıdır ve kaydı izleyenlere bildirim gider. |
| G8 | Aynı yorum ve ek iki kez yazılmaz. | Bağlantı koparsa testçi yeniden basar. |
| G9 | Panel kapanırsa toplanan kanıt kaybolmaz. | Bulgu akışında bugün böyle. |
| G10 | Yarım kalan bulgu, yeniden test sırasında olduğu gibi kalır. | Testçi iki işi iç içe yürütür. |

### 1.4 Belirsizlikler

| # | Nokta | Planın kabulü |
|---|---|---|
| B1 | "Test adımı" ne demek? | Hatanın Jira'daki durumu. Adı kurumdan kuruma değişir, bu yüzden testçi ilk kullanımda projenin kendi durumlarından seçer. Öteki olası okuma (akışın bir adımında hata seçmek) da karşılanır: listede olmayan kaydın anahtarı elle yazılabilir. |
| B2 | "Koşum" Xray koşumu mu? | Hayır, yeniden deneme sırasında alınan canlı kayıt. |
| B3 | Hata **düzelmemişse**? | **Karar K1.** Öneri: aynı yoldan **Düzelmemiş** sonucu yazılır. |
| B4 | Jira durumu değişsin mi? | **Karar K2.** Öneri: bu sürümde hayır; panel kaydı Jira'da açan bağlantıyı verir. |

## 2. Kabul ölçütleri

| # | Durum | Beklenen |
|---|---|---|
| A1 | Jira bağlı değil, web paneli ya da Jira Cloud | Nedeni ve **Jira ayarlarını aç** görünür (Koşum kanıtı ile aynı). |
| A2 | Sekme ilk kez açıldı | Proje ve test durumu sorulur; seçim hatırlanır, bir daha sorulmaz. |
| A3 | Test durumunda 3 hata var | Üçü de anahtar, başlık ve durumla listelenir; en son güncellenen üstte. |
| A4 | Test durumunda hata yok | "Test bekleyen hata yok" ve anahtarla ekleme alanı. |
| A5 | Hata seçildi | Başlık ve açıklama panelde okunur; tek birincil düğme **Kaydı başlat**. |
| A6 | Yarım bir bulgu açıkken yeniden test yapıldı | Bulgunun görüntüleri, seçimi ve düzenlemeleri birebir aynı. |
| A7 | Yeniden test kaydı sürerken **Bulgu kaydı** açıldı | "QA-412 yeniden test ediliyor" ve **Yeniden teste dön**; ikinci kayıt başlamaz. Tersi de geçerli. |
| A8 | Sonuç **Düzelmiş**, 2 görüntü ve günlükler seçili | Jira'da bir yorum, 2 `.png`, 1 `.zip`; yorumda görüntüler küçük resim olarak görünür. |
| A9 | Yakalanan veride TCKN ve e-posta var | Yorumda ve dosyalarda maskeli; 11 haneli sipariş numarası korunur. |
| A10 | Bir ek yüklenemedi | Yorum yazılmaz, eksik ek adıyla söylenir, **Yeniden dene** yalnız onu yükler. |
| A11 | Yorum isteğinin yanıtı kayboldu | Jira'daki yorumlar okunur; varsa ikinci kez yazılmaz, okunamazsa "doğrulanamadı". |
| A12 | Kayıt bu arada test durumundan çıktı | Göndermeden önce söylenir, testçi onaylarsa gider. |
| A13 | Panel kayıttan sonra kapatılıp açıldı | Seçili hata, kanıt, sonuç ve not geri gelir. |

## 3. Ekran

Tek sekme, üç hâl; üst üste bilgi kutusu yok.

1. **Seç:** **Yeniden test edilecek hatayı seç** başlığı, süzme kutusu, **Yalnız bana ait olanlar** (atanan ya da açan), liste.
2. **Test et:** hatanın başlığı, katlanır açıklama, **Kaydı başlat**. Kayıt sürerken bugünkü canlı kayıt ekranı; birincil düğme **Sonucu gir**.
3. **Sonuç:** **Düzelmiş / Düzelmemiş**, not, kanıt seçimi, "N veri maskelendi", **Yorumu önizle**, birincil düğme **Jira'ya ekle**. Sonunda **Jira'da aç** ve **Başka hata seç**.

Örnek yorum:

```
*Yeniden test: Düzelmiş*
*Ortam:* Chrome 143, macOS 26
*Zaman:* 11.12.2026 16:40
*Sayfa:* /checkout

*Adımlar*
1. Kupon alanına 'KAMPANYA50' değeri girildi
2. "Kuponu Uygula" butonuna tıklandı

*İstekler*
- POST /api/cart/coupon: 200

!yeniden-test-a1b2c3-1.png|thumbnail!
Günlükler: [^yeniden-test-a1b2c3.zip]
```

* Dosya adındaki kısa kimlik hem yorumu hem ekleri tekilleştirir (G8).
* `.zip` yalnız günlük içerir: okunur özet, ağ istekleri, konsol, maskelenmiş paket. Görüntüler ayrı ek olduğu için pakete girmez.
* Sonuç **Düzelmiş** ise yakalanan hatalar kendiliğinden seçilmez; alakasız bir konsol hatası yorumu çelişkili gösterirdi.

## 4. Teknik analiz

### 4.1 Hazır olanlar

Canlı kayıt, görsel düzenleyici, maskeleme, istek ayrıntısı, ek yükleme (`uploadArtifacts`, yinelemeyi önler), Jira anahtarı ve ağ geçidi altyapısı. Yeni paket ve yeni eklenti izni gerekmez. Üç sekme 320 px'e sığar (ölçüldü: 292 / 296 px, taşma yok).

### 4.2 Engel: tek tampon, tek bulgu

Yeniden test bugünkü kayıt yoluna doğrudan bağlanırsa G10 altı yerden bozulur:

| # | Yer | Ne olur |
|---|---|---|
| R1 | `background.ts` `captureBugNowUnlocked` | Yeniden test, saklanan bulgunun üzerine yazar. |
| R2 | `useLiveSession.ts` `applyCapturedLiveBundle` | Açık bulgu ekranda değişir, düzenlemeleri silinir. |
| R3 | `background.ts` kısayol dinleyicisi | `Alt+Shift+B`, süren kayda değil saklanan bulguya görüntü ekler. |
| R4 | `useLiveSession.ts` `subscribeScreenshotCaptured` | Kaydın görüntüsü açık bulguya girer. |
| R5 | `background.ts` `preserveUnsavedSession` | Paketlenmemiş yeniden test, sonraki kayıtta "bulgu" olarak saklanır. |
| R6 | `background.ts` `CLEAR_PENDING_BUNDLE` | Bulguda **Yeni kayıt**, paketlenmemiş yeniden test tamponunu siler. |

**Çözüm:** aynı anda tek kayıt sürer ama oturum amacını taşır (`retest?: { issueKey }`). Biten kayıt amacına göre ayrı yere yazılır (`latest_retest_v1`) ve ayrı olayla duyurulur (`RETEST_CAPTURED`). Kayıt sürerken görüntü her zaman o kayda gider.

### 4.3 Jira'da eksik olanlar (Data Center, REST v2)

| İş | Uç | Not |
|---|---|---|
| Durum listesi | `GET project/{key}/statuses` | Kayıt tipine göre gruplu gelir; hata tipi `pickDefaultIssueType` ile bulunur. |
| Hata listesi | `POST search` | Mevcut `searchIssues` Jira'nın seçicisini kullanır, duruma göre süzmez. JQL yalnız doğrulanmış proje anahtarı ve sayısal kimliklerle kurulur; testçinin metni girmez. |
| Kayıt okuma | `GET issue/{key}` | Başlık, açıklama, durum, ek listesi. |
| Yükleme sınırı | `GET attachment/meta` | Sınırı aşan dosya Jira'da "404" döner; bu yüzden önceden sorulur. |
| Yetki | `GET mypermissions?issueKey=` | Yorum ve ek yetkisi kayıttan önce denetlenir; yetki adları canlıda doğrulanacak. |
| Yorum yazma ve okuma | `POST` / `GET issue/{key}/comment` | Yanıt kaybolursa son yorumlar okunur (`total` ile son sayfa). |

Uçlar Jira Data Center 9.12 belgesinden doğrulandı (Cloud'un arama adresi ve yorum biçimi ayrıdır, bu yüzden kapsam dışı).

### 4.4 Güvenlik

* Yorum ve günlükler `redactEvidenceBundle` + `redactText` son kapısından, görüntüler üst veri temizliğinden geçer; not alanı da maskelenir.
* Jira'dan gelen başlık ve açıklama güvenilmez sayılır: Zod, düz metin, AI'a gitmez. AI istemi değişmez.
* Ağ geçidinde yeni uçlar aynı izinli köken listesine bağlıdır; denetim kaydına içerik yazılmaz.

### 4.5 Bütçe (K3)

Toplam JS 693.265 / 700.000 bayt. Koşum kanıtı ekranı tek başına 15 KB olduğundan yeni ekran sığmaz. Öneri: toplam sınır 730 KB. Ekran tembel yüklenir, açılış sınırı (660 KB) değişmez.

## 5. Geliştirme planı

İlk plandan fark: gerçek kurumsal Jira en büyük bilinmeyen (yetki, durum adları, yükleme sınırı). Bu yüzden Jira yazma en başa alındı; **ilk dalganın sonunda kullanıcı bir deneme kaydında dener**, kayıt ayrıştırma ondan sonra gelir.

### Dalga 1 — Hatayı seç, görüntüyle yorum ekle

Görüntü, kayda hiç dokunmayan mevcut `captureExecutionScreenshot` ile alınır; R1–R6 bu dalgada oluşmaz.

| # | Görev | Yer | Efor | Karşıladığı |
|---|---|---|---|---|
| 1.1 | Zod sözleşmeleri: hata özeti, durum, sonuç girdisi ve çıktısı | `jira-kit/src/retest.ts` (yeni) | S | hepsi |
| 1.2 | Yorum biçimi (kaçışlı Wiki Markup, aynı girdi aynı metin) | `jira-kit/src/retest-comment.ts` (yeni) | S | G6, A8 |
| 1.3 | İstemci: durumlar, liste, kayıt, yetki, yorum; önce ek sonra yorum | `jira-kit/src/jira-client.ts` | M | A2–A4, A10–A12 |
| 1.4 | Mesaj şemaları, köprü, ağ geçidi uçları | `apps/extension`, `apps/gateway`, `host-bridge.ts` | M | A1 |
| 1.5 | Sekme ve **Seç** / **Sonuç** hâlleri, durum tercihinin saklanması, notun maskelenmesi, görüntüde alan gizleme, yorum önizlemesi | `ui/src/components/RetestView.tsx` (yeni), `AppShell.tsx` | L | G1, G2, G4, G7, A1–A5 |
| 1.6 | JS bütçe sınırı (K3) | `build-extension.mjs` | S | — |

**Ara kontrol:** kullanıcı kurumsal Jira'da bir deneme kaydında dener.

### Dalga 2 — Canlı kayıt ve günlükler

| # | Görev | Yer | Efor | Karşıladığı |
|---|---|---|---|---|
| 2.1 | Önce R1–R6'nın her biri için düşen test | `apps/extension` birim ve e2e | M | G10 |
| 2.2 | Oturum amacı, ayrı saklama, `RETEST_CAPTURED` | `background.ts`, `finding-store.ts`, `messages.ts` | L | A6, A13 |
| 2.3 | Panelde amaç ayrımı ve **Test et** hâli | `useLiveSession.ts`, `useRetest.ts` (yeni), `LiveSessionPanel.tsx` | L | G3, A6, A7 |
| 2.4 | Adım, istek ve konsol seçimi; maskeleme özeti | `RetestView.tsx` | M | G5, G7, A9 |
| 2.5 | Günlük `.zip`'i (bugünkü her zaman bulgu raporu içerir) | `jira-kit/src/zip-builder.ts` | S | A8 |

**Sonuç (11 Aralık 2026):** tamamlandı. R1–R6'nın her biri testle korunuyor; A5–A9 ve A13 gerçek eklentide, sahte Jira Data Center'a karşı `apps/extension/e2e/retest.spec.ts` ile geçti. Toplam JS 729.360 / 730.000 bayt: panelde çalışmayan şemalar ve ön yükleme kodu paketten çıkarıldı, sınır değişmedi. Dalga 3'te panele kod eklenirse önce sınır konuşulmalı.

### Dalga 3 — Sağlamlaştırma ve sürüm

| # | Görev | Efor |
|---|---|---|
| 3.1 | Gerçek eklenti e2e: A1–A13; 320 / 420 / 1280 px, açık ve koyu, klavye, axe | M |
| 3.2 | Kayıp yanıt, yetkisiz kullanıcı, silinmiş kayıt, büyük dosya, kapanan sekme | M |
| 3.3 | Kılavuz, geliştirici rehberi, README, sürüm notu; 8 kapı | S |

Her dalga kendi commit'leriyle `main`'de yeşil kapanır. Push ve yayın ayrıca sorulur.

## 6. Kararlar

Kullanıcı işi bu önerilerle başlatmak üzere devretti (11 Aralık 2026).

| # | Soru | Öneri |
|---|---|---|
| K1 | Hata düzelmemişse de yorum ve kanıt eklensin mi? | Evet. Sonuç baştan bilinemez, ek maliyeti küçük. |
| K2 | Panel Jira durumunu değiştirsin mi? | Bu sürümde hayır. Geçişler zorunlu alan isteyebilir. |
| K3 | Toplam JS sınırı 730 KB olsun mu? | Evet. Açılış yükü sınırı değişmez. |

## 7. Riskler

| Risk | Önlem |
|---|---|
| Kurumsal Jira yetki ya da sınır nedeniyle yazmayı reddeder | Dalga 1 sonunda canlı deneme; yetki ve sınır önceden sorulur. |
| Yanlış hataya yorum yazılır | Anahtar ve başlık gönder düğmesinin üstünde görünür; kayıt göndermeden önce yeniden okunur. |
| Bulgu akışı bozulur | 2.1'deki düşen testler; A6 gerçek eklentide. |
| `AppShell.tsx` (1.743 satır) daha da büyür | Yeniden test durumu kendi kancasında; AppShell yalnız sekmeyi bağlar. |

## 8. Kapsam dışı

Jira durumunu değiştirme, Jira Cloud, Xray koşumuyla bağ, toplu yeniden test, eski ve yeni kanıtın otomatik karşılaştırılması, AI ile yorum yazma.
