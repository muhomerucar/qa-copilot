# 06 — İyileştirme Planı (Tasarım + İşlevsellik Denetimi)

Kaynak: 3 paralel salt-okunur denetim (tasarım/UX, çekirdek akış, Jira/LLM/gateway). Bulguların çoğu çalıştırılarak doğrulandı; "kod okuma" işaretlileri çalıştırılmadı. Üçü bağımsız olarak yeniden doğrulandı (✔): gateway allowlist, `summarizeSession` maskeleme, gateway `dev` scripti.

Efor: S = birkaç saat, M = yarım-bir gün, L = birkaç gün. Her madde spec-first ilerler (önce test, sonra gerçekleme) ve `typecheck`, `test`, gerekirse `eval`/`license:check`/`secrets:check` yeşil olmadan kapanmaz.

## Dalga 1 — Güvenlik ve sıfır tolerans ihlalleri ✅ TAMAMLANDI (8/8, commit'ler `c7c117f` … `9b7f96a`)
| # | Madde | Paket | Efor |
|---|---|---|---|
| 1.1 | ✔ `summarizeSession` ham veriyi maskelemeden LLM'e gönderiyor → `ResilientLlmClient.summarizeSession` içinde `redactEvidenceBundle` + `redactText` | llm-adapters, prompts | S |
| 1.2 | ✔ Gateway allowlist boşken açık proxy → fail-closed; userinfo/query/fragment reddi; `redirect:'manual'`; `http` yalnızca açık dev bayrağıyla; IPv6/ondalık/hex IP engeli; CORS varsayılanı kapalı; `bodyLimit`; upstream timeout; `127.0.0.1` dinleme | gateway, jira-kit | M |
| 1.3 | ✔ Gateway çalışmıyor (`dev` ve Docker `CMD` çöküyor) → build adımı, çok aşamalı Dockerfile, `.dockerignore`, `/health` HEALTHCHECK, CI smoke testi | gateway | S |
| 1.4 | Wiki Markup / Markdown enjeksiyonu (`{code}`, `!img!`, `[~user]`, `h1.`, tablo `\|`) ve başlıkta satır sonu / 255+ karakter → `escapeWiki`, `{noformat}` içinde kaçış, Markdown'da uzun fence, başlık temizleme | jira-kit | M |
| 1.5 | Zip son kapı: tüm metinlere `redactText`, dosya adı benzersizleştirme, `..` reddi, MIME'a göre uzantı; ekran görüntüsünü her dışa aktarmada canvas'tan yeniden kodla (EXIF temizliği) | jira-kit, ui | M |
| 1.6 | Çift issue riski: oluşturmaya `qacp-<bundleId>` etiketi, hata/timeout'ta JQL ile kurtarma, `retryArtifacts` mevcut ek/linkleri atlasın, gateway `try/catch` + `status:'unknown'` | jira-kit, gateway | M |
| 1.7 | Hassas alan: tıklama etiketinde ham `innerText` okuma yasağı (contenteditable, textarea, ekrandaki değerler); `pin/otp` alt dizge yanlış pozitifleri; `passcode/ccv/token/ssn/...` eksikleri | extension | S |
| 1.8 | Şema doğrulaması çalışma zamanında yok (AGENTS.md §2): mesaj sınırlarında `safeParse`, `sender.id` kontrolü, `setBundle` öncesi parse, tercihler için Zod | extension, ui, core | M |

## Dalga 2 — Yakalama doğruluğu (çekirdek değer) ✅ TAMAMLANDI (6/6)
| # | Madde | Efor |
|---|---|---|
| 2.1 | Logcat: `threadtime`/`brief` biçimleri, seviye `E/F` harfinden, stack satırları, iOS crash frame'leri; gerçek fixture'lar | M |
| 2.2 | cURL: `$'...'`, `-b`, `-u`, `--json`, `--data-urlencode`, birleşik `-XPOST`, çoğul header; parse hatasında kullanıcıya mesaj | M |
| 2.3 | HAR: `null` girdi, base64 gövde, `_error`, `postData.params`, string status, gövde/hata sayısı kırpma, `crypto.randomUUID()` | M |
| 2.4 | Interceptor: `AbortError` atla, XHR `responseType` güvenli okuma, göreli URL'yi mutlaklaştır, içerik tabanlı GraphQL (batch dahil) | S |
| 2.5 | `team-config` yakalama ayarları (ring buffer, ignored domains) gerçekten uygulansın | S |
| 2.6 | `navigate` ve `submit` adımları, checkbox çifte kaydı, `tabUrl` güncelleme | S |

## Dalga 3 — Eklenti güvenilirliği ✅ TAMAMLANDI (4/4)
| # | Madde | Efor |
|---|---|---|
| 3.1 | `registerContentScripts` (`document_start`, `MAIN`) ile sayfa yüklenirken oluşan hataları da yakala | M |
| 3.2 | Host izni isteği + izin yokken `captureLimited` uyarısı (sessiz arıza yok) | M |
| 3.3 | Kalıcılık: yakalanan bulgu IndexedDB'ye, kısayolda `sidePanel.open`, açılışta son bulguyu geri yükle, kayıt başlatırken veri varsa onay | M |
| 3.4 | `storage.session` yazma yarışı: mesajları sıraya al, `PUSH_*` için `return false` | S |

## Dalga 4 — Tasarım ve UX ✅ TAMAMLANDI (9/9)
| # | Madde | Efor |
|---|---|---|
| 4.1 | "Kopyalandı" toast'ı `copyText` sonucuna bakmıyor → sonuca göre mesaj + butonda kalıcı geri bildirim | S |
| 4.2 | BlurModal: Escape, odak hapsi/geri verme, Pointer Events, canvas `aria-label`, `max-height`, hex renkleri token'a bağla (AGENTS.md §4.2 ihlali) | M |
| 4.3 | Ayarlar'daki team-config içe aktarma gerçek `<button>` olsun (klavye) | S |
| 4.4 | Sessiz hata yolları (kayıt başlamadı, yakalama null, dosya okunamadı/boş) için kısa Türkçe satır içi mesaj; toast için kalıcı `aria-live` kabı ve `role="alert"` hata alanı | M |
| 4.5 | Jira aktarım ekranı PAT yokken yalnızca "kopyala" göstersin; çift "Bulguya Dön" ve yinelenen "Blur Aç" kontrollerini kaldır | M |
| 4.6 | Üst çubukta "Kayıt açık" göstergesi + durdurma | S |
| 4.7 | Tek sözlük ("Bulgu"), "Zod/BugDraft/PII/JWT" jargonunu sadeleştir, `Ctrl+V / ⌘V` platforma göre | S |
| 4.8 | Erişilebilirlik: `aria-expanded` + açıklayıcı `aria-label` ("İncele"), stepper `<ol>`, kapalı Switch kontrastı ve 24px hedef, `fieldset/legend`, e2e'de işaretsiz durum | M |
| 4.9 | Maskeleme Switch'lerini kapatırken satır içi uyarı; Jira anahtarı team-config yoksa varsayılan kapalı; tema `prefers-color-scheme`, `prefers-reduced-motion`; boş ekranda tek satır 3 adım ipucu | S |

## Dalga 5 — LLM ve Jira derinliği ✅ TAMAMLANDI (6/6)
| # | Madde | Efor |
|---|---|---|
| 5.1 | LLM çıktı doğrulama: `evidenceRefs` ∩ gerçek ID, `redactionsApplied` rapordan ez, alanlara `redactText` ve `.max()`, özet için `json-guard` | M |
| 5.2 | Sağlayıcı başına `AbortSignal.timeout`, kullanıcı iptali, 429/5xx için 1-2 deneme, kesilmiş çıktıyı açık hata yap, görsel bayt sınırı, yapısal kırpma | M |
| 5.3 | createmeta: issuetype sayfalama, eşleşmezse sessiz `values[0]` yerine hata/seçim, `hasDefaultValue`, bilinmeyen şema tipi "desteklenmiyor" | M |
| 5.4 | Jira Cloud: e-posta zorunlu (Basic), ADF/uygun description biçimi, en az bir sahte-fetch testi | M |
| 5.5 | Eval: "kötü LLM" fixture'ları, gate'leri zip/Jira payload/özet çıktısına genişlet, promptfoo'yu üretim prompt'una bağla | M |
| 5.6 | Prompt delimiter regex (`/<\s*\/?\s*UNTRUSTED_EVIDENCE[^>]*>/gi`, sıfır genişlikli karakter), BYO-Chat'e `redactText` ve ilk dengeli JSON'u çıkarma | S |

## Dalga 6 — Tasarım altyapısı ve UI cilası ✅ TAMAMLANDI
Kaynak: UI analiz ajanı (36 ekran görüntüsü, 420/1280 × Light/Dark) + araç/skill araştırma ajanı. Bulgular bağımsız doğrulandı (font, footer, toast, token değerleri, Storybook referansları).

**Yapıldı ✅**
| Madde | Sonuç |
| :--- | :--- |
| Font | `tokens.css` Inter/JetBrains Mono adını yazıyordu (sonra Inter yerine IBM Plex Sans geçti, Dalga 7) ama hiçbiri yüklenmiyordu. Self-host (OFL-1.1), yalnızca latin + latin-ext; web ve eklentide e2e ile doğrulandı |
| Bileşen test altyapısı | happy-dom + Testing Library (jest-dom 6). jsdom reddedildi: alt bağımlılığı `lru-cache` BlueOak-1.0.0 (izinli liste dışı) |
| Bundle bütçesi | Side Panel JS/CSS/font bütçesi build'i düşürür; negatif durum doğrulandı (Dalga 6 anı: JS 452.6/560 KB, CSS 22.2/30 KB, font 188.9/240 KB; güncel değerler Dalga 7 tablosunda) |
| Jira footer / toast / hedefler | Footer 1+1 eylem; toast footer üstünde; link, seg ve stepper ≥ 32px; ölçüm tabanlı e2e |
| Tipografi ölçeği | 6 kademe (Dalga 6 anı; sonradan `--fs-2xl` eklendi, güncel 7), 35 CSS + 10 inline boyut taşındı; tasarım lint testi |
| Koyu tema | `--text-muted` artık `--text-secondary`'den ayrı (≥ 4.5:1) |
| Stepper | Tamamlanan adım ekran okuyucuya "(tamamlandı)" der |
| Marka kimliği ("Teknik Çalışma Tezgâhı") | Üst çubukta özel geometrik SVG mühür + ince monospace `tezgâh` damgası; ilk açılışta kesik çizgili `KANIT TEZGÂHI · YEREL` bırakma çerçevesi |
| 1280px masaüstü düzeni | İki kolonlu ilk açılış (`qc-onboarding-main` + `qc-onboarding-aside`), zenginleştirilmiş canlı Paket Özeti ve üst bar / stepper / ana başlık ortak sol ray hizası (`--container-max`, ölçüm e2e ile doğrulandı) |
| Ortak `StateView` & `HelpTip` bileşenleri | Boş / yükleniyor (skeleton + `prefers-reduced-motion`) / hata durumları için `StateView`; banner yığını yerine klavye/Escape/dış-tıklama destekli `?` ipucu `HelpTip` (`AGENTS.md §4.3`) |
| Token derinliği & çift odak halkası | `--space-1..8`, `--dur-fast/base/ease` (≤ 200ms), `--z-bar/tooltip/modal/toast` (ham sayısal `z-index` yasaklandı) ve `--focus-ring-gap` çift halkalı odak (`design-tokens.test.ts` + koyu tema ≥ 7:1 kontrast e2e) |
| Tam satır tıklanabilir checkbox | Adım 1 kanıt satırları tam yüzeyden seçilebilir; içindeki `İncele` / `Blur Aç` / `+ Dosya Ekle` butonlarına dokunmaz |
| Bileşen testi kapsamı | `BlurModal`, `SettingsView`, `JiraExportView`, `DynamicFieldInput` (yinelenen `role="group"` erişilebilirlik hatası yakalanıp giderildi), `AppShell`, `StateView`, `HelpTip` + `design-tokens` lint'i (11 dosya, 78 test) |
| Proje skill'leri & `CLAUDE.md` | `qa-copilot-design` §4–12 güncellendi; `qa-copilot-security-redaction`, `qa-copilot-release-verify` ve tek-kaynak `CLAUDE.md` köprüsü eklendi |

**Karar: Storybook** şimdilik eklenmedi (planda "Sonra"). Gerekçe: bileşen testi daha acil, 11.0.2 bir gün önce çıkmıştı ve React 19/Vite 6 uyumu ile lisans ağacı doğrulanamadı. **Piksel görsel regresyon** da bilinçli olarak yok: baseline işletim sistemine özgü; ölçüm tabanlı testler tercih edildi.

### Dalga 6 sonrası bilinen sınırlar
- Çift halkalı odak görünürlüğü hem açık hem koyu temada sayısal kontrast (≥ 7:1) ve `design-tokens.test.ts` ile doğrulandı; gerçek monitör/tarayıcı üzerinde insan gözüyle son kontrol pilot öncesinde yapılabilir.

### Dalga 5 sonrası bilinen sınırlar
- 5.2: Sağlayıcı zaman aşımı (`AbortSignal.timeout`), kullanıcı iptali, 429/5xx yeniden deneme ve kesilmiş çıktı (`length`/`max_tokens`/`MAX_TOKENS`) kontrolleri tüm 6 HTTP sağlayıcıda mock-fetch ile doğrulandı; canlı bulut API anahtarlarıyla ağ testi CI dışında isteğe bağlıdır.
- 5.4: Jira Cloud REST API v3 (`/rest/api/3/...`, Basic Auth, ADF v1 description, proje kapsamlı `/search/jql` + `/search` fallback) kapsamlı mock-fetch ve ADF ağaç doğrulayıcıyla test edildi; gerçek Atlassian Cloud tenant'ı üzerinde canlı deneme henüz yapılmadı.
- 5.5: `evals/promptfooconfig.yaml` gerçek üretim prompt hattına (`evals/promptfoo-prompt.mjs`) bağlandı ve doğrudan Node + Vitest ile doğrulandı; canlı çoklu bulut kıyaslaması (`npx promptfoo eval`) için kurumsal API anahtarları gereklidir.
- Karar #1: `vertex-ai` ve `aws-bedrock` tarayıcı ayarlarından gizlendi (eski kayıtta seçili kalmışsa satır içi uyarı gösterilir); adaptör kodu gelecekteki Gateway kullanımı için `packages/llm-adapters` içinde korunur.

