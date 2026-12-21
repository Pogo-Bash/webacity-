# webacity art: contract

Clay-toy renders used as accents in the editor UI only (never behind the
timeline). Built by `art/webacity/build_art.py` (headless Blender, procedural,
fixed seeds), converted by `tools/convert-art.mjs` (sharp).

Palette: Catppuccin Mocha. Shell surface0, label peach, accents mauve, raised
waveform base/crust. Lights: warm peach key, mauve rim from behind, soft fill.
Transparent film. Cycles on Metal + OIDN.

| id        | master (art/webacity/out/) | used for                              | web files (public/art/)                    | budget |
|-----------|----------------------------|---------------------------------------|--------------------------------------------|--------|
| cassette  | cassette.png 1600x1200 RGBA | empty state hero (no tracks)          | cassette-{480,960}.{avif,webp}             | 960 AVIF <= 50 KB |
| icon      | icon.png 1024x1024 RGBA     | brand mark in top bar, favicon        | icon-{64,128}.{avif,webp}; ../favicon.png (64), ../apple-touch-icon.png (180) | 128 AVIF <= 8 KB |

Page code uses:

```html
<picture>
  <source type="image/avif" srcset="/art/cassette-480.avif?v=1 480w, /art/cassette-960.avif?v=1 960w" sizes="(min-width: 768px) 420px, 70vw">
  <img src="/art/cassette-960.webp?v=1" srcset="/art/cassette-480.webp?v=1 480w, /art/cassette-960.webp?v=1 960w" sizes="(min-width: 768px) 420px, 70vw" width="960" height="720" alt="" decoding="async">
</picture>
```

The cassette is framed with the object centred, about 10% margin, 4:3.
The icon is square, the object fills about 80%, readable at 32 px.

Commands:

```
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P art/webacity/build_art.py -- --preview   # small, low samples
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P art/webacity/build_art.py               # final masters
node tools/convert-art.mjs
```
