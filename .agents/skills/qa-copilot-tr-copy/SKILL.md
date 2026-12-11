---
name: qa-copilot-tr-copy
description: QA Co-Pilot arayüzünde Türkçe metin (düğme, başlık, yönlendirme, boş/yükleniyor/hata durumu, yer tutucu, bildirim) yazarken veya düzeltirken kullan. Cümle düzeni, 5–8 kelimelik yönlendirme, "ne bulundu / nerede" ayrımı, İngilizce terim sızıntısı ve "…" gibi noktalama tutarlılığını kapsar; ui-copy.test.ts taramasını açıklar.
---

# QA Co-Pilot — Türkçe Arayüz Metni Rehberi

Tasarım becerisinin iki temeline hizmet eder (`qa-copilot-design` §1): ilk kez kullanan biri metni **duraksamadan** anlar (Temel 1) ve metin **özenle yazılmış** görünür (Temel 2). Ölçülebilen kurallar `packages/ui/src/__tests__/ui-copy.test.ts` ile CI'da denetlenir; kalanı bu rehberdir.

## 1. Ölçülen kurallar (test düşürür)

| Kural | Doğru | Yanlış |
| :--- | :--- | :--- |
| Üç nokta tek karakterdir | `Yakalanıyor…`, `Seçiniz…`, `https://…` | `Yakalanıyor...` |
| Akış ekranlarında teknik/İngilizce terim yok (Ayarlar hariç) | `Oturum hedefi`, `Alan gizle`, `Kopyalama biçimi` | `Oturum hedefi (charter)`, `Blur`, `Preview`, `Mock`, `endpoint`, `Offline` |
| Düğme, başlık ve etiket cümle düzenindedir (Ayarlar dahil) | `Raporu kopyala`, `Bulgu başlığı`, `Jira bağlantısı (isteğe bağlı)` | `Raporu Kopyala`, `Bulgu Başlığı`, `Jira Bağlantısı (Opsiyonel)` |
| Orta nokta (`·`) ile metin birleştirilmez | `Chrome 131, macOS 15` | `Chrome 131 · macOS 15` |

* Tarama `packages/ui/src` altındaki tüm arayüz kodunu TypeScript çözümleyicisiyle okur: satıra bölünen, `{…}` ile karışan ve tek kelimelik JSX metni de denetlenir. Cümle içinde düğme adı geçiyorsa `<strong>` içine al.
* Yasak listesi testtedir (`FLOW_BANNED`). Yeni bir sızıntı bulunca listeye ekle ve **olumlu + olumsuz** örneğini "kuralın kendisi" bloğuna yaz.
* Biçim ve ürün adları terim sayılmaz, olduğu gibi yazılır: **HAR, cURL, JSON, Markdown, Jira, AI, API, URL**, ayrıca yerleşik kullanım olan **log**.
* Cümle düzeninin istisnaları testteki `PROPER` listesindedir: özel adlar (Jira, Markdown, Logcat, ChatGPT, Jira Cloud / Data Center / Wiki…), tuş adları (Enter, Tab, Shift) ve ekran adı **Ayarlar**. Tamamı büyük harfli kısaltmalar (HAR, TCKN, PAT) kendiliğinden geçer. Noktadan veya iki noktadan sonra yeni cümle başlar.
* **Akışın üç adım adı özel addır** ve her yerde büyük harfle yazılır: **Yakala → Kontrol Et → Bulgu Kaydı** (AGENTS.md §4.5). Adım adı bir eylem cümlesinin parçası olunca cümle düzenine döner: `Bulgu kaydını hazırla`.
* Kopyalanan raporun başlıkları (Markdown `#`) arayüz metni değil, çıktı biçimidir; bu kurala girmez.
* Teknik yapılandırma (sağlayıcı adı, uç nokta, model) yalnızca Ayarlar'da görünür (`SettingsView`, `TrackedServicesCard`).

## 2. Yazım ilkeleri (gözden geçirmede uygulanır)

1. **Cümle düzeni.** Yalnızca ilk kelime ve özel adlar büyük harfle başlar: `cURL veya log metni yapıştır`. Büyük harfli, aralıklı etiket yok.
2. **Yönlendirme 5–8 kelime.** Ne yapılacağını söyleyen tek cümle: `İstemiyorsan işaretini kaldır veya yeni dosya ekle.` Açıklama gerekiyorsa `?` ipucuna (`HelpTip`) taşı; bilgi kutusu yığma.
3. **Başlıkta ne, alt satırda nerede.** Başlık bulunanı söyler, alt satır yerini ya da kapsamını: `Ağ ve konsol hataları` / `2 hata yakalandı (38 normal kayıt elendi)`.
4. **Düğme bir eylemdir.** Fiille biter, sonucu söyler: `Raporu kopyala`, `Alan gizle`, `Kontrol et`. "Tamam", "Gönder" gibi bağlamsız etiket yok.
5. **Durum metinleri dört hâlde de yazılır** (bkz. tasarım becerisi §7):
   * Yükleniyor: ne olduğunu söyler, `…` ile biter: `Jira alanları okunuyor…`.
   * Boş: bir sonraki adımı söyler: `Dosya bırakarak başla.`
   * Hata: ne oldu + ne yapmalı: `Sağlayıcı şu an yanıt vermiyor (503); biraz sonra tekrar dene.`
   * Başarı: yapılanı geçmiş zamanla söyler: `Markdown bulgu raporu kopyalandı`.
6. **Tek terim, tek anlam.** Akış adımları her yerde aynı: **Yakala → Kontrol Et → Bulgu Kaydı**. Görsel gizleme her yerde `Alan gizle` / `Alanı düzenle`. Maskeleme: `maskelendi` (metin), `gizlendi` (görsel).
7. **Güven gösterilir, abartılmaz.** `%100 güvenli` gibi iddia yok; ne yapıldığı sayıyla söylenir: `4 veri maskelendi`.
8. **Noktalama.** Orta noktayla meta zinciri yerine virgül ya da ayrı satır (DESIGN.md §3). Sayılarda Türkçe ayraç: `1.088`, `4,5:1`.

## 3. Kaynaklar (yalnızca yazılı kurallar; paket eklenmez)

* IBM Carbon (Apache-2.0) içerik yönergeleri: bildirim türleri, boş durum ve hata metni yapısı.
* GitHub Primer (MIT) içerik yönergeleri: düğme etiketi, kısa ve sakin arayüz dili.
* Bu kaynaklar ilham verir; karar her zaman bu rehber ve `AGENTS.md`'dir. Kopyalanan metin yoktur.

## 4. Bilinen açık iş

* Yok. Düğme ve başlıklardaki karışık büyük harf kullanımı 6 Aralık 2026'da cümle düzenine çekildi ve `ui-copy.test.ts` ile ölçülüyor.
