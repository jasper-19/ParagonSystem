import { z } from "zod";

const bounded = (maximum: number) =>
  z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().max(maximum))
    .prefault(String(maximum));

// These are hard ceilings for the free-tier rollout. Invalid settings disable
// chat only, without interrupting publication or existing editorial AI.
const settings = z.object({
  ASK_AI_ENABLED: z.enum(["true", "false"]).default("false"),
  ASK_AI_MODEL: z.enum([
    "@cf/mistralai/mistral-small-3.1-24b-instruct",
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  ]).default("@cf/mistralai/mistral-small-3.1-24b-instruct"),
  ASK_DAILY_NEURONS: bounded(4000),
  ASK_PER_MINUTE: bounded(3),
  ASK_PER_HOUR: bounded(15),
  ASK_PER_DAY: bounded(30),
  ASK_MAX_OUTPUT_TOKENS: bounded(300),
  ASK_CACHE_MINUTES: bounded(30),
});

export function readAskConfig(env: NodeJS.ProcessEnv = process.env) {
  const result = settings.safeParse(env);
  const config = result.success ? result.data : settings.parse({});
  return {
    enabled: config.ASK_AI_ENABLED === "true",
    model: config.ASK_AI_MODEL,
    dailyNeurons: config.ASK_DAILY_NEURONS,
    perMinute: config.ASK_PER_MINUTE,
    perHour: config.ASK_PER_HOUR,
    perDay: config.ASK_PER_DAY,
    maxOutputTokens: config.ASK_MAX_OUTPUT_TOKENS,
    cacheMinutes: config.ASK_CACHE_MINUTES,
  } as const;
}
