// The READMEs quote these page strings word for word: when one changes, the README sentence has to change with it (CALC-007).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { messages, type MessageKey } from "../src/i18n/messages";

const read = (name: string): string => readFileSync(join(process.cwd(), "..", name), "utf8");
const QUOTED: MessageKey[] = ["match.pricedBy.spool", "match.pricedBy.filament", "req.spooler.notFound", "req.spooler.unreadable",
  "req.connected", "field.failureMode.expected_waste", "field.failureMode.plate_waste"];
const withSpares = (text: string): string => text.split(":")[0];

describe("README wording", () => {
  for (const [file, lang] of [["README.md", 0], ["README.pt-BR.md", 1]] as const) {
    test(`${file} quotes the page's current strings`, () => {
      const readme = read(file);
      for (const key of QUOTED) {
        const row = messages[key] as readonly string[];
        expect(readme, key).toContain(`"${row[lang] ?? row[0]}"`);
      }
      const row = messages["price.withSpares"] as readonly string[];
      expect(readme).toContain(`"${withSpares(row[lang] ?? row[0])}"`);
    });
  }
});
