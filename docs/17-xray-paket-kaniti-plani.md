# Xray koşumuna paket kanıtı: uygulama planı

**Tarih:** 10 Aralık 2026 · **Kaynak:** docs/16 sonrası öneri 5 (kullanıcı seçimi) · **Durum:** uygulanacak · **Sürüm:** sürüm numarası verilmez; bir sonraki sürüm notuna girer

## 1. Amaç

**Koşum kanıtı** sekmesi bugün Xray koşumuna yalnızca ekran görüntüsü (`image/png`) ekliyor. Testçi aynı panelde **Bulgu kaydı** sekmesinde bir paket hazırladıysa (kayıt, kanıt seçimi, maskeleme), o paketin **maskelenmiş** hali de koşuma kanıt olarak eklenebilmeli:

1. **Maskelenmiş bulgu paketi (`.zip`)**: Jira aktarımındaki `.zip` ekiyle aynı içerik (`createEvidenceZip`).
2. **Okunur özet (`.txt`)**: Xray'de indirmeden açılan kısa metin; bulgu başlığı, adımlar, beklenen/gerçekleşen ve ana hatalar. Kaynak, paketin maskelenmiş taslağıdır.

Ekran görüntüsü ekleme davranışı değişmez.

## 2. Kararlar (bağlayıcı)

| Konu | Karar | Neden |
| :--- | :--- | :--- |
| Kaynak | Yalnızca `AppShell`'deki `redactionResult.sanitized`, `redactionResult.report` ve `draft` (Jira aktarımına giden aynı nesneler). Ham paket (`bundle`, `filteredBundle`) asla kullanılmaz. | Gizlilik: Jira'ya giden her şey maskelemeden geçer (AGENTS.md §3). |
| Görünürlük | Paket yoksa bölüm hiç çizilmez (ek satır, banner yok). Paket varsa **Bulgu paketinden** başlıklı küçük bir grup ve iki `Checkbox`. | Tek odak; Checkbox pakete öğe seçimidir (AGENTS.md §4.4). |
| Varsayılan | `.zip` işaretli değil, `.txt` işaretli değil. Testçi bilerek seçer. | Koşuma beklenmedik veri gitmez. |
| Metinler | `Maskelenmiş bulgu paketi (.zip)`, `Okunur özet (.txt)`; meta satırı: `N hassas veri maskelendi` ve `.zip` için yaklaşık boyut. | Akışta İngilizce terim yok; dosya biçimi adları serbest. |
| Göndermek için | En az bir kanıt öğesi (ekran görüntüsü **veya** paket dosyası). Ekran görüntüsü artık zorunlu değil. **Koşuma kaydet** birincil düğmesi bu koşulla etkinleşir. | Paket tek başına yeterli kanıt olabilir. |
| Bayatlama | Dosyalar **kaydetme anında** üretilir. Her dosyanın UUID'si paket parmak izine bağlıdır (`aiScopeKey` deseni ya da benzeri: maskelenmiş paket + taslak + maskeleme seçenekleri). Aynı içerikle yeniden deneme aynı UUID'yi kullanır ve Xray'de ikinci kopya oluşmaz; içerik değişirse yeni UUID. | Mevcut idempotentlik sözleşmesi (docs/16 §2.1). |
| Son kapı | `jira-kit` `.txt` içeriğini göndermeden önce `redactText` ile bir kez daha maskeler (idempotent). `.zip` zaten `createEvidenceZip` içinde son kapıdan geçer; `jira-kit` yalnızca biçimini doğrular. | Savunma derinliği; zip yeniden açılmaz. |
| AI | Bu iş AI istemine dokunmaz; `PROMPT_VERSION` değişmez. | Kapsam dışı. |
| Bağımlılık | Yeni paket eklenmez. | AGENTS.md §1. |

## 3. Sözleşme (önce bu yazılır, sonra testleri, sonra uygulama)

`packages/jira-kit/src/execution-evidence.ts`:

* `ExecutionEvidenceInputSchema` içine `files` eklenir (varsayılan `[]`, en fazla 2):
  * `filename`: `^qa-evidence-<uuid>\.(zip|txt)$`
  * `contentType`: `application/zip` ya da `text/plain` ve uzantıyla eşleşmeli
  * `capturedOn`: isteğe bağlı tarih (ekran görüntüsündeki gibi)
  * `data`: base64; `.zip` için `UEsDB` ile başlamalı (`PK\x03\x04`), `.txt` için UTF-8 olarak çözülebilmeli ve 256 KB'ı aşmamalı
* `screenshots` `.min(1)` kalkar; `refine` en az bir öğe (`screenshots.length + files.length >= 1`), toplam base64 ≤ 20 MB (mevcut `MAX_BASE64_CHARS`, ekran görüntüleri ve dosyalar birlikte) ve tüm adların benzersizliğini denetler.
* `nameNewExecutionEvidence` uzantıdan bağımsız çalışır. Xray'deki ad biçimleri:
  * ekran görüntüsü: değişmez, `qa-copilot-evidence YYYY-MM-DD (n) <uuid>.png`
  * paket: `qa-copilot-paket YYYY-MM-DD (n) <uuid>.zip`
  * özet: `qa-copilot-ozet YYYY-MM-DD (n) <uuid>.txt`
  
  Sıra numarası her ön ek için ayrı sayılır. Var olan bir adda UUID görülürse o dosya yeniden yüklenmez (mevcut davranışın genellemesi).

