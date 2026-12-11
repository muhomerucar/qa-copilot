# Faz 1: Fizibilite ve İhtiyaç Analizi

> **Proje:** QA Exploratory Co-Pilot (Keşifsel Test & Akıllı Bug Raporu Asistanı)  
> **Durum:** Taslak v1 (Ekip doğrulamasına açık)  
> **Hedef Platformlar:** Web (Chrome/Edge), Mobil (iOS/Android), API / Backend  
> **Hedef Takip Aracı:** Jira (ve Xray / Zephyr ekosistemine uyumlu)  
> **LLM Politikası:** Yalnızca kurumsal onaylı bulut sağlayıcıları (Azure OpenAI, Google Vertex AI, AWS Bedrock)

---

## 1. Yönetici Özeti ve Vizyon

Manuel ve keşifsel test ekipleri, ürün kalitesinin en kritik güvencesi olmalarına rağmen günlerinin önemli bir bölümünü **test etmekten çok kanıt derlemek, log ayıklamak ve bug raporu formatlamak** için harcar.

**QA Exploratory Co-Pilot**, testçinin mevcut çalışma biçimini bozmadan:
1. Test sırasında oluşan ham kanıtları (tıklama izi, ekran görüntüsü, başarısız network istekleri, console/mobil/API logları) toplar,
2. Kurumsal güvenlik gereği **hassas verileri (PII/token/şifre) yerel olarak maskeler**,
3. Onaylı kurumsal LLM üzerinden **standart, kanıta dayalı bir Jira bug taslağı** ve **keşifsel test oturum özeti** üretir.

Projenin ikincil ama stratejik hedefi; ekibin yapay zekâ araçlarını düşük sürtünmeyle günlük test pratiğine dahil etmesi ve bu geliştirme sürecinde farklı AI araçlarının/desenlerinin birlikte deneyimlenmesidir.

---

## 2. Problem Analizi (Platform Bazlı Operasyonel Darboğazlar)

| Platform | Mevcut Manuel Test Süreci | Temel Darboğazlar |
| :--- | :--- | :--- |
| **Web (Chrome/Edge)** | Testçi akışı dener, hata görünce ekran görüntüsü alır, DevTools'ta Console/Network sekmelerini açıp ilgili hatayı arar, adımları tek tek Jira'ya yazar. | Adımların unutulması, yanlış/eksik network isteğinin eklenmesi, 10–20 dk süren kayıt açma yükü. |
| **Mobil (iOS/Android)** | Cihazdan ekran görüntüsü/video alınır, bilgisayara aktarılır; cihaz modeli, OS, uygulama sürümü ve varsa crash/logcat/proxy kayıtları elle birleştirilir. | Ortam bilgilerinin eksik kalması, teknik loglara erişim zorluğu, geliştiriciye net kök neden verilememesi. |
| **API / Backend** | Postman/Insomnia/cURL ile istek atılır; hata alan request/response kopyalanır, token/hassas alanlar elle temizlenip Jira'ya yapıştırılır. | Hassas veri (Bearer token, müşteri bilgisi) sızdırma riski, uzun JSON yanıtlarının okunaksız olması. |
| **Ortak (Keşifsel Test)** | Testçi 30–60 dk boyunca bir özelliği keşfeder; sadece bulduğu 1–2 bug'ı yazar, başarıyla geçen ama riskli görülen alanlar kaydedilmez. | Kurumsal test hafızasının oluşmaması, *"Bu sprintte manuel ne kadar kapsama sağladık?"* sorusunun cevapsız kalması. |

---

## 3. Hedef Kullanıcılar (Personalar)

1. **Manuel / Keşifsel Test Uzmanı (Birincil Kullanıcı):** Hızlı kanıt toplamak, teknik loglarla boğuşmadan net bug raporu üretmek ve test odağını kaybetmemek ister.
2. **Test Lideri / QA Lead:** Sprint bazlı keşifsel test kapsamını, tekrarlayan hata örüntülerini ve ekibin Jira kayıt kalitesini standartlaştırmak ister.
3. **Yazılım Geliştirici (Dolaylı Faydalanıcı):** İlk okumada hatayı yeniden üretebileceği, maskelenmiş ama eksiksiz network/log kanıtı içeren temiz bug kayıtları almak ister.

---

## 4. Çok Platformlu Fizibilite: Neden "İki Kanallı" Mimari?

Ekip yalnızca Web değil; **Web + Mobil + API** test ettiği için çözümü sadece bir Chrome eklentisine kilitlemek ciddi bir kapsam ve adaptasyon riski doğurur. Ayrıca kurumsal yapılarda tarayıcı eklentisi kurulumu IT onayına takılabilir.

Bu nedenle **tek bir ortak analiz motoru** üzerinde çalışan **iki yakalama (capture) kanalı** öngörülür:

```
┌──────────────────────────────────┐   ┌───────────────────────────────────────┐
│ Kanal A: Tarayıcı Eklentisi      │   │ Kanal B: Evrensel Kanıt Paneli (Web)  │
│ (Chrome / Edge MV3)              │   │ (Sürükle-Bırak / Yapıştır)            │
│ • Web aksiyon izi (tıklama/URL)  │   │ • Mobil ekran görüntüsü / video karesi│
│ • Otomatik Console & 4xx/5xx     │   │ • HAR dosyası / Postman / cURL / JSON │
│ • Tek tık ekran görüntüsü        │   │ • Android Logcat / iOS crash log      │
└────────────────┬─────────────────┘   └───────────────────┬───────────────────┘
                 └────────────────────┬────────────────────┘
                                      ▼
               ┌─────────────────────────────────────────────┐
               │   Yerel PII / Secret Maskeleme & Önizleme   │
               │   (Token, TCKN, IBAN, E-posta, Şifre vb.)   │
               └──────────────────────┬──────────────────────┘
                                      ▼
               ┌─────────────────────────────────────────────┐
               │   Kurumsal Onaylı LLM Adaptörü              │
               │   (Azure OpenAI / Vertex AI / AWS Bedrock)  │
               └──────────────────────┬──────────────────────┘
                                      ▼
               ┌─────────────────────────────────────────────┐
               │   Çıktı & Entegrasyon Katmanı               │
               │   • Jira Wiki / Markdown tek tık kopyala    │
               │   • Jira REST API taslak bug oluşturma      │
               │   • Keşifsel Oturum Özeti & Kanıt Paketi    │
               └─────────────────────────────────────────────┘
```

### Bu İki Kanallı Yaklaşımın Stratejik Kazançları
* **IT Engeline Takılmadan İlk Günden Kullanım:** Kurumda Chrome eklentisi onayı zaman alsa bile, Kanal B (Web Paneli) ile Web (HAR + ekran görüntüsü), Mobil ve API testçileri ürünü hemen kullanmaya başlayabilir.
* **Tek Bakım Maliyeti:** Maskeleme, şablon yönetimi, LLM adaptörü ve Jira çıktısı tek merkezde yaşar; eklenti yalnızca Web için "otomatik yakalayıcı" görevi görür.

---

## 5. Kurumsal Kısıtlar, Güvenlik ve Uyum Fizibilitesi

### 5.1. Onaylı Bulut LLM Uyumu
* Uygulama hiçbir tekil model sağlayıcısına bağımlı olmayacaktır (**Model-Agnostic Provider Layer**).
* İlk günden şu 3 kurumsal sağlayıcı şablonu desteklenecektir:
  * **Azure OpenAI Service** (kurum içi endpoint + deployment adı)
  * **Google Cloud Vertex AI** (kurumsal proje/region + IAM/service account)
  * **AWS Bedrock** (kurumsal region + IAM profili)
* Tüm kurumsal sağlayıcılarda **Zero Data Retention / eğitim dışı kullanım** politikası varsayılır; yine de savunma derinliği (defense-in-depth) için istemci/ara katman maskelemesi zorunludur.

### 5.2. Veri Gizliliği ve Maskeleme (KVKK & Kurumsal Güvenlik)
* **LLM'e gitmeden önce deterministik yerel maskeleme:**
  * HTTP başlıkları: `Authorization`, `Cookie`, `Set-Cookie`, `X-Api-Key`
  * Hassas form alanları: `password`, `pin`, `cvv`, `otp` (eklenti bu alanların değerini asla okumaz; diğer alanların değeri maskelenerek kaydedilir)
  * PII desenleri: TCKN, IBAN, kredi kartı numarası, e-posta, telefon numarası, kurum içi özel regex kuralları
* **Şeffaf Onay Kapısı ("Ne Gönderiyorum?" Önizlemesi):** Testçi, "AI ile Oluştur" demeden önce maskelenmiş metin/log özetini tek bakışta görebilir ve istemediği satırı/görseli çıkarabilir.

### 5.3. Jira / Xray / Zephyr Entegrasyon Fizibilitesi
Kurumsal Jira ortamlarında (Jira Cloud vs. Jira Data Center) API yetkisi, özel zorunlu alanlar (custom fields) ve proje şablonları ekipten ekibe değişir. Bu yüzden kademeli entegrasyon en fizibıl yaklaşımdır:
* **Seviye 1 (Sıfır Entegrasyon Bariyeri — MVP):**
  * Ekibin Jira alanlarına göre özelleştirilebilir şablonlar (Başlık, Özet, Ortam, Ön Koşullar, Adımlar, Beklenen/Gerçekleşen, Teknik Kanıt, Önem Derecesi).
  * Tek tıkla **Jira Wiki Markup** (Data Center/Server) veya **Markdown/Rich Text** (Jira Cloud) kopyalama + maskelenmiş kanıt `.zip` indirme.
* **Seviye 2 (Doğrudan API — Faz 2/v2):**
  * Jira REST API ile tek tıkla "Taslak Bug Oluştur" + ekran görüntüsü/log ekleme.
  * Xray veya Zephyr kullanan ekipler için mevcut `Test Execution` veya `Story` kaydına otomatik bağlantı (`relates to / blocks`).

---

## 6. Risk Matrisi ve Önlemler