### Dalga 3 sonrası bilinen sınırlar
- 3.1: `registerContentScripts` (document_start) bilinçli olarak SEÇİLMEDİ: betikleri her sekmeye ve tarayıcı yeniden başlatmalarına kalıcı enjekte eder (fetch/console her sekmede sarmalanır). Onun yerine kayıtlı sekmeye `status=loading` anında `injectImmediately` ile enjekte edilir. Bu, sayfa betiklerinden ÖNCE çalışmayı garanti etmez; gerçek sayfada zamanlama doğrulanmadı. Kesin çözüm: document_start kaydı + sekme başına bayrak (kayıtlı olmayan sekmede betik pasif).
- 3.2: İzin istemi `https://*/*` genişliğinde (kayıt sırasında başka origin'e geçince çalışması için). Gerçek bir izin penceresi e2e'de denenemedi (headless).
- 3.3: Yalnızca SON bulgu saklanır (geçmiş listesi yok); kota/IndexedDB hatası sessizce yutulur (bulgu yine panele gider).
- 3.4: Her olay tüm oturumu yeniden yazar ve yayınlar (yazma amplifikasyonu azaltılmadı).
- `Alt+Shift+B` ile paneli açma (`sidePanel.open`) gerçek tarayıcıda denenmedi; yalnızca kod yolu ve e2e'deki panel yakalaması test edildi.

### Dalga 2 sonrası bilinen sınırlar
- 2.1: ~~Logcat'te `W` satırları elenir; birden çok iOS crash test edilmedi.~~ Giderildi (Dalga 10): hata belirtisi taşıyan `W` satırı (timeout, failed, `*Exception`, denied…) `warn` düzeyinde yakalanır, sıradan `W` ("Skipped 31 frames") elenir; aynı dosyadaki iki iOS crash raporu iki ayrı hata üretir (testle kanıtlandı). Kalan: `W` anahtar kelime listesi sezgiseldir, yanlış pozitif/negatif görülürse `WARN_SIGNAL_RE` ayarlanır.
- 2.2: Windows `cmd` biçimli ("Copy as cURL (cmd)", `^` kaçışlı) komutlar desteklenmiyor; `-d @dosya` okunamaz, yalnızca uyarı verir.
- 2.3: HAR varsayılan sınırları 100 hata / 50.000 karakter gövde; `FileReader.readAsText` büyük dosyada ana iş parçacığını hâlâ tıkayabilir (Worker'a alınmadı). **Güncelleme:** ölçüldü, CPU sorun değil (77 MB ≈ 75 ms); asıl risk bellekti ve 100 MB üst sınırıyla kapatıldı (Dalga 10).
- 2.4: `console.warn` ve iframe içi olaylar yakalanmıyor; `content.js`/`page-interceptor.js` için 30 KB build bekçisi eklendi.
- 2.5: Eklenti ayarları panel açılana kadar eşzamanlanmaz (ilk kez team-config içe aktarmadan önce varsayılanlar geçerli).
- 2.6: SPA gezintisi `history` sarmalayıcısı sayfa betiği tarafından geçersiz kılınabilir; `storage.session` okuma-yazma yarışı Dalga 3.4'te giderilecek (tabUrl güncellemesi yazıcı sayısını artırdı).

### Dalga 1 sonrası bilinen sınırlar
- 1.2: DNS rebinding korunmuyor (allowlist'teki host güvenilir sayılır); gateway kimlik doğrulaması yok, yalnızca `127.0.0.1` dinleme.
- 1.3: Dockerfile yerelde derlenemedi (Docker kurulu değil); CI'daki `docker build` adımı ilk doğrulama olacak.
- 1.6: Jira indeks gecikmesi nedeniyle JQL kurtarması hemen sonra oluşmuş kaydı kaçırabilir; o durumda `failed` yerine `unknown` dönmesi için ek bekleme eklenebilir.
- 1.7: ~~Shadow DOM içindeki `change` olayı yakalanmıyor.~~ Giderildi (Dalga 10): composed olan `input` + `focusout` ile açık shadow root içindeki alan tek adım olarak kaydedilir (değer okunmaz; hassas alan yine engellenir); gerçek Chromium'da derlenmiş `content.js` ile doğrulandı. Kalan: **kapalı** (`mode: 'closed'`) shadow root içindeki alanlar ve iframe içi etkileşim kapsam dışı.
- 1.8: Gateway yanıtları (`JIRA_TEST_CONNECTION` vb.) ve `GET_SESSION_STATE` yanıtları hâlâ Zod'suz; kapanmamış tırnaklı değer sızıntısı ve köprülerdeki `[400,502]` testsizliği giderildi (ortak `interpretGatewayResponse`).

## Alınan kararlar
1. **Vertex AI / Bedrock:** arayüzde gizlendi (Dalga 5 ✅; adaptör kodu Gateway için korunur).
2. **Gateway kimlik doğrulama:** yalnızca `127.0.0.1` dinleme; paylaşımlı token yok.
3. **Stepper:** "Kontrol Et" atlanabilir kalır; yalnızca erişilebilirlik düzeltilir (4.8).
4. **Jira anahtarı:** ilk açılışta varsayılan kapalı (4.9).
5. **Marka kimliği:** "Teknik Çalışma Tezgâhı" (Dalga 6 ✅) → ardından **B yönü "İz" tasarım dili** (petrol yeşili tek vurgu + IBM Plex Sans + nokta ızgara + olay izi, Dalga 7 ✅).
6. **Eklenti UX Benchmark sınırları (Dalga 8):** Sayfaya yüzer araç çubuğu (SUT DOM kirliliği/CSP), 10+ araçlı çizim/tldraw, çok renkli rozet yığını, ağır animasyon ve sürekli arka plan video kaydı bilinçli olarak **reddedildi** (bkz. `docs/07-eklenti-ux-benchmark-ve-tasarim.md`).

## Önerilen sıra ve iş bölümü
Dalga 1 → 2 → 3 → 4 → 5. Paket bazlı ayrım (çakışma yok): Claude Code: Dalga 1 (llm-adapters, gateway, jira-kit) ve Dalga 2 (core). Antigravity: Dalga 4 (packages/ui). Eklenti işleri (1.7, 1.8, 3.x) sırayla, tek ajan.

## Dalga 7 — "İz" tasarım dili (B yönü) ✅ TAMAMLANDI

Kullanıcı kararı: tasarım dilini yeniden kurmak (öğrenci projesi izlenimi, kendine has kimlik, hizalama ve ölçek, ürünün ne yaptığını hissettirmek).

| Kalem | Sonuç |
|---|---|
| Yön seçimi | 3 statik prototip (Karartma, İz, Dosya) aynı gerçek içerikle çizildi; kullanıcı B (İz) dedi |
| Temel | Petrol vurgu paleti (açık ≥ 4.97:1, koyu ≥ 9.5:1), IBM Plex Sans, doku token'ları; `AGENTS.md` §4.2 "tek vurgu rengi" olarak güncellendi |
| Üst çubuk + stepper | Vektör marka mührü, çizgi üstünde noktalı stepper, `LiveBadge` (nabız, gerçek geçen süre, durdurma) |
| Canlı kayıt ekranı | `LiveSessionPanel`: durum, sayaç, sekme, tek birincil eylem |
| Bulgu kaydı | `EvidenceCard` (gerçek görsel + "Alan gizle"), `TimelineView` (maskelenmiş paketten `buildTimeline`), `ViewTabs` |
| Kalan ekranlar | İlk açılış, adım 1/2, paket özeti, Ayarlar, Jira, BlurModal yeni paleti/dili miras aldı; büyük harfli etiketler kaldırıldı (lint ile korunuyor) |
| Testler | UI 118 birim testi; ölçüm e2e: üst çubuk, canlı panel, bulgu kaydı, **tüm ekranlar taraması** (360–1280px). Her ölçüm testi mutasyonla doğrulandı |
| Bundle | JS 459.7/560 KB, CSS 30.9/**36** KB (30'dan yükseltildi: yeni tasarım sistemi), font 132/240 KB |

**Bilinen sınırlar**
- Canlı olay akışı (kayıt sırasında son adımlar) yok: `LiveSessionSnapshot` yalnızca sayaç taşıyor; eklenti sözleşmesi değişikliği gerektirir.
- Gerçek Chrome'da izin penceresi, `Alt+Shift+B`, yenilemede kayıt devamı hâlâ elle doğrulanmalı.
- Örnek ekran görüntüsünün kendi içindeki yazı (TCKN vb.) görsel gizleme yapılana kadar okunur; kanıt kartı bunu "gizlenen alan yok" ve "Alan gizle" ile açıkça gösteriyor.
- Görsel son kontrol pilot öncesi insan gözüyle yapılmalı (ekran görüntüleri otomatik taramadan farklı bir sinyal).

---

## Dalga 8 — Eklenti UX & Etkileşim Derinliği (Benchmark Analizinden) ✅ TAMAMLANDI (4/4)

Kaynak: Paralel iki araştırma ajanı (`Jam.dev`, `Tango`, `Requestly`, `axe DevTools`, `1Password`, `Raindrop.io`, `Loom` benchmark'ı + Dalga 7 kod tabanı denetimi). Tam teknik sözleşme ve Al/Uyarla/Reddet matrisi: [`docs/07-eklenti-ux-benchmark-ve-tasarim.md`](07-eklenti-ux-benchmark-ve-tasarim.md).

**Kısıtlar:** 0 yeni npm bağımlılığı · mevcut Side Panel bütçesi sabit (**JS ≤ 560 KB**, **CSS ≤ 36 KB**, **Enjekte ≤ 30 KB**) · 0 yeni manifest izni.

| # | Madde | Paket / Sahip | Durum |
| :--- | :--- | :--- | :---: |
| **8.1** | **320px alt sınır dayanıklılığı (WCAG 1.4.10 Reflow) + CSS tekilleştirme:** 320px üst bar (kayıt+bulgu), Adım 3 & PAT bağlı Jira footer (320px/360px dahil), 4'lü `ViewTabs`, `.qc-thumb-row`, `.qc-row-head`/`.qc-pill`, BYO-Chat, `SettingsView` başlığı, klavye erişimli kaydırılabilir `<pre tabIndex={0}>` + çift `@keyframes qc-pulse`/yinelenen CSS temizliği + E2E taraması `320–1280px` | `packages/ui`, `apps/web/e2e` (Antigravity) | ✅ **TAMAM** |
| **8.2** | **`BlurModal` 2-araçlı görsel düzenleyici:** `Gizle` (varsayılan blur) + `Vurgula` (çift halolu `--status-danger` kutu) + `Ctrl/⌘+Z` geri al + `blurredAreasCount` ≠ `highlightedAreasCount` güvenlik ayrımı + yeniden açılışta kümülatif gizleme sayısı düzeltmesi | `packages/ui` (Antigravity) | ✅ **TAMAM** |
| **8.3** | **Maskelenmiş kanıt inceleyici, Adım 2 kategori özeti & Adım 3 teknik JSON:** Adım 1'de ham `bundle` yerine **maskelenmiş** ağ/konsol açılır detayı (`durationMs`, başlık/gövde, tek tık maskelenmiş `Kopyala`, `×N` gruplama) + `.qc-detail-panel` checkbox tıklama koruması + adım eylem etiketi/silme + Adım 2 `byCategory` filtresi & görsel gizleme durumu + Adım 3 `TimelineView` "Tümünü göster" & katlanabilir teknik JSON | `packages/ui` (Antigravity) | ✅ **TAMAM** |
| **8.4** | **Eklenti aktif sekme bağlamı & native toolbar rozeti:** `background.ts` içinde `tabs.onActivated`/`tabs.onRemoved` (kapanan sekmede `getActiveTab()` karışımını engelle!), `LiveSessionSnapshot.tabContext`, `FOCUS_RECORDED_TAB` ("Sekmeye dön"), `chrome.action.setBadgeText`, arka plan uyarısının Adım 1'de korunması, platforma duyarlı kısayol (`⌥⇧B`/`Alt+Shift+B`) ve Ayarlar kısayol özeti | `apps/extension`, `packages/ui` köprüsü (Claude Code + Antigravity) | ✅ **TAMAM** |

### 8.1–8.3 uygulama notu (tamamlandı)
- **8.1 (320px Reflow + CSS tekilleştirme):** Çift `@keyframes qc-pulse`, yinelenen `.qc-dropzone`/`.qc-seg button` blokları temizlendi; `@media (max-width: 359px)` CSS kaskadının en sonuna alınarak 320px'te `ViewTabs`, header, stepper, footer ve PAT bağlı Jira footer'ı (ikon çökme + tek satır) korundu. Kaydırılabilir tüm `<pre className="qc-code">` bloklarına WCAG 2.1.1 klavye erişimi (`tabIndex={0}`) eklendi. Web E2E `30/30` (320–1280px tüm ekranlar + 320/360px PAT bağlı Jira footer + WCAG 2.1 AA Light/Dark) yeşil.
- **8.2 (`BlurModal` Gizle + Vurgula):** Varsayılan `Gizle` (kalıcı pikselizasyon) yanında çift halkalı yüksek kontrastlı `Vurgula` aracı (sıfır sabit hex, `--status-danger` + `--focus-ring-gap`) ve `Ctrl/⌘+Z` geri alma eklendi. `onSave`'in 2. parametresi yalnızca `blur` sayısını döner, `AppShell` yeniden açılışta `blurredAreasCount`'ı kümülatif toplar.
- **8.3 (Maskelenmiş Kanıt İnceleyici + Adım 2/3):** Adım 1 `NetworkErrorInspector` her zaman `redactEvidenceBundle` çıktısını tüketir (hata kategorisi işaretsizken bile ham PII göstermez/kopyalamaz), `×N` gruplar ve `.qc-detail-panel` içi tıklamalar satır checkbox'ını değiştirmez. `StepTimelineList` tek adım çıkarma destekler. Adım 2'de `byCategory` tıklanabilir filtre çipleri ve görsel gizleme durumu; Adım 3'te `TimelineView` "Tümünü göster / Daha az göster" ve varsayılan katlı "Teknik kanıt özeti (JSON)" eklendi.
- **Bundle & Kapılar:** Side Panel `JS 474.6/560 KB`, `CSS 34.9/36 KB`, `font 132.3/240 KB`; UI `146` birim/bileşen testi, Web E2E `30/30`, MV3 Eklenti E2E `3/3`, Gateway smoke OK, `154` paket `0` lisans ihlali, `0` gitleaks bulgusu.

### 8.4 uygulama notu (tamamlandı)
- **Hata düzeltmesi:** kayıtlı sekme kapanınca yakalama aktif sekmeye düşmüyordu; artık `resolveCaptureTab` ile kanıt yalnızca kayıtlı sekmeye aittir (kapalıysa ekran görüntüsü yok, son bilinen adres korunur). Gerçek Chromium e2e: eski kodda pakete diğer sekmenin adresi yazılıyordu, test bunu yakalıyor.
- **Sekme bağlamı:** `LiveSessionSnapshot.tabContext` (`active`/`background`/`closed`), `tabs.onActivated` ve `tabs.onRemoved`; panel tek satır ipucu + "Sekmeye dön" (`FOCUS_RECORDED_TAB`, yalnızca panel). Kapanış kalıcıdır ve eski "yakalama sınırlı" nedenini temizler.
- **Araç çubuğu rozeti:** kayıtta `●`, hata varsa sayı (99+), durunca boş. `chrome.action` ek izin istemez, sayfaya hiçbir şey enjekte edilmez.
- **Kısayol:** `⌥⇧B` / `Alt+Shift+B` platforma göre; Ayarlar'da (yalnızca eklenti) özet ve değiştirme yolu. Yakalama sonrası ekran görüntüsü sorunu Adım 1'de satır içi kalır.
- **Doğrulanmayan:** `tabs.get(...).active` değerinin izin verilmemiş gerçek bir http sitesinde de güvenilir olduğu yalnızca Chrome belgesine dayanıyor; e2e eklenti sayfalarıyla yapıldı. Gerçek Chrome'da elle doğrulanmalı.

---

## Dalga 9 — Canlı LLM Sağlayıcıları & Keşif Oturumu Özeti (`SessionReport`) UI Entegrasyonu ✅ TAMAMLANDI

| Bileşen | Uygulanan Sözleşme |
| :--- | :--- |
| **`packages/llm-adapters/src/factory.ts`** | Tek ortak `createLlmProvider` fabrikası (Ollama anahtarsız; OpenAI/GitHub Models/Anthropic/Azure/Gemini/OpenAI-uyumlu oturum anahtarıyla; `<kaynak>` yer tutucu ve `http/https` dışı protokol reddi; Vertex/Bedrock Gateway uyarısı) |
| **`packages/ui/src/host-bridge.ts` & `llm-runtime.ts`** | İsteğe bağlı `HostBridge.llm` sözleşmesi + React'sız/izomorfik `@qa-copilot/ui/llm-runtime` yürütücüsü (`ResilientLlmClient` yerel maskeleme, şema doğrulama, iptal ve Mock yedekleme) |
| **`apps/web` & `apps/extension`** | Web: oturumluk LLM API anahtarı yalnızca RAM closure'ında. Eklenti: uçucu `chrome.storage.session` + yalnızca Side Panel beyaz listeli `LLM_*` mesajları (`message-guard.ts`) + Service Worker içinde gerçek `AbortController` iptali + isteğe bağlı origin izni |
| **`SettingsView` & `AppShell` + `SessionSummaryCard`** | Ayarlar'da API anahtarı gerektiren sağlayıcılar için oturumluk parola alanı; Adım 3'te canlı `AI ile Geliştir` (`StateView` + `İptal` + sakin yedekleme notu + `Yerel taslağa dön`) ve varsayılan katlı `Keşif oturumu özeti` (`SessionReport` + Markdown kopyalama) |
| **Bundle & Testler** | Side Panel `JS 489.8/560 KB`, `CSS 34.9/36 KB` (+0 bayt CSS!), `font 132.3/240 KB`; UI `156`, LLM adaptörleri `34`, Web E2E `30/30` (`320–1280px`), MV3 Eklenti E2E `3/3`, Gateway smoke OK, `154` paket `0` lisans ihlali, `0` gitleaks bulgusu |

### Güvenlik düzeltmesi: ekran görüntüsü rızası ve LLM uç nokta kuralı
- **Bulgu (Dalga 5 kodu, canlı köprüyle erişilebilir oldu):** `buildBugDraftPrompt` en fazla 3 ekran görüntüsünü, gizlenip gizlenmediğine bakmadan vision isteğine ekliyordu; görseldeki TCKN/kart/e-posta bulut LLM'e okunur gidebilirdi.
- **Düzeltme:** `includeScreenshots` (varsayılan `false`) istem kurucudan UI'a kadar taşınır; UI'da açık onay kutusu ve "gizlenen alan yok" uyarısı. Düz `http` yalnızca loopback; kimlik bilgili adres reddedilir; izin penceresi aynı kuralla açılır.
- **Ek kenar durum sertleştirmesi:** Yeni görsel yükleme/yapıştırma, sağlayıcı/adres değişimi ve her tamamlanan istek sonrasında rıza kutusu otomatik sıfırlanır; API anahtarı yokken onay kutusu gizlenir; birden fazla görsel ekinde tüm görsellerin gizleme durumu kontrol edilir. `fetchWithResilience` varsayılan `redirect: 'error'` ile özel API anahtarı başlıklarının (`api-key`, `x-api-key`, `x-goog-api-key`) yönlendirmeyle sızmasını engeller. MV3 eklenti `optional_host_permissions` içine `http://127.0.0.1/*` eklendi ve `toChromeOriginPattern` port numarasını düşürerek geçerli Chrome eşleşme deseni üretir.
- **Doğrulama:** 4 katmanda birim/bileşen testleri + `320px`/`420px` Light & Dark canlı LLM görsel rızası WCAG 2.1 AA E2E testi.
- **Sınır:** Görseldeki piksel metni otomatik tespit edilemez (OCR yok); koruma kullanıcının rızasına ve "Alan gizle" akışına dayanır.

---

## Dalga 10 — Yakalama doğruluğu (bilinen sınırların giderilmesi) 🚧 DEVAM EDİYOR

| Madde | Sonuç |
| :--- | :--- |
| Logcat `W` uyarıları | Hata belirtisi taşıyan `W` satırı `warn` olarak yakalanır; sıradan `W` ve I/D/V satırları hâlâ elenir. UI bildirimi hata/uyarı sayısını ayırır |
| Birden çok iOS crash | Davranış zaten doğruydu; iki raporlu fixture + negatif (çökmeyen thread) testleri eklendi |
| Shadow DOM alan değişikliği | `shadow-input.ts` izleyicisi + `content.ts` `input`/`focusout` yolu; birim test + gerçek Chromium doğrulaması + eski kodla mutasyon karşılaştırması |
| Üst çubuk eylem boyutu | Yan panelde (<560px) Yeni Kayıt / Kılavuz / Ayarlar 32px ve ikonlar fiilen ~10–18px çiziliyordu: `.qc-btn-sm` yan dolgusu `padding: 0`ı eziyor, flex ikonu eziyordu. Hedef 40px (`--header-btn`), ikon 20px; 320px'te 32px. Ölçüm e2e 5 genişlikte; eski CSS'te 5/5 kırmızı, yenide yeşil. CSS 37,99/38 KB (bütçe yükseltilmedi) |
| AI yanıt sözleşmesi (denetim bulgusu 1+2) | **Bulgu:** gerçek sağlayıcı istemlerinde JSON alan adları/enum'lar yoktu (bug taslağında 10/10, oturum özetinde 6/6 alan eksik; yalnızca BYO-Chat'te vardı) ve doğrulama modelin bilemeyeceği alanları (`redactionsApplied`, `bugsCapturedCount`) zorunlu tutuyordu; gerçek modelde taslak şemada düşüp sessizce Mock'a dönebiliyordu. **Düzeltme:** tek kaynaklı `contract.ts` (alanlar `Record<keyof Şema,…>` ile derleme zamanında şemaya bağlı, enum'lar şemadan okunur) sistem istemine eklendi, BYO-Chat aynı kaynağı kullanır (`PROMPT_VERSION` 1.1.0); `output-normalize.ts` ile şema öncesi tolerans (büyük/küçük harf, eş anlamlı, metin→dizi, eksik sayaç) — **içerik uydurmaz**: bilinmeyen önem derecesi, eksik başlık/adım yine reddedilir. Model teknik kanıtı yazmaz; yerel deterministik özet eklenir, `bugsCapturedCount` paket sayısından gelir. Testler: drift bekçisi, tolerans pozitif/negatif, uçtan uca, `bad-llm-07` eval fixture'ı (mutasyonla doğrulandı) |
| AI hata şeffaflığı + bağlantı testi (denetim bulgusu 3+4+6) | **Bulgu:** her hata "openai HTTP 401" metnine iniyor, UI hepsini "AI yanıt vermedi" diye gösteriyordu; yanlış anahtar/model ile geçici kesinti ayırt edilemiyor, 401/404 sessizce Mock'a düşüyordu; `healthCheck` yalnızca "alan dolu mu" bakıyordu; `LLM_*` mesajları Zod'suzdu. **Düzeltme:** `errors.ts` (`LlmHttpError`, `classifyLlmError`, Türkçe `describeLlmFailure`, `throwIfNotOk` — gövde tek satır/≤200/anahtar+PII maskeli, 401/403'te gövde yok); kalıcı hata (auth/not-found/config) `LlmUserFacingError` ile açık, geçici hata Mock yedeği + `fallbackKind`/`fallbackMessage`; AppShell ve oturum özeti nedeni gösterir. `testLlmConnection` (4 HTTP sağlayıcıda `ping()`: küçük, kanıtsız, JSON-modsuz, yeniden denemesiz) + Ayarlar "Bağlantıyı Test Et" (web/eklenti köprüsü, eklentide `LLM_TEST_CONNECTION` + `LlmTestConnectionRequestSchema` `.strict()`). Vertex/Bedrock gateway tabanlı: `ping` yok, `healthCheck`'e düşer. CSS bütçesi değişmedi (37,99/38 KB), JS 520,9/560 KB |
| AI zaman aşımı ayarı (denetim bulgusu 5) | **Bulgu:** süre 30 sn'ye sabitti; yerel model (Ollama/LM Studio) ilk istekte yüklenirken aşılıyor, kullanıcı her seferinde Mock'a düşüyor ve değiştiremiyordu. **Düzeltme:** `timeouts.ts` tek kaynak (`resolveLlmTimeoutMs`): bulut 30 sn, yerel (ollama ya da loopback adres) 120 sn, kullanıcı değeri 5–600 sn'ye kıstırılır; geçersiz/0 = otomatik. `llmTimeoutSec` tercihi (`sanitizePreferences` aralığı doğrular), Ayarlar'da "Zaman aşımı (sn)" alanı (yazarken geçerli değer anında, aralık dışı odak çıkınca kıstırılır), taslak/özet/bağlantı testine `timeoutMs` olarak taşınır (`LlmTestConnectionRequestSchema` aralığı da sınırlar). Yeniden deneme ayarı bilinçli eklenmedi: yalnızca 429/5xx denenir, zaman aşımı denenmez. Ekip ayar dosyasına yazılmaz (yerel UX tercihi). CSS 37,99/38 KB, JS 522,5/560 KB |
| Canlı Gemini doğrulaması (denetim bulgusu 7) | Gerçek bir Google AI Studio anahtarı ve örnek paketle doğrulandı. **Sonuç:** bağlantı testi, oturum özeti ve taslak üretimi çalıştı; model sözleşmedeki 13 alanın tamamını birebir döndürdü (eksik/fazla alan yok, `evidenceRefs` gerçek ID'ler, e-posta maskelendi, yedeğe düşülmedi); yanlış anahtar → `auth`, anahtar sızmadı; yanlış model → `not-found`. **Bulgu:** `gemini-2.5-flash` yeni anahtarlara "artık yeni kullanıcılara açık değil" (404) döndürüyordu, yani Gemini API önayarı yeni kullanıcıda hiç çalışmıyordu. **Düzeltme:** `DEFAULT_GEMINI_API_MODEL = gemini-3.5-flash-lite` (tek sabit; önayar, fabrika ve sağlayıcı kullanır), 404 mesajı sağlayıcının ayrıntısını da gösterir. Gözlem: taslak ~17 sn, ping 1–7 sn; bazı modeller 15 sn'de zaman aşımına uğradı (`gemini-flash-latest`, `gemini-3.1-flash-lite`). **Doğrulanmadı:** Vertex AI önayarı hâlâ `gemini-2.5-flash` (ayrı katalog, kurumsal hesapla denenmeli); OpenAI/Anthropic/Azure/Ollama canlı denenmedi; Gemini'de yalnızca düz-metin JSON modu görüldü. **Süreç dersi:** `pnpm -s typecheck` hataları gizliyordu; önceki iki commit'te `llm-adapters` export çakışması ve test sahte köprülerinde eksik `testConnection` tür hataları vardı, burada düzeltildi ve kapı kuralına not düşüldü |
| `AppShell.tsx` bölünmesi — Aşama 1 (JSX) | **Bulgu:** tek dosya 2489 satırdı (≈900 satır durum/işleyici + ≈1460 satır JSX, 64 hook); her ekran değişikliği aynı dosyada çakışıyordu. **Ölçüm:** her JSX bölgesinin bileşen kapsamına bağımlılığı sayıldı (adım çubuğu 5, adım 2 → 9, özet paneli 8, alt çubuk 10, modal 9, başlık 14, adım 1 → 25, adım 3 → 46). **Düzeltme:** davranış değişmeden, yalnızca sunumsal bileşenler çıkarıldı: `AppHeader`, `FlowStepper`, `OnboardingView`, `CaptureStep` (adım 1), `PrivacyReviewStep` (adım 2), `ByoChatPanel`, `AiAssistPanel`, `DraftReportBody` (adım 3 parçaları), `BundleSummaryAside`, `FlowFooter`, `BlurTargetModal`; ortak türler `flow-types.ts`te. Koşullar (hangi ekranın görüneceği) ve tüm durum/işleyiciler `AppShell`de kaldı; bileşenler yalnızca prop alır. **AppShell 2489 → 1399 satır.** **Kanıt:** refaktör öncesi özgün koddan 21 durumun (açılış, adım 1/2/3, sekmeler, ton, AI sağlayıcıları, anahtar yok, BYO-Chat, rıza + blur modalı, kılavuz, ayarlar, Jira, eklenti canlı kayıt) `document.body.innerHTML` çıktısı alınıp her adımdan sonra karşılaştırıldı: 21/21 birebir aynı; mevcut 29 AppShell testi + 54 e2e + eklenti bütçesi yeşil. JS +3,7 KB (526/560 KB), CSS değişmedi |
| `AppShell.tsx` bölünmesi — Aşama 2 (kancalar) | **Düzeltme:** davranış değişmeden iki kanca çıkarıldı. `hooks/useLiveSession.ts`: canlı oturum/ekran görüntüsü durumu, bekleyen paketi geri yükleme + kalıcılaştırma, eklenti abonelikleri (`BUG_CAPTURED`, ekran görüntüsü), başlat/durdur/yakala/kaldır işleyicileri ve `lastAppliedCaptureIdRef` / `lastAppliedShotIdRef` / `skipNextPersistRef` yarış korumaları (efekt sırası korundu: geri yükle → kalıcılaştır → abonelik). `hooks/useAiDraft.ts`: iptal edilebilir AI isteği, ekran görüntüsü rızası (istek sonrası + görsel/sağlayıcı/adres değişince sıfırlanır), bekleyen isteği "Yeni Kayıt"/kaldırmada iptal. Kanca bağımlılıkları açık bir argüman nesnesidir; `resetDraftOverrides` `AppShell`de kalır (çok sayıda ekran durumunu sıfırladığı için). **AppShell 1399 → 1099 satır.** **Kanıt:** özgün koddan 21 durumun DOM çıktısı 3 kez tekrarlanabilir olduğu doğrulanıp her kancadan sonra karşılaştırıldı: 21/21 birebir aynı; geçici düzenek silindi. **Mutasyon kontrolü açığı bulundu ve kapatıldı:** yinelenen yakalama koruması, geri yüklemede `skipNextPersistRef`, "Yeni Kayıt"ta ve kaldırmada AI iptali bozulduğunda mevcut testler yeşil kalıyordu; 3 yeni test + 1 güçlendirilmiş test eklendi (çift yakalama artık `getSessionState` çağrı sayısıyla, geri yükleme `savePendingBundle` çağrılmamasıyla kanıtlanır) ve her mutasyonda kırmızıya döndüğü görüldü. Kalan: yeni AI isteğinin öncekini iptal etmesi arayüzden tetiklenemez (düğme "İptal"e dönüşür), savunma amaçlı korundu, testsiz. Kapılar: typecheck 0, 8 paket testi yeşil (UI 219), eval, lisans, gizli anahtar taraması, derleme, e2e web 50 + eklenti 4. JS 527,5/560 KB (+1,4 KB), CSS 37988/38000 |
| Teknik borç turu (ölç, sonra karar ver) | **Yöntem:** dört borç da önce ölçüldü; yalnızca ölçümün haklı çıkardığı değişiklik yapıldı. **Windows cmd cURL:** Chrome/Edge/Firefox "Copy as cURL (cmd)" çıktısı (`^"`, `^\^"`, satır sonu ` ^`, `^%`) POSIX ayrıştırıcıyla yanlış okunuyordu (URL'ye `^` yapışır, gövde bozulur). `tokenizeWindowsCmd`: iki katmanlı çözüm (cmd.exe kaçışları + MS C çalışma zamanı argv kuralları), biçim otomatik ayırt edilir; bash biçimi etkilenmez. 6 yeni test (CRLF/LF, gövde içi satır sonu, `%`, gerçek tırnak içinde `^` korunur); 4 mutasyon denendi: biri eşdeğer mutant çıktı (gereksiz dal sadeleştirildi), biri test boşluğu gösterdi (düz tırnak içi `^`) ve test eklendi. **HAR → Worker: yapılmadı.** Ölçüm: 77 MB / 10.000 kayıt ≈ 75 ms, 230 MB ≈ 190 ms (CPU sorun değil); gerçek risk sınırsız okumanın belleği idi → `MAX_TEXT_INGEST_BYTES` = 100 MB üst sınırı: dosya belleğe okunmadan neden (boyut + sınır) ve çözümle reddedilir; sınır dahil kabul edilir. **`storage.session` yazma sıklığı: değişiklik yok.** Ölçüm: tipik oturum 8,8 KB (olay başına yazma ihmal edilebilir), dolu tampon (50 adım + 30 ağ hatası × 2 KB gövde + 30 konsol) 152 KB / ≈0,2 ms serileştirme; yalnızca 100 olaylık patlama + dolu tamponda ≈15 MB toplam yazma. Birleştirme (debounce) eklemek MV3 service worker kesilirse olay kaybettirir; olay kaybı yazma maliyetinden kötü, bu yüzden bırakıldı. Yeniden bakma eşiği: gerçek kullanımda oturum > ≈100 KB sürekli. **CSS bütçesi 38 → 40 KB:** pay 12 bayta inmişti; 204 sınıfın hiçbiri kullanımsız (kaynakta kesin eşleşme), kalan 3 yinelenen gövde farklı medya sorgularında (birleştirme ≈ 100 B). Belgeler ve derleme betiği güncellendi; ölçülen 37.988 / 40.000 |
| `AppShell.tsx` bölünmesi — Aşama 3 (kanıt alımı + BYO) | **Düzeltme:** `hooks/useEvidenceIngest.ts` (dosya seçici/sürükle-bırak, metin yapıştırma, global ⌘V/Ctrl+V; `pasteBlocked` ile Ayarlar/Jira/blur/kılavuzda yok sayma) ve `hooks/useByoChat.ts` (maskelenmiş istemi kopyala, yanıtı doğrula/uygula). **AppShell 1099 → 944 satır** (özgün 2489). **Kanıt:** özgün koddan 18 durumun DOM çıktısı (dosya, HAR, görsel, boş dosya, yapıştırma, kutu, BYO) 3 kez tekrarlanabilir doğrulanıp karşılaştırıldı: 18/18 aynı. **Mutasyon kontrolü açığı:** 8 koruma (EXIF silme, görsel üst sınırı, `pasteBlocked`, metin alanı hedefini yok sayma, boş dosya uyarısı, sessiz içerik, BYO hata uyarısı, BYO maskeleme) bozulduğunda mevcut testler yeşil kalıyordu: bu alanın AppShell testlerinde neredeyse hiç kapsamı yoktu. `AppShell.ingest.test.tsx` ile 10 test eklendi (JPEG EXIF/GPS silinir ve tarama verisi korunur, 8 görsel sınırı, boyut sınırı, boş/boşluk içerik, yapıştırma kuralları, BYO istemde ham TCKN/e-posta yok, geçersiz/geçerli yanıt); 9 mutasyonun tümü kırmızıya döndü. gitleaks, test sabitindeki `SECRET` adını genel anahtar saydı (yanlış pozitif): allowlist eklenmeden sabit yeniden adlandırıldı. JS 529,0/560 KB |
| Cila turu (premium his) | **Gözlem:** uygulama koyu temada açılış/adım 1-3 incelendi; kodda doğrulandı: toast dolu `--accent` kullanıp birincil düğmeyle yarışıyordu, tek animasyon nabızdı (adım geçişi sert), `::selection`/kaydırma çubuğu/`text-wrap` yoktu, açılış sürükle-bırak alanında "iz" motifi yoktu. **Yapılan:** (1) toast yükseltilmiş nötr yüzey + 6px vurgu noktası + 160 ms giriş; (2) adım içeriği opaklık geçişi (`qc-fade`, konum kaydırmaz); (3) `::selection`, `accent-color`, `caret-color`, ince kaydırma çubuğu, başlıkta `balance`/açıklamada `pretty`; (4) açılışta kayıt hattı + düğüm motifi (hover/bırakmada vurguya döner) ve masaüstünde dikey denge (`clamp(…, 7vh, …)`). **Test dersi:** axe geçiş bitmeden ölçünce ara opaklığı kontrast ihlali sandı (web 4 + eklenti 1 e2e kırıldı); ürün kontrastı değişmedi. Çözüm uygulama koduna değil ölçüme: `settleAnimations` (sonsuz olmayan animasyonları bekler) iki spec'te axe'ten önce çağrılır. CSS 37.988 → 39.104 / 40.000 bayt; kalan pay 896 bayt. Açık/koyu tema ve 420 px gözle kontrol edildi |
| Cila turu 2 (başarı anı + özet hiyerarşisi) | **Yapılan:** (5) kopyalama başarı anı: "Raporu Kopyala" düğmesinde ve Paket Özeti durum satırında ✓ ikonu (`qc-pop`, ikon ölçeği .6→1, 160 ms), durum metni "Rapor panoya kopyalandı"; (6) Paket Özeti hiyerarşisi: maskelenen veri sayısı kv satırından çıkıp özetin ilk okunan rakamı oldu (`.qc-summary-hero`: büyük rakam + "hassas veri yerelde maskelendi" başlığı; sıfırken "maskelenecek hassas veri bulunmadı"), durum satırı adıma göre "Sıradaki: …" / "Kopyalamaya veya .zip indirmeye hazır"; (7) açık tema Adım 1-3 (1280 px) ve 420 px Adım 2-3 gözle denetlendi, kusur bulunmadı. **Test:** `BundleSummaryAside.test.tsx` (4 test, 3 mutasyonla doğrulandı). CSS 39.104 → 39.675 / 40.000 bayt; **kalan pay 325 bayt** — sonraki CSS eklemeleri bütçe artışı ya da sadeleştirme gerektirir |
| Azure Claude (Foundry) 405 | **Bulgu:** kullanıcı Foundry'de 405 (Method Not Allowed) aldı. **Neden:** adaptör girilen adresi olduğu gibi POST ediyordu; kaynak adresi ya da `/anthropic` kökü yapıştırılınca sunucu yöntemi reddediyordu. **Düzeltme:** `completeAnthropicEndpoint` (factory) bilinen eksik biçimleri tamamlar (kök, `/anthropic`, `/v1`, `/anthropic/v1` → tam `/messages` yolu; sorgu korunur), özel geçit yolu ve zaten tam adres dokunulmaz. 405 artık `not-found` sınıfı: "adres bulunamadı" der ve sessizce Mock'a düşmez. 5 yeni test, 4 mutasyonla doğrulandı. **Foundry 401/403:** kullanıcı eklentide 403 sonra 401 aldı; çalışan `RegressionAssistant` istemcisiyle (x-api-key, anthropic-version 2023-06-01, `/anthropic/v1/messages`, model=deployment) protokol birebir aynı çıktı, tek fark tarayıcı kaynaklı `Origin` başlığı (doğrulanamadı). Nedeni görmek için kullanıcı onayıyla 401/403 gövdesi artık gösteriliyor (tek satır, ≤200 karakter, anahtar ve PII maskeli; düz anahtar testi + 4 mutasyon). **LiteLLM vekili (gerçek bulgu):** 401/403 gövdesi görününce adresin Foundry değil kurumsal bir LiteLLM vekili olduğu anlaşıldı ("No anthropic credential is configured on this proxy… LiteLLM virtual key is not forwarded"). `/anthropic/...` vekilin geçiş yoludur (istemcinin Anthropic anahtarını bekler); tamamlama bu öneki körlemesine eklediği için kök adres yanlış yola gidebiliyordu. **Düzeltme:** `/anthropic` yalnızca `*.services.ai.azure.com` ana bilgisayarında eklenir, diğer adreslerde yalnızca `/v1/messages` tamamlanır (gevşek son ek ve `includes` mutasyonları testle yakalanır). **Açık:** Foundry gerçek kaynakla hâlâ doğrulanmadı |
| Claude çıktı kesilmesi | **Bulgu:** LiteLLM üzerinden Claude'a bağlanınca taslakta "Yanıt token sınırında kesildi" çıktı. **Neden:** Anthropic ve Bedrock adaptörleri çıktıyı elle 2048 (taslak) / 1024 (özet) token ile sınırlıyordu; Claude'un Türkçe 13 alanlı JSON'u bunu aşıyor. Diğer sağlayıcılarda tavan konmadığı için etkilenmediler. **Düzeltme:** ortak `DRAFT_MAX_OUTPUT_TOKENS = 4096`, `SUMMARY_MAX_OUTPUT_TOKENS = 2048` (`http-utils.ts`); iki adaptör de bunları kullanır. Foundry kota notu: kullandıkça öde ~8.000 çıktı token/dk, 4096 tek çağrıya sığar. 3 yeni test (`output-token-limits.test.ts`), 3 mutasyonla doğrulandı. Gerçek Claude ile uçtan uca henüz doğrulanmadı |
| Beklenen / Gerçekleşen düzenleme | **Bulgu (kullanıcı):** Adım 3'te iki alan salt okunurdu; yapay zeka yokken "Beklenen" hep aynı genel cümle, "Gerçekleşen" ilk hatalı istekten türetiliyordu, testçi kendi gözlemini yazamıyordu. **Düzeltme:** Önizlemede iki alan `qc-textarea` oldu (`customExpected/customActual`, `maxLength` 2000 = şema); boşaltılırsa otomatik metne döner (şema `min(1)`), ton değişince korunur. İlk uygulama yeni AI/BYO taslağında bu alanları sıfırlıyordu. [Giriş 27](learning-log.md#giriş-27--ai-önerisi-geldiğinde-testçinin-metnini-korumak-5-aralık-2026) ile testçinin yazdığı metin iki akışta da korunuyor. **Güvenlik bulgusu:** "Raporu Kopyala" yolu taslağı yeniden maskelemiyordu (yalnızca .zip son kapısı vardı), elle yazılan başlık maskesiz panoya gidebiliyordu. `draft` türetmesi artık başlık + iki yeni alanı `redactText`'ten geçirir; ham metin yalnızca kutuda kalır. `AppShell.draft-edit.test.tsx` (7 test), 5 mutasyonla doğrulandı. CSS değişmedi (39.675 / 40.000), `.qc-textarea` yeniden kullanıldı. Gözle kontrol edildi |
| Anlamlı tıklama adımları + olay türü simgeli zaman çizgisi | **Bulgu (kullanıcı):** bazı adımlar yalnızca "div öğesine tıklandı" diyordu; "Neler yaşandı" düğümleri hepsi aynıydı. **Tıklama etiketi:** `click-context.ts` yapısal bağlamı toplar (rol/etiket, kardeşler arası sıra, `data-testid`, `aria-controls`/`aria-activedescendant` ya da son 10 sn içinde odaklanan alanın ETİKETİ, bölüm/liste adı); `describeClickStep` öncelik sırasıyla etiket üretir (ad → test kimliği → option/li/satır/hücre şablonu → `tag#id` → alan/bölüm bağlamı → yedek). `cursor` KALITIMLI olduğundan önce yapısal rol, sonra en dıştaki imleç ipucu aranır. **Gizlilik kuralı değişmedi:** etkileşimli olmayan öğenin metni ve alan değeri okunmaz (kart no/IBAN riski); etiketlerde 6+ hane maskelenir. **Zaman çizgisi:** 8 olay türü (tıklama, giriş, gezinme, gönderim, gizli alan, ağ, konsol, uyarı) ayrı simge; renk yalnızca önemi taşır, tür adı sr-only; birden çok grup varsa sayaçlı Tümü/Adımlar/Ağ/Konsol süzgeci (`aria-pressed`). **Ölçüm:** +23 birim testi (707), gerçek Chromium e2e (div öneri listesi, ARIA, tablo, testid; sayfa metni/rakam sızmaz), düğüm 20px + simge ortalama + süzgeç düğmesi ölçümü (320–1280px); 15 mutasyonun hepsi yakalandı (7 etiket, 5 zaman çizgisi, 3 gerçek-Chromium). **CSS bütçesi 40 → 42 KB:** simgeli düğümler +212 B ile payı 113 bayta indirdi; ölçülen 39.887 / 42.000. **Yapılmadı (karar bekliyor):** alan değerinin KAYNAĞINI (eski kayıt/otomatik doldurma) değer okumadan algılama ve isteğe bağlı maskeli değer kaydı gizlilik kararıdır (maskeli değer kaydı 11 Aralık 2026’da kullanıcı kararıyla eklendi: `describeFieldStep`); zaman çizgisinden kanıta atlama ve olaylar arası "+N sn" boşlukları sonraya bırakıldı. |
| Tasarım Dalga A: sadeleştirme (docs/08–09) | **Ölçüm önce:** CSS zaten temizdi (0 ölü sınıf, 0 sabit renk); gerçek sürtünme satır içi stil ve ızgara dışı aralıktı. **Yapılan:** (1) 66 satır içi stil (153'ün ≈%43'ü; çoğu tek satırlık desen) 8 yardımcı sınıfa taşındı (`qc-m-0`, `qc-mt-0`, `qc-text-1/2`, `qc-fw-600`, `qc-minw-0`, `qc-gap-14`, `qc-wrap-row`); kalan 91 için **çıta testi** (sayı artamaz). Yardımcı sınıf bileşen kuralını ezemeyebilir (satır içi stil ezerdi) → `utility-classes.spec.ts` ekranlarda hesaplanmış stili ölçer; yardımcı silinince düştüğü mutasyonla kanıtlandı. (2) Tek sayılı ham aralıklar (3/5/7/9/13 px, 12 yer) çift sayıya yuvarlandı ve 2 px ızgara testi eklendi. **Bilerek yapılmadı:** ham px → `var(--space-*)` dönüşümü (≈+600 B CSS, görsel kazanç yok); `.qc-live-label` birleştirme (≈100 B, iki ayrı medya sorgusu); OKLCH üretici (şimdilik görünür faydası yok, Dalga E'ye ertelendi). **Ölçüm (aynı komut, HEAD `0ba4682` karşılaştırması):** JS 537.113 → 536.452 (−661 B), CSS 39.991 → 40.225 (+234 B, yardımcılar; bütçe 42.000). Testler 717 birim, web e2e 51, eklenti e2e 6. |
| UX güvenilirliği T1: adım modeli | **Hata (doğrulandı):** `FlowStepper` tamamlanmayı `num < step` ile hesaplıyordu; Adım 1'den doğrudan Adım 3'e atlayınca *Kontrol Et* "tamamlandı" görünüyor, özet paneli "hazır" diyordu. Mevcut e2e testi bu hatayı doğru davranış diye kodluyordu. **Yapılan:** konum (`step`) ve tamamlanma ayrıldı. `review-scope.ts`: kontrolün yapıldığı kapsamın parmak izi (paket kimliği, 4 kategori seçimi, dosya kimlikleri, adım/ağ/konsol sayısı; 16 hex, içerik taşımaz) → `pending` / `done` / `stale`. Adım 2'den ileri çıkmak kontrolü tamamlar; kapsam değişirse "kapsam değişti, yeniden kontrol gerekli". Stepper (ekran okuyucu notu), Paket Özeti durum satırı ve Adım 3 başındaki satır içi uyarı (*Kontrol Et* bağlantısıyla) aynı durumu söyler. `FindingReview.reviewedKey?` (≤64) şemaya eklendi, kayıtla birlikte saklanıp geri yüklenir (eski kayıtlar = kontrol yapılmadı). **Test:** 6 kapsam + 6 AppShell kabul + 1 aside + 3 şema testi; mutasyonlar (`num < step`, `stale` yok, kalıcılık yok, geri yüklemede anahtar yok, iki sıfırlama yok) düşürdü; tek sıfırlamayı silmek düşürmedi (`startWithSample` ve `handleNewRecord` birbirini örtüyor, bilinçli çifte savunma). `ui-layout.spec.ts` stepper testi düzeltildi. **Yan düzeltme:** `AppShell.draft-edit` AI taslağı testi `waitFor` olmadan yarışıyordu (yük altında aralıklı kırmızı). **Ölçüm:** JS 536.452 → 537.810 (+1.358 B), CSS değişmedi (40.225/42.000). Testler 730 birim, 36 eval, web e2e 51, eklenti e2e 6. |
| UX güvenilirliği T2: Yeni Kayıt onayı + odak | **Hata (doğrulandı):** üst çubuktaki *Yeni Kayıt* tek tıkla paketi, saklanan bulguyu (`clearPendingBundle`) ve taslağı silerdi; geri alma yok. Adım değişiminde odak, kaybolan düğmede kalıyordu. **Yapılan:** `ConfirmNewRecordDialog` (`alertdialog`): odak açılışta **Vazgeç**'e gider, Esc/boş alan vazgeçer, Tab pencerede kalır, kapanışta odak *Yeni Kayıt*'a döner; **Sil ve yeni kayıt** onaylar. Jira ekranındaki iki *Yeni Kayıt* düğmesi de aynı onaya bağlandı (tek kural: Yeni Kayıt her zaman sorar). `goToStep` kullanıcı kaynaklı adım değişiminde odağı yeni adımın `h1` başlığına taşır (`tabIndex={-1}`); ilk yükleme ve kayıtlı bulgu geri yükleme odak çalmaz. **Test:** 7 AppShell kabul testi (önce kırmızı: 6 düştü, "odak çalınmaz" koruması baştan yeşildi) + 3 genişlikte (320/420/1280) ölçüm e2e'si; 7 mutasyonun hepsi düştü (doğrudan silme, ilk odak, Esc, Tab hapsi, odak iadesi, adım odağı, odak çalma). Mevcut 2 birim ve 2 eklenti e2e'si onay adımını izleyecek şekilde güncellendi. **Ölçüm:** JS 537.810 → 539.712 (+1.902 B), CSS 40.225 → 40.255 (+30 B, yalnızca `.qc-modal-confirm` genişliği; bütçe 42.000). Testler 737 birim, 36 eval, web e2e 54, eklenti e2e 6. |
| Tasarım Dalga B: kayıt anı (docs/09 §4.1–4.2) | **İz şeridi** (`LiveTrace`, `trace-ticks.ts`): canlı kayıt kartında zamanlayıcı ile sayaçlar arasında 24 px, `aria-hidden` çizgi; her sayaç artışı sağdan bir tık (adım: normal, hata: uzun + tehlike rengi, süzülen gürültü: kısa + soluk). Tür sayaç farkından çıkar (protokol değişikliği yok); güncelleme başına tür başına ≤3 tık, şerit ≤24 tık, sol uç maskeyle solar. Açılışta boş: panel açıldığında var olan sayaçlar geriye dönük tık üretmez (*yalnızca bu panelin gördükleri*), `startedAt` değişince temizlenir. **Sayaç tıkı** (`BumpValue`): değer değişince öğe yenilenir, 2 px yukarıdan oturur, ≤120 ms (ilk render ve aynı değerde oynamaz). **Düzen:** zamanlayıcı → şerit → sayaçlar → sekme/URL → görseller. Olay başına anons yok. Hareket kuralı değişmedi (≤160 ms tık, ≤120 ms sayaç; ≤400 ms "an" kuralı yalnızca Dalga C mührü için onay bekliyor). **Test:** 5 saf mantık + 10 bileşen testi (önce kırmızı); 9 mutasyon (tıklar mount'ta üretilir, `aria-hidden` yok, kelepçe yok, şerit sınırı yok, oturum sıfırlama yok, key yok, mount'ta tık, negatif fark, CSS'te 300 ms) düştü. Gerçek Chromium (eklenti e2e): şerit 24 px, kartın içinde, 360/420/1280 px'te sıra doğru; hesaplanmış animasyon süreleri; `reduced-motion` altında hareketsiz. **Ölçüm:** JS 539.712 → 540.790 (+1.078 B), CSS 40.255 → 41.231 (+976 B; bütçe 42.000, kalan 769 B). **Bütçe kararı (kullanıcı onayıyla):** Dalga C–E tahmini ≈ +1,4 KB sığmadığı için CSS bütçesi **42 → 44 KB**; gerekçe: ölü sınıf/yinelenen kural yok (Dalga A ölçümü), gzip etkisi ≈ +0,3 KB, yerelden yüklenir; pay yalnızca tasarım dalgaları içindir. Güncellenen yerler: `build-extension.mjs`, README, DESIGN.md, iki skill, docs/09. Testler 752 birim, 36 eval, web e2e 54, eklenti e2e 6. Gerçek tık yoğunluğu ve renk hissi gözle henüz değerlendirilmedi (yalnızca ölçüm). |
| UX güvenilirliği T4 + Dalga C (kısmi): Paylaşılacaklar özeti + mühür | **Kural değişikliği (kullanıcı onayıyla, docs/09 §9.1):** SKILL §7 "≤ 200 ms" → *anlık ≤ 200 ms; olay başına bir kez oynayan "an" ≤ 400 ms* (`--dur-moment`, `--ease-spring`; yalnızca transform/opacity; izinli seçici listesi `design-tokens.test.ts`'te). **Paylaşılacaklar** (`ShareSummary`, Adım 3, rapor kartının altında): ekran görüntüsü (kaç alan gizlendi / *alan gizlenmedi*), hatalar, adımlar, ek dosyalar, **maskelenmiş sayfa adresi** (taslağa her zaman girdiği için görünür; seçilebilir değil), gizlilik kontrolü durumu; sayılar gönderilecek maskelenmiş paketten, seçilmeyen kategori "Pakete dahil değil"; seçilebilir satırlarda **Değiştir** → Adım 1. **Mühür** (`.qc-seal`): kontrol edilmiş kapsamla rapor ilk kez hazır olunca başlık yanında; aynı kapsam için bir kez (`sealedKey`), yeniden render/sekme/kopyalama/adımlar arası gidiş-geliş tekrarlamaz; kontrol atlandıysa veya kapsam değiştiyse yok; geri yüklenen kayıtta hareketsiz. Yay eğrisi `@supports` altında (desteklemeyen tarayıcı `--dur-ease`'e düşer). **Bilerek yapılmadı:** görsel başına "İncelendi" durumu (izlenen bir veri yok, uydurulmadı); sayfa adresi gizleme anahtarı (ürün kararı); kart ağırlıkları ve stepper çizgisi (Dalga C'nin kalanı). **Test:** 13 AppShell testi (önce kırmızı: 11 düştü) + 1 tasarım kapısı; 10 mutasyonun hepsi düştü (mühür kontrolsüz, hep animasyonlu, anahtar yok, geri yüklemede animasyon, yanlış gizleme iddiası, seçimi yok sayma, yanlış dönüş adımı, adres gizleme, 500 ms, izin dışı seçici). Gerçek Chromium (web e2e): 320/420/1280 px'te sığma ve ≥ 32 px hedef; mühür süresi 200 < t ≤ 400 ms, `linear(` eğrisi, ikinci gelişte `animation: none`, reduced-motion altında < 1 ms. **Ölçüm:** JS 540.790 → 542.899 (+2.109 B), CSS 41.231 → 42.145 (+914 B; bütçe 44.000, kalan 1.855 B). Testler 766 birim, 36 eval, web e2e 58, eklenti e2e 6. README, DESIGN.md ve ekran görüntüleri (`docs/assets`) yeni tasarımla güncellendi. |
| Tasarım Dalga C (kalan): kart ağırlıkları + stepper çizgisi | **Kart ağırlıkları:** `.qc-card.is-focus` (vurgu kenarlığı + `--hero-wash`) her adımın tek ana görevinde (Adım 1 kanıt seçimi, Adım 2 maskeleme listesi, Adım 3 rapor; kural: ekranda en fazla 1), `.qc-card.is-sealed` kontrol tamamlandığında Paylaşılacaklar özetinde (sönük zemin, gölgesiz, `.qc-sealed-mark`); diğer kartlar sakin. **Bilerek uygulanmadı:** mühürlü kartta "etkileşim azaltılmış" (Değiştir bağlantıları işlevsel kalmalı). **Stepper çizgisi:** atlanan ya da kapsamı değişen *Kontrol Et* adımı `.is-attention`: kesikli `--status-warn` çizgi, uyarı halkası ve rakam yerine `!` (T1'de yalnızca ekran okuyucu notu vardı; görünür ipucu yoktu). **Test:** 9 birim/bileşen (önce kırmızı: 6 düştü) + 4 gerçek Chromium ölçümü (açık/koyu: odak ≠ sakin kenarlık, gradyan, mühürlü zemin = `--bg-subtle`, kesikli çizgi, 320 px taşma yok); 7 mutasyonun hepsi düştü. **Yan düzeltme:** `jira-export.spec.ts` axe'i animasyon bitmeden çalıştırıyordu (ara opaklıkta `0/1 hazır` kontrast ihlali sanıldı); `settleAnimations` kuralı uygulandı. **Ölçüm:** JS 542.899 → 543.123 (+224 B), CSS 42.145 → 42.616 (+471 B; bütçe 44.000, kalan 1.384 B). Testler 775 birim, 36 eval, web e2e 62, eklenti e2e 6. Gözle kontrol: 420 px açık/koyu ekran görüntüleri incelendi. |
| Tasarım Dalga D: alan durumları (docs/09 §4.5) | **`FieldMeta`** + `field-state.ts` (`fieldSource`, `limitState`, `maskedCountOf`, `formatCount`): Başlık (500), Beklenen ve Gerçekleşen (2.000) alanlarının altında **kaynak rozeti** (otomatik / AI önerisi / düzenlendi), düzenlendiyse **geri alma** eylemi (*Otomatik metne dön* / *Öneriye dön*; spesifikasyonun ötesinde eklendi), **maskelendi rozeti** (yalnızca düzenlenmiş metinde, `redactText` ile yerelde sayılır; değer gösterilmez), **sınır sayacı** (≥ %90 uyarı, %100 tehlike; tabular, metin + simge) ve girdilerde **120 ms** kenarlık geçişi. Alanlar `aria-describedby` ile bağlı; canlı bölge yok. **Bilerek uygulanmadı:** ayrı *geçersiz / devre dışı* durumları (alanlarda böyle bir durum yok) ve *dolu* hiyerarşisi. **Test:** 13 bileşen + saf mantık testi (önce kırmızı) + gerçek Chromium (açık/koyu, 320/420 px: sığma, 0,12 s geçiş, rozet animasyonu ≤120 ms, tam sınırda axe). 11 mutasyonun 10'u düştü; M6 (FieldMeta'daki maskeli rozet koruması) **denk mutant**: AppShell düzenlenmemiş kaynak için zaten 0 geçiriyor (çift savunma). **Ölçüm:** JS 543.123 → 545.035 (+1.912 B), CSS 42.616 → 43.002 (+386 B; bütçe 44.000, **kalan 998 B**: Dalga E dar). **Yan düzeltme:** eklenti e2e `Bulgu Başlığı` yer göstericisi `exact: true` (sıfırlama düğmesi etiketi çakışması). Testler 788 birim, 36 eval, web e2e 66, eklenti e2e 6. Gözle kontrol: 420 px koyu ekran görüntüsü incelendi. |
| Tasarım Dalga E: yüksek kontrast (docs/09 §5) | `tokens.css` sonuna `@media (prefers-contrast: more)` bloğu: `--text-secondary/--text-muted/--border-*` → `--text-primary`; `--accent` → `--accent-strong`, `--accent-hover` → `--text-primary`; `--accent-border`, `--status-danger-border`, `--status-warn-border` opak ana renge bağlı; tema başına yeni hex yalnızca anlam renklerinde (açık `--status-danger #8f1a20`, `--status-warn #78350f`; koyu `--status-danger #fecaca`). Normal tema aynen. **Ölçüm bulgusu (v0.3.9 tokenları):** normal temada `--border-strong`/yüzey 1,62:1 (açık) ve 1,86:1 (koyu); `--text-muted` açık temada `--bg-hover` üzerinde 4,46:1 (AA'nın 4,5 altında; denetlenen ekranlarda bu çift kullanılmıyor, axe temiz). **Test:** 20 birim testi (önce kırmızı: 11 düştü; token çözümleyici + WCAG göreli parlaklık: metin ≥ 7:1 her yüzeyde, vurgu/anlam ≥ 7:1, kenarlık ≥ 3:1 ve opak, kaynak sırası, özgüllük kalkanı) + 4 gerçek Chromium testi (`emulateMedia({ contrast: 'more' })`, açık/koyu × 320/420 px, Adım 1–3 axe `color-contrast-enhanced` = 0; normal modda aynı kuralın ihlal bulması ölçümün boş olmadığını gösterir; opak kenarlıklar, taşma yok, odak halkası). 11 mutasyonun hepsi düştü (metin/kenarlık/vurgu/anlam geçersiz kılmaları, yanlış medya sorgusu, koyu seçici eksik; **kaynak sırası** mutantı gerçek Chromium'da ve birim testinde yakalandı). Gerçek bulgu: ilk uygulamada odak kartın yarı saydam `--accent-border`'ı yüksek kontrastta kalıyordu; testler sıkılaştırılıp token eklendi. **Bilerek yapılmadı:** OKLCH üretici (`gen-tokens`) ve senkron testi; yüksek kontrast elle yazılmış, ölçümle korunan bir geçersiz kılma bloğu. `forced-colors` (Windows Yüksek Kontrast) ayrıca incelenmedi. **Ölçüm:** JS 545.035 (değişmedi), CSS 43.002 → 43.517 (+515 B; bütçe 44.000, **kalan 483 B**). Testler 808 birim, 36 eval, web e2e 70, eklenti e2e 6. |
| Sürüm v0.3.10 hazırlığı | `apps/extension/package.json` + `public/manifest.json` 0.3.9 → **0.3.10**; README (indirme adımı, `(main)` işaretleri kaldırıldı, "v0.3.10 ile gelenler" notu), `docs/pilot-rehberi.md`, `docs/kullanim-kilavuzu.md` sürüm bağlantıları güncellendi. İçerik: `0ba4682` sonrası tüm tasarım/UX işleri (T1 adım modeli, T2 Yeni Kayıt onayı, Dalga A–E, Paylaşılacaklar özeti, mühür, alan durumları, yüksek kontrast). Etiket ve Release `release.yml` ile (etiket atıldığında) yayınlanır; etiket **ayrıca onaylanır**. |
| Sürüm v0.3.11 hazırlığı | `apps/extension/package.json` + `public/manifest.json` 0.3.10 → **0.3.11**; README (indirme adımı, "v0.3.11 ile gelenler" notu), pilot rehberi ve kullanım kılavuzu sürüm bağlantıları. İçerik: `e42c4ad` sonrası — seçili servisleri izleme (anahtar + öneriler), cURL olarak kopyala, izleme kimliği yakalama ve **izleme dışı hata sayacı** (`untrackedCount`: canlı panelde "N servis izleniyor · M hata izleme dışında kaldı", Adım 1'de not; `classifyNetworkError` ile "normal kayıt"tan ayrıldı). Etiket ve Release `release.yml` ile (etiket atıldığında) yayınlanır; etiket **ayrıca onaylanır**. |
| Sürüm v0.3.12 hazırlığı | **v0.3.11 hiç etiketlenmedi** (son yayın v0.3.10); bu sürüm v0.3.10 sonrasının tamamını taşır. `apps/extension/package.json` + `public/manifest.json` 0.3.11 → **0.3.12**; kullanım kılavuzu indirme adı. README sürüm yazmaz. İçerik: Adım 3 yön A (kanıt, biçim/ton katlanır; Paylaşılacaklar kısa liste; 2654 → 1482 px, 21 → 5 düğme), birincil ağ hatası seçimi, servis izleme ve cURL kopyalama, eklenti mesajlarının tam Zod doğrulaması, evidenceRefs kesişimi, sınırlayıcı kaçışı, Chrome 114 hedefi (`minimum_chrome_version`), kısa README + geliştirici rehberi. **Yeni:** elle yazılmış sürüm notu `docs/surum-notlari/v<sürüm>.md`; `release.yml` dosya varsa onu `--notes-file` ile otomatik değişiklik listesinin önüne ekler. Etiket **ayrıca onaylanır**. |

**Kalan AI denetim bulguları (sıradaki):** diğer sağlayıcılarda (OpenAI, Anthropic, Azure, Ollama/LM Studio, Vertex) canlı doğrulama. **Sağlayıcı-yerel yapılandırılmış çıktı bilerek yapılmadı:** bugün OpenAI/Azure `json_object`, Gemini/Vertex `responseMimeType: application/json` kullanıyor (Anthropic yalnızca istem sözleşmesi); Gemini'de 13/13 alan uyumu ölçüldü ve gevşek çıktıyı `output-normalize` + Mock yedeği zaten karşılıyor. Yerel şema (`json_schema` strict, `responseSchema`, tool use) sağlayıcıya göre farklı alt küme ister, hatalı şema yeni bir hata sınıfı (400) getirir ve anahtarsız doğrulanamaz. Başlama koşulu: (1) o sağlayıcıda gerçek anahtarla ölçülmüş bir uyumsuzluk oranı, (2) şemanın `@qa-copilot/prompts` sözleşmesinden üretilmesi (çift kaynak yok), (3) canlı doğrulama. Windows PowerShell'in "Copy as cURL" biçimi cURL değil `Invoke-WebRequest` üretir; desteklenmiyor.

**`AppShell.tsx`:** bölünme tamamlandı (2489 → 944 satır). Kalan ≈940 satırın çoğu türetilmiş değerler (`useMemo`), `resetDraftOverrides` ve JSX koşullarıdır; Adım 3'te alan düzenleme (başlık/kategori) ve alt kartlar `AppShell` içinde kalır. Daha fazla bölmenin kazancı düşük ve her adım yeni bir mutasyon kontrolü açığı riski taşır.

---

## Pilot test bulguları (v0.3.15 — P1–P8 uygulandı, kurumsal pilot doğrulaması bekliyor)

| # | Bulgu | Kök neden (kod incelemesi) | Etki / risk | Karar / Tasarım seçenekleri | Durum |
|---|---|---|---|---|---|
| P1 | Canlı kayıtta **Bulguyu incele** denmeden **Durdur** (`Kaydı durdur`) tıklanınca ekran doğrudan başa (**Yeni bulgu kaydı oluştur** / **Kaydı başlat**) dönüyor ve süreç boşa gidiyor | `OnboardingView.tsx` (`recording = isExtension && liveSession.recording`) ikili çalışır; `bundle === null` iken `handleStopLiveSession` (`useLiveSession.ts`) ve `stopSession` (`background.ts`) yalnızca `recording: false` yapar, paket üretmez veya durdurulmuş oturum özeti göstermez. Arka plandaki `steps`/`networkErrors`/`consoleErrors` ve `sessionShotsStore` görsellerine UI'dan erişilemez; kullanıcı yeniden **Kaydı başlat** dediğinde `startSession` oturumu sıfırlar (`bundleStore.loadLatest()` doluysa `preserveUnsavedSession` yedeklemeden atlar). | Testçinin o ana kadar topladığı adımlar, ağ/konsol hataları ve ekran görüntüleri arayüzden kaybolmuş görünür; yeniden kayıt başlatıldığında kalıcı olarak silinebilir. | **Optimum akış (Seçenek A — uygulandı):** `bundle === null` iken oturumda kanıt (`adım + hata + görsel > 0`) varsa **Durdur** kaydı kapatıp `captureBugNow` ile doğrudan Adım 1'e geçer (`collected.length === 0` ise son sekme görüntüsü denenir); hiç kanıt yoksa başa döner. `bundle !== null` iken `AppHeader` durdur düğmesi yalnızca `recording: false` yapar (açık paketi ezmez). | ✅ TAMAMLANDI (`useLiveSession.ts`, `LiveSessionPanel.tsx`, `background.ts`, `extension.spec.ts`) |
| P2 | `https://` test ortamında ekran görüntüsü alırken `"Ekran görüntüsü alınamadı; izni kontrol et."` uyarısı çıkıyor; testçiler hangi iznin nerede olduğunu bulamıyor | 1) **User-gesture kaybı:** `ensureHostPermission()` (`extension-bridge.ts`) iki ardışık `await` sonrası `chrome.permissions.request` çağırıyordu; Chrome MV3'te user gesture düşebiliyordu.<br>2) **Sessiz `activeTab` tuzağı & `127.0.0.1` eksiği.**<br>3) `captureVisibleTabFile` tüm hataları `'capture-failed'` yapıp kullanıcıya Chrome *Site erişimi* adresini söylemiyordu. | Kullanıcıya başlangıçta hiçbir site izni uyarısı çıkmadan kayıt açılır; ardından ekran görüntüsü alınamaz ve kullanıcı işletim sistemi/site ayarlarında var olmayan bir izin arar. | **1.** `ensureHostPermission()` tek `Promise.all` adımıyla izin kontrolü + `http://127.0.0.1/*` desteği, red/hata yönetimi.<br>**2.** `captureVisibleTabFile` içinde `classifyScreenshotError` (`permission-required` / `restricted-page` / `capture-failed`) + gerçek origin `hasHostPermission(tab.url)`.<br>**3.** İzin eksikliğinde `LiveSessionPanel` ve Adım 1 içinde tek tık **Site izni ver** (`requestSitePermission` — `await` öncesi doğrudan `chrome.permissions.request`) + `RETRY_CAPTURE_INJECTION`. | ✅ TAMAMLANDI (`capture-guard.ts`, `extension-bridge.ts`, `background.ts`, `LiveSessionPanel.tsx`; gerçek `https://` penceresinde pilot testi bekliyor) |
| P3 | **Bulguyu incele** denince üst çubukta `Kayıt açık · mm:ss · ■` görünmeye devam ediyor, ancak yeni ağ/konsol olayları pakete gelmiyor | `captureBugNow` (`background.ts`) oturumdaki dizilerin anlık kopyasından `EvidenceBundle` üretip **`recording: true` bırakıyordu**. Bu nedenle `AppHeader.tsx` üst çubukta `LiveBadge` + durdur düğmesini göstermeye devam ediyordu. | Testçi hâlâ kayıt alındığını sanıp sayfada hata tetikliyor, ancak incelediği pakette yeni ağ/konsol hatası görmeyince özelliğin bozulduğunu düşünüyor; arka plandaki oturum da açık kalıyor. | **Bulguyu incele** (`captureBugNow`) paketi oluştururken kaydı durdurur (`recording: false`); Adım 1'deki `+ Görüntü çek` ve `Alt+Shift+B` kayıt kapalıyken de çalışmayı sürdürür. | ✅ TAMAMLANDI (`background.ts`, `extension.spec.ts`) |
| P4 | Adım 1 (*Pakete dahil edilecek kanıtları seç*) ekranında `Ctrl+V` / `⌘V` ile ekran görüntüsü eklenebildiği anlaşılmıyor ve checkbox odaklıyken çalışmıyor | `useEvidenceIngest.ts` global `paste` dinleyicisi `target.tagName === 'INPUT'` kontrolü yüzünden `type="checkbox"` üzerindeyken yapıştırmayı yok sayıyordu; `CaptureStep.tsx` alt başlığında ipucu yoktu; yalnızca `clipboardData.files` okunuyordu. | Testçiler Adım 1'de `Ctrl+V` ile görsel eklenemediğini sanıyor; checkbox'a tıkladıktan sonra basınca gerçekten de çalışmıyor. | **1.** `CaptureStep` alt başlığına kısa `Ctrl+V` / `⌘V` ipucu eklendi.<br>**2.** Metin dışı `<input>` (`checkbox`/`radio`/`button` vb.) odaklarında yapıştırmaya izin verildi ve `extractClipboardFiles` ile `clipboardData.items` yedeği eklendi. | ✅ TAMAMLANDI (`useEvidenceIngest.ts`, `CaptureStep.tsx`, `AppShell.ingest.test.tsx`) |
| P5 | Adım 3'te **"Kanıt ve zaman çizgisi"** açıldığında *Kanıt* ve *Neler yaşandı* bölümleri başlık kartından kopuk, bağımsız birer bölüm gibi duruyor | `AppShell.tsx` içinde *"Kanıt ve zaman çizgisi"* satırı tek başına `.qc-card` olarak kapanıyor, açılan `EvidenceCard`, `TimelineView` ve `SessionSummaryCard` 3 ayrı `.qc-card` olarak dışarı ekleniyordu. | Kullanıcı *Kanıt*, *Neler yaşandı* ve *Oturum özeti* bölümlerini *"Kanıt ve zaman çizgisi"* başlığının alt parçası olarak değil, alakasız/bağımsız özellikler gibi algılıyor (ortak kapsayıcı bölge ve ebeveyn-çocuk başlık hiyerarşisi yok). | **Tek kapsayıcı kart:** `EvidenceCard`, `TimelineView` ve `SessionSummaryCard` için `embedded?: boolean` desteğiyle ortak `.qc-card` içinde `.qc-evidence-sub` ayraçları ve `<h3>` alt başlıkları. | ✅ TAMAMLANDI (`AppShell.tsx`, `EvidenceCard.tsx`, `TimelineView.tsx`, `SessionSummaryCard.tsx`, `ui.css`) |
| P6 | Adım 3'te **"Ön değerlendirme"** (`triageReasoning`) ve **"Doğrulanması önerilen noktalar"** (`missingInformation`) alanları salt okunur; bug açıldıktan sonra düzenlenmek zorunda kalınıyor | `DraftReportBody.tsx` yalnızca Başlık, Bulgu türü, Beklenen ve Gerçekleşen için düzenleme sunuyordu; `FindingReviewSchema` özel kalıcı alanlar taşımıyordu. | Testçi otomatik veya AI üretimi ön değerlendirmeyi/kontrol maddelerini gönderim öncesi düzeltemiyor, gereksiz maddeleri silemiyor veya yeni madde ekleyemiyor; Jira/rapor açıldıktan sonra elle düzeltme gerekiyor. | **1.** `triageReasoning` (`maxLength={4000}`) ve `missingInformation` (satır başına madde, boşken de eklenebilir) `DraftReportBody` içinde `redactText` + `FieldMeta` + AI koruma kurallarıyla düzenlenebilir yapıldı; iç içe `.qc-subbox` kaldırılarak 44 px kompakt alan kullanıldı.<br>**2.** `FindingReviewSchema` taslak kalıcılığıyla genişletildi. | ✅ TAMAMLANDI (`schemas.ts`, `DraftReportBody.tsx`, `AppShell.tsx`, `AppShell.draft-edit.test.tsx`) |
| P7 | Jira aktarımında `"DPI - Inventory Demo"` veya anahtarı (`DEMO2371`) yazılınca proje bulunamıyor / listelenmiyor (PAT yetkili olduğu hâlde) | 1) `MAX_PROJECTS = 1000` tavanı ve DC'de sıralama öncesi `.slice(0, 1000)` kesmesi `T…` projelerini listeden düşürüyordu.<br>2) `JiraExportView` listede olmayan elle yazılmış anahtarı kilitliyordu.<br>3) Proje adıyla aramalı erişilebilir liste ve doğrudan anahtar doğrulama eylemi yoktu. | >1.000 projeli kurumsal Jira kurulumlarında testçi kendi yetkili projesini ne adla ne de anahtarla seçebiliyor. | **1.** `JiraRestClient.listProjects(query?)` `MAX_PROJECTS = 10_000`, DC'de önce sıralama + filtre, Cloud'da sayfalama/`?query=`.<br>**2.** `JiraExportView`'da ad + Türkçe normalize anahtar eşleyen erişilebilir öneri listesi, tam adla otomatik anahtar eşleme ve doğrudan `"Jira’da anahtarı kontrol et"` doğrulaması. | ✅ TAMAMLANDI (`jira-client.ts`, `JiraExportView.tsx`, birim testler; kurumsal Jira `DEMO2371` pilot testi bekliyor) |
| P8 | Eklenti Chrome'da açıkken Jira'nın kendi web arayüzünden normal bug açmaya çalışınca yetki/XSRF hatası alınıyor; eklenti kapansa bile sürüyor, yalnızca Jira sayfası yenilenince düzeliyor | Eklenti `JiraRestClient` `fetch` çağrılarında `credentials: 'omit'` olmadığından PAT yanında aktif tarayıcı Jira web çerezleri (`JSESSIONID`, `atlassian.xsrf.token`) gönderiliyor, olası `Set-Cookie`/XSRF değişimi açık Jira sekmesini bozabiliyordu; `X-Atlassian-Token: no-check` yalnızca eklere konmuştu. | Eklenti açıkken Jira web arayüzünde normal issue açma akışı bozuluyor (kullanıcı eklentiyi kapatsa bile sayfayı yenileyene kadar çalışmıyor). | `JiraRestClient` tüm `fetch` çağrılarına varsayılan **`credentials: 'omit'`** ve `jsonHeaders()` içine **`X-Atlassian-Token: no-check`** eklendi. | ✅ TAMAMLANDI (`jira-client.ts`, `jira-projects-and-errors.test.ts`; canlı kurumsal Jira sekmesiyle XSRF/oturum izolasyonu teyidi bekliyor) |

**Bağımsız inceleme düzeltmeleri (6 Aralık 2026, P1–P8 sonrası; kurumsal pilot doğrulaması hâlâ bekliyor):**
- **P2 kök nedeni düzeltildi:** `captureVisibleTab` yalnızca `<all_urls>` ya da `activeTab` (simge/kısayol) ile çalışır; tek site izni (ve `https://*/*`) yetmez. "Site izni ver" artık isteğe bağlı `<all_urls>` ister (manifest `optional_host_permissions`; yalnızca kullanıcı tıklayınca). `classifyScreenshotError` `<all_urls>` varken "izin ver" önermez (izin → aynı hata döngüsü kapandı), izin dışı hatayı izin eksikliği saymaz; izin denetimi düz `http://` kurum adresinde de URL'nin kendi desenini sorar (`permissionCheckPattern`). `ensureHostPermission` tek `await` + tek izin penceresi; reddedilirse ikinci kez sorulmaz. Reddedilince kısayol (`⌥⇧B`) önerilir.
- **P1 yarışı:** `captureBugNow` arka planda tek sırada çalışır ve paketlenen adım/hata tamponu (saklama başarılıysa) temizlenir; `Kaydı durdur` çift tıklamada bir kez çalışır ve yakalama sürerken devre dışıdır; durdurma habersiz yeni ekran görüntüsü almaz (`CAPTURE_BUG_NOW.skipNewScreenshot`); Ayarlar açıkken üst çubuktan durdurmak kullanıcıyı Ayarlar'dan atmaz. Üç kez kopyalanmış `RETRY_CAPTURE_INJECTION` dalı teke indi.
- **P6 maskeleme:** *Doğrulanması önerilen noktalar* önce bütün olarak `redactText`'ten geçip sonra satırlara bölünür (satır satır maskelemede çok satırlı özel anahtar bloğu ham kalıyordu). Ön değerlendirme içerik kadar büyür (en fazla 4 satır) ve boş bırakılınca kutu da rapordaki otomatik metne döner. Adım 3 ölçümü ~1585 px (çıta 1600): boş listeyi katlamak 1500'e indirirdi ama ek "+ ekle" düğmesi ≤ 5 düğme bütçesini aşıyor, bu yüzden alan görünür kaldı. Şema sınırı `FINDING_REVIEW_MISSING_INFO_MAX` (30 × 500 + 29).
- **P7 arama:** `foldProjectSearchText` Türkçe/İngilizce i-varyantlarını katlar (`toLocaleLowerCase('tr')` "DPI"yı "tcı" yapıp "dpi"/"inventory" aramasını kaçırıyordu). Öneri listesi erişilebilir combobox oldu (ok tuşları, Enter, Esc, odak korunur, 44 px seçenek).

### Geri bildirim (6 Aralık 2026): Jira açıklaması ve proje kutusu

- **Jira açıklaması:** Wiki, Cloud Markdown ve ADF ortak bir modelden üretilir. Alan/Değer tablosu kaldırıldı; sıra başlık → bulgu türü/önem → ön koşullar → adımlar → beklenen → gerçekleşen → doğrulanacak noktalar → teknik kanıt → (ayraç) → **Ortam** (ortam adresi = kök adres, sayfa, tarayıcı ve cihaz) → **Ön değerlendirme** (olası kaynak, neden, "kesin neden değildir" notu, gizlilik satırı). S1–S4, PII, triyaj, Frontend/Backend gibi terimler Jira çıktısında yok. Kimlik bilgili adresten kök adres üretilmez. Testler: `packages/jira-kit/src/__tests__/jira-description-layout.test.ts`; eval grader yeni başlıkları ve sırayı arar.
- **Proje kutusunda çift ok:** v0.3.15'te `datalist` bağlı kutu, bizim CSS okumuzun yanına liste açılıp kapandıktan sonra Chrome'un kendi okunu da ekliyordu. Combobox'ta `list` yok; tek ok `.qc-input[role='combobox']` arka planıdır. e2e: `apps/web/e2e/jira-export.spec.ts` (liste aç/kapat sonrası `list`/`datalist` yok, tek ok katmanı).
- **Jira bağlantısında "Kurumsal gateway adresi (isteğe bağlı)":** terim yabancıydı, `http://localhost:8787` yer tutucusu önerilen değer gibi duruyordu ve eklentide gereksizdi (eklenti Jira'ya doğrudan bağlanır). Başlıktan "(isteğe bağlı)" kalktı; alan "Ara sunucu adresi" adıyla kapalı bir **Gelişmiş bağlantı ayarı** altında, yer tutucusuz ve "Yalnızca ekibin verdiyse doldur" yönlendirmesiyle. Eklentide yalnızca bir değer (ekip ayarı ya da önceki giriş) varsa görünür. Web'deki CORS hata metni de buna göre sadeleşti. Testler: `SettingsView.test.tsx`.
- **AI sunucu adresindeki örnek adres:** sağlayıcı seçilince `https://<kaynak>.openai.azure.com` gibi şablon adres alana gerçek değer olarak yazılıyor, yer tutucu da aynıydı. Artık adres boş kalır (boş = sağlayıcının varsayılanı), yer tutucu yok, etiket "Sunucu adresi". Altındaki satır yönlendirir: Azure'da "Zorunlu. Azure portalındaki kaynağının uç nokta adresini yapıştır." (zorunlu işareti), sabit adresli sağlayıcılarda "Boş bırakırsan varsayılan kullanılır: …". Eski sürümden saklanan şablon adres `sanitizePreferences` ile boşaltılır. Azure açıklamalarından ve adres hatasından "endpoint/deployment" terimleri kalktı. Testler: `SettingsView.test.tsx`, `preferences.test.ts`.

### Pilot sonrası tarama (6 Aralık 2026): pilot bulgularına benzer, hâlâ açık olanlar

P1–P8 ve 4 geri bildirim 7 kök nedende toplandı (durum/akış kaybı, belirsiz hata, keşfedilmeyen özellik, hiyerarşi, düzenlenemeyen otomatik içerik, kurumsal ölçek, yan etki; ayrıca jargon/örnek değer). Kodda benzerleri tarandı; yüksek öncelikli üçü düzeltildi:

- **Liste alanlarına ikinci değer girilemiyordu** (sürüm, bileşen, etiket, seçeneksiz çok seçim): değer her tuşta listeye çevrilip geri yazıldığı için virgül anında siliniyordu ("1.0, 2.0" → "1.02.0"). `CommaListInput` ham metni yerelde tutar. Test: `DynamicFieldInput.test.tsx`.
- **Önem ve olası kaynak görünmeden Jira'ya gidiyordu** (ekip kuralıyla Jira önceliğini de doldurabiliyor). Adım 3'te Önem, Bulgu türünün yanında; Olası kaynak, Ön değerlendirme içinde seçilebilir. Seçim `FindingReview.severity/suspectedLayer` ile saklanır. Adım 3 ~1631 px (çıta 1600 → 1640, gerekçe `ui-layout.spec.ts`). Testler: `AppShell.draft-edit.test.tsx`, `jira-description-layout.test.ts` (değer kümesi eşitliği).
- **Azure'da model `gpt-4o` olarak tahmin ediliyordu:** Azure'da bu, kurumun verdiği dağıtım adıdır. Azure profillerinde varsayılan model yok (`modelIsDeploymentName`), alan "Dağıtım adı" (zorunlu, yönlendirmeli); boşsa tahmine düşülmez, açık hata verir. Diğer sağlayıcılarda alan "Model" ve boşken kullanılacak ad yazılır. Testler: `factory.test.ts`, `SettingsView.test.tsx`.

Açık kalanlar (orta/düşük): Jira'da kişi/sprint/epic alanları testçinin bilemeyeceği kimlik istiyor, sürüm/bileşen seçenekleri listelenmiyor, çok seçenekli alanda arama yok; ~~Jira hataları yalnız HTTP kodu veriyor~~ (giderildi 8 Aralık 2026: `jira-errors.ts` 401/403/CAPTCHA/404/429/5xx/yönlendirmeyi "ne oldu + ne yapmalı" diye anlatır, Cloud ve DC anahtarı ayrı; "Cloud v3" ekleri kalktı; Gateway açıklamayı ezmez; testler `jira-errors.test.ts`, `gateway-projects.test.ts`, `JiraExportView.test.tsx`, 3 mutasyon düştü); desteklenmeyen alan mesajı ham eklenti adını gösteriyor; Adım 3'te adımlar ve ortam düzenlenemiyor; ~~sağlayıcı adlarında kalan terimler, `PAY-1420`/`Bug` örnek değerleri~~ (giderildi 8 Aralık 2026: sağlayıcı adları/ipuçları cümle düzeninde ve terimsiz, `ui-copy.test.ts` artık `PROVIDER_PRESETS`'i de tarar; AI yanıtı sonrası akış sağlayıcı adını yazmaz ("Taslak AI ile güncellendi."); kayıt türü yer tutucusu boşken gönderilecek türü söyler; `PAY-1420` arayüzde yoktu, yalnız testlerde); ara sunucu isteklerinde `credentials: 'omit'` yok; tarih-saat alanı biçim ipucusuz.

- **Kopyalanan rapor da sade dilde (aynı gün):** Markdown ve düz metin "Önem Derecesi: Yüksek (S2)", "Ön Triyaj: Backend API" ve "Yerel PII maskeleme uygulandı" yerine Adım 3 ve Jira ile aynı sözcükleri kullanır: "Önem: Yüksek", "Olası kaynak: Sunucu veya API — …", "Gizlilik: N kişisel bilgi paylaşılmadan önce gizlendi." (`privacySentence` tek kaynak). Test: `jira-description-layout.test.ts`.

### Geri bildirim (6 Aralık 2026): Foundry'de ilk istek başarısız

- **Kök neden:** Azure Claude (Foundry) seçilince model alanına `claude-sonnet-4-5` geliyordu; o dağıtım çoğu kaynakta yok. Ayrıca Anthropic adaptörü `temperature: 0.1` gönderiyordu: Sonnet 5/5.5 varsayılan dışı örnekleme değerini, Opus 4.7+ her değeri 400 ile reddeder.
- **Düzeltme:** Foundry ve Anthropic varsayılanı `claude-sonnet-5-5` (Foundry'de dağıtım adı varsayılan olarak model adıdır). Foundry'de "Dağıtım adı" önceden dolar, isteğe bağlıdır ("Boş bırakırsan kullanılır: claude-sonnet-5-5. Dağıtım adın farklıysa onu yaz."); Azure OpenAI zorunlu kalır. Eski sürümün saklayıp önceden doldurduğu `claude-sonnet-4-5` (yalnızca Foundry, yalnızca bu tam değer) `sanitizePreferences` ile 5.5'e taşınır.
- **İstek gövdesi:** Anthropic/Foundry isteklerinde `temperature` yok. Uyarlanabilir düşünmeli modellerde (`isAdaptiveThinkingClaude`: Sonnet/Opus 4.6+, Haiku 5+, Fable/Mythos) `output_config.effort: 'low'` ve düşünmeye yer açan tavan (taslak 6144, özet 4096; Foundry'nin dakikada ~8.000 çıktı token'lık varsayılan kotasına sığar). Tanınmayan özel dağıtım adında `effort` gönderilmez (Sonnet 4.5 / Haiku 4.5 reddeder).
- **Testler:** `factory.test.ts`, `output-token-limits.test.ts` (pozitif/negatif model kimlikleri, gövdede temperature yok), `SettingsView.test.tsx`, `preferences.test.ts`.
- **Diğer Claude yolları (aynı gün):** Bedrock varsayılanı `global.anthropic.claude-sonnet-5-5` (Sonnet 5.5 Bedrock'ta yalnızca çıkarım profiliyle çağrılır), OpenRouter varsayılanı `anthropic/claude-sonnet-5.5`. Model kimliği yorumlama `claude-models.ts`'de tek yerde: `isAdaptiveThinkingClaude` ve `rejectsSamplingParams` (Opus 4.7+, Sonnet/Haiku 5+, Fable/Mythos). OpenAI uyumlu adaptör ve Bedrock bu modellerde `temperature` göndermez; GPT, Nova ve eski Claude'lar 0.1 ile sürer. Bedrock yeni Claude'larda düşünme payı olan tavanı kullanır (`effort` Converse'te doğrulanmadığı için gönderilmez). Eski sürümün önceden doldurduğu `anthropic/claude-3.7-sonnet` da (yalnızca bu tam değer) taşınır. Testler: `output-token-limits.test.ts`, `preferences.test.ts`.
- **Açık:** Gerçek Foundry, Bedrock ve OpenRouter hesaplarında canlı doğrulama yapılmadı.
- **GPT-5 / o-serisi (8 Aralık 2026):** OpenAI-uyumlu ve Azure OpenAI adaptörleri her taslak/özet isteğinde `temperature: 0.1` gönderiyordu; bu modeller yalnızca varsayılanı kabul ettiği için bağlantı testi (sıcaklıksız ping) geçip ilk taslak 400 ile düşüyordu. `sampling.ts`: `isOpenAiReasoningModel` (GPT-5+ ve o1/o3/o4…, sağlayıcı önekli ya da adında model geçen Azure dağıtımı; `gpt-4o`, `gpt-35-turbo` hariç) ve `omitsTemperature` tanınan modelde sıcaklığı hiç göndermez. Azure'da kurum adı modeli ele vermiyorsa (`qa-prod`) sunucunun "temperature desteklenmiyor" 400'ü bir kez sıcaklıksız yeniden denenir; başka her 400 tekrar edilmez. Test: `openai-reasoning-models.test.ts` (önce kırmızı; 3 mutasyon, üçü de düştü). **Açık:** canlı GPT-5 / Azure GPT-5 dağıtımıyla doğrulanmadı; Azure'da yeni modeller daha yeni bir `api-version` isteyebilir (adrese `?api-version=…` eklenerek verilir, varsayılan değiştirilmedi).

## Tasarım Dalga F — tepki ve süreklilik (8 Aralık 2026) ✅

Amaç: arayüz bir şey olduğunda bunu hissettirsin; hareket yalnızca gerçek bir veri değişimine bağlı (docs/09 §2 "ölç, süsleme").

- **AI'nın değiştirdiği alanlar** (`draft-changes.ts`, `useAiDraft`): bildirim değişen alanları sayar ve adlandırır ("AI 2 alanı güncelledi: başlık, gerçekleşen."), değişiklik yoksa "AI taslakta değişiklik önermedi." der. Değişen alanın rozeti "AI güncelledi" olur, kutusu bir kez (400 ms, yalnızca opaklık) vurgulanır; reduced-motion altında hiç oynamaz. Testçinin düzenlediği alan sayılmaz. İşaretler onları üreten AI taslağına bağlıdır: yerel taslağa dönüş, ton ya da kanıt değişince kendiliğinden kalkar.
- **Adım çizgisi:** tamamlanan adımın vurgu çizgisi gri izin üstünde soldan dolar, geri dönülünce çekilir (160 ms, yalnızca transform). **Denenip çıkarılan:** yön bilgili içerik kayması (View Transitions). DOM güncellemesini bir kare geciktirdiği için tıklamadan hemen sonra ölçen 11 e2e testi eski ekranı okudu; aynı gecikme gerçek kullanımda odağı da etkilerdi.
- **Sayaç tıkı:** paket özetindeki maskelenen veri, seçili kanıt ve gizlenen alan sayıları ile Kontrol Et adımındaki sayılar değişince yerine oturur (`BumpValue`, kendi bileşenine taşındı). Gizlenen alan sayısı ilk kez belirirken de oynar, adıma zaten gizlenmiş alanla girilince oynamaz.
- **Yerinde onay:** .zip indirince düğme 2 sn "İndirildi" der (kopyalamadaki "Kopyalandı" gibi).
- **Bütçe:** CSS 48 → 50 KB (kullanıcı kararı). Ölçüm: JS 617.679 / 640.000, CSS 48.441 / 50.000.
- **Kanıt:** yeni testler önce kırmızıydı; 19 mutasyonun hepsi düştü (biri ilk turda yaşadı: reduced-motion kuralı testle bağlandı). Gerçek Chromium: vurgu süresi ve tek sefer, reduced-motion'da `none` (ilk denemede eşit özgüllükteki sonraki kural reduced-motion kuralını eziyordu, e2e yakaladı), çizginin geçişle dolması. Gözle: koyu tema 800 px ve 420 px, açık tema 420 px.
- **Açık:** docs/09 §11 pilot ölçümü (güven sorusu 1–5, SUS) hâlâ yapılmadı; README ekran görüntüleri 5 Aralık tarihli ve eski büyük harfli metinleri gösteriyor.

## v0.4 kapsamı (9 Aralık 2026, kod tamam, sürüm bekliyor)

**Durum (9 Aralık 2026, akşam):** docs/12'deki 8 geliştirme commit'i `main`'de (`db1a7f0` … `b8a5d9d`): içe aktarma sızıntısı, sağlayıcı başına adres/model, Web'de açık bulgu kurtarma (IndexedDB, maskeli), oturum hedefinin bulguyla saklanması, kaydedilemeyen bulguda kapatma uyarısı, sağlayıcı token kullanımı (okuma + arayüz satırı). Kalan: v0.4.0 sürüm commit'i ve canlı sağlayıcı sayaç doğrulaması (Ollama, GitHub Models, Azure Foundry).

Kullanıcı kararıyla v0.4'e alınan işler. Her iş tek başına commit'lenir; sürüm hepsi bitince yükseltilir. Dosya, sözleşme, test ve commit sırası: [docs/12 — v0.4 geliştirme planı](12-v0.4-gelistirme-plani.md).

### 1. Sağlayıcı token kullanımı ölçümü

Ayrıntılı tasarım: [docs/11 §2 madde 1](11-ai-token-verimliligi-ve-ajan-plani.md).

**Bugünkü durum (v0.3.19):**

- Yalnızca yerel tahmin var: `estimatedTokens`, karakter sayısı / 3,5 (`packages/prompts/src/builders.ts`). Değer `BugDraftGenerationResult` nesnesine yazılır ama `llm-runtime.ts` bu alanı arayüze giden yanıta koymaz.
- Adaptörler bitiş nedenine yalnızca kesilme denetimi için bakar (`assertNotTruncated`).
- Sağlayıcının bildirdiği kullanım hiçbir adaptörde okunmuyor:
  - OpenAI ve Azure: `usage`
  - Claude: `usage.input_tokens` ve önbellek alanları
  - Gemini ve Vertex: `usageMetadata`
  - Bedrock Converse: `usage`
- Deneme sayısı `fetchWithResilience` içinde kalıyor, dışarı taşınmıyor.
- `latencyMs` arayüze kadar taşınıyor ama gösterilmiyor.

**Kapsam:**

1. **Sözleşme:** `LlmUsage` tipi.
   - Durum: `measured` / `unreported`.
   - Giriş, çıkış, önbellekten okunan ve önbelleğe yazılan token.
   - Deneme sayısı ve bitiş nedeni.
   - Sağlayıcı sayı bildirmediyse alan boş kalır; tahminle doldurulmaz.
2. **Adaptörler:** altı sağlayıcının alanları ortak tipe eşlenir. Kesilen yanıtın kullanımı hatayla birlikte taşınır, çünkü o istek de faturalanır. Her sağlayıcı için bir pozitif test (sayaçlar okunuyor) ve bir negatif test (sayaç yok → `unreported`) yazılır.
3. **Taşıma:** kullanım şu yoldan geçer: `BugDraftGenerationResult` / `SessionSummaryResult` → `llm-runtime` → `LlmGenerateDraftResponse` → eklenti mesajı. Yerel tahmin ayrı bir alanda kalır. Bulgu taslağı ve oturum özeti aynı yolu izler.
4. **Arayüz:** AI yanıtından sonra AI panelinde tek sakin satır.
   - Sayı bildirildiyse: "1.240 giriş, 310 çıkış tokenı".
   - Bildirilmediyse: "Kullanım ölçülemedi".
   - Yerel yedeğe düşüldüyse uzak denemenin kullanımı ayrı yazılır.
   - Yeni uyarı kutusu eklenmez.

**Kapsam dışı:**

- fiyat hesabı ve oturum toplamı,
- kanıt seçici, alan bazında öneri ve tekrar kullanım (docs/11 madde 2–4).

**Kabul:**

- Altı sağlayıcının fikstür testleri geçer.
- Kesilme, sağlayıcı hatası ve yerel yedek ayrı durumlar olarak görünür.
- Arayüz sayı yoksa "ölçülemedi" der.
- Gerçek sayaçlar canlı sağlayıcıyla doğrulanana kadar devir notunda "doğrulanmadı" yazar.

### 2. Web ve kimlik oturumu: tekrarı azaltma

**Amaç:** Testçi aynı bilgiyi ikinci kez girmesin. Güvenlik modeli değişmez (`AGENTS.md §2–3`): anahtar diske yazılmaz, kalıcı olan her şey yazılmadan önce maskelenir.

**Kodla doğrulanan durum (v0.3.19):**

- **Web'de bulgu yenilemede kaybolur.**
  - `useLiveSession` açılışta `loadPendingBundle` ile kayıtlı bulguyu yükler. Değişiklikte `savePendingBundle` / `saveFindingReview` ile yazar.
  - Bu dört yöntem yalnızca eklenti köprüsünde var; `web-bridge.ts` içinde hiç tanımlı değil.
  - Repoda `beforeunload` dinleyicisi yok.
  - `apps/extension/src/bundle-store.ts` içinde `chrome.*` çağrısı yok, yalnızca yorumlarda geçiyor; IndexedDB ile çalışıyor ve yazmadan önce maskeliyor. Bu yüzden paylaşılan bir pakete taşınabilir.
- **Sağlayıcı değişince adres ve model silinir.** `SettingsView` sağlayıcı seçiminde `llmEndpoint: ''` ve `llmModel: preset.defaultModel` atar. Geri dönen testçi kurumsal adresi ve dağıtım adını yeniden yazar.
- **Ekip ayarı içe aktarmada sızıntı (hata):**
  - `AppShell.handleImportConfig` şu ifadeleri kullanıyor: `llmEndpoint: cfg.llm.endpoint ?? prev.llmEndpoint`, `llmModel: cfg.llm.model ?? prev.llmModel`.
  - Sonuç: `team-config.json` farklı bir sağlayıcı seçip adres vermezse, önceki sağlayıcının adresi ve modeli yeni sağlayıcıya taşınır.
- **Web'de anahtarlar yalnızca bellekte tutulur.** Jira PAT ve AI anahtarı closure değişkenlerinde; her yenilemede ve her yeni sekmede yeniden girilir. Eklenti `chrome.storage.session` kullanır ve tarayıcı oturumu boyunca saklar.
- **Tek hedef kilidi.** Hem `llm-session.ts` hem `jira-session.ts` tek doğrulanmış hedef tutar. Başka bir hedefi test etmek öncekini siler.
- **Oturum özeti başlığı kalıcı değil.** `customSessionCharter`, `FindingReviewSchema` içinde yok. Eklenti paneli kapatılıp açılınca özel özet başlığı kaybolur.
- **Gateway yalnızca Jira uçlarını içeriyor** (`/api/v1/jira/*`). Vertex ve Bedrock adaptörleri Gateway rotası olmadığı için Ayarlar'da gizli. Bu durum zaten biliniyordu ve kaldırma/destekleme kararı bekliyor (docs/08 S3, docs/03 ADR-08).

**v0.4 kapsamı (Faz A; sır riski yok):**

1. **İçe aktarma sızıntısını düzelt.**
   - Ekip ayarı sağlayıcıyı değiştiriyorsa ve adres/model vermiyorsa, adres boş kalır ve model sağlayıcının varsayılanı olur.
   - Sağlayıcı aynıysa eski değer korunur.
   - Pozitif ve negatif birim testi yazılır.
2. **Sağlayıcı bazlı sırsız ayar geçmişi.**
   - `UiPreferences` içine isteğe bağlı bir `llmProfiles` alanı eklenir: sağlayıcı kimliği → `{ endpoint, model }`. Alan Zod ile doğrulanır.
   - Sağlayıcı değişince eski değerler profile yazılır; geri dönünce otomatik dolar.
   - Bu alana anahtar girmez.
   - Kayıtlı eski tercihler alan olmadan da okunur.
3. **Web'de bulgu kurtarma.**
   - IndexedDB deposu (`createIndexedDbKv` + `createBundleStore`) eklenti ve Web'in ortak kullanacağı bir pakete taşınır.
   - `web-bridge.ts` dört yöntemi bu depoyla uygular.
   - Yazmadan önce aynı maskeleme hattı çalışır. **Yeni kayıt** depoyu temizler.
   - Ekran görüntüleri yalnızca testçinin kendi tarayıcısında kalır; eklentide de durum aynıdır.
4. **Oturum özeti başlığı kalıcı olsun.** `FindingReviewSchema` içine isteğe bağlı, maskelenen `sessionCharterTitle` alanı eklenir. Hem eklentide hem Web'de geri yüklenir.
5. **Sayfa kapatma uyarısı.**
   - Uyarı yalnızca açık bulgu kaydedilemediğinde (depo yok ya da yazma başarısız) çıkar.
   - Bulgu kurtarılabildiği sürece her yenilemede pencere açılmaz.
   - Anahtar kaybı için uyarı verilmez; testçiye bağlantı akışı zaten yol gösteriyor.

**Karar bekleyen (Faz B):**

- **B1.** Günlük kullanımda eklentiyi öneren tek satırlık bir ipucu. Ucuzdur ve yeni saldırı yüzeyi açmaz.
- **B2.** Web'de PIN ile şifrelenen `sessionStorage` kasası.
- **B3.** Oturumda en fazla 3 doğrulanmış hedef tutmak.

B2 ve B3, "tek anahtar, yalnızca bellek" ilkesinden bilinçli bir ödün verir. Bu yüzden ekip kararı olmadan v0.4'e alınmaz.

**Sonraki sürüm (Faz C):**

- İlk açılışta tek tıkla ekip ayarı alma.
- Gateway'e izin listeli LLM vekili. Vertex/Bedrock kararı (docs/08 S3) da burada verilir.

**Kabul:**

- Web'de bulgu, düzenlemeler ve özet başlığı yenilemeden sonra geri gelir. Bu, e2e testinde `F5` ile doğrulanır.
- IndexedDB'de maskelenmemiş PII ve anahtar yoktur. Maskeleme testinde pozitif ve negatif örnek bulunur.
- Sağlayıcı A → B → A geçişinde adres ve model geri gelir.
- İçe aktarmada önceki sağlayıcının adresi yeni sağlayıcıya taşınmaz.
- Uyarı penceresi yalnızca kaydedilemeyen bulguda çıkar.

## v0.4.1 kapsamı (9 Aralık 2026, planlandı)

Dört alanlı denetimden (akış/metin, eklenti yakalama, AI/Jira, maskeleme/depolama) ve canlı Web paneli gezintisinden çıkan bulgular önceliklendirildi. v0.4.1'e 24 küçük madde alındı: 8 gizlilik (G1 depoda maskesiz iki alan, G2 sessiz kayıt kaybı başta), 7 akış, 9 yakalama/Jira/AI. Ayrıntı, sıra ve v0.4.2'ye bırakılanlar: [docs/13 — v0.4.1 analizi ve planı](13-v0.4.1-analiz-ve-plan.md).

## v0.4.2 kapsamı (10 Aralık 2026, kod tamam, yayın bekliyor)

Kullanıcının yeni sürüm için verdiği maddeler. Sürüm notu: [docs/surum-notlari/v0.4.2.md](surum-notlari/v0.4.2.md).

- `?` ipucu balonu üst katmanda açılır ve ekranın 8 px içinde kalır (`583e5ed`).
- Devre dışı düğme hover'da rengini korur; Jira gönderimi sırasında yazı okunur (`943be86`).
- AI taslağı, modelin gördüğü kanıtın parmak iziyle saklanır. Adımlar arası dönüşte ve kanıt geri konunca korunur (`ca4cf28`), panel yeniden açılınca ve Web yenilenince geri gelir (`9fa42bd`).
- "Ağ ayrıntılarını kaydet" son seçimi hatırlar. Ayrıntısı olmayan çağrı nedenini söyler ve servis tek tıkla ayrıntı kapsamına eklenir (`5573e61`). Side Panel JS bütçesi 640 → 660 KB (`31df953`).
- Açık karar: ayrıntılı moddaki seçili çağrıların gövdeleri AI istemine gitmiyor; yalnız adres, durum ve süre gidiyor.

## v0.4.3 kapsamı (10 Aralık 2026)

- Kayıtlı sayfa döngüsü: MAIN world yakalayıcı ile içerik betiği `window.postMessage` yerine `qa-copilot:page-event` özel olayıyla konuşur (detail JSON metni). Tanımadığı iletiyi `console.error` ile bildiren sayfada tek hata sonsuz döngüye dönüşüp sekmeyi kilitliyordu. Yeniden giriş koruması eklendi.
- Kayıt bitince arka plan oturum işaretini (`__qaCopilotCaptureActive`, oturumun `startedAt` değeri) siler; yakalayıcı sayfa yenilenmeden susar ve sarmalayıcılar doğrudan tarayıcıya geçer. Regresyon testi: `apps/extension/e2e/page-isolation.spec.ts`.

## v0.4.4 kapsamı (10 Aralık 2026)

- chrome://extensions "Hatalar" düğmesi sitenin kendi hatalarını gösteriyordu: sayfa yakalayıcısına `//# sourceURL` adı verildi (`615ee8b`).
- Genel tarama bulguları: sitenin `console.error` argümanları sınırlı biçimlendirilir (getter ve toJSON çalışmaz, dev nesne sayfayı takmaz), hata gövdesi sınırlı okunur, Jira şema kopyalamada pano reddi ve rozet güncellemesi yakalanır. Lint denemesinin bulduğu dört küçük sorun giderildi.
- Test korumaları: web e2e konsol/yakalanmamış hata, eklenti e2e chrome://extensions Hatalar listesi ve panel konsolu boş değilse düşer.
- Jira ayarı sadeleşti: "Bulgu ekranında Jira aktarımını göster" anahtarı kalktı; Ayarlar'da Jira bağlantısı kartı her zaman görünür, adres girilince aktarım açılır (`6974c2a`). Adresi olmayan, yalnızca Wiki kopyalayan kullanıcı artık adres girmeli (sürüm notuna yazılacak).
- Performans kanıtı (docs/15): kayıt sırasında yavaş istek, adım beklemesi ve sayfa ölçümü (LCP, CLS, INP); Yakala'da Performans satırı, rapor/Jira bölümü, hata yokken "Performans" türü önerisi, ekip eşiği (`capture.performance`), web panelinde HAR'dan yavaş istekler. AI istemi 1.4.0: yalnızca seçiliyse en fazla 5 dereceli satır (`46b7895`, `16beaa0`, `5604e9a`).
- Karar (10 Aralık 2026, kullanıcı): lint kapısı eklenmez. typescript-eslint ve eslint-plugin-react-hooks güncel sürümlerde BlueOak-1.0.0 lisanslı `minimatch` 11 çekiyor; lisans listesi genişletilmedi. Yakalanmayan Promise ve konsol hataları e2e korumalarıyla (`apps/web/e2e/test.ts`, `apps/extension/e2e/launch.ts`) yakalanır.

## v0.4.5 kapsamı (10 Aralık 2026)

- Xray koşum kanıtı (PR #1, katkıcı; `a6f1926`): eklentide **Koşum kanıtı** sekmesi; etkin sekmeden ekran görüntüsü, Gizle/Vurgula, mevcut Xray Data Center koşumuna kanıt ekleme ve isteğe bağlı Geçti/Başarısız. Sekmeler yalnız Jira DC adresi varken görünür. Ağ geçidinde `POST /api/v1/jira/execution-evidence`.
- Jira aktarım ekranı ilk kullanımda yüklenir; bütçe `js` açılış JS'ini, yeni `jsTotal` (≤ 700 KB) tüm Side Panel JS'ini sayar.
- Tasarım denetimi ve uyumluluk analizi (docs/16, `eceb3ce`): Türkçe etiketler, erişim anahtarı yokken önceden uyarı, BlurModal `willReadFrequently` (Hatalar listesine uyarı düşüyordu), koşum e2e testi `launchExtension` korumasında.
- Pages: web demosu `main`'de CI yeşil bitince otomatik yayınlanır (`38fb52a`, `39d742f`).
- Açık: gerçek Xray Data Center'da canlı doğrulama (docs/16 §3).

## v0.4.6 kapsamı (10 Aralık 2026)

- Xray koşum kanıtına bulgu paketi (docs/17, `9fe53ad`): maskelenmiş `.zip` ve okunur `.txt`; ekran görüntüsü artık zorunlu değil, aynı içerik yeniden denemede yinelenmez.
- Koşumdan test seçimi, özet önizleme, Jira bulgusunu koşuma bağlama ve kayıttan sonra Xray'den geri okuma (`662470b`).
- Seçili koşumun mevcut sonucu ve Xray'in sonuç listesi (`26eb622`); liste okunamazsa Geçti/Başarısız sunulur (`318e1d3`).
- Jira'ya eklenen `.zip`, indirilen `.zip` ile aynı maskeleme ayarlarını kullanır.
- Ağ geçidi: `execution-tests`, `execution-statuses`, `execution-run-status` uçları. Eski ağ geçidi `.zip`/`.txt` ve bulgu bağlantısını reddeder.
- Açık: gerçek Xray Data Center'da canlı doğrulama (docs/16 §3).

## v0.5.0 kapsamı (11 Aralık 2026)

- Adımlarda alan adı ve maskelenmiş değer; istek ayrıntısı Başlıklar, İstek, Yanıt sekmelerinde (`2c60d73`).
- Xray koşum yorumu ve içerik seçimi, her zaman görünen **Koşum kanıtı** sekmesi (`02bf5c4`); yalnız sonuç kaydı (`5567554`).
- Dört dalgalık denetim düzeltmeleri: kayıt sürekliliği ve "Kaydı sil", görsel düzenleyici (özgün boyut, yakınlaştırma, silinebilir vurgu), ağ isteklerinde arama ve toplu seçim, `×N` tekrar ayrıntısı, geç yüklenen ekranlar (`85bf173`).
- Maskelenen veri geçiş sayısıyla değil farklı değer sayısıyla bildirilir: `countMaskedValues` (`b58f71b`).
- Sürüm bilgisi kapısı `pnpm release:check` ve yalnız belge değişen push için kısa CI (`0c7e407`, `dcbcdbd`).
- Bütçe: Side Panel toplam JS'inde yaklaşık 5 KB pay kaldı; yeni özellikten önce yer açılmalı.
- Açık: gerçek Xray Data Center, kurumsal Jira ve Gemini dışındaki AI sağlayıcılarında canlı doğrulama.

## v0.5.1 kapsamı (11 Aralık 2026)

- Kayıt sırasında her servisin istek ve yanıt başlıkları, sorgu parametreleri ve gövdeleri ayar gerektirmeden görünür (docs/14, `e3b28ab`). "Ağ ayrıntılarını kaydet" kutusu, köken kapsamı ve servis listesi kaldırıldı; gövde sınırı 32 → 128 KiB.
- AI istemi: hatada gövdelerin ilk 2.000 karakteri gider, başarılı çağrının gövdesi gitmez (`PROMPT_VERSION` 1.5.0).
- Bilinen sınır: tarayıcının eklediği başlıklar ve iframe çağrıları görünmez; `chrome.webRequest` izni gerekir.

## v0.6.0 kapsamı (11 Aralık 2026)

- **Yeniden test** sekmesi (docs/18, Dalga 1 ve 2): Jira Data Center'da test durumundaki hatayı seçme, canlı kayıt, kanıt seçimi; maskelenmiş yorum, ekran görüntüleri ve günlük `.zip`'i.
- Yeniden test kaydı bulgu kaydından ayrı saklanır; panel kapanınca kaybolmaz.
- Ağ geçidi: `retest-statuses`, `retest-issues`, `retest-issue`, `retest-submit` uçları.
- Bütçe: Side Panel toplam JS sınırı 700 → 730 KB; yaklaşık yarım KB pay kaldı.
- Açık: gerçek kurumsal Jira'da doğrulama (yetki adları, yükleme sınırı, küçük resimler) ve docs/18 Dalga 3.
