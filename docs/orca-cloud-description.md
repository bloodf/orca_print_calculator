# Orca Cloud description

The text of the plugin page on Orca Cloud: <https://cloud.orcaslicer.com/p/521c07cf6de2>. Paste the block as it is. The images to upload with it are listed in [release.md](release.md#orca-cloud-listing).

The listing is English only and stays under Orca Cloud's 4000 characters; the full description is [README.md](../README.md). The feature images are linked from the `main` branch of this repository, so they show once the files are on `main`. The screenshots inside them are the plugin's page in a browser with sample data and a mock host, not captures from inside OrcaSlicer.

```markdown
Price an OrcaSlicer project from the sliced plates. Check filament, print time and costs, compare sales channels and save a numbered quote in your currency.

[Read the full guide](https://github.com/bloodf/orca_print_calculator/blob/main/README.md)

## Start with a slice

1. Subscribe on this page. In OrcaSlicer 2.5.0 or newer, open **Plugins**, refresh and enable Print Calculator. Leave full access off.
2. In **Print Calculator**, use **Set up once** to choose filament pricing, energy cost and your hourly rate. Spoolman is optional.
3. Slice a plate, choose **Slice all** or import a sliced `.gcode.3mf`. Use **Refresh** if a plate is missing.

To price a part without slicing, choose **Add manual entry** under **Plates** and enter the filament weight and print time in hours and minutes. It is priced like a sliced plate and saved alongside the sliced plates in a quote.

![Account for filament costs](https://raw.githubusercontent.com/bloodf/orca_print_calculator/main/assets/orca-cloud/orca_print_calculator-feature-01-filament-en.png)

## Check the inputs

Under **Plates**, select each filament to see its grams, price per kg and price source. Use **Change** to choose a Spoolman spool or enter a price. Check for missing quantities and prices before quoting. The stock view makes no deductions.

![Include the work behind each print](https://raw.githubusercontent.com/bloodf/orca_print_calculator/main/assets/orca-cloud/orca_print_calculator-feature-02-costs-en.png)

Under **Costs**, include printer wear, energy, failures, labour, accessories, shipping, fees and tax. Use the rates that apply to your business. The plugin has no connection to a marketplace.

![Set a price with margin](https://raw.githubusercontent.com/bloodf/orca_print_calculator/main/assets/orca-cloud/orca_print_calculator-feature-03-price-en.png)

## Compare and save

Under **Price**, enter **Pieces ordered**, select a channel and set the markup. Compare the price per piece and break-even point. Check **Where the price goes** for the actual profit after costs and fees. Markup and profit margin use different bases.

![Keep quotes for the next order](https://raw.githubusercontent.com/bloodf/orca_print_calculator/main/assets/orca-cloud/orca_print_calculator-feature-04-quotes-en.png)

Choose **Save quote** to keep the figures with a quote number. Reopen or duplicate a quote in **Quotes**, where an optional part photo helps tell similar parts apart. Use **Print quote** for a summary or an itemised sheet. Choose PDF in the print dialog or export CSV or HTML to the plugin’s exports folder.

## Privacy

Quotes and exports stay on your computer. No telemetry. The optional Spoolman connection reads stock and pricing from the address you configure. While Spooler is running, the calculator can use local Spooler files to suggest its server address and match presets.

## Languages

English, Brazilian Portuguese, Spanish, German, Simplified Chinese, Polish, Russian and Italian.

## More plugins by bloodf

[Organizer](https://cloud.orcaslicer.com/p/5bf381fd42d4) · [Embedder](https://cloud.orcaslicer.com/p/58222d4f9e52) · [Spooler](https://cloud.orcaslicer.com/p/50c35dcbd6f3) · [U1 Control](https://cloud.orcaslicer.com/p/55b8c347d443) · [Kobra Control](https://cloud.orcaslicer.com/p/59c786285255)

[Flashforge Control](https://cloud.orcaslicer.com/p/56f58e9e5a45) · [Creality Control](https://cloud.orcaslicer.com/p/5074c5e93708)

Each plugin works independently.
```
