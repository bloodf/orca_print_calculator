# Changelog

All notable changes to this project are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [0.19.2] - 2026-12-31

### Please test
- With several saved quotes, open an older one from **Quotes**, change it and press **Save changes**. Back in **Quotes**, it stays in its place: the list runs from the newest quote number to the oldest, and only its **Date** changes to today. **Export list** writes the rows in the same order.

### Changed
- Shared Orca UI foundation 6.2.1.

### Fixed
- Saving changes to a quote moved it to the top of **Quotes**, out of number order. The list now always runs from the newest number to the oldest, whenever each quote was last saved. Saved quotes and their dates are unchanged.

## [0.19.1] - 2026-12-28

### Please test
- Open Print Calculator in both themes. Check that the calculator icon appears in the OrcaSlicer tab and the page header.
- Preview a quote with a shop logo. The quote should still show the shop logo.
- In a narrow window, use Shift+Tab to return to the title and customer of a saved quote. Check that both labels are visible. Tab to **Save changes** and drag a corner to make the window narrower and shorter. The button and its focus outline should stay in view. Scroll back to the top and resize again. The page should stay at the top.

### Changed
- The OrcaSlicer tab, page header and store images now share the same green calculator icon.

### Fixed
- In compact windows, the header could cover quote fields and the price bar could cover **Save** during keyboard navigation. Resizing the window could also hide **Save changes** while it had focus, especially when the layout switched to one column.

## [0.19.0] - 2026-12-28

### Please test
- Open a quote, press **Add photo** under the title and customer, and pick a photo of the part (PNG, JPEG or WebP): a small preview appears. Save the quote: in **Quotes** its row shows the photo beside the title, and quotes without a photo look as before.
- Reopen that quote, press **Change photo** or **Remove photo** and save again: the list follows, the quote keeps its number and the price does not change. **Remove photo** offers Undo.
- Duplicate a quote with a photo: the copy keeps it. Print the quote and export it as CSV: neither shows the photo.

### Added
- Optional part photo on a quote, for a sliced plate or a manual entry, to find similar parts (vases and the like) again in **Quotes**. **Add photo** beside the title and customer takes a PNG, JPEG or WebP file up to 5 MB and keeps only a small JPEG copy (at most 160 px, 40,000 characters as text) with the quote: not the original file and not where it was. **Change photo** and **Remove photo** edit it, with Undo on remove; Open and Duplicate keep it. The photo never changes the price and is not put on the quote sheet, the PDF or the CSV. The page and the host both refuse anything else (another format, a link, a file path, or a larger image); a quote saved before keeps working, and a damaged photo on disk keeps that quote aside untouched without blocking other saves. All seven languages.

## [0.18.0] - 2026-12-24

### Please test
- In OrcaSlicer set to Italian (it_IT), open the plugin with Language on Auto: every tab, message, the help dialog and the quote sheet are in Italian. Settings › General › Language lists it as Italiano.
- In Italian, save a quote and print it: it is numbered "Preventivo n. 0042", amounts read "1234,50 €" and print times "2 h 14 min". Export it as CSV and double-click it: Excel shows columns and the amounts are numbers.

### Added
- Italian translation. Every tab, message, the quote sheet and the CSV exports are in Italian, with the terms OrcaSlicer's own Italian uses (piatto, Elabora tutto, profilo, bobina). With Language set to Auto, OrcaSlicer in Italian opens the plugin in Italian; Settings › Language lists it as Italiano.
- In Italian, money, numbers, dates and print times follow Italian rules (12.345,50 €, 16 nov 2026, 2 h 14 min), quotes are numbered "n. 0042", the CSV separator on Auto is ";" with a decimal comma, and on first run the currency is the euro (EUR). A currency already saved is never changed.

### Changed
- Shared Orca UI foundation 6.1.0, which carries Italian for its own texts.
- The page is 1,232,534 bytes with Italian, under the 1,410,000-byte size gate.

## [0.17.0] - 2026-12-18

### Please test
- With no project sliced, press **Add manual entry** on the Plates panel, type a name, a filament weight (for example 125.5 g), a print time (2 h 30 min) and a price per kg, and add it: a plate marked "Manual" appears and the price includes filament, energy, labour and margin as for a sliced plate.
- Save the quote, reopen it from **Quotes**, press **Edit** on the entry, change the weight and save the quote again: the price follows and the quote keeps its number.
- With a manual entry on screen, slice in OrcaSlicer: the sliced plates come in and the manual entry stays after them, with its copies.

### Added
- Manual entry, for a part already printed or a custom quote: **Add manual entry** (on the empty Plates panel and in its header) takes a name, the filament weight in grams, the print time in hours and minutes, and optionally the material and a price per kg, with no `.3mf` or sliced plate needed. A weight or a time is required. The entry is priced by the same engine as a sliced plate (energy, wear, labour, failure, extras, fees and margin), keeps its include and copies, stays when a new slice or import replaces the sliced plates, and is saved with the quote. **Edit** on its row changes or removes it, also on a reopened saved quote. Without a price per kg the plate asks for one, and **Change** can price it from a Spoolman spool. All seven languages.

## [0.16.0] - 2026-12-16

### Changed

- The panel moves to the shared Orca UI foundation 6.0.0 (Tailwind CSS 4 and Reka UI) in place of PrimeVue. No visible change is intended. It needs a web view with Chrome 111, Safari 16.4 or newer. The page is smaller (1,184,440 bytes, about 1.18 MB, from 1.37 MB) and the plugin ships the foundation's twelve licence notices.

### Fixed

- A conflicting quote stays open as a draft. **Save as new** assigns a fresh number. Saving from another window preserves unrelated quote changes and rejects conflicting edits or deletes. Retrying a completed save after a lost reply keeps the assigned number.
- Incomplete filament weights and mismatched totals keep a draft out of customer files. A sliced preset keeps its own price and notes. Unnamed slots keep their own manual price or reel until the plate is replaced.
- Quotes keep the title, currency, number and prices used for each saved sheet. A new slice can wait while the sheet is open. Retrying a save keeps the original draft identity.
- Quote numbers stay reserved after deletion, even across windows. The host adds a suffix to repeated CSV and HTML file names and returns the path it actually used.
- New quotes check every fee tier after rounding fees and tax separately. Earlier quotes keep their saved prices until you reprice them.
- New calculations keep the markup you type, preserve profit when a minimum crosses a fee tier, and account for the full risk of losing a plate. Material cost uses the purchase price and mass before rounding. Older calculations remain available on saved quotes.
- Duplicate discount quantities and unresolved number edits block printing and export. The calculator rejects negative currency amounts, stray text and excess percentage precision. Cancelling a sliced-file import leaves the current plates in place.
- Saved quotes remember which reel to check for stock and where its price came from. If the inventory cannot be verified, the calculator says so.
- Batch pricing distinguishes unit margin from order profit and shows the order, production and spare counts. Small panels keep unit cost and order total visible. Collapsed sections keep their accessible control targets.

## [0.15.0] - 2026-12-14

