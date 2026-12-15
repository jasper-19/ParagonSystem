import { computed, inject, Injectable, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription, take, timer, TimeoutError } from 'rxjs';
import { AskApi, type AskSource } from './ask-api';

export type { AskSource } from './ask-api';

export interface Turn {
  question: string;
  answer: string;
  sources: AskSource[];
  followUps: string[];
  status: 'pending' | 'stopped' | 'done' | 'fallback' | 'empty' | 'error';
  rating?: 'up' | 'down';
  feedbackToken?: string;
}

// Mirror the chat route's character limits and its JSON body limit in bytes.
const invalidText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const encoder = new TextEncoder();

// The conversation lives in tab memory. Each request includes bounded history.
@Injectable({ providedIn: 'root' })
export class AskSession {
  private readonly api = inject(AskApi);
  readonly suggestions = [
    "What's happening on campus?",
    'What are the latest sports updates?',
    'Are there any university announcements?',
    'Surprise me with a story.',
  ];
  readonly draft = signal('');
  readonly turns = signal<Turn[]>([]);
  readonly busy = computed(() => this.turns().at(-1)?.status === 'pending');
  readonly pose = signal('thinking');
  private pending?: Subscription;

  buildRequest(question: string) {
    const text = question.trim();
    if (!text || text.length > 250 || invalidText.test(text)) return null;

    // Keep only complete, recent exchanges. Never truncate a prior answer mid-claim.
    const history: Pick<Turn, 'question' | 'answer'>[] = [];
    const request = { question: text, history };
    const turns = this.turns();
    for (let i = turns.length - 1; i >= 0 && history.length < 3; i--) {
      const turn = turns[i]!;
      // Source-only results still establish a topic for "Tell me more".
      // The server derives search terms exclusively from prior questions.
      if (turn.status !== 'done' && !(turn.status === 'fallback' && turn.sources.length)) continue;
      const prior = turn.question.trim();
      const answer = turn.answer.trim();
      if (!prior || prior.length > 250 || invalidText.test(prior) ||
          !answer || answer.length > 2000 || invalidText.test(answer)) continue;
      history.unshift({ question: prior, answer });
      if (encoder.encode(JSON.stringify(request)).byteLength > 16 * 1024) {
        history.shift();
        break;
      }
    }
    return request;
  }

  send(question?: string) {
    if (this.busy()) return;
    const request = this.buildRequest(question ?? this.draft());
    if (!request) return;
    const text = request.question;
    if (question === undefined) this.draft.set('');
    const turn: Turn = { question: text, answer: '', sources: [], followUps: [], status: 'pending' };
    this.turns.update(items => [...items, turn]);
    this.pose.set('thinking');
    const pending = new Subscription();
    this.pending = pending;
    // The API returns one validated reply. Cycle poses only while it is pending.
    for (const [i, pose] of ['reading', 'typing', 'writing'].entries()) {
      pending.add(timer(600 + i * 1500).subscribe(() => this.pose.set(pose)));
    }
    pending.add(this.api.ask(request).pipe(take(1)).subscribe({
      next: reply => {
        const followUps = this.suggestions.filter(q => q !== text).slice(0, 2);
        const { sources } = reply;
        if (reply.code === 'answered') {
          this.finish({
            status: 'done', sources, answer: reply.answer, followUps,
            ...(reply.feedbackToken ? { feedbackToken: reply.feedbackToken } : {}),
          });
        } else if (reply.code === 'fallback' && sources.length) {
          this.finish({
            status: 'fallback', sources, followUps,
            answer: 'I can’t provide a verified answer right now. These published stories may help.',
          });
        } else {
          this.finish({
            status: 'empty', sources, followUps,
            answer: 'I couldn’t find enough published information to answer that. Try another question.',
          });
        }
      },
      error: (error: unknown) => {
        let answer = 'Ask PARAGON is unavailable right now. Please try again later.';
        if (error instanceof TimeoutError) {
          answer = 'The request timed out. Please try again.';
        } else if (error instanceof HttpErrorResponse) {
          if (error.status === 429) answer = 'Too many questions. Please wait before trying again.';
          if (error.status === 0) answer = 'Couldn’t connect. Check your internet connection and try again.';
        }
        this.finish({ status: 'error', answer });
      },
    }));
  }

  private finish(result: Partial<Turn>) {
    this.pending?.unsubscribe();
    this.turns.update(items => items.map(turn => turn.status === 'pending' ? { ...turn, ...result } : turn));
  }

  stop() {
    if (this.busy()) this.finish({ status: 'stopped', answer: 'Response stopped.' });
  }

  retry() {
    const last = this.turns().at(-1);
    if (!last || this.busy()) return;
    this.turns.update(items => items.slice(0, -1));
    this.send(last.question);
  }

  rate(turn: Turn, value: 'up' | 'down') {
    if (turn.status !== 'done' || !this.turns().includes(turn)) return;
    this.turns.update(items => items.map(item => {
      if (item !== turn) return item;
      const updated = { ...item };
      delete updated.feedbackToken;
      if (updated.rating === value) delete updated.rating;
      else updated.rating = value;
      return updated;
    }));
    // Only the first click contributes to aggregate counts. Later toggles remain local.
    if (turn.feedbackToken) {
      this.api.feedback(turn.feedbackToken, value).subscribe({ error: () => undefined });
    }
  }

  reset() {
    this.pending?.unsubscribe();
    this.turns.set([]);
    this.draft.set('');
  }
}
