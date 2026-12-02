export const MAX_TAG_LENGTH = 50;

const ignoredWords = new Set(
  ('a an and ang are as at be been but by for from had has have in into is it its ' +
    'mga may na nang ng of on or para said says sa that the their this to was were ' +
    'when where who will with after before also during new recent article ayon').split(' ')
);

// Keep aliases explicit so a campus acronym cannot accidentally map to a different organization.
const aliases = new Map([
  ['commission on higher education', ['ched']],
  ['department of science and technology', ['dost']],
]);

export function cleanTag(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export function tagKey(value: string): string {
  return cleanTag(value.normalize('NFKC')).toLowerCase();
}

export function isValidNewTag(value: string): boolean {
  return value.length <= MAX_TAG_LENGTH && !value.includes(',') && /[\p{L}\p{N}]/u.test(value);
}

function words(value: string): string[] {
  return value.normalize('NFKC').match(/[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*/gu) ?? [];
}

function phraseKey(value: string): string {
  return tagKey(words(value).join(' ').replace(/’/g, "'"));
}

function aliasNames(key: string): string[] {
  for (const [preferred, alternatives] of aliases) {
    if (key === preferred || alternatives.includes(key)) return [preferred, ...alternatives];
  }
  return [key];
}

function tagIdentity(value: string): string {
  const names = aliasNames(phraseKey(value));
  return names.length > 1 ? names[0] : tagKey(value);
}

export function sameArticleTag(first: string, second: string): boolean {
  return tagIdentity(first) === tagIdentity(second);
}

export function findArticleTags(catalog: string[], query: string): string[] {
  const key = phraseKey(query);
  if (!key) return [];
  return catalog.map(tag => {
    const names = aliasNames(phraseKey(tag));
    const score = tagKey(tag) === tagKey(query) ? 5 : sameArticleTag(tag, query) ? 4 :
      names.some(name => name === key) ? 3 :
      names.some(name => name.startsWith(key)) ? 2 :
      names.some(name => name.includes(key)) ? 1 : 0;
    return { tag, score };
  }).filter(match => match.score > 0)
    .sort((a, b) => b.score - a.score || a.tag.localeCompare(b.tag))
    .map(match => match.tag);
}

function overlaps(first: string, second: string): boolean {
  if (subsumes(first, second) || subsumes(second, first)) return true;
  return first.split(' ').some((token, index, tokens) =>
    index > 0 && subsumes(second, tokens[index - 1] + ' ' + token));
}

function subsumes(first: string, second: string): boolean {
  return (' ' + first + ' ').includes(' ' + second + ' ');
}

export function suggestArticleTags(
  title: string, excerpt: string, lead: string, catalog: string[], selected: string[],
): string[] {
  const sources = [
    { text: title, weight: 6 },
    { text: excerpt, weight: 4 },
    { text: lead, weight: 2 },
  ];
  const candidates = new Map<string, { label: string; score: number }>();

  for (const { text, weight } of sources) {
    const seen = new Set<string>();
    // Keep sentence boundaries so unrelated words don't become a suggested phrase.
    for (const sentence of text.split(/[.!?;,:\n]+/)) {
      const tokens = words(sentence);
      for (let start = 0; start < tokens.length; start++) {
        for (let length = 1; length <= 3 && start + length <= tokens.length; length++) {
          const phrase = tokens.slice(start, start + length);
          const label = phrase.join(' ');
          const key = phraseKey(label);
          if (label.length > MAX_TAG_LENGTH || seen.has(key) ||
              ignoredWords.has(tagKey(phrase[0])) || ignoredWords.has(tagKey(phrase[length - 1])) ||
              !/\p{L}/u.test(label) ||
              (length === 1 && label.length < 4 && !/^[A-Z]{2,3}$/.test(label))) continue;
          seen.add(key);
          const old = candidates.get(key);
          candidates.set(key, { label: old?.label ?? label, score: (old?.score ?? 0) + weight + (length - 1) * 0.5 });
        }
      }
    }
  }

  const sourceKeys = sources.map(source => ({ key: phraseKey(source.text), weight: source.weight }));
  const canonicalKeys = new Map<string, string>();
  for (const label of catalog) {
    const key = phraseKey(label);
    if (!key) continue;
    const names = aliasNames(key);
    const evidence = sourceKeys.reduce((score, source) =>
      score + (names.some(name => subsumes(source.key, name)) ? source.weight : 0), 0);
    if (evidence === 0) continue;
    candidates.set(key, { label, score: evidence + 4 + (aliases.has(key) ? 0.1 : 0) });
    for (const name of names) canonicalKeys.set(name, names[0]);
  }

  const chosen = selected.map(tag => canonicalKeys.get(phraseKey(tag)) ?? phraseKey(tag)).filter(Boolean);
  const result: string[] = [];
  for (const [key, candidate] of [...candidates].sort((a, b) => b[1].score - a[1].score)) {
    const canonical = canonicalKeys.get(key) ?? key;
    if (chosen.some(existing => overlaps(existing, canonical))) continue;
    chosen.push(canonical);
    result.push(candidate.label);
    if (result.length === 6) break;
  }
  return result;
}
