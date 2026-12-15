/// <reference lib="es2022.intl" />
import type { AskRequest, AskResponse, AskSource } from "./ask.contract";
import { generateDraft, type GenerationResult } from "./ask.generation";
import { load, search, type Story } from "./ask.repository";
import { articleParagraphs, retrieveEvidence, searchIntent } from "./ask.retrieval";
import { keywords } from "./ask.terms";
import { resolveSearch } from "./ask.context";
import { cacheAnswer } from "./ask.cache";
import { isManagedMediaObject, mediaBucketName } from "../../storage/publication-media-path";

type Draft = Extract<GenerationResult, { code: "draft" }>;
const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
const unsafe = /[<>\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]|(?:https?:|www\.|javascript:|data:|\/\/)/iu;

// The reader builds /article/:slug with RouterLink. Never copy a URL, body,
// credits or other private fields from a draft into the public response.
function trustedImage(value?: string) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return;
    const prefix = url.origin === process.env.API_BASE_URL?.replace(/\/$/, "")
      ? "/api/media/objects/"
      : url.origin === process.env.SUPABASE_URL?.replace(/\/$/, "")
        ? "/storage/v1/object/public/" + mediaBucketName() + "/" : undefined;
    if (prefix && url.pathname.startsWith(prefix) && isManagedMediaObject(url.pathname.slice(prefix.length))
      && /\.(?:webp|jpe?g|png|gif)$/i.test(url.pathname)) return url.href;
  } catch { /* Omit invalid thumbnails. */ }
}

function sourceCard(row: Story): AskSource {
  const { slug, title, category, publishedAt } = row;
  const image = trustedImage(row.image);
  return { slug, title, category, publishedAt, ...(image ? { image } : {}) };
}

function sentenceKey(text: string) {
  return text.trim().replace(/\s+/g, " ").normalize("NFC").replace(/\.$/, "");
}

// A verbatim sentence can still refer to a different topic or time period.
// Only use the headline for an implicit year when the paragraph is unambiguous.
function matchesQuestion(sentence: string, paragraph: string, title: string, terms: string[]) {
  if (!terms.length) return true; // Broad discovery prompts.
  const year = /^(?:19|20)\d{2}$/;
  const dates = terms.filter(term => year.test(term));
  const tokens = keywords(sentence);
  const headline = keywords(title);
  if (dates.length) {
    const stated = [...tokens].filter(term => year.test(term));
    if (stated.some(date => !dates.includes(date))) return false;
    if (!stated.length && [...keywords(paragraph)].some(term => year.test(term) && !dates.includes(term))) return false;
    if (!dates.every(date => tokens.has(date) || headline.has(date))) return false;
  }
  const subjects = terms.filter(term => !year.test(term));
  const specific = subjects.filter(term => !['student', 'campus', 'university', 'update'].includes(term));
  const topics = specific.length ? specific : subjects;
  if (!topics.length || topics.some(term => tokens.has(term))) return true;
  // Allow a lead to repeat a headline figure instead of its subject.
  return topics.some(term => headline.has(term)) &&
    [...tokens].some(term => /^\d{3,}$/.test(term) && !year.test(term) && headline.has(term));
}

// Check sentence boundaries in the full article, not a 600-character window:
// a window may start after "did not" or stop before a qualifying clause.
function supportedSentences(row: Story, passages: string[], terms: string[]) {
  const supported = new Set<string>();
  for (const paragraph of articleParagraphs(row.content)) {
    const relevant = passages.filter(p => p && paragraph.includes(p));
    if (!relevant.length) continue;
    for (const { segment } of sentences.segment(paragraph)) {
      const sentence = segment.trim();
      if (relevant.some(p => p.includes(sentence)) && matchesQuestion(sentence, paragraph, row.title, terms)) {
        supported.add(sentenceKey(sentence));
      }
    }
  }
  return supported;
}

