import { createHash } from "node:crypto";
import { readAskConfig } from "./ask.config";
import type { AskRequest, AskResponse } from "./ask.contract";
import type { GenerationResult } from "./ask.generation";
import { load, search } from "./ask.repository";
import { retrieveEvidence } from "./ask.retrieval";

// Only these public, standalone prompts can share answers. Never key a cache
// by reader-provided text, conversation history, or a random story request.
const prompts = new Map([
  ["what's happening on campus", "campus"],
  ["what are the latest sports updates", "sports"],
  ["are there any university announcements", "announcements"],
  ["enrollment", "enrollment"],
]);

type Answer = Extract<AskResponse, { code: "answered" }>;
type Draft = Extract<GenerationResult, { code: "draft" }>;
type Entry = {
  expires: number;
  prompt: string;
  fingerprint: string;
  response: Answer;
};

const entries = new Map<string, Entry>();
const maxEntries = 16;

function canonical(input: AskRequest) {
  if (input.history.length) return;
  const text = input.question.trim().toLowerCase().replace(/\s+/g, " ").replace(/\?$/, "");
  return prompts.has(text) ? text : undefined;
}

export function cacheKey(input: AskRequest, model: string): string | null {
  const prompt = canonical(input);
  return prompt ? model + ":" + prompts.get(prompt) : null;
}

// Include uncited candidates and ordering. A change to the leading stories
// invalidates the answer even when the original cited article is still public.
function fingerprint(evidence: Draft["evidence"]) {
  return createHash("sha256").update(JSON.stringify(evidence)).digest("hex");
}

export function cacheAnswer(key: string, input: AskRequest, draft: Draft, response: Answer) {
  const config = readAskConfig();
  const prompt = canonical(input);
  if (!prompt || cacheKey(input, config.model) !== key) return;

  const now = Date.now();
  for (const [id, entry] of entries) {
    if (entry.expires <= now) entries.delete(id);
  }
  if (entries.size >= maxEntries) entries.delete(entries.keys().next().value!);
  entries.set(key, {
    expires: now + config.cacheMinutes * 60_000,
    prompt,
    fingerprint: fingerprint(draft.evidence),
    response: structuredClone(response),
  });
}

export async function readCached(key: string): Promise<AskResponse | undefined> {
  const entry = entries.get(key);
  if (!entry) return;
  if (entry.expires > Date.now()) {
    try {
      // Do not spend any of the chatbot or editorial AI budget on a hit.
      // The public-only load also checks scheduled and withdrawn articles.
      const fresh = await retrieveEvidence(entry.prompt, {
        search: (terms, category) => search(terms, category, false),
        load,
      });
      if (entries.get(key) === entry && entry.expires > Date.now() &&
          fresh.code === "ready" && fingerprint(fresh.evidence) === entry.fingerprint) {
        return structuredClone(entry.response);
      }
    } catch {
      // Never serve stale data when article visibility cannot be verified.
    }
  }
  if (entries.get(key) === entry) entries.delete(key);
}
