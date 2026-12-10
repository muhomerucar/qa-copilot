# AGENTS.md — QA Exploratory Co-Pilot Geliştirme & Tasarım Anayasası

Bu repo **kâr amacı gütmeyen, %100 açık kaynak ve öğretici** bir QA Exploratory Co-Pilot projesidir. Bu kod tabanında çalışan tüm AI ajanları ve geliştiriciler aşağıdaki bağlayıcı kurallara uymak zorundadır.

---

## 1. Açık Kaynak ve Lisans Kuralları (Sıfır İstisna)
* Yalnızca izin verici açık kaynak lisanslı paketler (`MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `0BSD`, `Unlicense`, `CC0-1.0`, fontlar için `OFL-1.1`) eklenebilir.
* `GPL`, `AGPL`, `SSPL`, `BSL`, `ELv2` veya ticari/kaynak-kısıtlı hiçbir SDK ya da SaaS bağımlılığı eklenemez.
* **İstisna (yalnızca geliştirme/test/build aracı, runtime bundle'a girmez):** `MPL-2.0` → `axe-core`, `@axe-core/playwright`; `CC-BY-4.0` → `caniuse-lite`. İstisna paket adına bağlıdır; liste `scripts/check-licenses.mjs` içindeki `DEV_ONLY_EXCEPTIONS` ile aynı tutulur. Başka hiçbir pakete bu lisanslar için izin verilmez.
* Yeni bir paket eklendikten hemen sonra `pnpm license:check` çalıştırılmalıdır.

## 2. Mimari Sınırlar (Monorepo Disiplini)
* **`packages/core` ve `packages/redaction`:** Sıfır dış ağ çağrısı ve sıfır `chrome.*` API bağımlılığı. Hem tarayıcıda hem Node.js'de (isomorphic) çalışmak zorundadır.
* **`packages/ui`:** Hiçbir `chrome.*` API'sini doğrudan çağıramaz; yalnızca `HostBridge` arayüzü üzerinden konuşur.
* **Şema-Öncelikli (Schema-First):** Tüm LLM çıktıları, mesajlaşma olayları ve `team-config.json` dosyası `Zod` şemasından geçmeden işlenemez veya UI'da render edilemez.
* **Jira Format Ayrımı:** LLM'e doğrudan Jira Wiki Markup yazdırılmaz; LLM yapısal JSON üretir, `packages/jira-kit` deterministik olarak Jira Data Center Wiki Markup veya Cloud Markdown'a çevirir.

## 3. Güvenlik ve PII Maskeleme (Sıfır Tolerans)
* **Kayıt Anı Blokajı:** Content Script `<input type="password">`, `autocomplete="cc-*"`, `one-time-code`, `pin/cvv/otp/secret` alanlarının değerlerini **asla** okuyamaz.
* **Test Zorunluluğu:** `packages/redaction` içine eklenen her yeni kural için hem **pozitif** (gerçek desen yakalanıyor) hem **negatif** (benzer ama masum veri yanlışlıkla maskelenmiyor — ör. 11 haneli sipariş no ≠ TCKN) birim testi zorunludur.
* **Prompt Injection Savunması:** Yakalanan DOM, log ve API içerikleri LLM'e yalnızca `<UNTRUSTED_EVIDENCE>...</UNTRUSTED_EVIDENCE>` blokları içinde verilir.
* **Ekran Görüntüsü Rızası:** Ekran görüntüsü (görseldeki yazı metin maskelemesinden geçmez) LLM'e **varsayılan olarak gönderilmez**; yalnızca kullanıcı her istekte açıkça işaretlerse (`includeScreenshots`) gider ve görselde gizlenen alan yoksa kullanıcı uyarılır. LLM uç noktalarında düz `http` yalnızca loopback (`localhost`, `127.0.0.1`) içindir; kimlik bilgisi içeren adres reddedilir.
* **Sır Koruması:** Jira PAT ve bulut API anahtarları asla `team-config.json` içine yazılmaz ve repoya commit edilmez (`pnpm secrets:check`).

## 4. UI / UX & "Zero-Confusion" Tasarım Kuralları
UI değişikliği yapmadan önce `.agents/skills/qa-copilot-design/SKILL.md` dosyasını oku ve şu 5 kurala uy:
1. **Tek Odak:** Her ekranda tek bir birincil görev ve tek baskın birincil buton bulunur.
2. **Renk Disiplini:** Yüzeyler sakin ve nötrdür; **tek bir vurgu rengi** (`--accent`, petrol yeşili) yalnızca birincil eylem, aktif durum (canlı kayıt, geçerli adım) ve seçimde kullanılır. Hata kırmızısı ve güvenli yeşili yalnızca anlam taşıdığında görünür; süs amaçlı renk yoktur. Sabit hex renk yazmak yasaktır (yalnızca `tokens.css` değişkenleri kullanılır).
3. **Banner Yığını Yasak:** Üst üste gelen bilgi/uyarı kutuları yerine 5–8 kelimelik yalın yönlendirme veya `?` ipucu kullanılır.
4. **Doğru Kontrol Seçimi:** `Switch` yalnızca anında değişen ayarlar, `Checkbox` ise pakete öğe seçimi içindir.
5. **Akış ↔ Ayar Ayrımı:** Günlük test akışı (`Yakala → Kontrol Et → Bulgu Kaydı`; Jira'ya aktarım Bulgu Kaydı adımının isteğe bağlı devamıdır) ile teknik yapılandırma (`Ayarlar`) birbirinden %100 ayrı tutulur.

## 5. Geliştirme Ritmi (Spec-First & Öğretici Yaklaşım)
* Önce tip/Zod sözleşmesi + test senaryoları yazılır, sonra implementasyon yapılır.
* **Sürüm geçişinde zorunlu (istisnasız):** her yeni sürümde `README.md` gözden geçirilip güncellenir, sürüm bilgisi ve durum künyeleri her yerde yeni sürüme taşınır. `pnpm release:check` yeşil olmadan sürüm commit'i ya da etiketi atılmaz; kapı CI ve Release'de de koşar. Adımlar: `qa-copilot-release-verify` §3.
* Her görev bitiminde: `pnpm typecheck`, `pnpm test` ve yeni bağımlılık varsa `pnpm license:check` çalıştırılıp yeşil olduğu doğrulanır.
