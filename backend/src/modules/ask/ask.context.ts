import type { AskRequest } from "./ask.contract";
import { keywords, words } from "./ask.terms";

const manilaYear = new Intl.DateTimeFormat("en", { timeZone: "Asia/Manila", year: "numeric" });
const yearPattern = /\b(?:19|20)\d{2}\b/g;
const filler = new Set((
  "more detail details information info explain elaborate continue further again other else also and then " +
  "them they he she his her their those these there its happened happen held won winner winners attended " +
  "much number total count date place location naman pa din rin kaya iyon yun yan ito sila siya nito doon dito " +
  "nagaganap nangyari ginanap nanalo bilang detalye dagdag iba pang nga lang nung noong kamusta kumusta " +
  "could can give share provide say expand on you us s yong yung ang pinaka"
).split(" "));
const facets = new Set(["deadline", "schedule", "result", "results", "requirements", "venue", "participants"]);

function broadPrompt(text: string) {
  return text === "what s happening on campus" || text === "surprise me with a story";
}

function expandYears(question: string, year: number, previous: number[]) {
  // PARAGON has no configured academic calendar. Only shift a school year
  // when the reader provided a consecutive pair in the same topic.
  const schoolYear = /\b(?:last|previous) (?:academic|school) year\b/i;
  if (schoolYear.test(question)) {
    const [from, to] = previous;
    if (!from || to !== from + 1 || previous.length !== 2) return null;
    return question.replace(schoolYear, (from - 1) + "-" + from);
  }
  const prior = previous.length && previous.length <= 2
    ? previous.map(value => value - 1).join("-") : String(year - 1);
  return question
    .replace(/\b(?:previous year|year before that|year before)\b/gi, prior)
    .replace(/\b(?:last year|(?:noong |nung )?nakaraang taon|nakaraang year|last taon)\b/gi, String(year - 1))
    .replace(/\b(?:this year|current year|ngayong taon)\b/gi, String(year))
    .replace(/\b(?:next year|susunod na taon)\b/gi, String(year + 1));
}

function topic(text: string) {
  const phrase = words(text).join(" ");
  if (phrase === "what are the latest sports updates") return ["sports"];
  if (phrase === "are there any university announcements") return ["announcement"];
  return [...keywords(text.replace(/\b(?:academic year|school year|AY|SY)\b/gi, ""))]
    .filter(word => !filler.has(word) && !/^\d{4}$/.test(word));
}

// Only follow an elliptical question back to the nearest explicit topic.
// A full new question ends the chain. Prior answers never enter this function's
// search text or provider context, even if supplied by an untrusted client.
export function resolveSearch(input: AskRequest, now = new Date()): string | null {
  const year = Number(manilaYear.format(now));
  let subject: string[] = [];
  let focus: string[] = [];
  let years: number[] = [];
  for (const [index, { question }] of [...input.history, input].entries()) {
    let current = expandYears(question, year, years);
    if (years.length && current && topic(current).some(term => !facets.has(term) && !subject.includes(term))) {
      current = expandYears(question, year, []);
    }
    const phrase = words(current ?? "").join(" ");
    const last = index === input.history.length;
    if (!current || current.length > 250 || !phrase || broadPrompt(phrase)) {
      if (last) return broadPrompt(phrase) ? current : null;
      subject = [];
      focus = [];
      years = [];
      continue;
    }
    const terms = topic(current);
    const base = terms.filter(term => !facets.has(term));
    const dates = current.match(yearPattern)?.map(Number);
    if (base.length) {
      if (last) return current;
      subject = base;
      focus = terms.filter(term => facets.has(term));
      years = dates ?? [];
    } else {
      if (last && !subject.length) return terms.length ? current : null;
      if (terms.length) focus = terms;
      if (dates) years = dates;
    }
  }
  const query = [...subject, ...focus, ...years].join(" ");
  return query.length <= 250 ? query : null;
}
