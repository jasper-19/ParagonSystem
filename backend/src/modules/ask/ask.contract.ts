import { z } from "zod";

const text = (max: number) => z.string().max(max).trim().min(1)
  .regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/u);
const question = text(250);

// History is untrusted conversational context. Only server-retrieved public
// articles can supply evidence, identifiers, or links.
export const askRequest = z.strictObject({
  question,
  history: z.array(z.strictObject({ question, answer: text(2000) })).max(3).default([]),
});
export type AskRequest = z.infer<typeof askRequest>;

export interface AskSource {
  slug: string;
  title: string;
  category: string;
  publishedAt: string;
  image?: string;
}

// Inline [n] references index the sources array starting at one.
export type AskResponse =
  | { code: "answered"; answer: string; sources: AskSource[]; feedbackToken?: string }
  | { code: "insufficient" | "fallback"; sources: AskSource[] }
  | { code: "invalid_request" | "unsupported_media" | "too_large" | "unavailable" | "rate_limited"; error: string };
