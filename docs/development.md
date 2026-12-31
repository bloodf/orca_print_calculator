# Development

The UI is Vue 3, Tailwind CSS 4 and Reka UI (the shared Orca UI foundation 6, the `@orca-plugins/ui-foundation` dependency pinned in `ui/package.json`: theme, primitives, components, icons and the Manrope font) with TypeScript and Vite, built into one offline HTML file. The host is Python 3.12 with no dependencies.

```bash
pnpm -C ui install
pnpm -C ui dev                       # UI with a mock host; pick a scenario with ?state=<name>
pnpm -C ui test                      # engine and UI tests
pnpm -C ui test:coverage             # same, with coverage thresholds
pnpm -C ui typecheck
pnpm -C ui lint
python3 -m unittest discover tests   # host tests; the wheel tests read dist/ (run scripts/build.py first; CI fails without it)
python3 scripts/gen_contract.py --check
python3 scripts/build.py             # build the wheel into dist/
scripts/dev-install.sh               # build and copy into OrcaSlicer (macOS)
```

`scripts/gen_contract.py` runs the real Python host against a fake `orca` module and writes the messages it exchanges to `tests/contract/*.json`. The UI tests replay those files through the real bridge and store, so the two sides cannot drift apart; `--check` fails when the committed files are stale. `scripts/dev_host.py` runs the same host behind a JSON-lines pipe, for browser smoke tests without OrcaSlicer.

## Offline page checks

Build the wheel first. For a fake-host run in the shared workspace, build the mock into its own empty output directory.
Set `wrapper` to the workspace's `_agents/chrome-run.sh`. The shared Chrome launcher supplies
`--use-mock-keychain --password-store=basic` and creates a disposable profile.

```bash
export WORKERS=1
export HOSTMOCK_OUT="$PWD/dist/audit-hostmock"
pnpm -C ui exec vite build --config e2e/hostmock.config.mjs
"$wrapper" orca_print_calculator node ui/e2e/verify-artifact.mjs ui/dist/index.html "$HOSTMOCK_OUT/hostmock.js" dist/artifact-check
"$wrapper" orca_print_calculator node ui/e2e/verify-batch.mjs ui/dist/index.html "$HOSTMOCK_OUT/hostmock.js"
"$wrapper" orca_print_calculator node ui/e2e/verify-piece-photo.mjs ui/dist/index.html "$HOSTMOCK_OUT/hostmock.js"
"$wrapper" orca_print_calculator node ui/e2e/verify-field-focus.mjs ui/dist/index.html "$HOSTMOCK_OUT/hostmock.js"
"$wrapper" orca_print_calculator node ui/e2e/verify-quote-order.mjs ui/dist/index.html "$HOSTMOCK_OUT/hostmock.js"
```

The second check reads the browser accessibility tree in all eight languages on both sides of the batch table breakpoints. It tests
a three-piece order that needs a ten-piece run, then an exact multiple. The order loses money in the first
case while the unit margin stays positive. Both compact and full layouts must expose the cost and total.
The part photo check, in English and Brazilian Portuguese, picks a large photo drawn in the page, saves the quote and checks the
stored thumbnail (a JPEG of 160 px, at most 40,000 characters, no file name), the unchanged price, the thumbnail in Quotes beside an
older quote without one, the SVG refusal, and Remove photo.
The quote order check, in English and Brazilian Portuguese, reopens the oldest of three quotes, saves a change and checks that
Quotes and Export list keep newest number first, with the new date on the edited row.
The focus check covers quote fields, labels, actions and price shortcuts. Append `--resize-only` to check
**Save changes** in Brazilian Portuguese, Russian and English. The window changes height, width or both,
including a 32-step drag down to 320 × 225 and the switch to one column at 931 px. The button and focus
outline must stay visible unless the user has scrolled away.
These checks use the packaged HTML with its content security policy. Native print dialogs and screen
reader speech still need a host walkthrough.

## A local build in OrcaSlicer (macOS)

1. Install Python 3.12 and pnpm.
2. Run `scripts/dev-install.sh`. It builds the wheel (`dist/orca_print_calculator_any.whl`) and copies it to `~/Library/Application Support/OrcaSlicer/orca_plugins/orca_print_calculator/`.
3. Restart OrcaSlicer, open the Plugins dialog and enable **orca_print_calculator**. OrcaSlicer shows a permission prompt. Leave full access off.

The script supports macOS only. Linux and Windows plugin paths are not verified. The full check inside OrcaSlicer is [live-run.md](live-run.md).

## What the tests are

Tests are mock-only (mock host, fixtures, a fake `orca` module, headless Chrome). Nothing has run against a real OrcaSlicer, Spoolman server, printer or camera. See [release.md](release.md#what-the-tests-cover-and-what-they-do-not).

## Store and README images

The listing, social and README images are generated photographs with an empty square, which is filled with a real screenshot of the plugin's page. The workshop sources in `assets/marketing/source/` include the approved 128 px calculator icon. The exporter preserves those images and copies the 512 px store tile byte for byte.

```bash
NODE_ENV=development pnpm -C ui exec vite build --mode development --outDir /tmp/opc-harness   # the page with the mock host
node ui/e2e/brand-shots.mjs /tmp/opc-harness/index.html /tmp/opc-shots                       # headless Chrome, sample data
python3 scripts/brand_assets.py /tmp/opc-shots                                               # needs Pillow
```

`ui/e2e/brand-shots.mjs` captures the screens (dark and light; English, plus Brazilian Portuguese for the README.pt-BR.md pictures; the listing itself is English only). `scripts/brand_assets.py` finds the empty square in each source from its pixels, scales the screenshot to cover it, clips it to the rounded corners, exports the listing sizes and records every export in `assets/marketing/asset-manifest.json`. Neither runs in CI, and neither touches the plugin build. To import the approved artwork, run `node brand/src/build.mjs <icons-directory>` with `orca_print_calculator.svg` and the `-1024.png`, `-512.png` and `-40.png` variants. This copies the files to the brand, page and store paths without re-encoding them. Set `BRAND_DIR` to write just the brand files to a scratch directory.

## Other documents

- [ux.md](ux.md): the interface specification.
- [release.md](release.md): how a release is published and verified, and the Orca Cloud listing files.
- [orca-cloud-description.md](orca-cloud-description.md): the text of the Orca Cloud page.
- [live-run.md](live-run.md): the manual check inside OrcaSlicer 2.5.
- [spike.md](spike.md): the record of the plugin API spike.
- [../brand/BRAND.md](../brand/BRAND.md): name, palette, mark and image rules.
