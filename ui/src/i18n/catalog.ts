// One shared key list for the offline page. Language-specific plural forms stay keyed.
import { de } from "./de";
import { es } from "./es";
import { column } from "./messages";
import { pl } from "./pl";
import { ru } from "./ru";
import { zhCN } from "./zh-CN";

const en = column(0);
const keys = Object.keys(en);
const columns = Object.entries({ en, "pt-BR": column(1), es, de, "zh-CN": zhCN, pl, ru })
  .map(([lang, dict]: [string, Record<string, string>]) => [
    lang, keys.map((k) => dict[k]), Object.fromEntries(Object.entries(dict).filter(([k]) => !(k in en))),
  ] as const);

export default { keys, columns };
