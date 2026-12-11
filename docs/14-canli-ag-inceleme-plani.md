# Canlı ağ inceleme planı

QA, seçtiği API çağrısının gönderdiği ve döndürdüğü metni eklenti panelinden okuyabilmeli. Örneğin stok çağrısı HTTP 200 döndüğünde, yanıtta `available` alanının yanlış değer aldığını canlı kaydı bitirmeden inceleyebilmeli ve çağrıyı bulgu paketine ekleyebilmeli.

## Kullanıcı akışı

1. Kayıt başlayınca hiçbir ayar gerekmeden, hangi servise giderse gitsin her çağrı başlıkları ve gövdeleriyle kaydedilir (kullanıcı kararı, 11 Ara 2026: ağ sekmesi bir daha açılmasın).
2. Çağrı listesi kayıt panelinde açık gelir; başarılı çağrılar ve hatalar aynı listededir. Bir satırın ayrıntısı **Başlıklar**, **İstek** ve **Yanıt** sekmelerinde maskelenmiş başlıkları, sorgu parametrelerini ve gövdeleri gösterir (`NetworkRequestDetails`). Açılışta gönderilen gövde, hatada yanıt görünür. Adım 1'deki hata ve istek incelemesi aynı bileşeni kullanır: satır ayrıntıyı açar, kutu yalnız pakete ekler. Gövdesi boş, erişilemeyen veya boyut sınırını aşan çağrılarda bu durum yazılır.
3. Başarılı çağrının kutusu işaretlendiğinde seçim Adım 1'e taşınır. Yakalanan hatalar bulgunun ağ ve konsol hataları kategorisine girer. Seçili başarılı çağrının ayrıntıları bulgu JSON'u, ZIP ve Jira'ya eklenen kanıt paketinde yer alır.

## Teknik sözleşme

- Yakalama `fetch` ve `XMLHttpRequest` yakalayıcılarını kullanır; tek yol vardır, özet kaydı ayrı bir yol değildir. Arka plan her kayda bir `captureId` verir ve sayfaya yazar (`__qaCopilotCapture`). Sayfa her ağ olayına bu kimliği ekler; kimliği, sekmesi, üst çerçevesi veya başlangıç zamanı oturuma uymayan olay düşer. Sayfadaki adlar sürümlüdür (`__qaCopilotPageV2`): eklenti güncellenince açık sekmede kalan eski yakalayıcı susar.
- Hangi çağrıların listeye girdiğini gürültü süzgeci ve Ayarlar'daki izleme listesi belirler; ayrıntı için ayrı bir kapsam yoktur.
- İstek ve yanıt başına en fazla 24 başlık ile 128 KiB metin gövdesi (JSON, XML, HTML, düz metin, form; türü bildirilmemiş ama metin olan gövde dahil) alınır. Sınırı aşan gövde bütün olarak bırakılır; yalnız hata yanıtının ilk 2.000 karakteri saklanır. Sorgu dizesi `requestQuery` alanında form gövdesi gibi maskelenir. Oturumdaki gövdelerin toplamı 1,5 milyon karakteri aşınca en eskiler düşer (`boundSessionNetworkBodies`). Tarayıcının sonucunu gizlediği yanıtlar (`no-cors`, elle izlenen yönlendirme) hata sayılmaz. Erişilemeyen ikili ve akış gövdeleri için panel durumu gösterir.
- Bilinen sınır: yalnız sayfanın görebildiği başlıklar okunur. Tarayıcının kendi eklediği istek başlıkları (`User-Agent`, `Cookie`) ve başka kökendeki sunucunun açmadığı yanıt başlıkları görünmez. İç çerçevelerin (iframe), service worker'ın ve `sendBeacon`'ın çağrıları yakalanmaz.
- Yerleşik maskeleme betik mesajından önce uygulanır. Ekip kuralları arka planda, oturum tamponuna yazılmadan önce uygulanır. Çerezler, API anahtarları ve yetkilendirme değerleri maskelenir. Anahtar, metin ve kapsam alanları Zod sözleşmesiyle doğrulanır.
- Canlı liste, panel açıkken arka plandaki sınırlı tampondan okunur. Seçim çağrı kimliğine bağlıdır ve tampon yenilenirken önceliklidir. Bulguya geçişte aynı kimlikle geri gelir. AI istemine başarılı çağrının yalnız adres, durum ve süresi; hatanın istek başlıkları ile gövdelerinin ilk 2.000 karakteri girer.

## Uygulama sırası ve kabul ölçütleri

| Adım | Doğrulama |
|---|---|
| Şema, yakalama ve maskeleme | `fetch(Request)` ve XHR başlık/gövdeleri. Boyut, akış, farklı servis ve önceki kayıttan geciken yanıt. Sır yakalanırken masum sipariş no korunur. |
| Canlı inceleme ve bulgu seçimi | Aynı listede HTTP 200 ve hata. Panel yeniden açılınca seçim geri gelir. Yalnız seçili başarılı çağrı ZIP ve JSON'a girer. |
| Teslim | Derlenmiş Chromium eklentisinde 320, 420 ve 1280 px, açık ve koyu tema, klavye, axe ve gerçek indirilen paket. Typecheck, test, eval, build, e2e ve sır taraması. |
