import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, timeout } from 'rxjs';
import { API_ENDPOINTS } from '../../core/config/api.config';

export interface AskSource {
  slug: string;
  title: string;
  category: string;
  publishedAt: string;
  image?: string;
}

interface AskRequest {
  question: string;
  history: { question: string; answer: string }[];
}

type AskReply =
  | { code: 'answered'; answer: string; sources: AskSource[]; feedbackToken?: string }
  | { code: 'insufficient' | 'fallback'; sources: AskSource[] };

function invalid(): never {
  throw new Error('Invalid Ask PARAGON response');
}

// Only the slug drives article navigation. Drop unrecognized fields and avoid
// rendering arbitrary third-party thumbnail URLs from a malformed response.
function sourceCard(value: unknown): AskSource {
  if (!value || typeof value !== 'object') return invalid();
  const { slug, title, category, publishedAt, image } = value as Partial<AskSource>;
  if (typeof slug !== 'string' || !/^[a-z0-9-]{1,255}$/.test(slug) ||
      typeof title !== 'string' || !title.trim() ||
      typeof category !== 'string' || !category.trim() ||
      typeof publishedAt !== 'string' || !Number.isFinite(Date.parse(publishedAt))) return invalid();

  const source: AskSource = { slug, title, category, publishedAt };
  if (typeof image === 'string' && URL.canParse(image)) {
    const url = new URL(image);
    const managed = url.origin === new URL(API_ENDPOINTS.base, 'http://localhost').origin &&
      url.pathname.startsWith('/api/media/objects/');
    const storage = url.hostname.endsWith('.supabase.co') && url.pathname.startsWith('/storage/v1/object/public/');
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash &&
        (managed || storage) && /\.(?:webp|jpe?g|png|gif)$/i.test(url.pathname)) source.image = url.href;
  }
  return source;
}

function parseReply(value: unknown): AskReply {
  if (!value || typeof value !== 'object') return invalid();
  const { code, answer, sources: cards, feedbackToken } = value as Record<string, unknown>;
  if (!Array.isArray(cards) || cards.length > 3) return invalid();
  const sources = cards.map(sourceCard);
  if (new Set(sources.map(source => source.slug)).size !== sources.length) return invalid();
  if (code === 'fallback' || code === 'insufficient') return { code, sources };
  if (code !== 'answered' || typeof answer !== 'string' || answer.length > 2000 ||
      /[<>\u0000-\u0009\u000b-\u001f\u007f]|https?:\/\/|www\./i.test(answer)) return invalid();

  const prose = answer.replace(/\[[1-3]\]/g, '');
  const cited = new Set([...answer.matchAll(/\[([1-3])\]/g)].map(match => Number(match[1])));
  if (!/\p{L}/u.test(prose) || /[\[\]]/.test(prose) || !sources.length ||
      cited.size !== sources.length || sources.some((_, i) => !cited.has(i + 1))) return invalid();
  if (typeof feedbackToken === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(feedbackToken)) {
    return { code, answer, sources, feedbackToken };
  }
  return { code, answer, sources };
}

@Injectable({ providedIn: 'root' })
export class AskApi {
  private readonly http = inject(HttpClient);

  ask(request: AskRequest) {
    return this.http.post<unknown>(API_ENDPOINTS.base + '/ask', request).pipe(
      timeout(20_000),
      map(parseReply),
    );
  }

  feedback(token: string, rating: 'up' | 'down') {
    return this.http.post<void>(API_ENDPOINTS.base + '/ask/feedback', { token, rating }).pipe(timeout(5000));
  }
}
