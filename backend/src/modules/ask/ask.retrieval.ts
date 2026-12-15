import { FilterXSS } from "xss";
import { askRequest, type AskSource } from "./ask.contract";
import * as repository from "./ask.repository";
import { keywords, words } from "./ask.terms";

type Retrieval = Pick<typeof repository, "search" | "load">;
type Evidence = { source: AskSource; paragraphs: string[]; revision: string };
type Result = { code: "ready" | "insufficient"; evidence: Evidence[] };

const plain = new FilterXSS({
  whiteList: {}, stripIgnoreTag: true, stripIgnoreTagBody: ["script", "style"],
});

export function articleParagraphs(html: string): string[] {
  const body = plain.process(html.replace(/<(?:br\b[^>]*|\/(?:p|li|blockquote|div|h[1-6]))>/gi, "\n"));
  return body.split(/\r?\n/).map(line =>
    line.replace(/&(?:nbsp|#160);/gi, " ").replace(/&amp;/gi, "&")
      .replace(/&(?:quot|#34);/gi, '"').replace(/&(?:apos|#39);/gi, "'")
      .replace(/\s+/g, " ").trim()
  ).filter(Boolean);
}

function paragraphs(html: string) {
  // Split before collapsing whitespace. Bound long paragraphs in windows so
  // evidence near the end can compete with the opening sentences.
  const chunks = new Set<string>();
  for (let text of articleParagraphs(html)) {
    while (text) {
      let end = Math.min(text.length, 600);
      if (end < text.length) {
        const space = text.lastIndexOf(" ", end);
        if (space > 300) end = space;
        if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
      }
      const chunk = text.slice(0, end).trim();
      if (chunk.length >= 8) chunks.add(chunk);
      text = text.slice(end).trimStart();
    }
  }
  return [...chunks];
}

function rank(story: repository.Story, terms: string[], browse: boolean) {
  const title = keywords(story.title);
  const hits = (tokens: Set<string>) => terms.filter(term => tokens.has(term)).length;
  const titleHits = hits(title);
  const years = terms.filter(term => /^\d{4}$/.test(term));
  const chunks = paragraphs(story.content);
  const passages = chunks.map(text => {
    const tokens = keywords(text);
    const combined = new Set([...title, ...tokens]);
    return { text, score: hits(tokens), coverage: hits(combined), yearsMatch: years.every(year => combined.has(year)) };
  }).filter(p => browse || (p.yearsMatch && p.score > 0 && p.coverage >= Math.ceil(terms.length * 0.6)))
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);
  // A topic may be named only in the headline. Accept a lead that repeats
  // a distinctive headline detail, never an arbitrary first paragraph.
  if (!passages.length && terms.length === 1 && titleHits === 1 && chunks[0]) {
    const lead = keywords(chunks[0]);
    const shared = [...title].filter(word => lead.has(word) && word.length >= 3);
    if (shared.length >= 2 || shared.some(word => /^\d{3,}$/.test(word))) {
      passages.push({ text: chunks[0], score: 0, coverage: 1, yearsMatch: true });
    }
  }
  if (!passages.length) return null;
  const { title: headline, slug, category, publishedAt, image } = story;
  const source: AskSource = { title: headline, slug, category, publishedAt, ...(image ? { image } : {}) };
  return {
    score: browse ? 0 : titleHits * 2 + passages[0]!.score * 3,
    evidence: { source, paragraphs: passages.map(p => p.text), revision: story.revision },
  };
}

export function searchIntent(query: string) {
  const prompt = words(query).join(" ");
  const category = prompt === "what are the latest sports updates" ? "Sports" : undefined;
  const browse = !!category || prompt === "what s happening on campus" || prompt === "surprise me with a story";
  const topic = prompt === "are there any university announcements" ? "announcement" : query;
  const terms = browse ? [] : [...keywords(topic)];
  return { prompt, category, browse, terms };
}

// Internal only. Never serialize evidence as the public chat response.
export async function retrieveEvidence(question: string, deps: Retrieval = repository): Promise<Result> {
  const empty: Result = { code: "insufficient", evidence: [] };
  const parsed = askRequest.safeParse({ question });
  if (!parsed.success) return empty;
  const { prompt, category, browse, terms } = searchIntent(parsed.data.question);
  if (!browse && !terms.length) return empty;
  const slugs = [...new Set(await deps.search(terms.join(" "), category))].slice(0, repository.candidateLimit);
  if (!slugs.length) return empty;
  const articles = await deps.load(slugs);
  const published = new Map(articles.filter(row =>
    row.status === "Published" && (!category || row.category === category) && row.slug && row.title && row.content &&
    Date.parse(row.publishedAt) <= Date.now()
  ).map(row => [row.slug, row]));
  const ranked = slugs.flatMap(slug => {
    const story = published.get(slug);
    const match = story && rank(story, terms, browse);
    return match ? [match] : [];
  }).sort((a, b) => b.score - a.score);
  if (!ranked.length) return empty;
  if (prompt === "surprise me with a story") {
    return { code: "ready", evidence: [ranked[Math.floor(Math.random() * ranked.length)]!.evidence] };
  }
  return { code: "ready", evidence: ranked.slice(0, 3).map(item => item.evidence) };
}