### Please test
- Import a large sliced `.gcode.3mf`: it reads quickly and OrcaSlicer's window does not freeze while it loads.
- In Costs › Printer and energy, clear Printer price (or Lifetime): the field stays empty, "printer wear not counted" shows and no depreciation is charged.
- In Settings › Quote sheet, type `#12` in the accent colour field: it is marked invalid with a message, and leaving the field puts the saved colour back.
- With quotes saved and some deleted, Reset all settings, then save a new quote: it gets the next number, not one used before.
- With the page in Portuguese (or Spanish, German, Polish, Russian), export a quote as CSV and double-click it: Excel shows columns and the amounts are numbers. Settings › General › CSV separator switches back to commas.
- Export a quote: its path stays under the buttons with Copy path after the message closes. Settings › General shows the exports folder. Export the quote list twice in one day: both files are kept.
- Enter a new Spoolman address and press Test connection: OrcaSlicer asks once for access, without a "not allowed" message first.

### Added
- CSV separator in Settings › General: Auto (by language), comma or semicolon. Auto uses ";" and a decimal comma in Portuguese, Spanish, German, Polish and Russian, where Excel expects them.
- The path of the last export stays under the export buttons with Copy path, and Settings › General shows the exports folder.

### Changed
- The quote list CSV is named to the minute (`quotes-YYYY-MM-DD-HHMM.csv`), so a second export the same day no longer replaces the first.
- The first request to a new Spoolman address asks OrcaSlicer again at once when it is refused, so OrcaSlicer's prompt appears without a second click. The "not allowed" message now speaks to a user who answered No.
- The README says what is known about running inside OrcaSlicer instead of "not tested yet".
- Importing a sliced file sends only the slice data the calculator reads, not the whole file, so large files no longer freeze OrcaSlicer while they load.
- Settings › Connections says "Files not readable" when Spooler runs but its files could not be read, instead of "Connected".
- Shared Orca UI foundation 5.27.0.
- The README describes the current pricing (spare pieces, calculation versions 4 to 6), the slot labels, where the Spooler check is, the Spooler file read in the access table, and that CSV column names stay in English.

### Fixed
- On first use the page follows OrcaSlicer's language again. It read it through a call OrcaSlicer 2.5 no longer has, so it fell back to the system language.
- A slice OrcaSlicer wrote outside the folder the calculator may read is now reported on the page instead of being dropped without a word.
- A cleared printer price or lifetime no longer comes back as the starting value and keeps charging wear.
- Reset all settings no longer lets a deleted quote's number be given out again.
- A Spoolman that answers with no spools and no filaments no longer erases the spools picked per slot.
- The accent colour field now says when the value is not a colour.
- Screen readers: the discount tiers' reset button is named for the tiers, and the "click again to reset" step is announced.
- `plugin.log` no longer records the export path when a slicing job fails.

## [0.14.2] - 2026-12-11

### Please test
- Click Save as defaults, then Undo: only the values that moved go back, edits made after the save stay, and another open quote is not touched. With nothing left to restore, Undo says so.
- Import a file or press Refresh while a saved quote is open: the quote's banner names the waiting file, and the quote's plate controls stay as they were until you choose Use it.
- With the plugin open in two windows, Reset all settings in one: spools picked in the other window do not come back next to an empty Spoolman address.
- Open a quote saved with an older version: the note above it describes how that quote was priced.

### Changed
- Energy price fields, in Settings and on first run, take tariffs up to 1,000,000 per kWh.
- Money fields refuse amounts larger than saved cost defaults can keep.
- Shared Orca UI foundation 5.26.1.

### Fixed
- Undo of Save as defaults puts back only the values it moved, keeps later edits, and leaves another open quote alone. When there is nothing left to restore it says so.
- Undo of a reset or of a removed extra only acts on the quote it came from, and undoing an extra removal never adds the row twice. The batch discount editor's undo can no longer reach another quote.
- Quotes saved with older pricing (piece and failed-print pricing) show the right note instead of the note for the oldest quotes.
- An import or Refresh while a saved quote is open waits behind Use it instead of dropping the quote's plate controls. The quote's banner names the imported file instead of calling it a new slice from OrcaSlicer, also after the quote is closed.
- Reset all settings counts as a Spoolman server change, so spools picked in another window no longer survive next to an empty address. Two windows that each connect a different server keep their picks with their own server.
- Settings saves run one at a time, so an overlapping save no longer writes stale values, and a failed step no longer stops later saves.
- New channels get ids that stay unique across windows.
- Running the plugin from a source folder named orca_plugins no longer makes it look for Spooler beside that folder. Only the orca_plugins folder inside OrcaSlicer's data folder counts.

## [0.14.1] - 2026-12-10

### Please test
- Switch the Spoolman address to a different server: the spools picked per filament slot are cleared. Writing the same server another way (a trailing slash, upper case) keeps them.
- Open a saved quote made in another currency: it keeps its own amounts and currency, with no "Use current slice" or catalog extras priced in today's currency.

### Changed
- Changing the Spoolman address to a different server clears the spools picked per filament slot, since spool numbers from one Spoolman mean nothing on another. The same server written another way (a trailing slash, upper case) keeps them.
- Shared Orca UI foundation 5.26.0.

