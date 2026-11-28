// Stable ids for controls (TST-2): lower case, hyphens, meaningful. AppProbe reads an element's
// HTML id as its identifier (#section-closet, #slider-round-face, #wear-school-day).
export function slug(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** An id made of parts, each slugged: id('wear', 'School day') → 'wear-school-day'. Empty without a base. */
export function childId(base, ...parts) {
  if (!base) return undefined;
  return [base, ...parts].map(slug).filter(Boolean).join('-');
}
