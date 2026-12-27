// The characters from U+00A0 to U+00FF, in order.
const latin =
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest " +
  "Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig " +
  "agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml";

const named = new Map<string, string>([
  ...latin.split(" ").map((name, i) => [name, String.fromCharCode(160 + i)] as const),
  ...Object.entries({
    ...{ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" },
    ...{ ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„", prime: "′", Prime: "″", hellip: "…", bull: "•" },
    ...{ frac13: "⅓", frac23: "⅔", frac15: "⅕", frac18: "⅛", frac38: "⅜", frac58: "⅝", frac78: "⅞", frasl: "⁄" },
    ...{ ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009", zwnj: "\u200c", zwj: "\u200d", euro: "€", trade: "™", minus: "−", le: "≤", ge: "≥", asymp: "≈", rarr: "→" },
    ...{ OElig: "Œ", oelig: "œ", Scaron: "Š", scaron: "š" },
  }),
]);

const lineBreak = /<(?:br|\/p|\/li|\/div|\/h[1-6])\b[^<>]*>/gi;
const tag = /<\/?(?:a|b|strong|i|em|u|small|span|font|p|div|ul|ol|li|h[1-6])(?:\s[^<>]*)?\/?>/gi;

/**
 * Turns text with bits of HTML in it into plain text: "&ouml;" becomes ö, a
 * <br> a new line, and other tags go. The server's plainText does the same for
 * recipes that were imported before the app did this, and testdata/html.json
 * holds cases for both.
 */
export function plainText(text: string): string {
  // Some codes are escaped twice.
  return decode(decode(text)).replace(lineBreak, "\n").replace(tag, "").replace(/[\u00a0\u2002\u2003\u2009]/g, " ").replace(/\u00ad/g, "");
}

// HTML numeric references 128–159 use this Windows-1252 replacement table.
// Some Node runtimes decode those bytes as Latin-1 even with the Windows label.
const windows1252 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";

function decode(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z][a-z\d]*));/gi, (code, decimal?: string, hex?: string, name?: string) => {
    if (name) return named.get(name) ?? code;
    const n = decimal ? Number(decimal) : parseInt(hex!, 16);
    if (n >= 128 && n < 160) return windows1252[n - 128]!;
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : code;
  });
}
