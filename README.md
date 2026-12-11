<p align="center">
  <img src="apps/extension/public/icons/icon-128.png" width="72" height="72" alt="QA Co-Pilot simgesi">
</p>

<h1 align="center">QA Co-Pilot</h1>

<p align="center">
  <b>Keşifsel testte hata adımlarını ve teknik kanıtları yakala.<br>
  Hassas metni tarayıcıda maskele, paylaşılabilir bir bulgu kaydı hazırla.</b>
</p>

<p align="center">
  <a href="https://muhomerucar.github.io/qa-copilot/"><b>Web demosunu aç →</b></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://github.com/muhomerucar/qa-copilot/releases/latest">Eklentiyi indir</a>
  &nbsp;&nbsp;&nbsp;
  <a href="docs/kullanim-kilavuzu.md">Kullanım kılavuzu</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/bulgu-kaydi-koyu.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/bulgu-kaydi.png">
    <img src="docs/assets/bulgu-kaydi.png" alt="Bulgu kaydı ekranı: kanıttan doldurulan başlık, bulgu türü, önem, yeniden üretme adımları, beklenen ve gerçekleşen sonuç; altında başlığa katlanmış ayrıntı bölümleri, yanda paket özeti" width="860">
  </picture>
  <br><sub>Bulgu kaydı, masaüstü web panelinde. Açık ve koyu tema sistem ayarına uyar.</sub>
</p>

## Durum

<p>
  <a href="https://github.com/muhomerucar/qa-copilot/actions/workflows/ci.yml"><img src="https://github.com/muhomerucar/qa-copilot/actions/workflows/ci.yml/badge.svg" alt="CI durumu"></a>
  <a href="https://github.com/muhomerucar/qa-copilot/releases/latest"><img src="https://img.shields.io/github/v/release/muhomerucar/qa-copilot?label=s%C3%BCr%C3%BCm&color=007c85" alt="Son sürüm"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/lisans-MIT-007c85" alt="Lisans: MIT"></a>
</p>

**Son sürüm: [v0.6.0](docs/surum-notlari/v0.6.0.md).** Teste dönen hatayı eklentiden yeniden test edip sonucu kanıtlarıyla Jira kaydına eklersin.

Pilot öncesi aşamada. Her değişiklik otomatik testlerden, erişilebilirlik ve gizlilik kapılarından geçer; eklenti, testlerde Chromium'a yüklenip uçtan uca sınanır. Henüz canlı ortamda denenmeyenler gerçek bir Jira ve Xray sunucusu ile Google Gemini dışındaki bulut AI sağlayıcılarıdır; tam liste [Bilinen sınırlar](docs/gelistirici-rehberi.md#bilinen-sınırlar) bölümünde, eski sürümler [sürüm notlarında](docs/surum-notlari/).

## Kurulum yapmadan dene

Web demosunda **Örnek vakayla dene** düğmesini seç. Tüm veriler kendi tarayıcında işlenir ve dışarı çıkmaz.

## Nasıl çalışır?

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/akis-koyu.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/akis.png">
    <img src="docs/assets/akis.png" alt="Üç adım yan yana: Yakala adımında kanıt seçimi, Kontrol Et adımında maskelenen hassas veriler, Bulgu Kaydı adımında kopyalanmaya hazır rapor" width="880">
  </picture>
</p>

**Yakala** adımında eklenti test ettiğin sekmedeki tıklamaları, başlık ve gövdeleriyle API isteklerini ve konsol hatalarını kaydeder; web paneline dosya da bırakabilirsin. **Kontrol Et** adımında hassas veriler otomatik maskelenir. **Bulgu Kaydı** başlık, adımlar, beklenen ve gerçekleşen sonuçla hazır gelir.

<details>
<summary>Her adımda neler var?</summary>
<br>

