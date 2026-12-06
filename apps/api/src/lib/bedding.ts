/**
 * Bed linen and other bedding (sheets, duvet covers, bedspreads, quilts, pillowcases, throws for a bed): tested in
 * the stock bedrooms, and the room preview is told to dress the bed with it. English and Arabic (incl. Egyptian).
 */
const BEDDING = new RegExp(
  [
    "bed ?(?:sheet|linen|spread|cover|set|skirt|runner|throw)s?",
    "fitted sheets?",
    "flat sheets?",
    "sheets? set",
    "duvet(?: cover)?s?",
    "quilts?",
    "comforters?",
    "coverlets?",
    "pillow ?(?:case|cover|sham)s?",
    "shams?",
    "bedding",
    "linen sets?",
    "ملا[يء]ات?",
    "ملاية",
    "مفارش? سرير",
    "مفرش",
    "غطاء? سرير",
    "أغطية سرير",
    "لحاف",
    "كوفرتات?",
    "كوفرته",
    "كيس مخدة",
    "أكياس مخدات",
    "طقم سرير",
    "بطانية",
    "ديفيه",
    "دوفيه",
  ].join("|"),
  "i",
);

export function isBedding(...texts: (string | null | undefined)[]): boolean {
  return BEDDING.test(texts.filter(Boolean).join(" "));
}

/** The line added to the room-preview instructions for bedding. */
export const BEDDING_HINT =
  "This product is bedding. Dress the bed in the photo with it, replacing the bedding that is there now: cover the mattress, duvet and pillows as shown in the product photos (every piece of the set, its folds, drape and how it hangs over the sides). Keep the bed's own size, shape, frame and headboard; fit the bedding to that bed. If the room has no bed, place it neatly folded where it would naturally go.";
