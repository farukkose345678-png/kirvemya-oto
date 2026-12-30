# Kirvemya V2 — Instagram Video Kaynağı, AI Başlık Üretimi ve Telegram Onay/Red Tasarımı

**Tarih:** 2026-12-30  
**Durum:** Kullanıcı onayı bekliyor  
**Hedef Depo:** `farukkose345678-png/kirvemya-oto` (7/24 GitHub Actions Bulut, `0 TL`)

## 1. Amaç ve Neden (Intent & Why)
`@kirvemya` hesabında günde 10–15 Reels paylaşım temposunu beslemek için kaynakları yalnızca X (Twitter) videolarıyla sınırlamayıp **Instagram Reels videolarını** da aynı `1080×1920` `@Kirvemya` X şablonuna dönüştürmek. Instagram videolarında orijinal açıklamalar çoğunlukla hashtag/emoji çöplüğü olduğundan, kullanıcı başlık yazmadan boş attığında videoyu izleyip `@kirvemya`'nın doğal Türk X mizah dilinde başlık üretmek ve paylaşmadan önce Telegram üzerinden **Onay / Red** kontrolü sunmak.

## 2. Hedefler, Kapsam Dışı ve Kaçınılacaklar (Goals, Non-Goals & Anti-Goals)
- **Hedefler (Goals):**
  1. `@KirvemBot`'a gönderilen **Instagram Reels/Post linklerini** (`instagram.com/reel/...`, `instagram.com/p/...`) ve **direkt Telegram'a yüklenen/iletilen MP4 videoları** kabul etmek.
  2. **Akıllı Talimat & Influencer Etiketleme (`etiketle`):**
     - Kullanıcının link altına yazdığı not bir **talimat** mı (`etiketle`, `hesabı etiketle`, `hemen at ve etiketle`, `@hesap etiketle`) yoksa **doğrudan başlık** mı ayırt edilir; `"etiketle"` gibi komut kelimeleri **asla** şablona veya açıklamaya düz yazı olarak basılmaz.
     - Kullanıcı `etiketle` (veya `/etiketle`) dediğinde, Instagram Reels linkinden video sahibinin gerçek **`@kullaniciadi`** bilgisi otomatik çekilir (veya kullanıcı açıkça `@isim` belirttiyse o alınır).
     - **X şablonunun üstünde** sadece temiz tweet esprisi yer alır (Twitter şablon doğallığı bozulmaz); **Instagram tarafında** ise hem Reels açıklamasının alt satırına `@kullaniciadi` eklenir hem de Instagram Graph API `user_tags` ile videoya resmi kişi etiketi basılır (influencer'a bildirim gider).
  3. Kullanıcı sadece `etiketle` yazıp başlık yazmadıysa veya linki tamamen **boş** attıysa, ücretsiz **Google Gemini (`gemini-2.5-flash`)** multimodal API ile videonun görüntüsünü ve Türkçe sesini analiz edip `@kirvemya`'nın gerçek geçmiş postlarındaki üslupla **3 farklı tweet başlığı alternatifi** üretmek.
  4. Paylaşmadan önce Telegram'da video önizlemesiyle birlikte hem **şablon başlık seçeneklerini** hem **etiketlenecek `@kullaniciadi` bilgisini** gösterip **`[✅ 1]` `[✅ 2]` `[✅ 3]` `[❌ Reddet]`** inline butonları sunmak (kullanıcı kendi başlığını yazdıysa da tek **`[✅ Onayla]` `[❌ Reddet]`** ekranıyla son teyit alınır; yanıt/reply yazarak başlığı değiştirebilir).
  5. Onaylandığında saatlik kuyruğa (`10:00–00:00`) eklemek; `/hemen` ile atıldıysa onaylandığı döngüde anında `@kirvemya`'da yayınlamak. Reddedildiğinde iptal etmek.
- **Kapsam Dışı (Non-Goals):** Ücretli scraper/proxy abonelikleri, Cloudflare servisleri.
- **Kaçınılacaklar (Anti-Goals):** Yapay zeka kokan resmi cümleler, hashtag/emoji dolgusu (`#keşfet`), onaylanmamış yapay zeka başlığının kendi kendine Instagram'da yayınlanması.

## 3. Kısıtlar (Constraints)
- **Maliyet:** `0 TL` (Google AI Studio ücretsiz `GEMINI_API_KEY` katmanı + GitHub Actions ücretsiz bulut dakikaları).
- **İzolasyon:** `ozetim` hesaplarından ve Cloudflare'dan tamamen bağımsız; tüm sırlar `farukkose345678-png/kirvemya-oto` Encrypted Secrets içinde.
- **7/24 Çalışma:** Bilgisayar kapalıyken yalnızca telefon (Telegram) üzerinden tam yönetim.

## 4. Değerlendirilen Yaklaşımlar (Approaches)
1. **Yaklaşım 1 (Seçilen — 3 Başlık Önerili + Onay / Red Butonlu):**  
   Boş Instagram videosu geldiğinde Gemini videoyu izleyip `@kirvemya` dilinde 3 alternatif üretir ve Telegram inline butonlarıyla (`Onay 1/2/3` veya `Red`) kullanıcıya sorar. *Seçilme nedeni:* Yapay zeka videodaki ince espriyi kaçırırsa bayat başlığın hesaba gitme riskini sıfırlar, telefondan tek dokunuşla onaylanır.
2. **Yaklaşım 2 (Elenen — Tam Otomatik Sıfır Onay):**  
   Üretilen ilk başlığı sormadan şablonlayıp paylaşır. *Elenme nedeni:* Kontrolsüz/oturmayan espri paylaşma riski taşır.

## 5. Kullanıcı Kararları ve Uygulayıcıya Bırakılan Teknik Detaylar
- **Kullanıcı Kararları:** Yaklaşım 1 (paylaşmadan önce Telegram'da Onay / Red sorulması), birebir etiketsiz metin kullanımı, `/hemen` olmadıkça saatlik (`10:00–00:00`, günde 15 slot) kuyruk akışı.
- **Uygulayıcıya Bırakılan Teknik Kararlar (Builder's Calls):**
  - **Çift katmanlı Instagram video alımı:** `instagram.com/reel/<kod>` linkleri `kkinstagram.com` doğrudan medya yönlendirmesiyle indirilir; herhangi bir link kısıtına karşı kullanıcı videoyu direkt Telegram'a dosya/video olarak ilettiğinde Telegram Bot `getFile` API'si üzerinden (`20 MB`'a kadar) doğrudan alınır.
  - **Sıfır ek depolamalı onay bekletme:** Onay mesajı Telegram'a video önizlemesiyle (`sendVideo`) gönderildiğinde Telegram'ın döndürdüğü `file_id`, `3` başlık seçeneğiyle birlikte Secret Gist içindeki `pendingApprovals` tablosuna yazılır. Kullanıcı `[✅ 1/2/3]` tuşuna bastığında Instagram tekrar kazınmaz; doğrudan kaydedilen Telegram `file_id` indirilip `1080×1920` X şablonuna basılır.
  - **Mevcut X linkleri:** Düz X linki yine doğrudan kendi metniyle kuyruğa (`/hemen` ise yayına) girer; istenirse başına `/onay` eklenen X linkleri de aynı Onay/Red ekranına düşürülebilir.

## 6. Sıfır Beklemeli Anlık Tetikleyici (Google Apps Script Webhook Köprüsü)
- **Sorun:** GitHub Actions `*/10` zamanlayıcısı tek başına mesajları 0–10 dakika gecikmeyle görür.
- **Çözüm (`0 TL`, Cloudflare yok):** `muhammetyzc2925@gmail.com` Google hesabında çalışan 30 satırlık **Google Apps Script Web App (`/exec?key=<WEBHOOK_SECRET>`)** Telegram `setWebhook` adresine bağlanır:
  1. Sadece `?key=<WEBHOOK_SECRET>` doğrulamasından geçen ve `chat.id / from.id === 5715100649` olan mesaj/buton tıklamalarını kabul eder (`doPost` değer döndürmeden biter → Telegram'a temiz `HTTP 200 OK` döner, `302` hatası oluşmaz).
  2. `LockService` kilidi altında gelen Telegram `Update` paketini Secret Gist içine `inbox_<update_id>.json` olarak ekler (arka arkaya 15 link atılsa bile hiçbir mesaj kaybolmaz).
  3. Aynı saniyede Telegram'dan anlık geri bildirim (`"⚡ Aldım kanka, hemen hazırlıyorum..."` veya buton bildirimi) döner ve `workflow_dispatch` ile GitHub Actions bulutunu **0 saniye gecikmeyle** ateşler.
  4. GitHub Actions `runCycle` başladığında Secret Gist'teki tüm `inbox_*.json` paketlerini sırayla işleyip temizler (`null` ile siler); `pollOwnerUpdates` ise webhook aktifken (`409 Conflict`) hata vermeden sessizce geçer. Saatlik zamanlayıcı da `10:00–00:00` kuyruk paylaşımları için çalışmaya devam eder.