1. **Yakala.** Eklentide `Alt+Shift+B` (macOS'ta `⌥⇧B`) ile ekran görüntüsü alabilirsin. Web paneline ekran görüntüsü, HAR, cURL, Android Logcat veya iOS crash dosyası bırakabilir ya da panodaki içeriği (`⌘V` / `Ctrl+V`) yapıştırabilirsin. Ağ hatası olmasa da **Ağ istekleri → İncele** bölümünden başarılı istekleri arayıp bulguya ekleyebilirsin. Kayıt sırasında yavaş istekler, bir adımdan sonraki bekleme ve sayfanın açılış ölçümleri (LCP, CLS, INP) **Performans** satırında iyi, iyileştirilmeli ya da kötü olarak görünür.
2. **Kontrol Et.** TCKN, IBAN, kart numarası, e-posta ve erişim anahtarları otomatik maskelenir. Hangi verinin hangi etiketle değiştiğini tek listede görürsün.
3. **Bulgu Kaydı.** Başlığı ve adımları düzenler, **Raporu kopyala** ile panoya alır ya da maskelenmiş `.zip` paketini indirirsin. Göndermeden önce neyin gideceği tek kartta yazar.

</details>

### Yavaşlık da kanıt olur

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/performans-koyu.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/performans.png">
    <img src="docs/assets/performans.png" alt="Yakala adımındaki Performans satırı: Ödemeyi tamamla tıklamasından sonra 3,6 saniye bekleme ve en yavaş istek kötü, sayfanın açılış ölçümü iyi olarak işaretli" width="388">
  </picture>
</p>

Eklentiyle kayıt yaparken bir tıklamadan sonraki bekleme, en yavaş istek ve sayfanın açılış ölçümleri **Performans** satırında iyi, iyileştirilmeli ya da kötü olarak görünür. Satırı seçili bırakırsan bu ölçümler rapora ve Jira'ya ayrı bir bölüm olarak girer.

## Neden QA Co-Pilot?

<table>
  <tr>
    <td width="50%" valign="top">
      <b>Gizlilik varsayılan</b><br>
      Maskeleme tarayıcında yapılır, kullanım istatistiği toplanmaz. Şifre, kart ve tek kullanımlık kod alanlarının değeri hiç okunmaz.
    </td>
    <td width="50%" valign="top">
      <b>Araç bağımsız</b><br>
      Rapor Markdown, düz metin ya da JSON olarak GitHub, GitLab, Linear, Azure Boards, Slack veya e-postaya yapıştırılır.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>AI isteğe bağlı</b><br>
      Taslağı yerel bir modelle, kendi sohbet aboneliğinle ya da kurumunun bulut sağlayıcısıyla iyileştirebilirsin. Ekran görüntüsü yalnızca her istekte sen işaretlersen gider.
    </td>
    <td width="50%" valign="top">
      <b>Açık kaynak ve ücretsiz</b><br>
      MIT lisanslıdır ve kâr amacı gütmez. Yalnızca izin verici lisanslı bağımlılıklar kullanılır.
    </td>
  </tr>
</table>

## Görseli de temizle

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/vitrin-koyu.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/vitrin.png">
    <img src="docs/assets/vitrin.png" alt="Görseli düzenle penceresi: müşteri bilgileri Gizle ile tek renkle kapatılmış, hata bölgesi Vurgula ile çerçevelenmiş. Yanda Kanıt ve zaman çizgisi kartı: 1 alan gizlendi rozeti, hata sayıları ve olay listesi" width="860">
  </picture>
</p>

Ekran görüntüsünün yanındaki **Görseli düzenle** düğmesi düzenleyiciyi açar. **Gizle** hassas alanı kalıcı olarak kapatır, **Vurgula** hata bölgesine sonradan silebileceğin bir çerçeve çizer. Görseldeki yazı otomatik okunmadığı için hangi alanın gizleneceğine sen karar verirsin.

## Jira kullanıyorsan

Bulgu kaydını Jira Data Center veya Jira Cloud'a doğrudan gönderebilirsin. **Ayarlar**'daki **Jira'yı bağla** ile Jira adresini girdiğinde aktarım açılır; adres yoksa Jira aktarımı görünmez. Erişim anahtarın (PAT ya da API token) yalnızca o tarayıcı oturumunun belleğinde durur, diske yazılmaz.

<details>
<summary>Jira aktarımında neler var?</summary>
<br>

* **Kayıt doğrudan açılır.** Proje ve kayıt tipi kendi Jira'ndan gelir. Maskelenmiş ekran görüntüleri ve dosyalar kayda eklenir, ilişkili kayıtlar bağlanır.
* **Boş kalan zorunlu alanları doldurursun.** Ek alanları **İsteğe bağlı alanlar** bölümünden açabilirsin.
* **Biçim Jira'ya uygun gelir.** Açıklama Data Center için Wiki Markup, Cloud için Jira'nın kendi biçiminde gönderilir. Erişim anahtarın yoksa raporu Jira biçiminde kopyalayıp yapıştırırsın.
* **Başarısız ekleri aynı kayıtta yeniden deneyebilirsin.** Kayıt oluşturma sonucu belirsizse yeniden göndermeden önce Jira projesini kontrol et.
* **Ağ geçidi gerekebilir.** Eklenti Jira'ya doğrudan bağlanır; tarayıcı web panelinin erişimini engellerse bir ağ geçidi kullanırsın. Kurulum için [kullanım kılavuzuna bak](docs/kullanim-kilavuzu.md#4-opsiyonel-jira-aktarımı-data-center--cloud).

</details>

### Teste dönen hatayı yeniden test et

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/yeniden-test-koyu.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/yeniden-test.png">
    <img src="docs/assets/yeniden-test.png" alt="Eklentide Yeniden test sekmesi: Jira’dan seçilen hata ve alınan ekran görüntüsü; yanında yoruma girecek adımlar ve ağ istekleri, Düzelmiş sonucu, not ve Jira'ya ekle düğmesi" width="860">
  </picture>
</p>

Jira Data Center kullanıyorsan eklentideki **Yeniden test** sekmesinde test bekleyen hatayı seç ve kaydı başlat. **Düzelmiş** ya da **Düzelmemiş** sonucun maskelenmiş yorum, ekran görüntüleri ve günlüklerle o kayda eklenir. Adımlar [kullanım kılavuzunda](docs/kullanim-kilavuzu.md#hatayı-yeniden-test-etme).

### Xray test koşumuna kanıt ekle

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/kosum-kaniti-koyu.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/kosum-kaniti.png">
    <img src="docs/assets/kosum-kaniti.png" alt="Eklentide Koşum kanıtı sekmesi: Koşum kaydı ve seçili test, Koşum sonucu Başarısız, altında işaretli Maskelenmiş bulgu paketi ve Okunur özet, isteğe bağlı Koşum yorumu ve Koşuma kaydet düğmesi" width="360">
  </picture>
</p>

Jira Data Center kullanıyorsan eklentideki **Koşum kanıtı** sekmesini aç. Xray'deki mevcut bir test koşumuna ekran görüntüsü, maskelenmiş bulgu paketi, okunur özet ve yorum ekler, koşumun sonucunu güncellersin. Xray Cloud desteklenmez.

Bağlantı, görsel düzenleme ve kayıt adımları için [kullanım kılavuzuna bak](docs/kullanim-kilavuzu.md#xray-test-koşumuna-kanıt-ekleme).

## Eklentiyi kur

Eklenti Chrome ve Edge'de yan panel olarak çalışır. Kurumsal bilgisayarlarda Geliştirici modu kapalı olabilir; Windows/macOS farkları ve geri bildirim için [pilot rehberine](docs/pilot-rehberi.md) bak.

<details>
<summary>Eklentiyi elle kur (3 adım)</summary>
<br>

1. [Son sürümden](https://github.com/muhomerucar/qa-copilot/releases/latest) `qa-copilot-extension-v<sürüm>.zip` dosyasını indir ve kalıcı bir klasöre aç.
2. Chrome'da `chrome://extensions` (Edge'de `edge://extensions`) adresini aç, **Geliştirici modu**'nu aç, **Paketlenmemiş öğe yükle** ile açtığın klasörü seç.
3. Araç çubuğundan QA Co-Pilot'u sabitle, aç ve **Örnek vakayla dene**.

</details>

## Geliştirmek ve lisans

<details>
<summary>Geliştirme ortamı</summary>
<br>

Node.js 22+ ve pnpm 10+ gerekir.

```bash
pnpm install
pnpm dev:web     # web paneli: http://localhost:4173
pnpm build:ext   # eklenti: apps/extension/dist
pnpm test        # birim, PII ve bileşen testleri
```

Kalite kapıları, Jira ağ geçidi ve proje yapısı [geliştirici rehberinde](docs/gelistirici-rehberi.md), tasarım sistemi [DESIGN.md](DESIGN.md) içinde, proje kararlarının geçmişi [öğrenme günlüğünde](docs/learning-log.md) yer alır.

</details>

Katkılar [katkı rehberiyle](CONTRIBUTING.md) başlar; güvenlik açıklarını [güvenlik politikasına](SECURITY.md) göre özel bildir. [MIT](LICENSE) lisanslı, kâr amacı gütmeyen, öğretici bir açık kaynak projesidir.
