// One shared key list for the offline page. Language-specific plural forms stay keyed.
import { de } from "./de.ts";
import { es } from "./es.ts";
import { it } from "./it.ts";
import { column } from "./messages.ts";
import { pl } from "./pl.ts";
import { ru } from "./ru.ts";
import { zhCN } from "./zh-CN.ts";

const en = column(0);
const keys = Object.keys(en);
const columns = Object.entries({ en, "pt-BR": column(1), es, de, "zh-CN": zhCN, pl, ru, it })
  .map(([lang, dict]: [string, Record<string, string>]) => [
    lang, keys.map((k) => dict[k]), Object.fromEntries(Object.entries(dict).filter(([k]) => !(k in en))),
  ] as const);

export default { keys, columns };
