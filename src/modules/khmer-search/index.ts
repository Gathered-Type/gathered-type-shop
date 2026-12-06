/** Khmer tokenization and search helpers.
 * Pure matching only: no database, network, dictionary download or sale effects.
 */
const zeroWidth = /[\u200b-\u200d\ufeff]/g;
const boundaries = /[\s\u200b]+/u;
const khmer = /[\u1780-\u17ff]/u;

export function normalizeKhmer(value: string): string {
  return value.normalize("NFKC").replace(zeroWidth, "").toLowerCase();
}

export function splitKhmerWords(value: string): string[] {
  return [
    ...new Set(value.split(boundaries).map(normalizeKhmer).filter(Boolean)),
  ];
}

/** Segment Khmer only; keep English words, SKUs and barcode punctuation intact. */
export function segmentKhmer(
  value: string,
  vocabulary?: readonly string[],
): string[] {
  const words = splitKhmerWords(value);
  if (vocabulary) {
    // A server-prepared catalog vocabulary avoids browser ICU dictionary/version
    // differences and survives offline reloads. Never skip an unknown character.
    const candidates = [...vocabulary].sort((a, b) => b.length - a.length);
    return [
      ...new Set(
        words.flatMap((word) => {
          if (!khmer.test(word)) return [word];
          const paths: (string[] | undefined)[] = new Array(word.length + 1);
          paths[word.length] = [];
          for (let i = word.length - 1; i >= 0; i--) {
            for (const token of candidates) {
              if (
                token &&
                word.startsWith(token, i) &&
                paths[i + token.length]
              ) {
                paths[i] = [token, ...paths[i + token.length]!];
                break;
              }
            }
          }
          return paths[0] || [word];
        }),
      ),
    ];
  }
  try {
    if (
      typeof Intl.Segmenter !== "function" ||
      !Intl.Segmenter.supportedLocalesOf(["km"]).length
    )
      return words;
    const segmenter = new Intl.Segmenter("km", { granularity: "word" });
    return [
      ...new Set(
        words.flatMap((word) =>
          khmer.test(word)
            ? [...segmenter.segment(word)]
                .filter((part) => part.isWordLike)
                .map((part) => part.segment)
            : [word],
        ),
      ),
    ];
  } catch {
    // Older offline devices still support normalized phrase and typed-word search.
    return words;
  }
}

/** Phrase first, then all typed words, then all ICU words. Scope before calling. */
export function khmerSearch<T>(
  items: T[],
  query: string,
  textOf: (item: T) => string,
  vocabulary?: readonly string[],
): T[] {
  const phrase = normalizeKhmer(query).trim();
  if (!phrase) return [];
  const indexed = items.map((item) => ({
    item,
    text: normalizeKhmer(textOf(item)),
  }));
  const match = (tokens: string[]) =>
    indexed
      .filter(({ text }) => tokens.every((token) => text.includes(token)))
      .map(({ item }) => item);
  const exact = match([phrase]);
  if (exact.length) return exact;
  const words = splitKhmerWords(query);
  if (words.length > 1) {
    const matches = match(words);
    if (matches.length) return matches;
  }
  if (!khmer.test(phrase)) return [];
  const segments = segmentKhmer(query, vocabulary);
  return segments.length > 1 ? match(segments) : [];
}

/** Prepare on the server from public/authorized catalog text, never customer data. */
export function buildKhmerVocabulary(texts: string[]): string[] {
  return [
    ...new Set(
      texts
        .flatMap((text) => segmentKhmer(text))
        .filter((word) => khmer.test(word)),
    ),
  ].sort();
}
