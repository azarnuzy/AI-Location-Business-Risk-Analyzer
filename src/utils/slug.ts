const MAX_SLUG_LENGTH = 60;
const COMBINING_DIACRITICS_REGEX = /[̀-ͯ]/g;

// Dipakai untuk nama file laporan (mis. "jakarta-selatan-kafe.pdf") agar mudah
// dikenali tanpa membuka file, sambil tetap aman dipakai sebagai path.
export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(COMBINING_DIACRITICS_REGEX, "") // buang diakritik (e.g. e -> e)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, "");
}
