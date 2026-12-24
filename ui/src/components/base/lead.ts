/** A message as a banner reads it: the first sentence is the title, whatever follows is the body. */
export function lead(text: string): [title: string, body: string] {
  // A Latin full stop ends the title when a space and then an upper-case letter follow it ("Nr. 0042" and "24 de dez. de 2026" stay whole); a Chinese one (。！？) needs none.
  const m = /^(.*?(?:[.!?](?=\s+\p{Lu})|[。！？]))\s*(\S.*)$/su.exec(text.trim());
  return m ? [m[1]!, m[2]!] : [text.trim(), ""];
}
