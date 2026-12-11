# QA Exploratory Co-Pilot — Kullanım kılavuzu

Bu rehber, **QA Exploratory Co-Pilot** aracını günlük manuel ve keşifsel testlerde (Web, Mobil, API) kullanacak QA mühendisleri ve test uzmanları için adım adım hazırlanmıştır.

> **Temel ilke:** Yakaladığın tüm log, ağ isteği ve metinler **önce kendi tarayıcında yerelde maskelenir**. Sen onaylayıp kopyalamadıkça veya açıkça bir dış servis (AI / Jira) tetiklemedikçe hiçbir veri bilgisayarından dışarı çıkmaz.

---

## 1. Nasıl Açılır? (İki Çalışma Yolu)

| Kullanım Senaryosu | Hangisini Açmalısın? | Nasıl Başlatılır? |
| :--- | :--- | :--- |
| **Web uygulaması testi — Hazır `.zip` (Node gerekmez)** | **Chrome / Edge Side Panel Eklentisi** | 1. [GitHub Releases](https://github.com/muhomerucar/qa-copilot/releases/latest) sayfasından `qa-copilot-extension-v0.6.0.zip` dosyasını indir ve kalıcı bir klasöre aç<br>2. Chrome/Edge'de `chrome://extensions` (Edge: `edge://extensions`) → **Geliştirici Modu**'nu aç<br>3. **Paketlenmemiş öğe yükle** → açılan `qa-copilot-extension` klasörünü seç<br>4. Araç çubuğundaki yapboz simgesinden **QA Co-Pilot**'u sabitleyip yan paneli aç *(Windows/macOS farkları ve güncelleme için: [Pilot Katılımcı Rehberi](pilot-rehberi.md))* |
| **Web uygulaması testi — Kaynaktan derleme** | **Chrome / Edge Side Panel Eklentisi** | `pnpm build:ext` → `chrome://extensions` → **Paketlenmemiş öğe yükle** → `apps/extension/dist` klasörünü seç |
| **Mobil / API testi veya kurulumsuz kullanım** (ekran görüntüsü, HAR, cURL, Logcat, iOS crash) | **Web paneli** | [Web panelini aç](https://muhomerucar.github.io/qa-copilot/). Yerel çalıştırmak için `pnpm dev:web` komutuyla başlatıp `http://localhost:4173` adresini aç. |

> **İpucu:** Uygulama içindeyken üst çubuktaki **`? Kılavuz`** düğmesine (veya `Ayarlar → Kullanım kılavuzu`) tıklayarak kısa özet penceresini her an açabilirsin.

---

## 2. Günlük 3 Adımlı Test Akışı

Her bulgu aynı 3 sakin adımdan geçer: **`1. Yakala → 2. Kontrol Et → 3. Bulgu Kaydı`**

> **Not:** Adımlara istediğin sırayla geçebilirsin, ancak *Kontrol Et* yalnızca gizlilik kontrolünü gerçekten gördüğünde "tamamlandı" olur. Adımı atlarsan veya sonradan kanıt kapsamını değiştirirsen (kategori, dosya) Bulgu Kaydı ekranında **Kontrol Et** uyarısı çıkar ve paket özeti "hazır" demez.

> **Paylaşılacaklar:** Bulgu Kaydı ekranında rapor kartının altındaki **Paylaşılacaklar** özeti, kopyalama/.zip öncesi gerçekten gidecekleri kısa çipler hâlinde listeler: görsel, hata ve adım sayıları, ek dosyalar (çıkardığın kategori "dahil değil" diye görünür). Altında görselde kaç alanın gizlendiği (gizlenmediyse "Görselde alan gizlenmedi."), kontrol yapıldıysa "Gizlilik kontrolü yapıldı." ve maskelenmiş **sayfa adresi** yazar. Kontrolü atladıysan ya da kapsam değiştiyse bunu raporun üstündeki tek uyarı, **Kontrol Et** bağlantısıyla birlikte söyler. Kapsamı değiştirmek için başlığın yanındaki tek **Değiştir** seni Adım 1'e götürür. Kontrol edilmiş kapsamla rapor ilk kez hazır olunca başlığın yanında küçük bir **mühür** işareti belirir; kontrolü atladıysan mühür yoktur.

> **Alan durumları:** Bulgu Kaydı'nda her alanın etiket satırının sağı metnin kaynağını söyler: **Kanıttan dolduruldu**, **AI önerisi** (AI değiştirdiyse **AI güncelledi**) veya **Düzenlendi**. Kanıttan ya da AI'dan dolan kutunun sol kenarında ince bir çizgi görünür; sen yazınca kalkar. Düzenlediysen **Otomatik metne dön** / **Öneriye dön** ile geri alabilirsin. Katlanan bölüm başlıklarında kaynak yalnız simgeyle görünür (üzerine gelince ne olduğu yazar). Yazdığın metinde hassas veri varsa **"N veri maskeli girer"** rozeti çıkar (değerin kendisi gösterilmez). Sınıra yaklaşınca sayaç uyarır.

> **Yüksek kontrast:** İşletim sistemi ayarlarında "kontrastı artır" açıksa (örneğin macOS: Erişilebilirlik → Ekran → Kontrastı artır) arayüz ikincil metinleri ve kenarlıkları koyulaştırır; ayrıca bir ayar gerekmez.

> **Yeni kayıt:** Üst çubuktaki (veya Jira ekranındaki) **Yeni kayıt** düğmesi önce onay ister; onaylarsan mevcut paket, ekran görüntüleri ve taslak bu cihazdan **geri alınamaz** biçimde silinir. **Vazgeç** (veya `Esc`) kaydı olduğu gibi korur. Adım değiştirdiğinde klavye odağı yeni adımın başlığına taşınır.

### Adım 1 — Kanıtları Yakala veya Ekle

#### A) Chrome / Edge Eklentisi ile Canlı Web Kaydı
1. Test edeceğin web sayfasına geç ve yan panelde **Kaydı başlat** düğmesine tıkla. Kayıt, o an açık olan sekmede yapılır.
2. İlk kez başlatıyorsan tarayıcı isteğe bağlı site izni sorabilir; onayladığında eklenti sayfa içi tıklama, form gönderimi, gezinme, konsol hataları ve `4xx/5xx` ağ isteklerini sessizce kaydetmeye başlar (Chrome'da sarı debugger uyarı bandı çıkmaz).
3. **Şifre ve hassas alan koruması:** Şifre (`type="password"`), kredi kartı (`cc-*`), tek kullanımlık kod (`OTP/SMS`), `CVV`, `PIN`, `TCKN`, `IBAN` alanlarının değerleri **kayıt anında asla okunmaz**; yalnızca *"hassas alan engellendi"* bilgisi kaydedilir.
4. Normal testini yap:
   * Yan paneli kapatsan bile araç çubuğundaki simgede canlı kayıt işareti (`●`) veya yakalanan hata sayısı görünür.
   * Başka bir sekmeye geçersen panelde **Sekmeye dön** kısayolu çıkar; kayıtlı sekme kapansa bile başka bir sekmenin verisi pakete karıştırılmaz.
5. Farklı adımlarda veya hata anında paneldeki **Ekran görüntüsü ekle** düğmesine tıkla ya da klavye kısayolunu kullan (kayıt ekranından çıkmadan en fazla `8` kare biriktirebilirsin; hazır olunca **Bulguyu incele** ile — ya da kanıt toplandıysa **Kaydı durdur** ile — kaydı durdurup tüm kareleri Adım 1'e taşırsın):
   * **macOS:** `⌥⇧B`
   * **Windows / Linux:** `Alt+Shift+B`
   * *(Kısayol çakışıyorsa Chrome'da `chrome://extensions/shortcuts` sayfasından değiştirebilirsin. Adım 1'deyken de **+ Görüntü çek** veya kısayolla mevcut pakete ek kare ekleyebilirsin.)*
   * *Not:* Kayıtlı sekme arka plandaysa tarayıcı güvenlik kuralı gereği ekran görüntüsü alınamaz; ancak adımlar ve hatalar yine de yakalanır ve panelde nedeni gösterilir.
6. Kayıt işine yaramayacaksa **Kaydı sil**'e bas. Onaylarsan toplanan adımlar, hatalar ve ekran görüntüleri incelemeye alınmadan silinir; bu işlem geri alınamaz.

##### Canlı ağ ayrıntıları

Kayıt sürerken sayfanın yaptığı çağrılar panelde listelenir; geliştirici araçlarını açman ya da bir ayar yapman gerekmez. Bir satıra tıkladığında üç sekme açılır: **Başlıklar**, **İstek** (sorgu parametreleri ve istek gövdesi) ve **Yanıt**. Çağrı başka bir servise gitse de (ör. sayfa `www.site.com`, API `api.site.com`) ayrıntıları görünür. Şifre, erişim anahtarı gibi değerler maskelenir, JSON girintili yazılır. Aynı sekmeler kayıt bittikten sonra **Ağ istekleri → İncele** ve **Ağ ve konsol hataları → İncele** içinde de vardır.

Başarılı bir çağrıda **Pakete ekle** kutusunu işaretlersen çağrı, kayıt bitince Adım 1'e seçili gelir. Seçimi burada değiştirebilirsin. Panel JSON, XML, HTML, düz metin ve form gövdelerini 128 KiB'a kadar gösterir. Uzun bir kayıtta yer açmak için en eski gövdeler düşer, pakete eklediğin çağrılar en sona kalır.

Görünmeyenler: tarayıcının kendi eklediği başlıklar (`User-Agent`, `Cookie`), başka adresteki sunucunun paylaşmadığı yanıt başlıkları, sayfaya gömülü çerçevelerin (iframe) çağrıları ve kayıt başlamadan önce yapılan çağrılar.

#### B) Mobil, API veya Dosya ile Kanıt Ekleme (Web Paneli & Eklenti)
Eklenti başlatmadan da doğrudan kanıt toplayabilirsin:
* **Sürükle-bırak** veya herhangi bir yerdeyken **`⌘V` / `Ctrl+V` ile yapıştır:**
  * Ekran görüntüsü (`.png`, `.jpg`, `.webp`) — EXIF / GPS / cihaz üst verileri yüklenirken otomatik temizlenir.
  * Yakala adımında dosyayı sayfanın herhangi bir yerine bırakabilirsin.
  * Yalnız görsel veya mobil log eklediğinde cihaz bilinemez: ortam boş kalır ve **Doğrulanması önerilen noktalar**'da hatırlatılır.
  * Chrome DevTools'tan alınan **`.har`** dosyası.
  * Chrome DevTools → Network → **"Copy as cURL"** metni (veya `cURL veya log metni yapıştır` alanı).
  * **Android Logcat** (`adb logcat`) veya **iOS crash** metin dosyası.
* **İlk deneme:** Kendi dosyan yoksa açılış ekranındaki **Örnek vakayla dene** düğmesiyle tüm akışı sentetik bir vakada 30 saniyede deneyimleyebilirsin.

#### C) Adım 1'de Paketi İnceleme ve Ayıklama
* Her kanıt kategorisi (**Ekran görüntüsü**, **Ağ & konsol hataları**, **Kullanıcı adımları**, **Ortam & ek dosyalar**) onay kutusuyla pakete dahil edilir veya çıkarılır.
* **Ağ & konsol hataları → İncele:**
  * Tüm başlık ve gövdeler burada da **maskelenmiş** görünür (ham PII gösterilmez).
  * Aynı `METHOD + yol + durum kodu` hataları `×N` olarak gruplanır. Satırı açınca **Gösterilen tekrar** listesinden her tekrarın kendi ayrıntısına geçebilir, istediğini ana hata yapabilirsin.
  * Satıra tıklayarak maskelenmiş başlık/gövdeyi inceleyebilir, kopyala simgesiyle tek tıkla **maskelenmiş** metni kopyalayabilirsin.
  * Birden çok ağ hatası varsa ilgili satırın ayrıntısında **Ana hata olarak seç** düğmesini kullan. Yerel taslağın otomatik başlığı, gerçekleşen sonucu ve teknik özeti bu olayı kullanır. **AI ile geliştir** ve BYO-Chat'te **İstem kopyala** da bu olayı kanıt sınırı dolsa bile isteme koyar ve taslağın ona göre kurulmasını ister. Düğmeye yeniden basınca otomatik seçime dönersin.
* **Kullanıcı adımları → İncele:** Konuyla ilgisiz bir adımı satır sonundaki çöp simgesiyle tek tek çıkarabilirsin.
* **Performans → İncele:** Eklentiyle kayıt yaptıysan bu satır kayıt sırasında ölçülen süreleri gösterir: bir adımdan sonra en uzun bekleme, en yavaş istek ve sayfanın açılış ölçümleri (LCP, CLS, INP). Her satırda **iyi / iyileştirilmeli / kötü** derecesi vardır. "Kötü" bir sonuç varsa satır pakete işaretli gelir; yoksa işaretsiz gelir. Ölçüm senin makinende ve ağında yapılır, laboratuvar ölçümü değildir. Adım beklemesi, adımdan sonraki 1 sn içinde başlayan isteklerin en geç bitenine kadar geçen süredir; kesin neden değil, tahmindir. Web panelinde HAR dosyası eklersen yalnızca yavaş istekler gösterilir. Birden çok yavaş istek varsa tamamı **Yavaş istekler** altında açılır; rapora en yavaşı girer. Seçili performans kanıtı rapora ve Jira'ya **Performans** bölümü olarak girer; **AI ile geliştir** de en fazla 5 satırlık özeti görür. Ağ ya da konsol hatası yokken "kötü" sonuç varsa yerel taslak bulgu türünü **Performans** önerir.
* Canlı kayıtta veya HAR dosyasında bulunan başarılı çağrıları **Ağ istekleri → İncele** bölümünden seç. Adres, yöntem veya durum koduyla arayabilir, **Tümünü seç** ya da aramadayken **Listelenenleri seç** ile toplu işaretleyebilirsin. Maskelenmiş adres, metot, durum kodu, saat ve süre bulguya eklenir. İçe aktarılan HAR’da uygun kısa JSON yanıtı varsa maskelenmiş kesiti çağrıyla birlikte eklenir. HAR dosyasını da paylaşmak için **Ortam & ek dosyalar** altındaki dosya kutusunu işaretle.
* **Kısa notun:** Gözlemlediğin hatayı tek cümleyle yazman (ör. *"KAMPANYA50 kuponu uygulanınca 500 dönüyor"*) taslak kalitesini ciddi ölçüde artırır.

---

### Görseli düzenle

Ekran görüntüsündeki hassas bilgileri görsel düzenleyicide kapatabilirsin.

1. Görselin yanındaki **Görseli düzenle** düğmesine tıkla. Bulgu Kaydı adımında görsele **Kanıtı göster** ile ulaşabilirsin.
2. Üstteki araçlardan birini seç ve görselde istediğin alanın üzerinde sürükle. **Gizle**, hassas alanı tek renkle kapatır. **Vurgula**, hata bölgesine çerçeve ekler.
3. Küçük ayrıntılar için büyüteç düğmeleriyle yakınlaştır. Yakınlaştırma yalnızca ekrandaki görünümü değiştirir.
4. Yanlış çizdiysen **Geri al** düğmesini veya **`Ctrl+Z` / `⌘Z`** kısayolunu kullan.
5. **Kaydet** ile düzenlenmiş görsel önizlemeye, `.zip` paketine ve Jira ekine yansır. Kaydetmeden kapatırsan pencere önce sorar.

Kaydedilen gizleme kalıcıdır. Vurguyu sonradan silebilirsin: görseli yeniden aç, görselin altındaki **Vurgu 1** düğmesine bas ve kaydet. Görsel özgün boyutunda kalır; yalnızca uzun kenarı 2560 pikseli aşanlar küçültülür.

Klavyeyle **Tab** ile görsel alanına git ve **Enter** ile seçime başla. Ok tuşları seçimi taşır. **Shift + ok tuşları** boyutunu değiştirir. **Enter** alanı ekler, **Escape** devam eden seçimi iptal eder. Düzenlemeyi bitirince **Kaydet** düğmesine git.

---

### Adım 2 — Yerel Gizliliği Kontrol Et

1. Alt çubuktan **Kontrol Et** düğmesine tıkla.
2. Tüm maskelenen veriler (`[REDACTED:HEADER_SECRET_1]`, `[REDACTED:EMAIL_1]`, `[REDACTED:TCKN_1]` vb.) listelenir; ham hassas değerler ekrana yazılmaz. Her satırın altında verinin nerede bulunduğu yazar (ör. *Ağ hatası POST /api/checkout, istek başlığı (Authorization)* ya da *Test notu*). Aynı veri birçok yerde geçiyorsa tek satırda `×N` ile gösterilir ve bir kez sayılır; **yerde daha** bağlantısı diğer yerleri açar.
3. Üstteki **kategori filtre çipleri** (ör. *E-posta*, *İstek başlığı*) ile yalnızca belirli bir türe odaklanabilirsin.
4. Ekran görüntün varsa hemen üstte küçük önizlemesi ve kaç alanın gizlendiği görünür. Görseli düzenlemek için **Görseli düzenle** düğmesine tıkla.

---

### Adım 3 — Bulgu kaydını hazırla ve Paylaş

Bu ekran **araç-bağımsızdır**; Jira kullanmıyorsan sürecin burada biter:
1. **Kanıt Kartı & Zaman Çizgisi (*"Neler yaşandı"*):** Ekran görüntünü, hata sayaçlarını ve kronolojik olay izini gözden geçir; çok olay varsa **Tümünü göster** ile genişletebilirsin. Her olayın simgesi türünü gösterir: 🖱 tıklama, ⌨ giriş, gezinme oku, gönderim oku, kilit (gizli alan değeri okunmadı), sunucu simgesi (ağ hatası, kırmızı), terminal (konsol hatası) ve uyarı üçgeni (konsol uyarısı, sarı). Hem adım hem ağ/konsol olayı varsa üstteki **Tümü / Adımlar / Ağ / Konsol** düğmeleriyle yalnızca istediğin türü görebilirsin.
   * Tıklama adımları artık yalnızca "div öğesine tıklandı" demez: butonlar adıyla, öneri/liste/tablo öğeleri ise konumuyla ve ait olduğu alan/bölüm adıyla yazılır (ör. *"Şehir" alanının öneri listesinde 2. seçeneğe tıklandı*). Güvenlik gereği sayfadaki metin okunmaz; bu yüzden hangi öneri satırının seçildiği adımda konumuyla görünür.
   * Bir alana yazdığın değer adıma alan adıyla girer: *"Şehir alanına 'Ankara' değeri girildi"*. Alan adı önce etiketten, sonra `aria-label`, yer tutucu ve `name`/`id` bilgisinden alınır. Değer saklanmadan önce maskelenir. Şifre, kart, CVV, PIN ve tek kullanımlık kod alanlarının değeri hiç okunmaz, adımda `'*****'` yazar. Çok satırlı metin kutularında yalnızca *"değer girildi"* yazar. Ad veya adres gibi bir kalıbı olmayan kişisel bilgiyi maskeleme tanıyamaz: gerçek kişi verisi yazdıysan adımı **Kontrol Et**'te gözden geçir, gerekirse çıkar.
2. **Başlık, Bulgu türü, Beklenen / Gerçekleşen ve Yazım Tonu:** Başlığı ve türü düzenle. **Beklenen** ve **Gerçekleşen** kutularına kendi gözlemini yaz; boş bırakırsan otomatik üretilen genel metin kullanılır. Yazdıkların rapora girmeden maskelenir (ör. e-posta `[REDACTED:EMAIL_1]` olur; kutuda yazdığın hâliyle kalır). Yeni bir AI/BYO taslağı geldiğinde elle yazdıkların korunur; **Öneriye dön** ile taslağın önerisine geçersin. Yazım tonu ve biçim, rapor kartının altındaki **Biçim ve yazım tonu** bölümündedir (kapalıyken seçili olanı söyler, ör. *Markdown, standart ton*); başlığa tıklayıp **Standart / Kısa / Teknik** tonlarından birini seç. Elle yazdıkların ton değişince korunur. Kutular metne göre büyür. Alınmış AI taslağı da korunur; yeni ton sonraki AI taslağında uygulanır.
   * **Temel alanlar açık, ayrıntılar katlanır:** Başlık, tür ve önem, adımlar, Beklenen ve Gerçekleşen her zaman görünür. **Ön değerlendirme**, **Doğrulanması önerilen noktalar**, **Ortam ve maskeleme**, **Biçim ve yazım tonu** ve **Teknik kanıt özeti** kapalı başlar; başlık satırı içeriğin kısa özetini gösterir (ör. *4 veri maskelendi, Chrome 131, macOS 15*). Başlığa tıklayınca açılır; açık bıraktığın bölümler bir sonraki kayıtta da açık gelir.
   * **Yeniden üretme adımları → Düzenle** ile ön koşulları ve adımları değiştirebilirsin. Her satıra bir madde yaz ve **Adımları kaydet**’i seç. Kopya, ZIP ve Jira aynı maskelenmiş listeleri kullanır. **Kısa** yazım tonu yerel taslaktaki adımları korur.
3. **Kopyalama Biçimi:** **Biçim ve yazım tonu** bölümünü açınca görünen **Kopyalama biçimi** seçeneklerinden **Markdown**, **Düz metin** veya **JSON**'u seç. Seçim yalnızca panoya gideni değiştirir; rapor ekranda düzenlenebilir kalır. Kopyalanacak metni görmek için **Kopyalanacak metni göster**'e bas. Geliştirici için JSON özeti **Teknik kanıt özeti** bölümündedir; **JSON'u kopyala** ile panoya alabilirsin.
4. **Paylaşım:**
   * **Raporu kopyala:** Seçili kopyalama biçimini panoya kopyalar (GitHub Issues, Linear, GitLab, Azure Boards, Slack, e-posta için hazır).
   * **`.zip` İndir:** Maskelenmiş ekran görüntüsü, rapor ve tüm temizlenmiş log/JSON kanıtlarını tek arşivde indirir.

---

## 3. AI İle Geliştirme ve Keşif Oturumu Özeti (İsteğe Bağlı)

Varsayılan mod **Yerel taslak (çevrimdışı)** olup sıfır ağ çağrısıyla çalışır. Daha zengin bir AI taslağı istersen **`Ayarlar → Yapay Zekâ Sağlayıcısı`** bölümünden bir mod seçebilirsin:

| Mod | API Anahtarı? | Nasıl Kullanılır? |
| :--- | :---: | :--- |
| **Yerel taslak (çevrimdışı)** | Gerekmez | Varsayılan. Ağa çıkmaz; kanıtlardan her seferinde aynı taslağı üretir. |
| **Kendi AI sohbetim (`BYO-Chat`)** | Gerekmez | Adım 3'te **İstem kopyala** → kendi ChatGPT / Claude / Copilot sohbetine yapıştır → dönen yanıtı **Yanıtı yapıştır → Taslağa uygula** ile geri al. Yanıttaki kanıt referansları yalnızca kopyaladığın istemdeki kayıtlardan kabul edilir; yapıştırmadan önce istemi bu panelden kopyala. |
| **Ollama / LM Studio (yerel, çevrimdışı)** | Gerekmez | Bilgisayarındaki yerel modele (`http://localhost:11434/v1` veya `http://127.0.0.1:1234/v1`) bağlanır; sıfır veri çıkışı. |
| **Bulut & Kurumsal API'ler** (`OpenAI`, `GitHub Models`, `Anthropic`, `Google Gemini`, `Azure OpenAI`, `Azure Claude`, `OpenAI uyumlu özel sunucu`) | Oturumluk | Bulgu Kaydı’nda **Ayarlar’dan API anahtarı gir** ile anahtar alanını aç. **Kaydet** anahtarı ağa çıkmadan oturum belleğine alır. **Bağlantıyı test et** başarılı olursa anahtar yine belleğe alınır ve aynı bulguya dönersin. |

### Canlı AI Kullanırken Bilmen Gerekenler
* **AI ile geliştir:** Adım 3'te seçili sağlayıcıya yalnızca yerelde maskelenmiş kanıtları gönderir. Uzun sürerse **İptal** düğmesiyle isteği anında kesebilirsin; sağlayıcı yanıt vermezse uygulama çökmez, sakin bir bildirimle yerel taslağa döner.
* **Ekran görüntüsü rızası (önemli):** Ekran görüntüsü LLM'e **varsayılan olarak gönderilmez**. Görseli de göndermek istiyorsan **Ekran görüntüsünü de gönder** kutusunu işaretle. Görselde gizlenen alan yoksa uyarı çıkar; her tamamlanan istek, yeni görsel yükleme veya sağlayıcı değişiminde onay kutusu güvenlik için otomatik sıfırlanır.
* **Keşif Oturumu Özeti (`SessionReport`):** Adım 3 altındaki **Kanıt ve zaman çizgisi → Kanıtı göster** bölümünü, ardından **Keşif oturumu özeti → Oturum özeti** bölümünü açıp oturum hedefini (*charter*) girerek kapsanan alanlar, riskler ve önerilen kenar durumlarını üretip **Özeti kopyala** ile Markdown olarak paylaşabilirsin.

---

## 4. Opsiyonel Jira Aktarımı (Data Center & Cloud)

Jira kullanıyorsan:
1. **`Ayarlar`** → **Jira bağlantısı** kartında **Jira'yı bağla**'ya bas. Jira adresini girdiğinde Bulgu ekranında **Jira'ya aktar** kendiliğinden görünür; ayrı bir anahtar yoktur. Jira'yı bırakmak için aynı kartta **Jira bağlantısını kaldır**.
2. **Jira ortamı** seç:
   * **Jira Data Center:** Jira adresi + oturumluk **Kişisel erişim anahtarı (PAT)**.
   * **Jira Cloud:** Jira adresi + **Jira Cloud e-postası (zorunlu)** + oturumluk **API Token**.
3. Tarayıcı Web Panelinde CORS engeliyle karşılaşırsan yerel Gateway adresini (`http://localhost:8787`) gir veya doğrudan **Chrome / Edge Eklentisi** üzerinden gönder (eklenti CORS olmadan bağlanır).
4. **Bağlantıyı test et** ile bağlantıyı doğrula.
5. Adım 3 altındaki **Jira'ya aktar →** düğmesine geç:
   * Oturum anahtarı gerektiğinde **Ayarlar’dan bağlan** ile anahtar alanını aç. **Bağlantıyı test et** başarılı olunca aynı aktarım ekranına dönersin.
   * **Jira projesi:** Kutuya proje anahtarı veya adını yazdıkça projeler süzülür (örnek/sabit proje yoktur). Binlerce projeli kurumlarda liste dışında kalırsa anahtarı yazıp **Jira’da anahtarı kontrol et** ile doğrudan doğrulayabilirsin.
   * **Kayıt tipi:** Projenin gerçek tiplerinden gelir; varsayılan *Bug*, yoksa *Hata*.
   * **Alanlar:** Yalnızca **Jira'nın kendisinin zorunlu tuttuğu** ve otomatik doldurulamayan alanlar istenir ("Jira 1 alanın doldurulmasını istiyor"). Çoğu projede hiç alan çıkmaz; doğrudan gönderirsin. Diğer alanlar **İsteğe bağlı alanlar** altında kapalı durur. Jira'nın o ekranda tanımadığı hiçbir alan gönderilmez.
   * Ekip ayar dosyasındaki proje profili yalnızca alanları otomatik doldurur ve öne çıkarır; hiçbir alanı zorunlu yapmaz.
   * PAT bağlı değilse doğrudan **Jira Wiki / Cloud Markdown kopyala** ile manuel yapıştırabilir; PAT bağlıysa **Jira kaydı oluştur** ile kaydı, ekleri ve ilişkili kayıt bağlarını otomatik açabilirsin.
   * Kısmi hata olursa yeni mükerrer kayıt açmadan yalnızca başarısız ek/bağlar tekrar denenir.

### Hatayı Yeniden Test Etme

Düzeltilip teste dönen bir hatanın sonucunu eklentiden Jira kaydına yazarsın. **Jira Data Center** bağlantısı gerekir; bağlantı eksikse sekme seni Jira ayarlarına götürür. Yeni Jira kaydı açılmaz ve kaydın durumu değişmez.

1. Yan panelde **Yeniden test** sekmesini aç. İlk açılışta Jira projeni ve hataların test için beklediği durumu seç; seçim hatırlanır.
2. Listeden hatayı seç. Listede yoksa **Anahtarla ekle** alanına anahtarını yaz (ör. `QA-412`).
3. Test edeceğin sayfayı aç ve **Kaydı başlat**'a bas. Adımlarını yap, **Ekran görüntüsü ekle** ile kare al, bitince **Sonucu gir**'e bas. Kayıt istemiyorsan **Kayıt almadan sonucu gir** ile yalnız ekran görüntüsü ekleyebilirsin.
4. **Düzelmiş** ya da **Düzelmemiş** seç, istersen not yaz. Yoruma ve `.zip` dosyasına girecek adımları, hataları ve ağ isteklerini işaretle; **İncele** ayrıntısını açar. **Düzelmiş** seçersen yakalanan hatalar işaretli gelmez.
5. Görüntüdeki hassas alanları **Görseli düzenle** ile gizle. **Yorumu önizle** Jira'ya gidecek metni gösterir.
6. **Jira'ya ekle**'ye bas. Önce ekler yüklenir, sonra yorum yazılır. Bir ek yüklenemezse yorum yazılmaz; **Yeniden dene** yalnız eksik olanı gönderir.

* Yeniden test kaydı bulgu kaydından ayrı saklanır. Aynı anda tek kayıt sürer.
* Paneli kapatırsan seçtiğin hata, kanıtlar, sonuç ve not geri gelir. **Başka hata seç** bunları silmeden önce sorar.

### Xray Test Koşumuna Kanıt Ekleme

Bu akışı eklentide **Jira Data Center** bağlantısıyla kullanabilirsin. Önce yukarıdaki bağlantı adımlarını Jira adresin ve kişisel erişim anahtarınla (PAT) tamamlamalısın. **Koşum kanıtı** sekmesi her zaman görünür. Bağlantı eksikse neyin eksik olduğunu söyler, **Jira ayarlarını aç** seni doğrudan ilgili ayara götürür.

1. Yan panelde **Koşum kanıtı** sekmesini aç. **Koşum kaydı** alanına Xray’deki Test Execution kaydının Jira anahtarını veya sayısal kimliğini gir. **Test kaydı** alanında o çalıştırmaya bağlı testi seç. Liste alınamazsa Test kaydının Jira anahtarını ya da sayısal kimliğini elle girebilirsin.
2. Görüntü ekleyeceksen test ettiğin sekme açıkken **Ekran görüntüsü al** düğmesine bas. Panel erişim isterse **Site izni ver** seçeneğini kullan. Bir gönderimde en fazla sekiz görüntü ekleyebilirsin.
3. Göndermeden önce **Görseli düzenle** ile hassas alanları kapatabilir veya ilgili bölgeyi işaretleyebilirsin. Bir eki çıkarmak için **Görüntüyü kaldır** düğmesine bas.
4. Bulgu kaydı’nda hazırladığın bir paket varsa **Bulgu paketinden** grubunda **Maskelenmiş bulgu paketi (.zip)** ve **Okunur özet (.txt)** seçenekleri görünür. **Özeti önizle** ile gönderilecek metni okuyabilir, başlangıçta boş olan kutuları işaretleyerek ekran görüntüsü eklemeden de kaydedebilirsin.
5. **Koşum yorumu** başlangıçta işaretsizdir. İşaretlersen bulgunun özeti koşumun yorum alanına eklenir. Var olan yorumun altına yazılır, aynı metin ikinci kez eklenmez. **Yorumu önizle** ile gidecek metni okuyabilirsin. Yoruma hangi bilgilerin gireceğini **Ayarlar → Koşum yorumu** kartından seçersin: bulgu özeti, ortam ve tarayıcı, zaman damgası, test adımları, ağ hataları, konsol hataları.
6. Aynı paketten **Jira kaydı oluştur** ile bir Jira bulgusu oluşturduysan anahtarı paket seçeneklerinin altında görünür. **Jira bulgusunu koşuma bağla** seçeneğini işaretleyerek mevcut Jira kaydını seçtiğin koşuma bağla. Bağlantıyı dosya eklemeden de kaydedebilirsin.
7. **Koşum sonucu** alanının altında seçtiğin testin mevcut sonucu görünür. Sonucu değiştirmek için bağlı Xray’in sunduğu seçeneklerden birini seç. Örneğin **Geçti (PASS)** ya da ekibinin tanımladığı özel bir statüyü seçebilirsin. Varsayılan **Mevcut sonucu koru** seçeneğiyle yalnızca kanıt veya bulgu bağlantısı ekleyebilirsin. Kanıt eklemeden yalnız sonucu da kaydedebilirsin. Xray sonuç seçenekleri okunamadığında yalnızca **Geçti (PASS)** ve **Başarısız (FAIL)** görünür. **Koşuma kaydet** düğmesine bas.
8. Panel gönderimden sonra Xray’i tekrar okur ve hangi eklerin kayıtlı olduğunu gösterir. Eksik veya doğrulanamamış bir öğe varsa **Koşuma kaydet** ile yeniden dene. Xray’de görünen ekler yinelenmez. Dosyaları koşumun **Execution Evidence** bölümünde açabilirsin.

---

## 5. Ekip Ayar Dosyası (`team-config.json`)

* `Ayarlar` altından **Örnek ayar dosyasını indir** ile ekip şablonunu alıp proje/maskeleme/gürültü filtresi kurallarınızı düzenleyebilir, ekip arkadaşlarınızla **Ekip ayarını içe aktar (.json)** üzerinden paylaşabilirsin.
* **Hatalı isteği cURL olarak kopyala ve izleme kimliği:** Adım 1'de bir ağ hatasını açınca **cURL olarak kopyala** ile isteği terminalde yeniden üretilebilir (bash) komuta çevirebilirsin. Komut yalnızca maskelenmiş veriden kurulur: `[REDACTED:…]` yer tutucularını gerçek değerle değiştirmen gerekir, komutun üstündeki `# Not` satırı bunu hatırlatır. Yanıtta `x-request-id`, `x-correlation-id`, `traceparent` gibi izleme başlıkları varsa **İzleme kimliği** olarak gösterilir, kopyalanan metne ve raporun teknik kanıtına girer; geliştirici bu kimlikle backend logunda tek aramayla isteği bulur. **Sınır:** farklı bir alan adındaki (çapraz kaynaklı) servisin yanıt başlığını tarayıcı, sunucu `Access-Control-Expose-Headers` ile açıkça izin vermedikçe sayfaya göstermez; bu durumda kimlik yakalanamaz (aynı kaynaktaki isteklerde sorun yoktur). Yalnızca bu sekiz izleme başlığı okunur; çerez ve diğer yanıt başlıkları hiç okunmaz.
* **Takip edilen servisler (isteğe bağlı):** Varsayılan olarak tüm servislerin hataları izlenir. Yalnızca belirli servislerle ilgileniyorsan `Ayarlar` altındaki **Yalnızca seçtiğim servisleri izle** anahtarını aç; alan adı (`api.kurum.com`), alan adı/yol (`gateway.kurum.com/v1/odeme`) ya da yalnızca yol (`/graphql`) ekle. Anahtar açık ve liste doluyken listede olmayan servislerin hataları (4xx/5xx dahil) bulguya girmez; bunlar sessizce kaybolmaz: canlı kayıtta **N servis izleniyor · M hata izleme dışında kaldı** satırı, Adım 1'de de **M hata izleme listesi dışında kaldı** notu görünür (başarılı statik dosya gibi gerçekten gürültü olanlar ayrıca "normal kayıt elendi" diye sayılır). Kayıt sırasında hata veren servisler aynı bölümde listelenir; **İzle** ile tek tıkla eklersin. Anahtarı kapatınca liste silinmez, yalnızca uygulanmaz. Ayar `team-config.json` içindeki `capture.trackedEndpoints` ve `capture.trackedEndpointsEnabled` alanlarına yazılır.
* **Performans eşikleri (isteğe bağlı):** `capture.performance` alanıyla ekip eşiklerini değiştirebilirsin: `slowRequestMs` (varsayılan 3000; bunun üstündeki istek ve bekleme "kötü"), `lcpMs`, `cls`, `inpMs` (her biri `{ "good": …, "poor": … }`). Varsayılanlar Google'ın Web Vitals eşikleridir. Arayüzde ayrı ayar yoktur.
* **Güvenlik kuralı:** PAT veya API anahtarı içeren bir ayar dosyası şema doğrulaması tarafından otomatik reddedilir; gizli anahtarlar asla ekip dosyasına konmaz.

---

## 6. Sık Karşılaşılan Durumlar ve Çözümler

| Durum / Mesaj | Neden Olur ve Ne Yapmalısın? |
| :--- | :--- |
| *"Ekran görüntüsü alınamadı; sekme arka planda."* | Kayıtlı sekme o an görünür değil. Paneldeki **Sekmeye dön** düğmesine tıklayıp sekmeyi öne al, sonra tekrar yakala. |
| *"Ekran görüntüsü için site erişim izni gerekli."* / *"Yakalama sınırlı …"* | Chrome, eklentinin ekran görüntüsü almasına yalnızca tüm sitelere erişim izni varken ya da eklentiyi o sekmede simgesi veya kısayolla (`⌥⇧B` / `Alt+Shift+B`) çağırdığında izin verir; giriş (SSO) yönlendirmesi gibi başka adrese geçişlerde bu geçici izin düşer. Paneldeki **Site izni ver** ile kalıcı izni ver ya da izin vermek istemiyorsan kısayolu kullan (`chrome://` veya Chrome Web Store gibi korumalı sayfalarda tarayıcı yakalamaya hiç izin vermez). |
| *"Tarayıcı Jira'ya doğrudan ulaşamadı."* | Web paneli tarayıcının çapraz kaynak (CORS) kuralına tabidir. **Chrome/Edge eklentisini** kullan (eklenti Jira'ya doğrudan bağlanır, ara sunucu gerekmez) ya da ekibinin verdiği ara sunucu adresini `Ayarlar` › Jira bağlantısı › **Gelişmiş bağlantı ayarı** altına gir (yerelde `pnpm dev:gateway`). Eklentide bu ayar yalnızca ekip ayar dosyası bir adres getirdiyse görünür. |
| *"Jira kaydı kabul etmedi. <Alan> (customfield_…): …"* | Jira kaydı reddetti; mesajın devamı Jira'nın kendi gerekçesidir. Belirtilen alanı formda düzelt (alan kırmızı işaretlenir). Alan formda yoksa projenin oluşturma ekranında bir kısıt vardır; mesajı Jira yöneticine ilet. |
| *"Jira … alınamadı: <neden> (HTTP …). <ne yapmalı>"* | Jira isteği reddetti; mesaj nedenini ve yapılacak işi söyler. **401:** erişim anahtarı geçersiz ya da süresi dolmuş (Cloud'da e-posta veya API anahtarı hatalı). **403:** hesabın projeye izni yok; Jira yöneticisinden izin iste. **Doğrulama isteniyor:** Data Center art arda hatalı girişten sonra doğrulama (CAPTCHA) ister; tarayıcıda Jira'ya bir kez giriş yap. **404:** Jira adresi ya da proje anahtarı yanlış. **429 / 5xx:** biraz bekleyip tekrar dene. Proje listesi alınamazsa proje anahtarını (ör. `QA`) elle yazabilirsin. |
| *"Anahtar reddedildi (401/403) (…)"* | Sağlayıcı kimlik bilgisini kabul etmedi; parantez içindeki metin sağlayıcının kendi gerekçesidir (anahtar ve kişisel veri maskelenir). Yanlış/başka kaynağın anahtarı, kapalı anahtar kimlik doğrulaması ya da ağ kısıtı olabilir; gerekçe hangisi olduğunu söyler. |
| *"Model ya da sunucu adresi bulunamadı (404/405)."* | Adres ya da model adı yanlış. **Azure Claude:** Foundry'de adres `https://<kaynak>.services.ai.azure.com` (ya da `/anthropic/v1/messages`) ve model alanı **deployment adı** olmalı. **LiteLLM gibi kurumsal vekilde:** adres `https://<vekil>/v1/messages`, anahtar vekilin sanal anahtarı, model vekildeki model adı (alias) olmalı; `/anthropic/...` yolu vekilin geçiş yoludur ve sanal anahtarı kabul etmez. |
| *"Düz http yalnızca yerel (localhost) adreslerde kullanılabilir."* | API anahtarının ve kanıtların şifresiz ağdan gitmemesi için uzak sunucularda yalnızca `https://` kabul edilir. Yerel `Ollama` / `LM Studio` için `http://localhost:...` veya `http://127.0.0.1:...` kullan. |
| **Ekran görüntüsü LLM'e gitmedi** | Güvenlik gereği ekran görüntüsü varsayılan kapalıdır ve her istek sonrası sıfırlanır. Adım 3'te **Ekran görüntüsünü de gönder** kutusunu işaretle (yerel `Ollama` metin-odaklı çalıştığı için kutu orada gizlidir). |