| Risk | Olasılık | Etki | Önlem / Çözüm Stratejisi |
| :--- | :---: | :---: | :--- |
| **IT tarafından tarayıcı eklentisinin engellenmesi** | Orta-Yüksek | Yüksek | Kanal B (Standalone Web Paneli) bağımsız çalışır; eklenti için kurumsal policy/crx dağıtım dokümanı hazırlanır. |
| **Test verisiyle müşteri PII / token sızması** | Orta | Kritik | Yerel deterministik maskeleme + şifre alanlarının hiç kaydedilmemesi + LLM öncesi önizleme onayı + kurumsal onaylı bulut. |
| **LLM halüsinasyonu (olmayan adımı/sebebi yazma)** | Orta | Orta | Prompt yalnızca yakalanan kanıtlara dayandırılır ("kanıt yoksa belirt"); çıktı mutlaka **insan onaylı taslak** olarak sunulur. |
| **Ekip adaptasyon direnci ("ekstra iş yükü")** | Orta | Yüksek | Zorunlu form alanlarını minimumda tutma; 2–3 tıkla <30 saniyede sonuç üretme; mevcut Jira şablonuna birebir uyum. |
| **Görsel + uzun loglar nedeniyle yüksek token maliyeti** | Düşük-Orta | Orta | Ekran görüntüsü ölçeklendirme, network kayıtlarında sadece hata/ilgili istekleri filtreleme, bütçe/limit uyarısı. |

---

## 7. Kapsam Sınırları (MVP vs. Sonraki Fazlar)

| Özellik | MVP (v1) | v2 (Genişletme) | Kapsam Dışı (Şimdilik) |
| :--- | :---: | :---: | :---: |
| **Evrensel Kanıt Paneli** (Screenshot + HAR + cURL/JSON + Mobil Log + Kısa Not) | ✅ | ✅ | — |
| **Chrome/Edge Eklentisi** (Tıklama/URL izi, Console/4xx-5xx yakalama, Screenshot) | ✅ (Temel) | ✅ (Gelişmiş) | — |
| **Yerel PII & Secret Maskeleme + Önizleme** | ✅ | ✅ (Ekip özel kuralları) | — |
| **Kurumsal LLM Adaptörü** (Azure OpenAI / Vertex AI / Bedrock) | ✅ | ✅ | Kurum dışı herkese açık ücretsiz modeller |
| **Jira Şablonlu Bug Taslağı & Tek Tık Kopyala** | ✅ | ✅ | — |
| **Jira REST API Doğrudan Kayıt + Xray/Zephyr Linkleme** | — | ✅ | — |
| **Keşifsel Test Oturum Özeti (Charter Raporu)** | ✅ (Temel) | ✅ (Ekip dashboard) | — |
| **Otomatik E2E Test Kodu (Playwright) Dönüştürme** | — | 🟡 Opsiyonel | İlk aşamada ana odak değil |
| **Canlı Mobil Cihaza Doğrudan USB/ADB Köprüsü** | — | 🟡 Opsiyonel | MVP'de dosya/log yükleme yeterli |

---

## 8. Başarı Ölçütleri (KPI'lar)

Projenin ekibe gerçek katma değer sağladığını pilot aşamasında şu somut metriklerle ölçeceğiz:
1. **Zaman Kazanımı:** Ortalama bir bug kaydı oluşturma süresinin **%60+ azalması** (ör. 12–15 dk → 2–3 dk).
2. **Kayıt Kalitesi:** Geliştiriciden *"tekrar üretilemedi / bilgi eksik"* gerekçesiyle geri dönen bug oranında belirgin düşüş.
3. **Güven ve Doğruluk:** Üretilen taslakların %80+ oranında büyük düzenleme gerekmeden kullanılabilir olması.
4. **Adaptasyon:** Pilot ekibindeki testçilerin aracı haftada düzenli olarak (ör. en az 3 gün / aktif test oturumlarında) gönüllü kullanması.

---

## 9. Doğrulanan Kurumsal Varsayımlar (Faz 1 Kapanışı)

Faz 1 sonunda ekibinizin gerçek ortamına göre şu kararlar netleştirilmiştir:
1. **Aktif Bulut LLM:** Henüz tek bir sağlayıcıya kilitlenilmiyor — **Azure OpenAI, Google Vertex AI ve AWS Bedrock** sağlayıcılarını destekleyen model-agnostik adaptör (artı geliştirme/demo için Mock mod) tasarlanacaktır.
2. **Jira Ortamı:** Mevcut iç uygulamalar **PAT (Personal Access Token)** ile çalıştığı için ana hedef **Jira Data Center / Server** (`Authorization: Bearer <PAT>`, REST API v2, **Jira Wiki Markup**) olarak konumlandırılır; esneklik için **Jira Cloud** (Markdown / REST API v3) ikinci profil olarak desteklenir.
3. **Tarayıcı Eklentisi Politikası:** Şirket bilgisayarlarında Chrome/Edge geliştirici modunda lokal eklenti (`unpacked`) yüklenebiliyor. Bu sayede **Chrome/Edge Side Panel eklentisi** ekibin ilk günden hızlı pilot yapmasına olanak tanır; aynı arayüzün tam sayfa **Evrensel Kanıt Paneli** modu ise Mobil ve API testlerini kapsar.

