// Typed-answer matching: exact spelling, but ignores case, accents, punctuation
// and a leading "the"; "St" and "Saint" are treated as the same word.

const SPECIAL = { 'ø': 'o', 'ł': 'l', 'æ': 'ae', 'œ': 'oe', 'ß': 'ss', 'đ': 'd', 'ı': 'i', 'þ': 'th' };

export function norm(s) {
  return String(s)
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[øłæœßđıþ]/g, ch => SPECIAL[ch])
    .replace(/&/g, ' and ')
    .replace(/[’'`.]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\bst\b/g, 'saint')
    .replace(/^the /, '');
}

export function matches(input, acceptedNames) {
  const n = norm(input);
  return n.length > 0 && acceptedNames.some(a => norm(a) === n);
}
