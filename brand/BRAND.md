# Print Calculator — brand

## Name and tagline
- Name: **Print Calculator** in the tab, the app bar, the Orca Cloud listing, the README and the images. The repository, the package and release titles keep the full "Orca Print Calculator". Never "OrcaCalc" or "Orca Calculator"; "Orca" alone refers to OrcaSlicer.
- One line en: **Price every plate: filament, energy, labour, fees and margin.**
- One line pt-BR: **Preço de cada placa: filamento, energia, mão de obra, taxas e margem.**
- Image headline en: Price every print. pt-BR: Calcule o preço de cada impressão.
- Signature: "by bloodf". No umbrella name for the six plugins.

## Voice
Workshop-precise, plain, numerate. Says what the number is and where it came from. Short sentences, active verbs, units always shown. pt-BR uses the imperative ("Precifique", "Envie"), not the formal "o usuário". No hype ("revolutionary", "powerful"), no exclamation marks, no AI talk. No emoji in the UI or inside sentences; the README has one per section heading and one per plugin in its title and in the six-plugin table. Money and grams are the heroes; the copy stays out of their way.

## Palette
Since 0.5.0 the plugin is lime, the accent it has in the Orca UI foundation 4 family (each sibling plugin has its own). The suggested price is the hero, in the accent. Amber is for warnings only: a partial price, a missing value, a stand-in price.

| Token | Hex | Use |
|---|---|---|
| Deep green | `#446600` | The app band (same in both themes), fills under white text |
| Lime | `#B9DC6C` | Rules, bars, text and the price on graphite (dark-theme counterpart of deep green) |
| Graphite | `#2B2B2B` | Dark surface for marketing images; text on light |
| Off-white | `#FAFAFA` | Light surface; text on dark |
| Muted (dark) | `#A8A8A8` | Secondary text on graphite |
| Muted (light) | `#5C6664` | Secondary text on off-white |
| Warning amber, light | `#7A4F00` | Warnings on light surfaces only (from the shared palette) |
| Warning amber, dark | `#F3CC70` | Warnings on dark surfaces only (from the shared palette) |

Brand values above are for assets and docs. The plugin UI takes every colour from the shared foundation (`@orca-plugins/ui-foundation`, `--oui-*` tokens) with the `lime` accent (`installOrcaUI(app, locale, "lime")` in `ui/src/orcaUi.ts`); it writes no colour of its own.

### Contrast (WCAG 2.x, computed)
| Pair | Ratio | Verdict |
|---|---|---|
| `#2B2B2B` on `#FAFAFA` (and reverse) | 13.57 | AAA text |
| `#446600` on `#FFFFFF` | 6.67 | AA text |
| `#446600` on `#FAFAFA` | 6.39 | AA text |
| `#FFFFFF` on `#446600` | 6.67 | AA text (the app band) |
| `#B9DC6C` on `#2B2B2B` | 9.11 | AAA text |
| `#B9DC6C` on `#343434` | 8.01 | AAA text |
| `#A8A8A8` on `#2B2B2B` | 5.95 | AA text |
| `#5C6664` on `#FAFAFA` | 5.68 | AA text |
| `#7A4F00` on `#FFFFFF` | 7.13 | AA text |
| `#446600` on `#2B2B2B` | 2.12 | **Fail** — never use deep green on dark |
| `#B9DC6C` on `#FFFFFF` | 1.55 | **Fail** — never use lime on light |

### UI rules (plugin CSS)
- No colour literals in `ui/src`: use `--oui-*` tokens (`--oui-primary` for the accent, `--oui-warning` for warnings), or `.orca-dark` for anything else. Never `light-dark()`. `ui/tests/themeContrast.test.ts` checks the pairs from the shared palette.
- Price figure: the hero readout in the accent band, one per screen. A partial price leaves the band for the warning tint and is marked incomplete; a loss takes the danger tint.
- The printed quote is the customer's document: white paper, the shop's own logo and rule colour (Settings, Quote sheet), ink text. It does not use the plugin's palette.

Rule of thumb: on light, green text is `#446600`; on dark, it is `#B9DC6C`.

## Typography
- Listing, social and README images: the name and headline are part of the generated image (a Manrope-style semibold). They are never retyped over it; a new headline means a new image.
- Plugin UI: Manrope, embedded by the shared foundation (`@orca-plugins/ui-foundation/src/fonts`, a `data:` font allowed by the page policy `font-src data:`). Tabular numerals for money and weights.

## Logo
Use the same green calculator in both themes. The white keypad, yellow key, green background and rounded transparent corners are part of the artwork. Keep the original proportions and colours.
- The SVG master is `brand/src/logo-mark-1024.svg`. Both logo SVGs and `ui/src/icon.svg` are identical copies.
- The app bar displays the complete SVG at 26×26 beside the name. The page embeds it as an image so the gradients and shadow keep their SVG names and stay separate from the document.
- Use the supplied 512×512 PNG for the Orca Cloud tile and the README, and the supplied 40×40 PNG for the OrcaSlicer tab. The workshop photographs use the 128×128 export.
- The quote sheet keeps the shop's own logo.

## Do
- Use the workshop photographs in `assets/` for listings, social and the README: olive printed parts on a graphite or light bench, the name and headline at the left, a real screenshot of the plugin's page in the square, the six plugin colours and "by bloodf" at the bottom.
- Fill the square with a real capture of the built page (sample data, mock host), dark page on dark images and light on light, in the language of the headline. Never draw a mock interface.
- Show the price in the accent (lime on dark, the deep green band in the UI) on exactly one number per screen: the suggested price, or the selected channel's price.
- Keep strokes 1.5-2px, corners 2px (6px for cards), generous negative space.
- Show real-looking data: plates, grams, spool names, currency symbols.

## Don't
- No mascots or orcas, sparkles, robots, coins or dollar-sign clipart anywhere. Keep the shading in the supplied artwork.
- Do not edit a generated image outside its square, and do not crop its text.
- No `#B9DC6C` on light; no `#446600` on dark; no amber except for a warning.
- Do not recolor, outline, rotate, stretch or add effects to the mark; do not place it on busy imagery.
- No emoji in the UI, in sentences or in the listing images.

## Asset index
- Mark: `brand/logo.svg`, `logo-dark.svg`, `logo-512.png`, `logo-1024.png` (transparent), `ui/src/icon.svg`. Run `node brand/src/build.mjs <icons-directory>` with the approved SVG and PNG exports.
- Orca Cloud: `assets/orca-cloud/orca_print_calculator-tile.png` (512x512), `-main-<lang>.png` and `-feature-01..04-*-<lang>.png` (1600x900), `-main-square-<lang>.png` (900x900).
- README: `assets/readme/orca_print_calculator-hero-<dark|light>-<lang>.png` (1600x900) and the plain screenshots in `docs/screenshots/`.
- GitHub social preview: `assets/social/orca_print_calculator-social-preview-<lang>.png` (1280x640).
- Sources: the approved workshop images and tile in `assets/marketing/source/`, with prompts, hashes and every export in `assets/marketing/asset-manifest.json`. `<lang>` is `en` or `pt-BR`. How to redo the exports: `docs/development.md`.
- In the plugin: `ui/src/assets/calculator-quote.webp` (the empty-state illustration, from the foundation's illustration set).
