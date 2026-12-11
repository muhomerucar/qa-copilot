# Canlı ağ inceleme planı

QA, seçtiği API çağrısının gönderdiği ve döndürdüğü metni eklenti panelinden okuyabilmeli. Örneğin stok çağrısı HTTP 200 döndüğünde, yanıtta `available` alanının yanlış değer aldığını canlı kaydı bitirmeden inceleyebilmeli ve çağrıyı bulgu paketine ekleyebilmeli.

## Kullanıcı akışı

1. Kayıttan önce **Ağ ayrıntılarını kaydet** seçeneği işaretlenir. Seçenek ilk açılışta kapalıdır, son seçim hatırlanır.
2. **Ağ isteklerini incele** başarılı çağrıları ve hataları aynı listede açar. Bir satırın ayrıntısı **Başlıklar**, **İstek** ve **Yanıt** sekmelerinde maskelenmiş başlıkları ve gövdeleri gösterir (`NetworkRequestDetails`). Adım 1'deki hata ve istek incelemesi aynı bileşeni kullanır. Gövdesi boş, erişilemeyen veya boyut sınırını aşan çağrılarda bu durum yazılır.
3. Başarılı çağrının kutusu işaretlendiğinde seçim Adım 1'e taşınır. Yakalanan hatalar bulgunun ağ ve konsol hataları kategorisine girer. Seçili başarılı çağrının ayrıntıları bulgu JSON'u, ZIP ve Jira'ya eklenen kanıt paketinde yer alır.

## Teknik sözleşme

- Ayrıntılı yakalama mevcut `fetch` ve `XMLHttpRequest` yakalayıcılarını kullanır. Oturum kapsamı, kaydın başladığı sitenin kökeni ya da Ayarlar'da etkinleştirilen servis listesidir. Bu kapsam oturum açılırken alınır; sekme ve oturum kimliği arka planda doğrulanır. Testçinin ağ listesinden **Bu servisin ayrıntılarını kaydet** ile eklediği kökenler (`NetworkDetailOriginsSchema`, en fazla 20, yalnız http(s) kökeni, kimlik bilgisi taşıyan adres reddedilir) kapsama ayrıca girer. Bu liste değişince sürmekte olan ayrıntılı kaydın kapsamı sayfada ve arka planda hemen güncellenir. Ayrıntılı kayıt kapalı bir oturum bu yolla açılmaz. "Ağ ayrıntılarını kaydet" seçimi panel tercihinde saklanır: ilk açılışta kapalıdır, son seçim hatırlanır. Kapsam dışındaki çağrılar ayrıntılı kayda girmez. Bu çağrıların hata gövdesi ve 200 dönen GraphQL hatası, ayrıntılı kayıt kapalıyken olduğu gibi alınır.
- İstek ve yanıt başına en fazla 24 başlık ile 32 KiB metin gövdesi (JSON, XML, HTML, düz metin, form; türü bildirilmemiş ama metin olan gövde dahil) alınır. Gövde kırpılmaz: sınırı aşan bütün olarak bırakılır. Oturumdaki gövdelerin toplamı 1,5 milyon karakteri aşınca en eskiler düşer (`boundSessionNetworkBodies`). Tarayıcının sonucunu gizlediği yanıtlar (`no-cors`, elle izlenen yönlendirme) hata sayılmaz. Tarayıcının sayfaya açtığı başlıklar kullanılabilir. Erişilemeyen ikili ve akış gövdeleri ile sınırı aşan metinler için panel durumu gösterir.
- Yerleşik maskeleme betik mesajından önce uygulanır. Ekip kuralları arka planda, oturum tamponuna yazılmadan önce uygulanır. Çerezler, API anahtarları ve yetkilendirme değerleri maskelenir. Anahtar, metin ve kapsam alanları Zod sözleşmesiyle doğrulanır.
- Canlı liste, panel açıkken arka plandaki sınırlı tampondan okunur. Seçim çağrı kimliğine bağlıdır ve tampon yenilenirken önceliklidir. Bulguya geçişte aynı kimlikle geri gelir. AI isteminde ayrıntılı çağrılar adres, durum ve süre gibi özet alanlarıyla temsil edilir.

## Uygulama sırası ve kabul ölçütleri

| Adım | Doğrulama |
|---|---|
| Şema, yakalama ve maskeleme | `fetch(Request)` ve XHR başlık/gövdeleri. Açık ve kapalı mod. Boyut, akış, farklı servis ve eski sekme. Sır yakalanırken masum sipariş no korunur. |
| Canlı inceleme ve bulgu seçimi | Aynı listede HTTP 200 ve hata. Panel yeniden açılınca seçim geri gelir. Yalnız seçili başarılı çağrı ZIP ve JSON'a girer. |
| Teslim | Derlenmiş Chromium eklentisinde 320, 420 ve 1280 px, açık ve koyu tema, klavye, axe ve gerçek indirilen paket. Typecheck, test, eval, build, e2e ve sır taraması. |
