# QA Co-Pilot — Pilot Katılımcı Rehberi

Bu sayfa pilot katılımcıları içindir: 5 dakikada kur, dene ve geri bildirim ver. Ayrıntılı kullanım için [Kullanım Kılavuzu](kullanim-kilavuzu.md).

**Ne işe yarar?** Web uygulamasını test ederken bir hata gördüğünde tek tıkla ekran görüntüsü, tıklama adımları ve ağ/konsol hatalarını toplar; kişisel verileri **bilgisayarından çıkmadan** maskeler ve paylaşılabilir bir bulgu kaydı (Markdown, düz metin, JSON veya `.zip`) üretir.

---

## 1. Kurulum (Chrome veya Edge)

1. Pilot sorumlusunun paylaştığı eklenti ZIP’ini indir. Ekip aynı paketi kullansın. Yerel pilot paketinin dosya adında sürüm ve kaynak commit kimliği bulunur.
2. Zip'i **kalıcı bir klasöre** aç (ör. `Belgeler/qa-copilot`). İçinden `qa-copilot-extension` klasörü çıkar. *Bu klasörü silme; eklenti oradan çalışır.*
3. Tarayıcıda `chrome://extensions` (Edge'de `edge://extensions`) adresini aç ve sağ üstten **Geliştirici modu**'nu aç.
4. **Paketlenmemiş öğe yükle** → `qa-copilot-extension` klasörünü seç.
5. Araç çubuğundaki yapboz simgesinden **QA Co-Pilot**'u sabitle. Simgeye tıklayınca yan panel açılır.

> Kurumsal bilgisayarında **Geliştirici modu** kapalıysa (BT politikası) bu yöntem çalışmaz; pilot sorumlusuna haber ver.

### Windows ve macOS farkları

| | Windows | macOS |
| :--- | :--- | :--- |
| Zip'i açma | Sağ tık → **Tümünü ayıkla**. Windows bir dış klasör ekler. İçindeki `manifest.json` dosyasını içeren **`qa-copilot-extension`** klasörünü seç. | Çift tıkla; `İndirilenler`'de çıkan `qa-copilot-extension` klasörünü `Belgeler`'e taşı. |
| Edge'de geliştirici modu | `edge://extensions` → sol alttaki **Geliştirici modu**, ardından üstte **Paketlenmemiş öğe yükle**. | Aynı. |
| Ekran görüntüsü ekleme kısayolu | `Alt+Shift+B` | `⌥⇧B` (Option+Shift+B) |
| Yapıştırma (log, cURL, görsel) | `Ctrl+V` | `⌘V` |
| Görsel gizlemede geri al | `Ctrl+Z` | `⌘Z` |
| Kurumsal kısıt | Yönetilen makinelerde Geliştirici modu sık kapatılır. | Genellikle daha az kısıtlıdır. |

**Sürümünü öğren:** Panel → **Ayarlar** → en altta `Sürüm x.y.z`.

**Güncelleme:** Yeni zip'i **aynı klasörün üzerine** aç (dosyaları değiştir) ve `chrome://extensions` sayfasında eklentinin **Yenile** simgesine bas. Aynı klasörü kullanırsan ayarların korunur.

---

## 2. İlk 5 dakika

1. Paneli aç → **Örnek vakayla dene**. Üç adımı (Yakala → Kontrol Et → Bulgu Kaydı) sentetik bir vakada gez.
2. Bir **test/staging** sayfasına geç → **Kaydı başlat**. İlk kez soruluyorsa site iznini onayla.
3. Normal testini yap. **Ekran görüntüsü ekle** (veya `Alt+Shift+B`, Mac'te `⌥⇧B`) ile birden fazla kare topla; hazır olunca **Bulguyu incele**'ye bas.
4. **Kontrol Et**'te nelerin maskelendiğine bak; ekran görüntüsünde kişisel bilgi varsa **Alan gizle** ile kapat.
5. **Bulgu Kaydı**'nda raporu kopyala veya `.zip` indir.

İlk denemeleri **üretim ortamında değil**, test ortamında yap.

---

## 3. Verilerin ne olur? (kısa ve kesin)

| Durum | Ne olur? |
| :--- | :--- |
| Varsayılan kullanım | Her şey tarayıcında, yerelde işlenir. Eklenti **hiçbir sunucuya veri göndermez** ve **kullanım istatistiği (telemetri) toplamaz**. |
| Şifre, kart, CVV, tek kullanımlık kod alanları | Kayıt sırasında **değerleri hiç okunmaz**. |
| Diğer tek satırlık alanlara yazdığın değerler | Adımlara maskelenerek girer. Ad ve adres gibi kalıbı olmayan bilgi tanınmaz; test verisi kullan. |
| TCKN, IBAN, kart no, e-posta, erişim anahtarları | Rapora girmeden önce yerelde maskelenir (`[REDACTED:…]`). |
| Eklentide son bulgu ve taslak | Kanıt metni ve elle yazılan taslak alanları yerel depoya yazılmadan maskelenir. Panel açıldığında son adım ve kanıt seçimleri geri gelir. |
| Ekran görüntüsündeki yazı | Otomatik maskelenmez (görsel). **Alan gizle** ile sen kapatırsın. |
| Raporu kopyalamak / `.zip` indirmek | Yalnızca senin eyleminle olur; nereye yapıştırdığın sana kalmış. |
| AI ile Geliştir (isteğe bağlı) | Yalnızca Ayarlar'da bir sağlayıcı seçersen çalışır (bulut sağlayıcılarda oturumluk anahtar da gerekir; yerel Ollama'da veri bilgisayardan çıkmaz); maskelenmiş metin gider. Ekran görüntüsü **yalnızca kutuyu işaretlersen** gider. |
| Jira'ya aktar (isteğe bağlı) | Yalnızca Ayarlar'da açar ve erişim anahtarını girersen çalışır. |
| Jira erişim anahtarı ve AI anahtarı | Yalnızca o tarayıcı oturumunun belleğinde tutulur; diske yazılmaz, tarayıcıyı kapatınca silinir. |

---

## 4. Bilinen sınırlar

* Kayıtlı sekme arka plandaysa ekran görüntüsü alınamaz (adımlar ve hatalar yine yakalanır). Panelde **Sekmeye dön**'e bas.
* `chrome://`, Chrome Web Store gibi korumalı sayfalarda kayıt yapılamaz.
* Zip ile kurulum kendiliğinden güncellenmez; yeni sürümde zip'i yeniden aç.
* AI bağlantılarından yalnızca Google Gemini gerçek anahtarla denendi; diğer sağlayıcılar gerçek servislerle denenmedi. Jira aktarımı sahte bir Jira sunucusuyla uçtan uca test edildi, gerçek kurulumlarda ilk kaydı bir **test projesinde** aç. Jira bir kaydı reddederse ekranda Jira'nın kendi gerekçesi alan adıyla yazar; bu mesajı geri bildirimine ekle.

---

## 5. Geri bildirim

Geri bildirimini **pilot sorumlusuna** ilet. **Herkese açık bir yere (ör. açık GitHub sayfası) şirket verisi, gerçek ekran görüntüsü, iç adres veya müşteri bilgisi koyma.**

Kısa şablon:

```
Sürüm (Ayarlar'ın en altı):
Tarayıcı ve işletim sistemi:
Ne yapıyordum:
Ne bekliyordum:
Ne oldu:
Tekrarlanabiliyor mu? (her zaman / bazen / bir kez)
Örnek vakayla da oluyor mu?:
```

Ekran görüntüsü paylaşacaksan önce **Alan gizle** ile kişisel bilgileri kapat ya da sorunu **Örnek vakayla dene** üzerinde yeniden üret.

### Kısa ekip pilotu

Bir testçi ve bulguları inceleyecek bir geliştiriciyle aynı test akışından **5–10 benzer bulgu** seç. İlk grupta ekibin mevcut yöntemini, ikinci grupta Co-Pilot’un yerel taslağını kullan. İki grupta kaydı benzer ayrıntı düzeyinde ve aynı paylaşım kanalına hazırla.

İlk kurulumdan sonra `qa-copilot-pilot-ornek.har` dosyasıyla prova yap. **Dosya seç → Kontrol Et → Bulgu Kaydını Hazırla** akışında başlık, gerçekleşen sonuç ve teknik özet `POST /api/checkout/payment` isteğindeki `503` hatasını göstermeli. İndirilen ZIP iki ağ hatasını da içermeli. Ölçüm tablosuna gerçek ekip vakalarını kaydet.

Her vaka için süreyi hatayı fark ettiğin anda başlat, geliştiriciye göndermeye hazır olduğunda durdur. Otomatik taslakta ilk önerilen ana hatayı düzenlemeden önce değerlendir. Geliştirici ilk incelemede yeniden üretim için ek bilgi isterse son sütuna nedenini yaz. Ölçümde vaka kodu ve kısa iş türü yeterli.

| Vaka kodu ve türü | Yöntem | Süre (dk) | Önerilen ana hata doğru mu? | Elle düzeltilen alanlar | Geliştirici ek bilgi istedi mi? |
| :--- | :--- | ---: | :--- | :--- | :--- |
| P01 | Mevcut yöntem | | Uygulanmaz | | Bekliyor |
| P02 | Co-Pilot | | Evet / Hayır / Belirsiz | Başlık / Gerçekleşen / Teknik kanıt | Bekliyor |

Pilot sonunda iki yöntemin **medyan hazırlama süresini** ve **ek bilgi istenen kayıt oranını** karşılaştır. Co-Pilot’ta ana hatanın yanlış seçildiği vakalar tekrarlanıyorsa beklenen hata türünü ve düzeltilen alanı not al. Bu kayıtlar, ana kanıtın testçi tarafından seçilmesine öncelik verip vermeyeceğimizi belirler.

---

## 6. Hızlı sorun giderme

| Belirti | Çözüm |
| :--- | :--- |
| Simge görünmüyor | Yapboz simgesinden QA Co-Pilot'u sabitle. |
| "Bu sayfada yakalama yapılamaz" | Korumalı sayfadasın; normal bir `https://` test sayfasına geç. |
| Site izni sorulmadı / reddedildi | Eklenti simgesine sağ tık → site erişimi ayarlarından izin ver, kaydı yeniden başlat. |
| Kısayol çalışmıyor | `chrome://extensions/shortcuts` sayfasından kısayolu kontrol et veya değiştir. |
| Güncellemeden sonra eski sürüm görünüyor | `chrome://extensions` → QA Co-Pilot → **Yenile**; Ayarlar'da sürümü kontrol et. |