### Fixed
- An open saved quote in another currency no longer offers "Use current slice" in the gaps list, and its "+ Extra" menu lists no catalog items (they are priced in today's currency).
- An open saved quote no longer shows "Pick spool" buttons that could not open a picker.
- The channel selector of an open saved quote follows the quote's own channels.
- Translucent filament colours (#RRGGBBAA) from live slices and Spoolman show their colour instead of "color unknown".
- The Spoolman connection message no longer says "1 spools".

## [0.14.0] - 2026-12-09

### Added
- Russian translation. Every tab, message, the quote sheet and the CSV exports are in Russian, with Russian plural forms (1 стол, 2 стола, 5 столов) and the terms OrcaSlicer's own Russian uses. With Language set to Auto, OrcaSlicer in Russian (ru_RU) opens the plugin in Russian; Settings > Language lists it as Русский.
- In Russian, money, numbers, dates and print times follow Russian rules (12 345,50 ₽, 16 нояб. 2026 г., 2 ч 14 мин), quotes are numbered "№ 0042", and on first run the currency is the rouble (RUB). A currency already saved is never changed.

### Changed
- Shared Orca UI foundation 5.24.0, which carries Russian for its own texts.
- The page is about 60 kB larger (1,387 kB) with Russian; the size gate is now 1,410,000 bytes.

## [0.13.8] - 2026-12-08

### Changed
- Shared Orca UI foundation 5.23.0. Nothing changes in what the calculator does and there is nothing to set.

## [0.13.7] - 2026-12-07

### Changed
- Shared Orca UI foundation 5.22.5. Fixes in its plugin mesh: two updates to a plugin's entry at the same moment no longer lose one of them. Nothing else changes in what the plugin does and there is nothing to set.

## [0.13.6] - 2026-12-07

### Fixed
- Saving a quote and then closing it, or opening another one, before the save finished could tie the new quote on screen to the saved one. Saving it next then overwrote the first quote, even if it was for another customer. A save now only updates the quote it started from.
- Switching plates while a plate was slicing for the first time could put that plate's time and filament on the plate you switched to. The numbers now always go to the plate that was sliced.
- After the page reloaded, an old Spoolman answer could arrive in the new page and be taken as the answer to a different request. Answers meant for the page before the reload are now dropped.
- Filament names no longer show a spool number like "(#12)" in the middle of the name, and their tooltips and screen-reader labels show the same clean name instead of the full internal preset name.

## [0.13.5] - 2026-12-06

### Changed
- Shared Orca UI foundation 5.22.3 (the shared Orca UI that all the plugins use). Nothing changes in what the calculator does and there is nothing to set.

## [0.13.4] - 2026-12-06

### Fixed
- "Reprint the whole plate" now counts the parts on one print of each plate. A plate printed more than once per run holds fewer parts on each print (pieces per run ÷ copies), so it is lost less often. Before, every print was treated as holding all the pieces of the run, which made the failure cost too high for plates with copies.
- Saved quotes keep their numbers. They change only when you reprice them.

## [0.13.3] - 2026-12-06

### Fixed
- The failure rate is now the chance that each part fails, and the failure cost of a piece no longer depends on how many parts share a plate. Before, packing more parts on one plate made failures look cheaper: 100 parts on one plate at 50% set aside 1/100 of what 100 single-part plates did. With "Reprint only the failed part", a 5% rate now adds 5% of the run's cost (one 11-piece run of R$ 90 sets aside about R$ 3, not R$ 0,29).
- "Reprint the whole plate" now charges the plate at the chance that any of its parts fails, so it costs more than reprinting single parts when a plate holds several. With one part per plate both choices cost the same.
- Saved quotes keep their numbers. Repricing a quote saved before 0.13.0 keeps its failure cost.

## [0.13.2] - 2026-12-06

### Fixed
- The "new slice couldn't be read" warning now goes away when you open another project, start a new one or close it. Before, if the first slice of a project failed to read, the warning stayed on the page for the next project.

## [0.13.1] - 2026-12-06

### Fixed
- The cost of spare pieces is now always what they really cost. Before, when the cost per piece was rounded up, the spare pieces could show as costing nothing, and the price "if you charge for the spare pieces" could come out lower than the normal price. That price now always covers the whole order.
- Repricing a quote saved before 0.13.0 keeps its failure choice. Such a quote said "Reprint lost prints", which meant reprinting the whole plate; after a reprice it is now "Reprint the whole plate". Before, the reprice quietly switched it to reprinting one part, which made the failure cost much smaller.
- The CSV export has a "Labor" row right after the plates, so the plate rows add up to the run's cost again (plate costs leave out labor, which is paid once per run).

## [0.13.0] - 2026-12-05

### Changed
- Cost per piece is now what one piece really costs. When one run of the plates makes several pieces, the run's cost is split across all of them. Before, an order smaller than a run paid for the whole run: one piece of an 11-piece run cost as much as the run. The price, the profit per piece and the batch table use the new cost.
- The Costs panel shows three amounts: the cost per piece, the cost per run (one print of all plates) and the cost of this order.
- Pieces a run makes beyond what was ordered (spare pieces) are a line of their own. The order profit still counts them, and the price panel also shows the price per piece if you charge for them.
- Each plate shows its share of one piece, so you can see which plate drives the cost. Plate costs leave out labor time, which is paid once per run.
- Failures: the new default, "Reprint only the failed part", charges a failure as one part of the plate. "Reprint the whole plate" keeps the earlier way. With the new numbers, an order of 1 piece now shows the warning "The order loses ..." when the spare pieces cost more than the order brings in.
- Saved quotes keep their numbers. They change only when you reprice them.
- Shared Orca UI foundation 5.22.1 (was 5.21.3).

### Fixed
- When a new slice's G-code can't be read (OrcaSlicer refused the plugin access, or the file is gone), the page now says which plate it is and what to do, and marks that plate's old numbers as out of date. Before, the plate kept its previous numbers without saying so.

## [0.12.1] - 2026-12-04

### Fixed
- Spooler's state no longer depends on OrcaSlicer's install records, which OrcaSlicer 2.5 doesn't let plugins read: 0.12.0's attempt was refused and logged by OrcaSlicer. Spooler is connected while it runs, in this or another OrcaSlicer window; otherwise Settings › Connections says "Spooler isn't running in this OrcaSlicer" and shows how to get it. The "turned off" and "not loaded" messages are gone, since neither can be known.

### Changed
- Shared Orca UI foundation 5.21.3 (plugin mesh without install-state reads; an old presence file from an earlier run no longer reads as another window).

## [0.12.0] - 2026-12-04

### Changed
- The Calculator joins the shared plugin mesh (ui-foundation 5.20.0) as Print Calculator, so companion plugins in the same OrcaSlicer can see it. It writes no file for this.
- Spooler counts as connected only when it is installed and on, or running in this or another OrcaSlicer window. Files an uninstalled Spooler left behind no longer show it as connected. Settings › Connections says when Spooler is installed but turned off, or installed but not loaded until a restart.

## [0.11.17] - 2026-12-04

### Fixed
- A file that was in use by another window and then could not be read no longer leaves the page saying "loading in a moment" and asking OrcaSlicer every 3 seconds forever; it says the file can't be read.
- If asking OrcaSlicer again for a file in use fails once, the page keeps asking instead of stopping.
- A failure to release the store lock no longer hides the error that came before it, and the lock file is always closed.

## [0.11.16] - 2026-12-04

### Changed
- The page is built with the shared Orca UI foundation 5.19.7 (was 5.19.5).

## [0.11.15] - 2026-12-04

### Fixed
- Saved settings or quotes held by another OrcaSlicer window while this one loads are no longer reported as "can't be read". The page says they are in use, keeps what it shows, loads them by itself a moment later, and saves nothing over them meanwhile.
- On a drive that can't lock files, the page now says why nothing is saved and what to do: move OrcaSlicer's data folder to a local disk and restart OrcaSlicer. Before, it showed a generic disk error.

## [0.11.14] - 2026-12-04

### Fixed
- Saves are never written without the store lock. On a folder that cannot lock (some network shares) the save now fails with a disk error instead of writing unlocked, where another window could lose its save. While another window holds the lock, a save waits up to 10 seconds and then fails with "didn't answer in time, try again" instead of waiting forever.

## [0.11.13] - 2026-12-04

### Fixed
- First run: when OrcaSlicer's plugin data folder did not exist yet, settings and quotes were shown as unreadable and nothing could be saved. The folder is now created.
- Imported sliced files: a filament with a length but 0 g (a preset with no density) is shown as unknown weight instead of free, and filaments the plate does not use are left out.
- Two windows: changing a setting while a save was still on its way could undo a setting another window had just changed.
- Quote preview: after "Use current slice" on a saved quote in another currency, prices showed with the saved quote's currency symbol.
- A typed price per kg on a slot pinned to a Spoolman spool without a price no longer forgets the spool, so its stock check and fill level stay.
- The count of unreadable saved quotes is updated after each save.

## [0.11.12] - 2026-12-04

### Changed
- The shared Orca UI foundation is 5.19.5 (was 5.18.1): Vue 3.5.47 and the newer icon set. Nothing else in the page changes.

## [0.11.11] - 2026-12-04

### Fixed
- Two OrcaSlicer windows no longer overwrite each other's work. Each save re-reads the file under a lock and merges: quotes and settings changed in the other window are kept, a quote deleted there stays deleted, and two quotes never keep the same number (the later one takes the next free number, shown at once).
- A damaged settings or quotes file is no longer replaced silently by an empty one. Every save keeps the previous file as a `.bak`; a damaged file is kept aside and the last good copy is loaded, with a notice. Without a copy, the notice says it starts from defaults.
- A fresh install could fail with "Failed to activate": looking up the system temp folder made Python write a test file there before OrcaSlicer had granted the plugin's permissions. The temp folder is now read from the environment.
- Settings and saved quotes edited in Windows Notepad (UTF-8 with a byte order mark) load again instead of being set aside as unreadable.
- Quote sheet: the next quote number field takes numbers up to 999,999,999, the same limit the saved settings use. Past 999,999 the up arrow used to drop the number back to 999,999, and a typed larger number was refused.
- A saved quote with a number below 1 (a hand edit) is kept on disk as unreadable instead of showing as "#00-1".

### Changed
- Vue 3.5.47.

## [0.11.10] - 2026-12-04

### Fixed
- Money and number fields no longer fail on a number that mixes a typed space and a pasted no-break space as thousands marks (for example "1 234 567,89" in Polish), or a tab inside the number.
- A deeply nested or odd Spooler `profiles.json` no longer stops the page from loading, and a filament key such as "²" no longer hides Spooler.
- A damaged 3MF whose directory points before the start of the file is reported as not a 3MF instead of as an internal error.
- A deeply nested message from the page is ignored instead of raising into OrcaSlicer.
- The focus page check waits for the page to reload and for the focus outline to finish fading in, so it no longer fails now and then on a busy machine.

### Changed
- Screenshot and page-check scripts use ui-foundation 5.18.0's shared headless Chrome launcher: one browser per run, pages as workers (`WORKERS`, default 2), at most 4 browsers on the machine. The plugin itself is unchanged.

## [0.11.9] - 2026-12-02

### Fixed
- No Spoolman ids anywhere you read them. The spool picker shows a spool by brand, name, what is left and its price ("Overture PETG Blue · PETG · 41 g left · R$124.00/kg"), not "spool #9"; "Priced by" reads "Spoolman spool" or "Spoolman filament"; a picked spool that Spoolman no longer has is "The picked spool is archived or deleted in Spoolman"; the stock note names the filament by maker and name (else its material) and says "(picked spool)". The match source is "Filament match". Searching the picker by "#9" no longer works; search by brand, name or material. Every language.
- ui-foundation 5.17.2. README and Orca Cloud screenshots re-rendered.

## [0.11.8] - 2026-12-02

### Fixed
- One scroll per view: beside the plates, the Price panel no longer scrolls inside itself while the page scrolls too. It grows with its content, sticks under the app bar when it fits the window and, when it is taller, scrolls with the page until its actions show, then stays.
- The batch table no longer widens the Price panel past a narrow window (200 % zoom).

### Changed
- Shared Orca UI foundation 5.17.1 (nested-scroll fixes, spool picker search without system autocorrect).
- The page screenshot check (ui/e2e/shoot.mjs) fails on a scroller inside another scroller or inside a scrolling page, and covers 1280x720, 1900x1000, 420x800 and a 380x700 dock.
- README pictures re-rendered from the current page.

## [0.11.7] - 2026-12-02

### Fixed
- The "Spoolman isn't responding" notices (Calculator and Extras and stock) no longer show the server address; it stays in Settings.
- Opening the printer's power popover puts the cursor in the power field; before, focus landed on the info icon and its tooltip covered the field.
- The spool picker fits its popover whole: the note under the typed price was cut at the bottom edge.
- A view title that gets focus when its tab opens (Calculator, Quotes) no longer shows a focus ring as if it were selected.
- In Brazilian Portuguese at a 1280 px window the project and printer names in the app bar are no longer cut short: the Refresh button shows only its icon there.
- Page tests no longer time out on a busy machine and then leak their language into the next test.

### Changed
- Shared Orca UI foundation 5.16.0: narrow banners keep their buttons off the title, secondary buttons have an edge in the light theme, the narrow Settings list reads as a menu. The page size limit is 1,340,000 bytes (the foundation's default texts now come in every language).
- README pictures and the Orca Cloud listing images re-rendered from the current page; the Portuguese README pictures are made again too.
- @vitejs/plugin-vue 6.1.1 for the build (its pnpm minimum-release-age exemption moves from 6.1.0 to 6.1.1).

## [0.11.6] - 2026-12-02

### Changed
- Shared Orca UI foundation 5.15.3 (dependency update; no visible change on this page).

## [0.11.5] - 2026-12-01

### Added
- **Verifiable release wheels.** Each release wheel now carries a GitHub build provenance attestation, so you can check that a downloaded `orca_print_calculator_any.whl` was built by this repository's release workflow: `gh attestation verify orca_print_calculator_any.whl -R bloodf/orca_print_calculator`.

### Changed
- Shared Orca UI foundation 5.14.5 (dependency update: lucide icons 1.85.0).

## [0.11.4] - 2026-12-01

### Changed
- Shared Orca UI foundation 5.14.4 (dependency update; no visible change on this page).
- Node 26.14.0 in CI and the publish workflow.
- @vitejs/plugin-vue 6.1.0 for the build. The build's pnpm supply-chain policy exempts exactly `@vitejs/plugin-vue@6.1.0` from the minimum release age (it replaces the 6.0.11 entry); the rest of the policy is unchanged.

## [0.11.3] - 2026-12-01

### Changed
- oxlint 1.96.0 for the build's lint step.
- The build's pnpm supply-chain policy now exempts `oxlint` and `@oxlint/*` from the minimum release age (ui/pnpm-workspace.yaml `minimumReleaseAgeExclude`), so linter updates are not held back for a day. oxlint is a dev-only tool and is not part of the plugin. The rest of the policy is unchanged.

## [0.11.2] - 2026-12-01

### Changed
- Shared UI kit 5.14.2. In **Settings › Connections**, a Spoolman or Spooler that is not connected is the kit's own optional row: a grey chip, and how to get it in the row itself. A Spoolman that was set up and does not answer is still the one amber warning.
- pnpm 12.25.1 for the build.

## [0.11.1] - 2026-11-28

### Changed
- PrimeVue 5.0.6.

## [0.11.0] - 2026-11-28

### Fixed
- **Costs** now adds up. The total was filament plus machine plus labor, but filament had no row and the sales fee was a row the total left out. Filament is the first row now (press it to go to the plates) and the rows add up to "Cost per piece" to the cent. Channel fees and tax moved under the total, in a block named **Selling**: they come out of the price and are not a cost of the piece. No price changes.
- With more than one piece, each cost line is its exact share of the cost per piece. Each line used to be rounded on its own, so the breakdown, the Costs panel and the CSV could be a cent or two off the total.
- Between about 760 and 1100 px wide the tabs at the top were cut: at 900 px **Settings** was not visible at all. The tabs now take a line of their own when they do not fit, and a tab name is never cut.
- On a saved quote with a missing weight the **Confirm 0** button was squeezed and its label cut. It keeps its size and says **Confirm 0 g**.
- The banner over an open quote that is no longer in the list was titled "Title".

### Changed
- Smaller, second pass: the green **Spoolman** chip opens the same small popover as the red one (state, **Refresh**, **Settings**) instead of refreshing silently; each plate's cost says "Cost" under the figure; **Round to 3 significant digits** replaces "Round (3 digits)".
- The interface moved to the shared UI kit 5.14.0: the Settings list, the Connections list with its single **Check again**, the data tables and the back arrow come from the kit; the tab-wrapping rules of this plugin are gone (the kit's bar already keeps a tab name whole from 560 to 1500 px, in every language).
- **Settings › Requirements** is gone. Spoolman and Spooler head **Settings › Connections** (it was "Spoolman"), with one **Check again** for both. Without Spooler the page no longer prints internal file names and a folder path, and the links are named for where they lead (pressing one copies the address). Both are optional: one that is absent reads "Not connected" in grey, not as an amber warning.
- **Settings** has seven pages, not nine: **Language and currency** and **About** are now **General**.
- **Settings › Connections**: the address is not repeated under its field, the permission note shows only while you change the address, and the refresh interval is explained in one line.
- **Settings › Sales channels**: column headings (**Compare**, **Default**, **Channel**) replace the sentence that explained the checkbox and the round button.
- "Incomplete" is said once: the amber price block and the list of what is missing under it. The header chip, the extra line and (beside the plates) the page banner are gone.
- "Preset price" is quiet text, not an amber warning, when you work without Spoolman. It stays amber when Spoolman is set up and not answering.
- "Plates may be out of date" is one sentence with a **Refresh** button; the fine print moved to the guide.
- The price panel puts title, customer and note last, next to **Save quote**, and fades its last lines when there is more to scroll.
- Wording: **Printer and energy** (was "Machine and energy"); "filament 1" where the list of what is missing said "slot 1".
- Smaller: **Import sliced file** and **Refresh** look alike, the Spoolman dot keeps the word "Spoolman" on a wide window, the stock column is "Material and vendor", a quote also opens from its title, and an empty project no longer offers a channel and markup with nothing to price.

## [0.10.4] - 2026-11-28

### Changed
- Shared UI 5.13.2.

## [0.10.3] - 2026-11-28

### Changed
- Shared UI 5.13.0, Vite 8.4.0 and Vitest 5.1.2.

## [0.10.2] - 2026-11-26

### Changed
- Shared UI 5.12.0.

## [0.10.1] - 2026-11-25

### Changed
- Shared UI 5.10.1.
- The Orca Cloud listing, store images and README screenshots were refreshed; the listing is English only now.

## [0.10.0] - 2026-11-22

### Added
- **Settings › Quote sheet** has a new option to hide the "Made with Orca Print Calculator" line at the bottom of quotes. It is on by default; switch it off to leave only your own footer note. Thanks @tanishqmanuja for asking (#58).

### Changed
- Shared UI 5.10.0.

## [0.9.3] - 2026-11-22

### Changed
- The page now runs on Vue 3.5.46, the version Shared UI 5.6.2 expects.

## [0.9.2] - 2026-11-21

### Fixed
- Spooler is now found as soon as it is installed. Before, the calculator only saw it once Spooler had a Spoolman address or had made presets, so Spooler with no Spoolman yet, with a Bambu Lab spool source, or with an address that has a user name and password showed as "Not installed".
- Spooler is also found while OrcaSlicer hasn't yet given an Orca Cloud plugin its storage folder (for example right after starting offline).
- When Spooler isn't found, **Settings › Requirements** now says which folder was searched and for which files.
- The install steps (README, Orca Cloud page and Settings › Requirements) now say where **Plugins** is: in the **File** menu of the menu bar on macOS, and under the small arrow next to **File** at the top left of the window on Windows and Linux.

## [0.9.1] - 2026-11-21

### Changed
- Shared UI 5.6.2.

### Fixed
- A filament whose OrcaSlicer preset has a density of 0 now shows its weight as unknown and flags the quote as incomplete, instead of counting 0 g and pricing it as free.
- Plates sliced before and after you changed a filament preset's price no longer block the quote with "Same filament with two prices". Each plate is priced at the cost it was sliced with, shown as two lines.
- Undo after removing a volume discount tier puts that tier back without throwing away edits you made to the other tiers in the meantime.
- A filament preset named like a built-in JavaScript name (for example "constructor") no longer shows a reset button for a choice you never made.
- Opening the Quotes list checks each saved quote once instead of twice.

## [0.9.0] - 2026-11-21

### Changed
- Shared UI 5.6.1. The page stays on Vue 3.5.45 for now.

### Fixed
- A quote save that OrcaSlicer took too long to confirm (for example while it asked for permission to write the file) no longer disappears from the list. Before, the next save could erase a quote that had in fact been written; now it stays, and **Try again** writes the list as shown.
- An energy price or labor rate you cleared in Settings stays "not counted" after reopening OrcaSlicer, instead of coming back as the typical value for your currency.
- The note about a skipped fee step now names the step just below the price, not the first one, when a channel has more than one.
- A 100% volume discount in a hand-edited settings file is reset with the other invalid settings instead of making every quote fail.

## [0.8.2] - 2026-11-20

### Fixed
- Activating the plugin no longer makes OrcaSlicer ask for the Python audit event "open" with no file named. The page is read with `pkgutil` instead of `importlib.resources`, whose first use loaded more modules and so wrote to OrcaSlicer's Python cache without a path, and files are saved without opening them through a file descriptor. OrcaSlicer can only show either as a permission prompt with no target.

## [0.8.1] - 2026-11-20

### Changed
- The page ships in the plugin as a plain `app.html` file next to the code instead of inside a Python file. Nothing changes in OrcaSlicer.

## [0.8.0] - 2026-11-19

### Changed
- New look on the shared Orca UI foundation 5.0.2: every page uses OrcaSlicer's own greys, with its teal for the main action, focus and the selected row. Print Calculator's lime is now only on its mark and under the open tab. The price sits in a plain grey block at its large size (amber while it is incomplete, red for a loss), and the Price and Quotes panels carry a lime icon.
- The note under a field is now behind an (i) beside its label, in the calculator and in Settings. An error, or "Not set", still shows under the field. The note about saved extras and the one in the first-run checklist moved behind the panel's (i).
- In a wide window the tabs are no longer cut when the project name is long: the project and the printer give way instead.
- **Reset everything** in Settings is an outlined red button.
- The stock and the spool picker follow Spoolman by themselves: while the calculator is visible it re-reads Spoolman every 30 s (Settings › Spoolman › **Refresh Spoolman every**: 10 to 300 s, or off), so a spool changed in Spooler, U1 Control, Kobra Control or Spoolman shows without pressing Refresh. It pauses while hidden, waits longer after failed reads (up to 5 minutes) and never refreshes while a picker or dialog is open.
- The README and Orca Cloud pictures show the new look, in English and Brazilian Portuguese.

## [0.7.0] - 2026-11-18

### Changed
- Settings is split into pages. In a narrow window the list of pages opens one page at a time, with a Back button. A link into Settings opens the right page, opening Settings on its own brings back the page you used last, and a page with a value to fix is marked in the list.
- A spool whose weight Spoolman does not know now shows as a full reel in its colour with a small "?" badge, instead of a bare reel that looked like an empty spool.

## [0.6.2] - 2026-11-17

### Added
- Polish (pl) translation. Thanks to @xtronets for asking (u1control#20). Every tab, message, the quote sheet and the CSV exports are in Polish, with Polish plural forms (1 płyta, 2 płyty, 5 płyt) and the terms OrcaSlicer's own Polish uses. With Language set to Auto, OrcaSlicer in Polish (pl_PL) opens the plugin in Polish; Settings > Language lists it as Polski.
- In Polish, money, numbers, dates and print times follow Polish rules (12 345,50 zł, 16 lis 2026, 2 h 14 min), quotes are numbered "nr 0042", and on first run the currency is the złoty (PLN). A currency already saved is never changed.
- The page is about 37 kB larger (1,145 kB) because it carries Polish; the size gate is now 1,200,000 bytes, which also covers the per-slot spool picker.
- Pick the Spoolman spool loaded in each filament slot (#18; thanks to @Cweatherington for reporting it). **Change** on a slot lists your spools, the ones with the slot's material and nearest colour first, plus **Auto**. The pick is kept per printer preset and slot number, so slots that share one filament preset can each have their own spool, and it survives restarts. The picked spool's price per kg (spool price, else filament price) prices the slot, and the stock note checks the slot against what is left on that spool.
- Auto also uses, before the Orca preset price: Spooler's per-spool preset links, the Spoolman extra field `orca_filament_preset` on a spool or filament, and the only filament with the slot's material and colour.
- Each slot says what priced it (Spoolman spool #id, Spoolman filament, Orca preset or typed), with a hint and a Pick spool shortcut when the Orca preset price is in use.

## [0.6.1] - 2026-11-17

### Added
- Settings > Requirements lists what the plugin can use but does not need: a Spoolman server (configured, detected from Spooler, or not set) and the Spooler plugin (detected or not installed). Each row says what it is for and how to install it, and Check again looks for them again without restarting.
- Test connection in Settings > Spoolman says why it is off when no Spoolman address is set or detected.

### Changed
- Notifications appear bottom-left and each one can be closed; warnings and notices on the page can be dismissed. A closed notice comes back only when what it is about changes (another Spoolman address, other plates, another file), or when the problem clears and later happens again.
- Notifications wait while OrcaSlicer is in another tab or app; errors stay until closed, and one with Undo stays 8 seconds.
- The Spoolman Test connection result is a notification instead of a line that stayed on the page.
- The page fills the whole tab at every height, also after the window is resized: no more grey under a short page.
- Settings are tabs: one section at a time, and the save bar stays on screen at any window height.
- The plugin icon is the new brand tile.

### Fixed
- When an Orca Cloud install was started offline, Print Calculator logged an error while loading ("Cloud plugin storage is unavailable before networking is initialized"). It no longer asks for its storage folder while loading. Until OrcaSlicer can give it one, it shows its built-in defaults and its own icon, and it never saves those defaults over your saved settings and quotes. Before saving, and when you open the tab again, it reads your files again, so a change you make once networking is up keeps your saved settings and quotes. While they haven't loaded yet, a notice says so (instead of the file-permissions error), and when your saved settings replace the ones on screen, a message says so too. New quote numbers continue after the saved quotes that arrive.

## [0.6.0] - 2026-11-16

### Added
- Spanish, German and Simplified Chinese. The whole plugin speaks them: every tab, button, field, tooltip, message, confirmation, empty state, screen-reader label, the printed or PDF quote and the CSV exports. Your own data (customer names, titles, notes, channel and extra names) is never translated. Wording follows the terms OrcaSlicer already uses in each language.
- With Language set to Auto, the plugin follows OrcaSlicer's own language: Spanish, German, Simplified Chinese (Traditional Chinese also shows Simplified Chinese), Brazilian Portuguese, or English for any other. Settings > Language still lets you pick one by hand: English, Português (Brasil), Español, Deutsch, 简体中文.
- Prices, numbers, percentages, dates and print times are written the way each language writes them (for example 1.234,56 € and 2 h 14 min in German, 2小时14分钟 in Chinese). The currency stays the one you chose, and saved values and calculations do not change.
- On first run the currency follows the language: euro for German, yuan for Chinese, real for Brazilian Portuguese, US dollar otherwise. A currency already saved is never changed.

### Changed
- Brand: new store, social and README images (workshop photographs with a real screenshot of the plugin's page in each), a new README in English and Portuguese, and one file with the Orca Cloud description. The old vector hero, social, listing and tile images are removed. The plugin itself is unchanged.
- The page is about 100 kB larger (1,092 kB, 313 kB gzipped) because it carries the three new languages; the size gate is now 1,115,000 bytes.

### Fixed
- Settings > Spoolman: an invalid address now shows its error in the styled error line; it rendered as plain unstyled text.
- Copies, pieces ordered, pieces per run and discount quantities read "2.5" as 25. A count with a decimal is now refused and the field goes back to the last count; "1.000" and "1,000" still read as a thousand. Decimal fields (prices, energy, rates, percentages, weights) already took "2.5" and "2,5" as two and a half in every language.

## [0.5.0] - 2026-11-15

### Changed
- New interface, shared with the other plugins of the family (Orca UI foundation 4.0.1). The plugin's colour is now lime, with a deep green bar across the top that carries the plugin name, the project and its printer, the four tabs (Calculator, Quotes, Extras and stock, Settings), Import sliced file and Refresh. Every tab, control, confirmation and message from 0.4.0 is still there.
- Calculator: Plates and Costs are panels with coloured headers and icons, one row per plate (filament colour dots, copies, cost) and one row per cost section with its amount; a section still opens to its fields. The Price panel leads with the suggested price, large, in a lime block, with profit, margin and break-even under it, then the channel, pieces ordered, markup, title and customer, and "Where the price goes": one bar split by cost line, channel fees, tax and profit, with each share and amount. Save, Print and CSV sit at the bottom of the panel.
- A cost section whose amount leaves something out now says "partial" beside the amount, not only in amber.
- A price that is missing information leaves the lime block for an amber one marked Incomplete, says how many items are missing, and lists them right under the price; a banner at the top of the page says it once. Print and CSV stay visible but are disabled and point at that list (before, they were hidden). A loss shows the price block in red.
- Notices (an open saved quote, Spoolman not answering, plates that may be out of date, plates from an imported file, settings that were reset, files that could not be read) are one banner each at the top of the calculator.
- Settings is one page with all its groups and an index beside it that jumps to each, instead of one group per tab.
- The empty calculator shows the calculator illustration with Import sliced file. Toasts, banners and empty states use the shared look; icons come from one shared set.
- The printed and exported quote keeps white paper, your logo and your colour, with clearer type: bolder shop name and quote number, small capital column headings, aligned figures, and the total on a light band under a rule in your colour. The total is in black ink instead of amber, so it stays readable with any colour you pick and when printed. A new quote sheet's rule colour defaults to the brand's deep green; a colour already saved in your settings (including the old teal default once settings were saved) stays as it is, and saved quotes keep theirs.
- The interface uses the Manrope font, embedded in the page; the page policy now allows that embedded font (`font-src data:`) and nothing else new.
- The page is about 50 kB larger (989 kB, 282 kB gzipped); the size gate is now 1,010,000 bytes.
- Brand: the logo, icon, hero, social and listing images move from teal and an amber price to deep green and lime, with the price in lime. Amber is kept for warnings.

### Fixed
- At 1280x720 the list of missing items could be cut off at the bottom of the price panel. The panel now fits the window from where it starts and scrolls inside, so the list and the quote actions stay reachable.

## [0.4.0] - 2026-11-14

### Added
- Filament stock note under the price: when a quote prints more of a Spoolman filament than its spools that are not archived have left, counting every plate copy and run, the price panel says how much is left and how much the quote needs. Filament with no remaining weight in Spoolman is not checked, and nothing is deducted.
- "Export list" in the Quotes tab writes the quotes shown (search applied) to one CSV for bookkeeping: number, date, customer, title, currency, channel, quantity, unit price, total, margin and whether each quote is complete, from the numbers saved with each quote.

### Changed
- Prices of new quotes on a channel with fees or tax are lower than before. Markup now means what its help says: profit after the channel's fees and tax is the markup times the cost (calculation version 3). Before, the markup was turned into a margin on the gross price, so fees were charged on top of the profit as well: a 10.00 cost at 100% markup on a 20% fee channel was priced 33.32 (16.66 profit) and is now 25.00 (10.00 profit). With no fees and no tax nothing changes. Quotes saved earlier keep their numbers; "Reprice with the current calculation" moves one to version 3. The "under target" note now compares markups, and "No price works" can only happen to quotes saved before this version.

### Fixed
- A filament matched in Spoolman whose spools and filament have no price can now take a typed price per kg. The "Or type a price per kg" field was shown for it but the typed value was ignored, so the slot stayed unpriced and the quote could not be exported.
- Two filament presets matched to the same Spoolman filament, when Spoolman has no price for it and each preset has its own cost, no longer stop the quote with "Same filament with two prices".
- A saved quote whose date in `quotes.json` cannot be read (or whose validity is out of range) no longer breaks the quote sheet, print and HTML export; the date and "valid until" lines are left empty.
- A saved quote with a currency code that is not three letters is set aside as an unreadable row (kept in `quotes.json` and counted) instead of breaking the Quotes list.
- A negative filament weight in G-code or in an imported `.gcode.3mf` reads as unknown instead of reaching the price engine, which refused the whole quote. An imported plate numbered 0 or below takes its position in the file instead of becoming "Plate 0".
- An imported `.gcode.3mf` that numbers two plates the same now lists its plates in file order, so each plate keeps its own include box and copies count instead of sharing them.

## [0.3.1] - 2026-11-14

### Changed
- Build tools: TypeScript 7.0.2, jsdom 31.0.1 and the shared Orca UI foundation 3.1.0. vue-tsc type-checks the interface on the TypeScript 6 compiler from `@typescript/typescript6`, because TypeScript 7 has no JS API yet. The plugin and its page are unchanged.

## [0.3.0] - 2026-11-13

### Changed
- The interface runs on PrimeVue 5.0.5 (shared Orca UI foundation 3.0.2). No visible change is intended. PrimeVue 5 needs a newer web view: macOS with WebKit 17.5 or later, WebView2 on Windows, WebKitGTK 2.44 or later on Linux.
- The page is about 56 kB larger (935 kB, 245 kB gzipped); the size gate is now 960 kB.

## [0.2.2] - 2026-11-13

### Changed
- README links the other plugins of the family (Organizer, Spooler, U1 Control) on GitHub and Orca Cloud, with refreshed previews. No change to pricing, quotes or the interface.

## [0.2.1] - 2026-11-12

### Changed
- Build tools only: shared Orca UI foundation 2.0.3 (Vite 8.3.8, @vitejs/plugin-vue 6.0.11). No change to pricing, quotes or the interface.

## [0.2.0] - 2026-11-12

Not yet run inside OrcaSlicer (see `docs/live-run.md`); everything below was checked with the mock host, fixtures and a fake `orca` module. Pricing results of a saved quote do not change unless you choose "Reprice with the current calculation".

### Added

- "Not ready to send" list: when a quote cannot leave the app, every gap is named per field (plate, slot, what is missing) instead of one generic sentence.
- Quotes saved before the completeness flags are read from their own provenance: a price of 0 stays unknown (nothing produces a free filament), and so does a slot weight of 0 even beside a slot with a positive weight (the host never proved that rule: `core._slots` drops all-zero slots and a missing `used_g` is null). A zero the record cannot explain can be confirmed on purpose, one slot or plate at a time ("Confirm 0"), which edits the open quote and changes nothing until it is saved. Plate time 0 is never confirmable. This does not release legacy quotes in bulk or change stored values.
- Order total is a result line when quantity is above 1 or shipping is charged, and also on the narrow price bar. Quote actions link to the Quotes list after saving.
- Mock scenario `?state=legacyQuote` (dev harness only) and mock screenshots in `docs/screenshots/mock-*.png`.

### Changed

- The interface now uses Vue 3.5.45 with PrimeVue 4.5.5 and the shared Orca theme (foundation 2.0.2: palette, type scale, focus, light/dark, pt-BR/en) for every control: buttons, fields, selects, checkboxes, tabs, dialogs, menus, popovers, alerts and toasts. Calculations, saved quotes, profiles and the host protocol are untouched.
- Dialogs, menus and popovers return keyboard focus to the control that opened them. Settings groups wrap instead of scrolling at narrow widths or zoom. Quote list columns for channel and margin give way to the Open button in narrow windows.
- The single-file UI is larger (387,010 B to about 877 kB; the CI limit moves from 400,000 B to 900,000 B) because it now bundles Vue's options API and PrimeVue. The wheel carries the Vue, PrimeVue and PrimeUIX licenses.
- The build verifies the shared UI snapshot (`ui/shared`) before bundling. CI and the publish workflow run the same check first.
- "Fixed fee per sale" now reads "Fixed fee per piece" (and "Taxa fixa por peça"): the fee has always been worked out per piece and multiplied by the quantity. The markup help says fees and tax come on top. Pricing behavior is unchanged.
- README and spec describe the current flow: imported plates stay until you choose the new slice; the screenshots are marked as older than parts of the interface.
- The host sends a per-plate `consumption` field (`known`, `zero` or `missing`) in the plate shape; contract fixtures are regenerated.
- The publish workflow now runs when a GitHub release is published (the event Orca Cloud accepts), takes the changelog from this file, and attaches the wheel and `SHA256SUMS` to the release.

### Fixed

- A slice that reports no filament use (time with no weights, or a total with no per-slot split) is no longer priced as free material. It is flagged as "filament use unknown" and blocks export, print and the quote sheet; a file that states 0 g is a confirmed zero.
- Saving, reopening, duplicating and reloading a quote keeps what was unknown (time, weight, filament price) unknown. Such a draft can be saved, but the Print, CSV and HTML paths (calculator, quote list, preview) all refuse it with the reason and a way to fix it. Quotes saved before this read a zero as unknown, conservatively.
- Order cost is no longer rounded per piece before being multiplied back: 14.9 g at 100/kg for 100 pieces costs 149 centavos, not 100. Each cost line is rounded once on the whole order, spare pieces and per-piece, per-plate and per-order extras included. This is calculation version 2; quotes saved earlier have no version and keep their numbers. The quote's note offers "Reprice with the current calculation", an explicit action.
- Per-piece breakdown details of current quotes: filament and extras no longer multiply order totals a second time. Legacy quotes retain their original calculation rules. With a quantity of 2, filament of R$ 31.77 + R$ 10.29 is R$ 42.06 per piece; extras of one ring at R$ 0.50 plus two magnets at R$ 0.40 each come to R$ 1.30 per produced piece. The price of one unit of an accessory is multiplied by the quantity used per piece (no pack pricing), and saving a quote deducts no stock.
- Removing or changing the Spoolman address now clears the prices, filaments and currency that came from it. A late reply from the old address is ignored. Saved quotes keep their own currency and prices.
- Quote numbers are chosen inside the serialized write that stores the quote, so concurrent duplicates, retries and queued saves never share a number or an export file name.
- The stock warning for extras now counts per-plate extras (copies of included plates x runs), spare pieces, and every row of the same catalog item together. Rows remember their catalog item, so renaming does not unlink them. Nothing is deducted.
- Changing the language reformats money and number fields in place, keeping the value; an invalid edit is left as typed.
- Opening Quotes moves keyboard focus to its title, like the other views.
- Closing a quote, opening another, using the current slice, or the host switching project no longer drops unsaved customer, notes, edited values or confirmed zeros silently: a toast offers Undo with the whole previous draft and quote id; Undo never overwrites newer edits. The toast stays while hovered or keyboard-focused, and focus returns after it is dismissed. The text beside the spare pieces explains that they carry per-piece extras too.
- Header: the tabs never shrink and keep their names at 1100 and 1280 in pt-BR; the printer and Spoolman chips truncate (full text stays as accessible name and tooltip); narrow or zoomed, the current tab keeps its name; below 480 px the navigation takes its own row. The language select is only in Settings.
- Narrow layouts fit (section grids, summary, tool rows), the colour input has an accessible name, error text keeps its contrast in the dark theme, and table rows no longer carry an invalid `aria-selected`.
- An incomplete price is marked beside the numbers (neutral hero, "Incomplete: N items missing", "See what's missing", Profit and Margin "partial"); unknown costs stay in the breakdown as a dash with the reason; an offline Spoolman says which prices stand in, on the price and in Extras and stock.
- "Pieces ordered" and "Copies per run" are labelled apart; a line shows ordered = runs x pieces per run from the engine's own numbers.
- Technical details of a host error sit in a collapsed disclosure; checkboxes follow the plugin accent; icon and label spacing; forced-colors focus and current-tab styles; the primary button uses our own white-on-#00675B pair in both themes.
- Removing an extra moves focus to the neighbouring row (or "+ Extra"); saving an extra to the catalog keeps focus on the row.
- Breakdown amounts and tile values wrap instead of overflowing with large amounts.
- Tests close their HTTP servers (stop, close the socket, join the thread), and the browser evidence scripts close their Chrome in `finally`.

## [0.1.1] - 2026-11-11

### Added

- A "?" button in the header opens a step-by-step guide, from sliced plates to the saved quote. Each cost section has its own "?" that opens the guide at that step.
- An "Extras and stock" tab, between Quotes and Settings. It holds the extras catalog, with an optional count on hand per item and an "Out of stock" badge at zero, and a read-only filament summary from Spoolman: spools and grams left per filament.
- In the calculator, an extra that matches a catalog item with a stock count shows it, and warns when the quote needs more than you have (per piece and per order). Nothing is deducted automatically.
- Quote sheet branding: logo (PNG, JPEG or WebP, re-encoded and resized), tax ID, phone, email, website, address, payment terms and an accent color. Settings › Quote sheet shows a live sample beside the form. The quote preview has an "Edit logo and details" button.

### Changed

- Settings shows one group at a time behind tabs (a side rail on wide windows, a row of tabs on narrow ones) instead of one long page. The extras catalog moved out of Settings to the "Extras and stock" tab.
- A saved quote keeps the company details it was saved with. The logo always comes from the current settings.
- The profit field is now markup over cost instead of margin on price. 100% markup sells for twice the cost. A saved margin above 90.91% (1000% markup) is reset to the default, 100% markup.
- In BRL, USD and EUR every cost starts from a typical value: price per kWh, labor rate, printer price and lifetime. An energy or labor rate saved as "not set" takes that value. Other currencies start empty.

### Fixed

- Number and money fields no longer rewrite what you type. The text stays as typed while typing, on Enter and when leaving the field; only its punctuation is checked.

## [0.1.0] - 2026-11-11

First version. Not yet run inside OrcaSlicer; see `docs/live-run.md`.

### Added

- A Print Calculator tab for OrcaSlicer 2.5 that prices each build plate of the open project.
- Plate capture from the G-code OrcaSlicer writes after slicing, with an include toggle and a copies stepper per plate, and a "may be out of date" warning for project changes made after a slice.
- Import of sliced `.gcode.3mf` files (up to 100 MB).
- Filament prices from Spoolman, matched by manual pick, Spooler mapping, `(#ID)` in the preset name, or `filament_notes`, with fallback to the preset price or a typed price.
- Printer power suggestions with an "Estimated" badge and a generic 120 W for models without an entry.
- Cost sections for machine and energy, labor, extras (with a catalog), shipping and sales fee.
- User-defined sales channels with percent fee, fixed fee, tax and optional price tiers, and a side-by-side channel comparison. No marketplace integration.
- Target margin, minimum order, and four rounding modes: Exact, Round (3 digits), Ends in 9, Ends in 0 or 5.
- Quantity, discount tiers, batch pricing and spare pieces.
- Saved quotes that keep their own inputs and currency.
- Quote sheet with print or save as PDF through the print dialog, plus CSV and HTML export to the plugin data folder.
- English and Brazilian Portuguese interface, any currency, and dark and light themes.
- Local build and install script for macOS (`scripts/dev-install.sh`).

### Known limitations

- Not yet verified inside OrcaSlicer.
- Bambu Lab G-code parsing rests on synthetic fixtures.
- Linux and Windows paths, printing and the file picker are unverified.
- Plate thumbnails are not shown.
- Out-of-date detection does not see mirroring, centering, unsaved setting changes or plates reordered by drag.
- The first slice of a plate relies on the selected plate when slicing ends.
- Published on the OrcaCloud hub as 0.1.0, not yet verified inside OrcaSlicer.
