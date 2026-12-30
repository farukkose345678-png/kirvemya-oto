# Lacivert (#141C28) + Takip Et Template Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the white `#FCFCFC` / `X.com` Reel template with the permanent `#141C28` navy template featuring a 3-dotless white `"Takip et"` pill button, bold white caption typography, and full-height (`up to 1464px`) distortion-free vertical video layout.

**Architecture:** Extract pure layout, theme constants, overlay HTML builder, and FFmpeg `filter_complex` builder in `src/renderer.mjs` so unit tests verify exact colors (`#141C28`, `#FFFFFF` `"Takip et"` button, zero `X.com` / three-dot elements), vertical vs landscape bounds, and distortion-free FFmpeg scaling/cropping before running a real headless Chrome + FFmpeg render test.

**Tech Stack:** Node.js 24 ESM, `node:test`, Headless Chrome/Chromium Canvas 2D (`Chirp` WOFF2), FFmpeg.

**Spec:** `docs/superpowers/specs/2026-12-30-lacivert-takip-et-template-design.md`

## Global Constraints

- Background color MUST be `#141C28` in both Canvas overlay and FFmpeg `pad` filter; `#FCFCFC` white mode MUST NOT remain anywhere in `src/renderer.mjs`.
- Header top-right MUST render a solid `#FFFFFF` pill button with `#0F1419` bold `"Takip et"` label and NO three-dot (`•••`) icon and NO `X.com` logo/text.
- Vertical `9:16` videos (`720x1280`) with short captions (`1-2` lines) MUST expand to full `884px` card width and `>= 1400px` height (`<= 1464px`), using aspect-preserving `force_original_aspect_ratio=increase` + `crop` in FFmpeg so video pixels are never stretched.
- Long multi-line captions (`10-16` lines) MUST shrink `vidH` (and bound vertical crop to `<= 15%` overscan) so `vidY + vidH <= 1880` and all dimensions stay even integers (`% 2 === 0`).

## Review Focus

- Vertical `9:16` video (`720x1280`, 2-line caption): fills `vidW === 884` and `vidH >= 1400` without exceeding `1854` bottom Y, and FFmpeg filter uses `force_original_aspect_ratio=increase` + `crop=884:<vidH>` + `color=#141C28` instead of stretching aspect ratio.
- Landscape `16:9` video (`1280x720`, 1-line caption): keeps `vidW === 884`, `vidH === 498`, optically centered vertically, with zero content crop.
- Very long `16`-line caption on vertical video (`720x1280`): never overflows `1920px` canvas (`vidY + vidH <= 1880`), keeps even dimensions, and caps width so overscan crop never exceeds `15%`.
- Bold `700 35px "Chirp"` caption measurement: Canvas measures line wrapping with `700` font weight (matching the drawn weight) so bold Turkish characters (`Ş, Ğ, İ, Ö, Ü, Ç`) never clip past the right margin.
- End-to-end headless Chrome + FFmpeg render smoke test: produces a valid `1080x1920` MP4 whose sampled top-left background pixel is `#141C28` (within YUV420p tolerance `±6`).

---

### Task 1: Permanent `#141C28` Lacivert + `"Takip et"` Full-Height Renderer

**Files:**
- Modify: `src/renderer.mjs`
- Create: `tests/lacivert-template.test.mjs`

**Interfaces:**
- Produces:
  - `THEME_BG_HEX = "#141C28"`
  - `computeLayoutBounds({ srcWidth, srcHeight, lineCount, W = 1080, H = 1920 }) -> { startY, vidX, vidY, vidW, vidH, avatarSize, captionLineHeight, gapAvatarToText, gapTextToVideo }`
  - `buildOverlayHtml({ W, H, srcWidth, srcHeight, totalCountdownStart, timerFrameCount, tweetText, avatarBase64, chirpRegularB64, chirpMediumB64, chirpBoldB64 }) -> string`
  - `buildVideoFilterComplex(layout) -> string`
  - `renderKirvemyaReel({ tweetId, captionText, videoUrl, videoPath, outputMp4Path, workDir, fetchImpl }) -> Promise<{ outputMp4Path, durationSec, sizeBytes }>`

- [ ] **Step 1: Write failing tests in `tests/lacivert-template.test.mjs`**

Test:
1. `THEME_BG_HEX` equals `"#141C28"`.
2. `computeLayoutBounds` expands `720x1280` vertical video with 2-line caption to `vidW === 884`, `vidH >= 1400`, `vidY + vidH <= 1860`, even integers; keeps `1280x720` landscape at `vidW === 884`, `vidH === 498`; and caps 10-line vertical video width so overscan ratio `(vidW / (720/1280)) / vidH <= 1.16`.
3. `buildOverlayHtml` contains `#141C28`, `"Takip et"`, `700 \${captionFontSize}px` before `measureText`, and does NOT contain `#FCFCFC`, `.com`, or `showMoreDots`.
4. `buildVideoFilterComplex` contains `force_original_aspect_ratio=increase`, `crop=`, and `color=#141C28` (never `#FCFCFC`).
5. End-to-end `renderKirvemyaReel` on a generated 1-second `360x640` synthetic FFmpeg MP4 renders a `1080x1920` output MP4 whose `(30, 30)` pixel RGB matches `#141C28` within `±6` YUV420p tolerance.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/lacivert-template.test.mjs`
Expected: FAIL (`THEME_BG_HEX` / `buildOverlayHtml` / `buildVideoFilterComplex` not exported and old `maxVidH = 1080`).

- [ ] **Step 3: Implement permanent `#141C28` + `"Takip et"` + full-height layout in `src/renderer.mjs`**

Update `computeLayoutBounds`, extract `THEME_BG_HEX`, `buildOverlayHtml`, and `buildVideoFilterComplex`, and wire them into `generateOverlayAndTimerFrames` and `renderKirvemyaReel`.

- [ ] **Step 4: Run full test suite to verify everything passes**

Run: `npm test`
Expected: PASS (`0` failures across all test files).

- [ ] **Step 5: Commit**

```bash
git add docs/superpowers/specs/2026-12-30-lacivert-takip-et-template-design.md docs/superpowers/plans/2026-12-30-lacivert-takip-et-template.md src/renderer.mjs tests/lacivert-template.test.mjs
git commit -m "feat(renderer): switch permanently to #141C28 lacivert Takip et full-height template"
```
