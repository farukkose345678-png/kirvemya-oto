# @Kirvemya 7/24 Bulut Reels Otomasyonu (Cloudflare'sız, Saf GitHub Mimarisi) — Tasarım Dokümanı

**Tarih:** 2026-12-30  
**Hedef Hesap:** `@Kirvemya` (`Kirvem Ya`)  
**Telegram Botu:** `@KirvemBot`  
**GitHub Hesabı:** Faruk Kose (`muhammetyzc2925@gmail.com` — `ozetim` hesaplarından ve Cloudflare'dan tamamen bağımsız)  
**Maliyet Hedefi:** `0 TL / $0` (Bilgisayar tamamen kapalıyken 7/24 bulutta çalışma)

---

## 1. Amaç ve Kısıtlar

1. **Sıfır Cloudflare, Sıfır İş Hesabı:** Özetim ile ilişkili hiçbir GitHub veya Cloudflare hesabı kullanılmayacak. Tüm sistem yalnızca **Faruk Kose** kişisel GitHub hesabı, **`@KirvemBot`** Telegram botu ve (bağlandığında) **Instagram Graph API** üzerinde çalışacak.
2. **Bilgisayar Kapalıyken 7/24 Çalışma:**
   - Kullanıcı dışarıdayken telefondan `@KirvemBot`'a herhangi bir X (Twitter) video linkini (ister tek başına, ister alt satırda kendi başlığıyla) gönderir.
   - GitHub Actions bulut sunucusu Telegram `getUpdates` kuyruğunu okur, `1080×1920` Full HD `@Kirvemya` X şablonlu MP4 videoyu (`Chirp` font, `@Kirvemya` avatarı, `𝕏.com`, canlı geri sayım sayacı, ses ikonu ve `@kirvemya` watermark) bulutta üretir.
   - **Çift Mod Desteği:**
     - **Tam Otomatik Reels Modu (Meta Token Varken):** Videoyu geçici GitHub Release varlığı üzerinden resmi `graph.instagram.com/v21.0` API'sine gönderip `@kirvemya` Instagram hesabında Reels olarak yayınlar, geçici dosyayı 20 saniye sonra siler ve Telegram'dan *"Paylaşıldı ✅"* linkini + hazır videoyu gönderir.
     - **Telegram Hazır Video Teslim Modu (Meta Token Henüz Yokken veya `/video` Komutuyla):** Üretilen `1080×1920` hazır MP4 dosyasını doğrudan Telegram sohbetine gönderir; kullanıcı telefondan tek dokunuşla Reels olarak paylaşabilir.

## 2. Mimari (Saf GitHub + Telegram)

```
[Telefon: @KirvemBot (Telegram)]
        │  (Mesajlar Telegram sunucusunda güvenle tutulur; inline butonlar & komutlar)
        ▼
[GitHub Actions: Faruk Kose / kirvemya-oto]
   │  • Tetikleyiciler: Cron zamanlayıcı + workflow_dispatch
   │  • Durum & Kuyruk: Gizli GitHub Gist (queue, posted_ids, telegram_offset, refreshed_ig_token)
   │  • Tüm şifreler: GitHub Encrypted Secrets (kod içinde sıfır gizli bilgi)
   │  1. Telegram getUpdates ile yeni X linklerini ve buton tıklamalarını okur
   │  2. Headless Chrome + Chirp WOFF2 + FFmpeg ile 1080x1920 MP4 üretir
   │  3. Hazır MP4'ü Telegram'dan kullanıcıya gönderir VE (IG_ACCESS_TOKEN tanımlıysa)
   │     geçici GitHub Release URL'si üzerinden Instagram Reels olarak otomatik yayınlar
```
