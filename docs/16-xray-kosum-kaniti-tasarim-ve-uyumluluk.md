# Xray koşum kanıtı: tasarım denetimi ve uyumluluk analizi

**Tarih:** 10 Aralık 2026 · **Kapsam:** PR #1 ile `main`'e giren **Koşum kanıtı** ekranı (`a6f1926`) ve bu analizdeki düzeltmeler · **Durum:** v0.4.5 ile yayımlandı, uyumluluk bölümü v0.4.6'ya göre güncel; gerçek Xray Data Center doğrulaması bekliyor

v0.4.4'ten sonra arayüze giren tek yenilik bu ekran. Bu belge, ekranı `qa-copilot-design` öz-denetiminden (CLARIFY → DISTILL → CRITIQUE → POLISH) geçirir ve mevcut ürünle, tarayıcılarla, Jira/Xray ile uyumunu çıkarır. Ölçüm ve ekran görüntüleri gerçek eklentiden (headless Chromium, 320 / 420 / 1280 px, açık ve koyu tema) alındı.

## 1. Tasarım denetimi

| # | Bulgu | Kural | Karar | Durum |
| :--- | :--- | :--- | :--- | :--- |
| T1 | Sekmeler Jira'sı olmayan her kullanıcıya görünüyordu. | Tek odak; v0.4.4 "Jira adresi yoksa Jira görünmez" kararı | Sekmeler yalnızca Jira Data Center adresi girilmişken çizilir. **11 Aralık 2026 kullanıcı kararıyla değişti:** sekme her zaman görünür (Ayarlar ekranı hariç); bağlantı eksikse nedeni ve **Jira ayarlarını aç** düğmesini gösteren boş durum açılır. | Düzeltildi (`5dd421b`), sonra değişti |
| T2 | Akış ekranında İngilizce etiketler: "Execution ID", "Pass", "Fail"; "Senaryo ID" karışık dil. | Temel 1: akışta İngilizce kelime yok | Etiketler **Koşum kaydı** / **Test kaydı**; sonuçlar **Geçti** / **Başarısız** (Xray'e yine `PASS` / `FAIL` gider). Alt başlık: "Xray'deki koşum ve test kaydının anahtarını gir." Xray terimleriyle (Test Execution, Test) eşleşme kullanım kılavuzunda. | Düzeltildi |
| T3 | Erişim anahtarı (PAT) yokken her şey doldurulup ancak **Koşuma kaydet**'e basınca hata çıkıyordu. | Çıkmaz yok; hata önceden söylenir | Sekme açılınca ve Ayarlar'dan dönünce bağlantı kontrol edilir. Anahtar yoksa tek satır yönlendirme ve **Ayarlar'dan bağlan** bağlantısı çıkar; **Koşuma kaydet** devre dışı kalır. Jira aktarım ekranındaki cümleyle aynı dil. | Düzeltildi |
| T4 | **Gizle veya vurgula** açılınca Chrome "willReadFrequently" uyarısı basıyor; eklentide bu uyarı `chrome://extensions` **Hatalar** listesine düşüyordu. Bulgu akışındaki düzenleyici de aynı. | v0.4.4 "Hatalar listesi temiz" sözü | Tuval bağlamı `willReadFrequently` ile açılır. | Düzeltildi |
| T5 | PR'ın e2e testi ortak `launchExtension` yardımcısını kullanmıyordu; Hatalar listesi koruması bu testte çalışmıyordu (T4 bu yüzden gizli kalmıştı). | v0.4.4 e2e hata koruması | Test ortak yardımcıya bağlandı. | Düzeltildi |
| T6 | Bulgu akışında bir paket açıkken üstte iki gezinme satırı var (sekmeler + adım çizgisi), 420 px'te içerikten önce ≈ 150 px. | Tek odak, ilk 3 saniye | Kabul edildi: iki satır farklı soruyu yanıtlıyor (hangi iş / hangi adım) ve sekmeler yalnızca Xray kullananlarda görünüyor. Üst çubuğa taşımak 320 px'te sığmıyor. | Bilinçli bırakıldı |
| T7 | **Görüntüyü kaldır** görselin altında, **Gizle veya vurgula** üstte. | Tutarlılık | Kart içinde iki eylem ayrı satırda kalıyor; 320 px'te tek satıra sığmıyor. | Bilinçli bırakıldı |
| T8 | Tasarım kuralı "sekme bugün yok" diyordu. | Belge doğruluğu | `qa-copilot-design` §13 güncellendi. | Düzeltildi |

**Ölçüm (gerçek eklenti):** 320 / 420 / 1280 px, açık ve koyu temada yatay taşma yok; iki kimlik alanı aynı satırda, aynı boyda; ekranda tek birincil düğme; axe WCAG 2.1 AA 0 ihlal; sekmeler okla, Home ve End ile gezilir. Bundle: açılış JS 611.162 / 660.000, toplam JS 663.731 / 700.000, CSS 49.905 / 50.000 bayt (yeni CSS eklenmedi).

## 2. Uyumluluk analizi

### 2.1 Jira ve Xray

| Konu | Durum | Dayanak |
| :--- | :--- | :--- |
| Xray Data Center / Server | REST v1 ile Test Execution’a bağlı testler listelenir. Test Execution ve Test anahtarlarıyla bulunan Test Run’a sonuç, kanıt ve seçili Jira bulgusu yazılır. Yazma isteğinden sonra aynı Test Run yeniden okunur. | `packages/jira-kit/src/jira-client.ts` |
| Xray Cloud | **Desteklenmez** (farklı API). Jira Cloud seçiliyken sekme Data Center gerektiğini söyler. | `AppShell.tsx`, `jira-client.ts` |
| Kimlik biçimi | Jira anahtarı (`QA-120`) ya da sayısal kimlik; sayısal kimlik `/issue/{id}` ile anahtara çevrilir. Yanıttaki anahtarlar girilenle eşleşmezse yazılmaz. | `execution-evidence.ts` |
| Sonuç adları | Seçenekler bağlı Xray’in Test Run statü kataloğundan (`GET /rest/raven/1.0/api/settings/teststatuses`) gelir. Seçili Test Run’ın mevcut statüsü bağımsız okunur. Katalog okunamazsa **Geçti (PASS)** ve **Başarısız (FAIL)** sunulur. **Mevcut sonucu koru** varsayılan kalır. Statü değişikliğini Xray koşumun yetkilerine ve iş akışına göre uygular. | [Xray ayar API’si](https://getxraydocs.atlassian.net/wiki/spaces/XRAY760/pages/48760681/Settings%2B-%2BREST) |
| Koşum yorumu | Test Run’ın `comment` alanına, **Ayarlar → Koşum yorumu**’nda seçilen bilgiler Wiki Markup olarak eklenir. Önce mevcut yorum okunur, yeni metin altına yazılır; okunamazsa yazılmaz, aynı metin varsa yinelenmez. Yorum en çok 8.000 karakterdir. | Canlı doğrulanmadı |
| TXT karakter kümesi | `.txt` ekleri UTF-8 BOM ile başlar ve `text/plain;charset=utf-8` türüyle gider. | Canlı doğrulanmadı |
| Tekrar yükleme | Xray, yeniden denemede mevcut dosya adlarındaki UUID ile eşleştirilir. Görüntü, paket ve özet için sıra numaraları ayrı tutulur. Paket ve özet kimlikleri maskelenmiş içerikten türetilir. | `execution-evidence.test.ts` |
| Yazma doğrulaması | Panel ekleri Xray’den okunan UUID’lerle eşleştirir ve bağlantıyı Jira anahtarıyla doğrular. Bir ek eksikse veya okuma tamamlanamazsa testçi yeniden deneyebilir. | `execution-evidence.test.ts` |
| Ek boyutu | Bir gönderimde en çok 8 görüntü ve 2 paket dosyası olabilir. Toplam base64 yükü en çok 20 MB, TXT içeriği en çok 256 KB olabilir. Jira yöneticisinin belirlediği ek sınırı ayrıca geçerlidir. | Canlı doğrulanmadı |
| Ağ geçidi | `/api/v1/jira/execution-evidence`, `execution-tests`, `execution-statuses` ve `execution-run-status` yalnızca izinli Jira Data Center kökenlerini kabul eder. İstek gövdesi sınırı 25 MB’dır. Denetim kaydı yalnızca istek üst verisini içerir. | `apps/gateway/src/app.ts` |

### 2.2 Tarayıcı ve eklenti

| Konu | Durum |
| :--- | :--- |
| Chrome / Edge | `minimum_chrome_version` 114 (Side Panel). Kullanılan API'ler (`tabs.captureVisibleTab`, `crypto.randomUUID`, `Intl.DateTimeFormat`) bu sürümde var. |
| İzin | Ekran görüntüsü için `<all_urls>` isteğe bağlı izni; **Site izni ver** canlı kaydı yeniden başlatmaz (`refreshRecording: false`). |
| Web paneli | Koşum kanıtı yalnızca eklentide. Web panelinde sekme, tarayıcı eklentisi gerektiğini söyler. |
| Hatalar listesi | Koşum kanıtı akışı (çekim ve görsel düzenleme) sonunda eklentinin Hatalar listesi boş (e2e korumalı, T4–T5). |

### 2.3 Mevcut özelliklerle etkileşim

| Özellik | Davranış |
| :--- | :--- |
| Canlı kayıt | Koşum görüntüsü canlı kayda eklenmez; kayıt oturumunun ekran görüntüsü sayacı değişmez (e2e). |
| Kısayol (`Alt+Shift+B`) | Her zaman bulgu akışına çeker, Koşum kanıtı sekmesi açıkken de. Koşum görüntüsü yalnızca **Ekran görüntüsü al** ile alınır. |
| Yapıştırma | Koşum kanıtı açıkken yapıştırılan içerik bulgu kanıtı olarak alınmaz. |
| AI, performans, maskeleme | Koşuma eklenen ZIP ve TXT, Jira aktarımıyla aynı maskelenmiş bulgu paketi ve taslaktan oluşturulur. Seçilen performans kanıtı ve teknik ayrıntılar ZIP’te yer alır. Önizleme, gönderilen kısa TXT ile aynı maskeleme yolunu kullanır. ZIP hazırlanırken ve TXT gönderilirken son maskeleme uygulanır. Koşuma kaydetme AI çağrısı yapmaz. Görseldeki hassas alanlar **Gizle** ile kapatılır ve görüntü üst verisi gönderimden önce temizlenir. |
| Kalıcılık | Koşum kimlikleri, görüntüleri ve paket dosyası seçimleri panel açıkken tutulur. |

## 3. Sürümden önce canlı doğrulanacaklar

Testler sahte Jira/Xray yanıtlarıyla çalışır. Sürüm notunda "canlı doğrulanmadı" diye yazılır; pilot öncesinde gerçek bir Xray Data Center'da şu sıra denenir:

1. Anahtar ve sayısal kimlikle bir koşum bulunur; yanlış eşleşen kimlik reddedilir.
2. Paneldeki mevcut sonuç seçili Test Run ile eşleşir. **Geçti (PASS)**, **Başarısız (FAIL)** ve tanımlı bir özel statü Xray’e doğru yazılır. Statü kataloğuna erişilemeyen bir hesapla **Mevcut sonucu koru** seçildiğinde ek Xray’de görünür ve koşumun statüsü korunur. Aynı hesapla **Geçti (PASS)** seçildiğinde statü de yazılır.
3. Görüntü Xray **Execution Evidence** bölümünde beklenen adla görünür; aynı gönderim yeniden denenince ikinci kopya oluşmaz.
4. Büyük (≥ 5 MB) bir görüntü Jira'nın ek sınırına takılırsa anlaşılır bir hata çıkar.
5. ZIP ve TXT kanıtı Xray’de beklenen ad ve içerik türleriyle görünür. ZIP indirilip açılır, TXT Xray içinde indirmeden okunur ve aynı içerik yeniden gönderildiğinde iki ek de yinelenmez.
6. Test seçicisi seçili çalıştırmaya bağlı testleri gösterir. Çalıştırma değişince listelenen hedefler değişir.
7. Panelden seçilen mevcut Jira bulgusu aynı Test Run’ın **Defects** bölümünde görünür ve ekler teyit edilir. Sunucu yazdıktan sonra bağlantı koparsa yeniden deneme yalnız eksik öğeleri tamamlar.
8. **Koşum yorumu** Xray’de doğru biçimle görünür, elle yazılmış yorum korunur. TXT kanıtındaki Türkçe karakterler Xray içinde ve indirilen dosyada doğru okunur.

## 4. v0.4.5 sürüm notuna girenler

Sonraki sürümlerin kapsamı [sürüm notlarındadır](surum-notlari/).

* **Xray koşumuna kanıt** (Jira Data Center): sekme yalnızca Data Center adresi girilince görünür; Xray Cloud desteklenmez; canlı doğrulanmadı.
* **Görsel düzenleyici** artık eklentinin Hatalar listesine uyarı yazmıyor.
* **Jira aktarım ekranı** ilk kullanımda yüklenir; panel açılışı ≈ 42 KB daha hafif.
* Bundle bütçesi açılış JS'i ve toplam JS'i ayrı ölçer.