function verify(draft: Draft, rows: Map<string, Story>, terms: string[]): AskResponse | null {
  const { answer, evidence } = draft;
  if (!answer.trim() || answer.length > 2000 || unsafe.test(answer)) return null;
  const support = evidence.map(({ source, paragraphs, revision }) => {
    const row = rows.get(source.slug);
    if (!row || !revision || revision !== row.revision ||
        row.title !== source.title || row.publishedAt !== source.publishedAt) return null;
    return supportedSentences(row, paragraphs, terms);
  });

  const sources: AskSource[] = [];
  const numbers = new Map<number, number>();
  let offset = 0;
  // Each group ends a claim. Every cited article must support that same claim.
  for (const match of answer.matchAll(/\[[1-3]\](?:[ ]*\[[1-3]\])*\.?/g)) {
    const claim = answer.slice(offset, match.index).trim()
      .replace(/^[-•] +/, "").replace(/^(?:According to PARAGON|Ayon sa PARAGON): +/, "");
    if (/[\[\]\n]/.test(claim) || !/\p{L}/u.test(claim)) return null;
    const key = sentenceKey(claim);
    const seen = new Set<number>();
    for (const marker of match[0].matchAll(/\[([1-3])\]/g)) {
      const index = Number(marker[1]) - 1;
      if (seen.has(index) || !support[index]?.has(key)) return null;
      seen.add(index);
      if (!numbers.has(index)) {
        const row = rows.get(evidence[index]!.source.slug)!;
        numbers.set(index, sources.push(sourceCard(row)));
      }
    }
    offset = match.index! + match[0].length;
  }
  if (!sources.length || answer.slice(offset).trim()) return null;
  const text = answer.replace(/\[([1-3])\]/g, (_, id: string) => "[" + numbers.get(Number(id) - 1) + "]");
  return { code: "answered", answer: text, sources };
}

// Recheck even fallback cards: the provider may have taken several seconds.
export async function validateDraft(result: GenerationResult, reload = load, query?: string): Promise<AskResponse> {
  const unavailable = { code: "unavailable" as const, error: "Ask PARAGON is unavailable." };
  if (result.code === "unavailable") return unavailable;
  const candidates = result.code === "draft" ? result.evidence.map(item => item.source) : result.sources;
  const slugs = candidates.map(source => source.slug);
  if (!slugs.length || slugs.length > 3 || new Set(slugs).size !== slugs.length ||
      slugs.some(slug => !/^[a-z0-9-]{1,255}$/.test(slug))) {
    return { code: "insufficient", sources: [] };
  }
  try {
    const rows = new Map((await reload(slugs)).filter(row =>
      slugs.includes(row.slug) && row.status === "Published" && row.title.trim() &&
      Date.parse(row.publishedAt) <= Date.now()
    ).map(row => [row.slug, row]));
    const sources = slugs.flatMap(slug => {
      const row = rows.get(slug);
      return row ? [sourceCard(row)] : [];
    });
    if (!sources.length) return { code: "insufficient", sources };
    if (result.code !== "draft") return { code: result.code, sources };
    return verify(result, rows, query ? searchIntent(query).terms : []) ?? { code: "fallback", sources };
  } catch {
    return unavailable;
  }
}

export async function generateValidatedAnswer(
  input: AskRequest,
  signal: AbortSignal,
  cacheKey?: string,
  reserve?: (amount: number) => Promise<boolean>,
  onProviderError?: () => void,
): Promise<AskResponse> {
  const draft = await generateDraft(input.question, {
    history: input.history, signal,
    ...(reserve ? { reserve } : {}),
    ...(onProviderError ? { onProviderError } : {}),
  });
  signal.throwIfAborted();
  const query = resolveSearch(input);
  if (!query) return { code: "insufficient", sources: [] };
  const result = await validateDraft(draft, load, query);
  signal.throwIfAborted();
  if (cacheKey && result.code === "answered" && draft.code === "draft") {
    cacheAnswer(cacheKey, input, draft, result);
  }
  return result;
}

// This path must remain usable without any Workers AI allocation, including
// the embedding budget shared with normal public search.
export async function keywordFallback(input: AskRequest, signal: AbortSignal): Promise<AskResponse> {
  const query = resolveSearch(input);
  if (!query) return { code: "insufficient", sources: [] };
  signal.throwIfAborted();
  const result = await retrieveEvidence(query, {
    search: (terms, category) => search(terms, category, false),
    load,
  });
  signal.throwIfAborted();
  return validateDraft({
    code: result.code === "ready" ? "fallback" : "insufficient",
    sources: result.evidence.map(item => item.source),
  });
}
