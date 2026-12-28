/**
 * Does a reply contain one of the accepted answers? A model writes typographic hyphens, apostrophes and spaces: the first run
 * marked "twenty‑nine" (with a non-breaking hyphen) wrong.
 */
const plain = (s) => String(s).toLowerCase().replace(/[‐-―−]/g, '-').replace(/[‘’]/g, "'").replace(/\s+/g, ' ');
export const has = (text, anyOf) => anyOf.some((s) => plain(text).includes(plain(s)));
