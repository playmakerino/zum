# pattern-mockup.html

Dev tool: tile a pattern image onto garment mockups (flatlay + on-model) in the browser. Single-file HTML, no build, no server. Sister files [`zum_prd_form.html`](zum_prd_form.html) (production form) and [`pattern-mockup-v2.html`](pattern-mockup-v2.html) (testing page) carry the same byte-identical compositor engine (see [Shared block](#shared-block)).

## What it does

Pick a garment, load a pattern PNG/JPG/WebP, pick a print layout (all-over, or body + rest), trim colour and motif size → **Generate** composites the print into the fabric panels of each selected photo and renders the shots. **Download PNGs** saves them.

Nothing hits the network except loading the mock photos + panel maps from the Shopify CDN.

## UI controls

| Control | Effect |
|---|---|
| **Pattern file** | The tile image. Decoded once; feeds swatch scan + every compose. |
| **Pattern ID** | Optional, file names only: downloads are named `[patternid-TYPE_mockupid].png`; empty → derived from the pattern file name. Editing it renames finished images. |
| **Product** | One button per `GARMENTS` key (romper, pajama, menPajama, womenPajama, blanket, sleepbag, blanketHoodie, sweatshirt, zipHoodie, menTshirt, womenSweatshirt, kidTshirt, womenTshirt, compressionSocks), labelled from `GARMENT_LABEL` (missing → the key). |
| **Gender** | Boy / Girl / All. Filters which model photos show. Auto-derived from trim hue until the user picks manually. Disabled+greyed ("All models are unisex") when no model photo of the garment is boy/girl, i.e. every garment but the kids pajama. |
| **Print layout** | **All-over**: the pattern repeats over every panel (middle of the file on the middle of panel 1, the others kept apart at the seams). **Body + rest**: the pattern centred on the body panel (map R = 20), every other fabric panel takes the background colour or a second pattern. Greyed out for products with no separate body panel (`NO_PLACEMENT`), which print all-over. Layout + rest kind are remembered in the browser; the second pattern is not. |
| **Body print size** | Body + rest only: 30–100 % of the body width (default 75 %). |
| **Background color / Second pattern** | Body + rest only: what the rest of the garment takes. Background color has an Auto button (the pattern's background colour). |
| **Motif size** | 0.5×–2× slider, multiplies the print file size of each photo's json. In Body + rest it only scales the second pattern (nothing on a solid rest). |
| **Trim color** | Colour picker + hex box. Empty → keep the mock's own trim. Auto-filled from the pattern's dominant hue on load. |
| **Generate / Download PNGs** | Compose + render, then export. |
| **Select all / Clear** | Which photos Generate renders (at least one). |

## Garment data (page-local)

`GARMENTS`, the `V()` helper, `FLAT_KEYS`, `CDN`, and the model-pick helpers live in the `// ===== GARMENT DATA =====` block, **not** the shared block. This dev tool lists every garment and view (14 garments, several with more than one flatlay); the production form keeps romper + kids pajama only, one flatlay each (`flat:` singular).

Structure:

```js
garment: { bodyRef?, flats:[ V(mock, map), ... ], models:[ V(mock, map) | PSD(name), ... ] }
```

- `flats` = flatlay view(s); `models` = on-model photos.
- **Since 2026-12-22 every view is mock + map + json; `r`, `bc`, `br` and the lines and dots on the map are gone from the engine and from all three pages (2026-12-23); a view without a json is an error.** `V(mock, map)` = an older photo with `mock-json/<view id>.json`; `PSD(name)` = `psd-packs/<name>/`. All numbers of a photo are in its own json, nothing is shared per product (user, 2026-12-23; before that `PRINT_SIZES` in `pattern-mockup.html`): `files` = what lies on each print file, `Sz.Wdth` of the panels = print file size, `SoLd.Trnf` = the body print's box, one per print position (`default`, `collar`, `heart`).
- One mesh per panel, the body included: the body print is only a box (`SoLd.Trnf`) on the body panel's print file. A photo with a larger body print (`pajama-boy-2`, `pajama-girl-5`, `pajama-girl-6`) has a larger box, not a mesh of its own (user, 2026-12-23).
- `collar` and `heart` of the older photos are the numbers the user set by eye in the old tuner (commits `9bbef00`, `fb9843b`, `fb10a75`), carried into the json on 2026-12-23. Do not recompute them by formula.
- **Inside of the collar (map id 6):** an ordinary pattern panel for the engine. Its look is in the json: the mesh is mirrored, `Opct` 40 (layer opacity, percent) over `under` [210,210,210].
- **One photo on its own (`print-area-tuner.html`, which edits single photos only):** print file size and body print size in % of the width of the body's mesh (4000 px in every json; 100% = the file covers it once; until 2026-12-23 the scale was 400), body print position counted from the middle of the chest on the print file (0, 0). No r, bc, br, also not as labels (user, 2026-12-22). Copy gives one line per photo, `node apply-photo-numbers.js lines.txt` writes it into `files` of the photo's json; every print position (`default`, `collar`, `heart`) has its own place and size, changing one leaves the others (user, 2026-12-23), the mesh is untouched. Running `map-to-json-fit.py` or `psd-pack.py` again for a photo overwrites its json, these included.
- **A new photo from a designer's .psd (the user hands the .psd to Claude, Claude makes the json, 2026-12-23):**
  1. `python psd-pack.py "<mockup.psd>" psd-packs/<name>`. A stop names the layer it cannot carry over: tell the user what the designer has to change.
  2. Check who is who in its output and by looking at map.png: panel 1 = the body (print file named exactly `Front`), 9 = trim (a smart object in one flat colour), the rest = pattern. A WARNING, a sleeve taken for trim or a missing panel: ask the user, do not guess.
  3. Add `PSD('<name>')` to the product in `GARMENTS`, render all-over and, when the print file is `Front`, Body + rest in the 3 print positions; show it to the user next to the .psd.
  4. The body print's box is only a start (the print file size starts as in the .psd): the user sets both in the tuner, `apply-photo-numbers.js` writes the Copy lines.
  5. For ssshub: mock.jpg, map.png and set.json of that photo.
- **Print file size, the only size (user, 2026-12-23):** the uploaded pattern always fits the print file, as when a smart object's content is replaced in Photoshop; there is no pattern size (`Scl`) and no `phase`. The number is `Sz.Wdth` of the panels, in px of the mesh (warp `bounds`, 4000 x 4800): 4000 = the file covers the mesh once = a photo from a .psd; the tuner shows it / 10 as Print file size. Below that the file lies smaller around the middle of the mesh and repeats past its edges, which Photoshop does not do by itself.
- **One fabric for every product (user, 2026-12-23):** the requirement is that a motif has the same size on every photo of the same product (the owner's correction, same day); one size in cm across all products is not required, and the 65 cm print file below is only how the numbers were chosen. Standard = kids pajama, unchanged: the print file is about 65 cm wide. The other 119 older photos were set to that from the store's size charts (garment length on the photo against its length on the chart: men M, women M, kids 4T, romper 6-12M, sleep bag M, blanket hoodie kid / adult); photos where the garment is cropped take the middle value of their product. By eye, less certain: blankets, zip hoodies, blanket hoodies, close-ups of pants, and socks (43 cm long). A new photo: file width = 65 cm at the scale of the photo. One file (65 x 78 cm) is then smaller than men's and women's legs, sleep bags, blankets and some tops: 32 photos show the file's edge, and a pattern whose edges do not join shows a cut there. Uploaded patterns are seamless (user, 2026-12-23), so the repeat runs on like fabric from a roll; do not enlarge the file for this. The mesh itself must cover the whole piece, else its edge is smeared over the rest: `blanket-2`, `blanket-7`, `pajama-boy-2` got a larger mesh (corners and `bounds` by the same factor, `Sz` unchanged).
- **A pair of socks, one nearer than the other (user, 2026-12-23):** as in mk-socks.psd both share one file size (`Sz` 4000 x 4800) and the difference is in the mesh: the far sock's mesh takes more of the file (`quiltSliceX`, `quiltSliceY` spread by 1/k around the middle of the file; corners and shape unchanged, so the sock stays covered). Done on `compression-socks-4` (k 0.82), `-7` (0.88), `-13` (0.74), k = far / near sock width measured on the photo; on the other 13 sock photos the two are about equally near.
- **The same piece seen twice: the json places the file (user, 2026-12-31).** A json with `"start":"mesh"` is laid by `meshStart`, not `placeFile`: on every panel the middle of the file sits on the middle of the mesh's box, as a Photoshop layer lies, so where the file is on a panel is read from the mesh alone. Only the 16 compression-socks photos carry it: the two socks of a pair are one piece seen twice, and `placeFile` kept them apart like two pieces at a seam. Their meshes were moved by `socks-place-in-json.py` so that the middle of the file is the middle of each sock (measured per pixel from the engine's own tables); a sock seen from its other side (the toe points right when the cuff is up: `FACE_R` in the script, judged by eye) takes the next strip of the file, one sock's width on, so the two faces meet at the back of the leg. A front view counts as the first face. Moving a mesh = adding to its `quiltSliceX/Y` (Split Warp) or dragging `Trnf` along its own axes (Free Transform only). A new socks photo: build its json as usual, measure it (the middle and width of each sock on the file), add it to `FACE_R` if needed, run the script once.
- **Every other photo: one way to lay the print file (user, 2026-12-23):** every photo, from a .psd or not: its middle on the middle of the body, every other panel where the two sides of its seams are as far apart on the file as they can be (`placeFile`; user, 2026-12-23: the print must never carry on across a seam). A panel that fits the file lies whole inside it, as in Photoshop, so the file's edge never cuts it; a panel larger than the file (25 photos) takes as little of the repeat as it can, and one with no room to move is placed anywhere when its seam would match. `start` 'map' of the older json is no longer read (only 'mesh', above). The second way, a photo from a .psd with every panel where the designer put it, was taken out of the engine on 2026-12-23 (no photo of the dev tool or the form used it); how it worked is kept in Claude's local memory (`psd-file-placement-removed`).
- The 131 files in `mock-json/` were computed from the old map, r, bc, br: `map-to-json-dump.js` (engine coordinates per panel) then `map-to-json-fit.py` (one Photoshop mesh per panel). A new photo comes from a PSD through `psd-pack.py`. `map-to-json-dump.js` needs an old page (`git show 538ebd2:compositor/pattern-mockup.html`), and their output lacks the tuned `collar` / `heart` and the collar lining. Running them again overwrites the photos below, so copy only the ones you mean to change: `compression-socks-7` was turned 180 degrees in the json after the fit (the photo is the `-up` file, 2026-12-22); `compression-socks-8` (Moc0122) comes from the designer's Moc0122.psd since 2026-12-31 (`-v2` files: warped meshes, panel 2 = lower left sock, 3 = right sock, `Sz` 4190 so the right sock keeps the motif size it had, then placed as in `socks-place-in-json.py`, and the right sock's print moved 137 mesh px towards the toe so that both socks carry the same part of the file at the heel; user, 2026-12-31); `women-tshirt-5` (KAN-TSW-05) needs `kan-tsw-05-curve.js` in between, else its chest comes out flat; `romper-1` (KAN-BVI-01) has its body (panel 3) on the designer's mesh from ZIPPY.psd, the same photo, scaled and shifted onto ours (2026-12-23): the fitted mesh folded over itself at the hip and tore the print; `pajama-boy-1`, `pajama-girl-2`, `pajama-girl-7`, `pajama-men-3`, `romper-2`, `romper-4`, `romper-10`, `women-tshirt-1` keep the first fit, which is closer to the old look than the current script's; sizes changed in the tuner live in the json too.
- **Speed (2026-12-22, same pixels as before):** `last` keeps the mock's pixels and fold field of the last photo only, so a second render of it does not redo them; `preload` fetches the next photo while the current one is drawn.
- **`mock`** = original photo. **`map`** = panel map (traced on the photo pixels via SAM + colour threshold, so it aligns exactly). Both on the Shopify CDN with `?v=` cache-bust.
- Filename gender: `-boy-` / `-girl-` in the model name → that gender; else unisex (`null`). `modelsFor(g, sel)`: neutral → all; boy/girl → that gender + unisex.

## Compose pipeline (per view)

1. `analyzeGarment(spec)`: one pass over the map, cached (LRU 6): panel id per pixel, garment box, fabric white `Fref` (p95 per channel), and the edge coverage / edge panel for every panel incl. the trim. Then the photo's json gives the place of every pixel on its panel's print file.
2. `J = printJob(G, {scale}, pat, opt, position)` lays the print file as the json says; `compose(J.G, pat, J.size, trim, J.o)`: raster the pattern to `size × mockW`; build the fold-displacement field (box blur of the mock luminance, `DISP_BLUR` 8 px) over the garment box; for each fabric pixel, shift the sample point along the luminance gradient (up to `DISP_AMP` 12 px, print compressed on fold flanks), map it through the panel's mesh from the json, bilinear-sample the tile, multiply by `mock/Fref`, keep the mock for the non-fabric share of an edge pixel (coverage `cov` measured in `analyzeGarment` from a smoothed raster of the map: R / (id×20) where the 3×3 neighbourhood touches id 0; inside the fabric coverage is exactly 1, so no halo next to a white cord or a hand); the trim (id 9) goes through the same path with the flat trim colour as its "print"; downscale by `SS`. Returns a canvas.

### Map encoding

Red channel `/ 20` → panel id:
- `0` = background (incl. skin/hair)
- `1..8` = fabric panels
- `9` = trim
- `6` = inside of the collar (twirl dress on the v2 page: the wrong side of the cloth in the sleeve and the hem folds)

Lines and dots on older maps (green or blue `≥ 250`) are not read any more.

The map must be fetched as **PNG** (`loadPng`), never let the CDN serve WebP or JPEG: 4:2:0 chroma subsampling bleeds sharp id edges and corrupts panel ids. `loadPng` puts `format=png` in the CDN URL; the `Accept: image/png` header alone is not enough (on 2026-12-01 it got a JPEG for 71 of 80 maps).

### Trim rendering

Since 2026-09-17 the trim has no rules of its own. Every mock's trim was re-shot as the same plain white fabric as the body (the coloured rib trim erased offline, see the `image gen` project), so the chosen trim colour is simply multiplied by `mock/Fref` like the print on a fabric panel, with the same sub-pixel edge coverage. An edge pixel touching fabric and trim samples the fabric (the print reaches the seam); only a pixel touching trim alone takes the trim colour. Trim colour empty → the mock's own (white) trim stays. The old `Lref` / low-pass `tlo` / knee / floor / ceiling machinery, built for coloured glossy rib, is gone.

### Key constants

`OUT_AREA` ~1900px wide · `SS` 1.3 supersample · `DISP_AMP` 12 / `DISP_BLUR` 8 / `DISP_GREF` 3 fold displacement. Edge softness has no constant: it is the map's own sub-pixel coverage.

## Pipeline vs Photoshop

Every step in run order, with the closest Photoshop operation. Steps 6 and 10 have no direct equivalent.

| # | Engine step | Photoshop equivalent | Difference |
|---|---|---|---|
| 1 | Raster the mock at `OUT_AREA × SS²` (SS 1.3) | Image Size up before working, back down at the end | Edge anti-aliasing only, not a sharpen |
| 2 | Read the map PNG: R/20 = panel id (9 = trim) | One layer mask per panel | - |
| 3 | Mesh of each panel from the json | Smart object: corners (`nonAffineTransform`) + Warp | Same fields |
| 4 | `Fref` = p95 fabric white per channel | Levels: "Set White Point" eyedropper on the brightest fabric | Normalises the mock to white before Multiply, so a warm/pink photo does not tint the print |
| 5 | Raster the print file at its size in the json (`Sz.Wdth`) and lay it (`placeFile`; a json with start 'mesh': `meshStart`) | Replace Contents of the smart object | Smaller than the mesh: the engine repeats it, Photoshop does not |
| 6 | Displace along the **gradient** of the mock luminance blurred 8 px, up to 12 px | Filter > Distort > Displace with a map = mock desaturated + Gaussian Blur 8 | PS Displace shifts by the luminance **value**; the engine shifts by its **slope**, because a value-driven shift slid the whole print diagonally |
| 7 | Bilinear sample | Bilinear / Bicubic interpolation in Transform | - |
| 8 | `Opct` over `under` (inside of the collar) | Opacity of the smart object layer over a grey fill | - |
| 9 | Tone: `print × mock/Fref`, capped at 1 | Blend mode **Multiply** (after the Levels in step 4) | Multiply only, nothing else |
| 10 | Soft edge: blend the mock in by `cov` read from the smoothed map raster, only where a pixel touches background / skin (fabric and trim alike) | Anti-aliased mask, **no** Feather | A feathered / blurred mask caused a bright rim next to a white cord; dropped |
| 11 | Trim: chosen colour × `mock/Fref`, same edge coverage as a fabric panel | Solid Color fill layer, Multiply, clipped to the trim mask (after the Levels in step 4) | Works because the mock's trim is now the same white fabric as the body; no Levels / Curves on the trim any more |
| 12 | Downscale to `W/SS` | Image Size down, Bicubic | - |

Measured and dropped on 2026-09-16: a Photoshop-style shadow layer (Linear Burn 0.25) and a high-pass Soft Light 0.8. They moved 6–13 levels in the folds and 2 levels for the Soft Light, invisible at normal size, so tone stays a plain Multiply.

## Shared block

Between `// ===== SHARED BLOCK` and `// ===== END SHARED BLOCK =====` is the compositor engine, **byte-identical** in this file, `zum_prd_form.html` and `pattern-mockup-v2.html`.

- Edit the engine **only here** → `.\sync-shared.ps1 -Push` copies it into the form and v2 → commit **all three files**.
- `.\sync-shared.ps1` (no flag) diffs the form's and v2's copy against this file, exit 1 if either differs. Run before committing any of the three.
- The block never touches the DOM or page state: it reads images and returns pixels.
- Page-local UI (controls, generate loop, download) lives after `// ===== END SHARED BLOCK =====`.

## Verify

Do not screenshot / self-test in the preview: the preview auto-refreshes on the user's machine.

- Refactor with no intended output change: `node regress-engine.js run <page> before.json` on the committed version → edit → `run ... after.json` → `compare before.json after.json` must print `IDENTICAL`. Runs from before 2026-12-23 are not comparable.
- Render a shot to inspect: `node regress-engine.js render <page> <outdir> [key] [overrides.json]`.

## Related files

- [`zum_prd_form.html`](zum_prd_form.html): production form, same engine.
- **Views made from a PSD: mock + map + json.** Steps and rules: "A new photo from a designer's .psd" above. The view is `PSD('<name>')` in GARMENT DATA. Engine: "views with a json" at the end of the SHARED BLOCK (`printJob` before `compose`). Colour, shading and folds are the same as for every other view. `pattern-mockup-v2.html` reads the same json files as this page since 2026-12-23 (its inline trial sets are gone).
- [`pattern-mockup-v2.html`](pattern-mockup-v2.html): testing page: same engine (kept equal by `sync-shared.ps1`), renders each view as production does; its `GARMENTS` holds only the views under test.
- [`sync-shared.ps1`](sync-shared.ps1) · [`regress-engine.js`](regress-engine.js)