`packages/jira-kit/src/jira-client.ts` `updateExecutionRun`: `evidences.add` öğeleri `contentType`'ı dosyadan alır. PNG'ler eskisi gibi metadata temizliğinden, `.txt` `redactText` son kapısından geçer.

Ekran görüntüsü yolunda davranış değişmez; mevcut testler değişmeden geçmeli.

## 4. Uygulama adımları

1. **jira-kit**: şema, adlandırma, istemci (§3). Birim testleri:
   * şema: doğru zip ve txt kabul; yanlış uzantı/contentType eşleşmesi, `UEsDB` ile başlamayan zip, 256 KB'ı aşan txt, toplam boyut aşımı, yinelenen ad ret; yalnız dosyayla (ekran görüntüsüz) kabul; hiç öğe yokken ret
   * adlandırma: üç ön ek ayrı numaralanır; UUID'si Xray'de olan dosya atlanır (yeniden deneme)
   * istemci: PUT gövdesinde `application/zip` ve `text/plain` doğru gider
   * **maskeleme son kapısı:** txt içindeki e-posta/TCKN maskelenir (pozitif); 11 haneli sipariş numarası maskelenmez (negatif)
2. **Uç yollar**: `apps/extension/src/panel-message-schemas.ts` ve `message-guard.ts` boyut sınırları yeni alanla çalışmalı; `apps/gateway/src/app.ts` `ExecutionEvidenceBodySchema` aynı şemayı kullanıyorsa kendiliğinden gelir, değilse güncellenir. Gateway testi: zip'li istek kabul, bozuk zip 400.
3. **UI** (`packages/ui`):
   * `AppShell` `ExecutionEvidenceView`'a paket varsa `{ sanitized, report, draft, redactionOptions }` verir (Jira aktarımına verilen nesnelerin aynısı; `draft` başlık düzenlemesini de içermeli, Jira aktarımı nasıl alıyorsa öyle).
   * `ExecutionEvidenceView`: **Bulgu paketinden** grubu, iki Checkbox, meta satırı; kaydetmede `createEvidenceZip(..., { includeJiraArtifacts: true, redactionOptions })` ve `formatPlainText` (maskelenmiş taslaktan) ile dosyaları üretir; UUID'leri parmak izine göre tutar.
   * Başarı mesajı eklenen öğeleri sayar (ör. "2 görüntü ve bulgu paketi koşuma eklendi.").
   * Bileşen/`AppShell` testleri: paket yokken grup yok; paket varken iki Checkbox, varsayılan işaretsiz; yalnız zip seçiliyken **Koşuma kaydet** etkin ve çağrıda `files[0].contentType === 'application/zip'`; aynı içerikle ikinci denemede aynı dosya adı; paket değişince yeni ad; ham e-posta `files` içinde geçmez.
   * Mutasyon kontrolü: (a) `sanitized` yerine ham paketi verince maskeleme testi kırılmalı, (b) UUID'yi her denemede yeniden üretince idempotentlik testi kırılmalı.
4. **Eklenti e2e** (`apps/extension/e2e/`): `launchExtension` ile; kopyalanan manifest'e Jira test kökeni `host_permissions` olarak eklenir (performance.spec.ts deseni). Akış: kayıt (e-posta içeren bir istekle) → durdur → Jira DC adresi ve oturum anahtarı → **Koşum kanıtı** → zip ve txt seç → kaydet. `context.route` ile Xray GET/PUT taklit edilir; PUT gövdesinde iki dosya olduğu, zip'in `UEsDB` ile başladığı ve hiçbir dosyada ham e-postanın geçmediği doğrulanır. Test sonunda Hatalar listesi boş.
5. **Belgeler**:
   * `docs/16-xray-kosum-kaniti-tasarim-ve-uyumluluk.md`: §2.3 "AI, performans, maskeleme" satırı ve §3 canlı doğrulama listesine "zip ve txt kanıtı Xray'de açılıyor" maddesi
   * `docs/kullanim-kilavuzu.md` Xray bölümü: paket seçenekleri iki cümle
   * `docs/gelistirici-rehberi.md` Bilinen sınırlar: Xray'in zip/txt kanıtı canlı doğrulanmadı
   * Sürüm notu yazılmaz, sürüm numarası değişmez.

## 5. Tasarım kontrolü

`qa-copilot-design` öz-denetimi (CLARIFY → DISTILL → CRITIQUE → POLISH): tek birincil düğme; yeni grup kutu içinde kutu sınırını (≤ 2) aşmaz; 320 / 420 / 1280 px, açık ve koyu temada taşma yok (mevcut koşum e2e ölçümüne paketli durum eklenir); axe 0 ihlal; `ui-copy.test.ts` geçer. CSS bütçesinde ~95 bayt yer var: yeni CSS yazma, var olan sınıfları kullan (`qc-row-meta`, mevcut checkbox satırı). Bütçe aşılırsa durup kullanıcıya sor.

## 6. Kapsam dışı

Koşum yorumu, bağlı hata kaydı, adım düzeyinde sonuç (öneri 1–4), Xray Cloud, AI istemi, panel kapanınca taslağın saklanması, sürüm hazırlığı, push.

## 7. Bitti tanımı

`pnpm typecheck`, `pnpm test`, `pnpm build` (bütçe), `pnpm test:e2e` (web ve eklenti), `pnpm license:check`, `pnpm secrets:check --redact=100`, `git diff --check` yeşil; mutasyon kontrolleri raporlandı; ekran görüntüsüyle 420 px açık/koyu ve 320 px kontrol edildi; tek amaçlı commit(ler), push yok; `docs/ajan-koordinasyonu.md` güncel.
