# Lacivert (#141C28) + "Takip et" Şablon Güncellemesi Tasarımı

## Amaç ve Neden
Beyaz (`#FCFCFC`) arka planlı ve sağ üstte `X.com` yazan şablon gece karanlık modda Instagram Reels kaydıran izleyicinin gözünü yorduğu ve dikey (`9:16`) videolar `1080px` yükseklik sınırı nedeniyle ekranda küçük kaldığı için izlenme tutma oranı düşüyordu. `@kirvemya` hesabının daha önce yüksek etkileşim alan klasik Twitter şablonuna (`#141C28` lacivert arka plan, 3 noktasız beyaz `Takip et` hap butonu, kalın beyaz metin ve tam boy dikey video alanı) kalıcı geçiş yapılacak.

## Hedefler ve Kapsam Dışı
- **Hedefler:**
  - Arka planı hem HTML katmanında hem FFmpeg `pad` filtresinde kalıcı olarak `#141C28` yapmak.
  - Beyaz şablon modunu ve sağ üstteki `X.com` logosunu tamamen kaldırmak.
  - Sağ üste **3 noktasız** beyaz (`#FFFFFF`) dolgulu, koyu (`#0F1419`) kalın yazılı **`Takip et`** hap butonu yerleştirmek.
  - Üstteki tweet metnini `#FFFFFF` kalın (`700` Chirp) fontla çizmek ve satır kırmayı `700` ağırlıkla ölçmek.
  - Dikey (`9:16`) videolarda video kartının tam genişliği (`884px`) koruyarak `1464px` yüksekliğe kadar büyümesini ve görüntüyü sündürmeden (`force_original_aspect_ratio=increase` + `crop`) doldurmasını sağlamak; çok satırlı uzun metinlerde toplam yüksekliğin `1920px` tuvali aşmamasını korumak.
- **Kapsam Dışı / Anti-Hedefler:**
  - Beyaz mod veya tema seçme komutu eklenmeyecek.
  - `Takip et` butonunun yanına `•••` üç nokta eklenmeyecek.
  - Görüntü en-boy oranı sündürülmeyecek (`setsar=1` ve orantılı ölçekleme zorunlu).

## Yaklaşımlar
1. **Tek Kalıcı `#141C28` Şablon + Orantılı Tam Boy Video Alanı (Seçilen):** `src/renderer.mjs` içinde `THEME_BG_HEX = "#141C28"`, `computeLayoutBounds` içinde `maxVidH` tavanı `1464px` (`topMinMargin = 168`, `bottomMinMargin = 66`) ve FFmpeg `buildVideoFilterComplex` yardımcısında `scale=W:H:force_original_aspect_ratio=increase:flags=lanczos,crop=W:H` kullanımı. Hem dikey hem yatay videolarda sıfır sündürme ve maksimum ekran kullanımı sağlar.
2. **Çift Tema (`/beyaz` + Lacivert):** Kullanıcı beyaz modun tamamen kaldırılmasını istediği için elendi.
