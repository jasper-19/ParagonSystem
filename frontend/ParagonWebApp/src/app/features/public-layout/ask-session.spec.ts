import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AskSession, type Turn } from './ask-session';

describe('AskSession', () => {
  const story = {
    slug: 'campus-games', title: 'Campus games begin', category: 'Sports',
    publishedAt: '2025-08-18T08:00:00.000Z',
  };
  const answered = { code: 'answered', answer: 'Campus games begin on Monday [1].', sources: [story] };
  let session: AskSession;
  let http: HttpTestingController;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    session = TestBed.inject(AskSession);
  });

  afterEach(() => {
    session.reset();
    vi.useRealTimers();
    http.verify();
    TestBed.resetTestingModule();
  });

  function post() {
    return http.expectOne(req => req.method === 'POST' && req.urlWithParams.endsWith('/api/ask'));
  }

  function completed(question: string, answer = 'Answer [1]'): Turn {
    return { question, answer, status: 'done', sources: [story], followUps: ['Next?'], rating: 'up' };
  }

  it('copies only the latest three successful exchanges in order and forgets them on reset', () => {
    session.turns.set([
      completed('First'), completed('Second'), { ...completed('Failed'), status: 'error' },
      completed('Third'), { ...completed('Stopped'), status: 'stopped' },
      { ...completed('Empty'), status: 'empty' }, { ...completed('Fallback'), status: 'fallback', sources: [] },
      completed('Fourth'),
      { ...completed('Pending'), status: 'pending' },
    ]);
    const snapshot = session.buildRequest('  Next?  ');
    expect(snapshot).toEqual({
      question: 'Next?',
      history: ['Second', 'Third', 'Fourth'].map(question => ({ question, answer: 'Answer [1]' })),
    });
    session.reset();
    expect(session.buildRequest('Next?')).toEqual({ question: 'Next?', history: [] });
  });

  it('omits invalid turns and preserves complete exchanges within the UTF-8 request limit', () => {
    const full = '界'.repeat(2000);
    session.turns.set([
      completed('First', full), completed('Second', full), completed('Third', full),
      completed('Too long', full + '!'), completed('Blank', ' '),
      completed('x'.repeat(251)), completed('Control', 'bad\u0000value'),
    ]);
    const request = session.buildRequest('q'.repeat(250));
    expect(request?.history).toEqual([
      { question: 'Second', answer: full }, { question: 'Third', answer: full },
    ]);
    expect(new TextEncoder().encode(JSON.stringify(request)).byteLength).toBeLessThanOrEqual(16 * 1024);
    expect(session.buildRequest('bad\u0000value')).toBeNull();
    expect(session.buildRequest('x'.repeat(251))).toBeNull();
  });

  it('posts a trimmed question once, displays cited answers and includes only successful history', () => {
    session.draft.set('  Volleyball?  ');
    session.send();
    session.send('Duplicate');
    expect(session.draft()).toBe('');
    expect(session.busy()).toBe(true);
    const first = post();
    expect(first.request.body).toEqual({ question: 'Volleyball?', history: [] });
    first.flush(answered);
    expect(session.busy()).toBe(false);
    expect(session.turns()).toMatchObject([{
      status: 'done', question: 'Volleyball?', answer: answered.answer, sources: [story],
    }]);
    session.rate(session.turns()[0]!, 'up');
    expect(session.turns()[0]?.rating).toBe('up');
    session.rate(session.turns()[0]!, 'up');
    expect(session.turns()[0]?.rating).toBeUndefined();

    session.send('When?');
    const next = post();
    expect(next.request.body).toEqual({
      question: 'When?', history: [{ question: 'Volleyball?', answer: answered.answer }],
    });
    next.flush(answered);
    session.retry();
    const retry = post();
    expect(retry.request.body).toEqual(next.request.body);
    retry.flush(answered);
    expect(session.turns()).toHaveLength(2);
  });

  it('posts only the first rating and keeps toggles local even on a feedback error', () => {
    const token = crypto.randomUUID();
    session.send('Games?');
    post().flush({ ...answered, feedbackToken: token });
    const turn = session.turns()[0]!;
    expect(session.buildRequest('When?')?.history).toEqual([{ question: 'Games?', answer: answered.answer }]);
    session.rate(turn, 'down');
    const feedback = http.expectOne(req => req.method === 'POST' && req.urlWithParams.endsWith('/api/ask/feedback'));
    expect(feedback.request.body).toEqual({ token, rating: 'down' });
    expect(session.turns()[0]?.rating).toBe('down');
    session.rate(turn, 'up');
    expect(session.turns()[0]?.rating).toBe('down');
    feedback.flush(null, { status: 503, statusText: 'Unavailable' });
    session.rate(session.turns()[0]!, 'up');
    expect(session.turns()[0]?.rating).toBe('up');
    session.rate(session.turns()[0]!, 'up');
    expect(session.turns()[0]?.rating).toBeUndefined();
    expect(session.turns()[0]?.answer).toBe(answered.answer);
    vi.advanceTimersByTime(30000);
  });

  it('ignores malformed feedback tokens, source-only replies and stale turns', () => {
    session.send('Games?');
    post().flush({ ...answered, feedbackToken: 'invalid' });
    session.rate(session.turns()[0]!, 'up');
    expect(session.turns()[0]?.rating).toBe('up');
    session.send('Books?');
    post().flush({ code: 'fallback', sources: [story], feedbackToken: crypto.randomUUID() });
    session.rate(session.turns()[1]!, 'down');
    expect(session.turns()[1]?.rating).toBeUndefined();
    session.send('Events?');
    post().flush({ ...answered, feedbackToken: crypto.randomUUID() });
    const stale = session.turns()[2]!;
    session.reset();
    session.rate(stale, 'up');
    expect(session.turns()).toEqual([]);
  });

  it('keeps numbered source order and discards untrusted thumbnails and private metadata', () => {
    session.send('What changed?');
    const second = { ...story, slug: 'finals', title: 'Finals scheduled' };
    const answer = 'Campus games begin on Monday [1]. Finals are Friday [2].';
    post().flush({
      code: 'answered', answer, sources: [
        { ...story, image: 'https://third-party.invalid/pixel.png', revision: 'private' },
        second,
      ],
    });
    const turn = session.turns()[0]!;
    expect(turn.answer).toBe(answer);
    expect(turn.sources).toEqual([story, second]);
  });

  it('stops the active HTTP request and retries without a duplicate turn', () => {
    session.send('Games');
    const original = post();
    session.stop();
    expect(original.cancelled).toBe(true);
    vi.advanceTimersByTime(30000);
    expect(session.turns()).toMatchObject([{ status: 'stopped' }]);
    session.retry();
    const retry = post();
    expect(retry.request.body).toEqual({ question: 'Games', history: [] });
    retry.flush(answered);
    expect(session.turns()).toMatchObject([{ question: 'Games', status: 'done' }]);
  });

  it('resets the draft, aborts pending responses and starts the next request without history', () => {
    session.turns.set([completed('Earlier')]);
    session.send('Games');
    const original = post();
    session.draft.set('Another question');
    session.reset();
    expect(original.cancelled).toBe(true);
    expect(session.draft()).toBe('');
    expect(session.turns()).toEqual([]);
    session.send('Astronomy');
    const next = post();
    expect(next.request.body.history).toEqual([]);
    next.flush({ code: 'insufficient', sources: [] });
    expect(session.turns()).toMatchObject([{ status: 'empty', sources: [] }]);
  });

  it('preserves article cards on fallback and abstention without treating either as an AI answer', () => {
    for (const [code, status] of [['fallback', 'fallback'], ['insufficient', 'empty']]) {
      session.send('Games');
      const request = post();
      expect(request.request.body.history).toHaveLength(code === 'fallback' ? 0 : 1);
      request.flush({ code, sources: [story] });
      expect(session.turns().at(-1)).toMatchObject({ status, sources: [story] });
      expect(session.busy()).toBe(false);
    }
    expect(session.buildRequest('When?')?.history).toEqual([
      { question: 'Games', answer: session.turns()[0]!.answer },
    ]);
  });

  it('sends suggestions through the same endpoint and offers other follow-ups', () => {
    for (const question of session.suggestions) {
      session.send(question);
      const request = post();
      expect(request.request.body.question).toBe(question);
      request.flush(answered);
      const turn = session.turns().at(-1)!;
      expect(turn.followUps.length).toBeGreaterThan(0);
      expect(turn.followUps).not.toContain(question);
    }
  });

  it('rejects blank, oversized and invalid questions before sending anything', () => {
    for (const question of ['  ', 'x'.repeat(251), 'bad\u0000value']) session.send(question);
    expect(session.turns()).toEqual([]);
    http.expectNone(() => true);
  });

  it('handles rate limits and service outages without leaking diagnostics or automatically retrying', () => {
    for (const status of [429, 503]) {
      session.send('Games');
      post().flush({ error: 'internal-diagnostic' }, { status, statusText: 'Error' });
      vi.advanceTimersByTime(30000);
      expect(session.busy()).toBe(false);
      const turn = session.turns().at(-1)!;
      expect(turn.status).toBe('error');
      expect(turn.answer).not.toContain('internal-diagnostic');
      if (status === 429) expect(turn.answer).toMatch(/too many questions/i);
      http.expectNone(() => true);
    }
    session.retry();
    post().flush(answered);
    expect(session.turns().at(-1)?.status).toBe('done');
  });

  it('cancels a timed out request and releases the composer', () => {
    session.send('Games');
    const request = post();
    vi.advanceTimersByTime(30000);
    expect(request.cancelled).toBe(true);
    expect(session.busy()).toBe(false);
    expect(session.turns()[0]?.status).toBe('error');
  });

  it('never presents malformed answers, unsupported citations or invalid source links', () => {
    for (const payload of [
      { code: 'unknown' },
      { ...answered, answer: 'Unsupported claim [2].' },
      { ...answered, answer: 'Missing citation.' },
      { ...answered, sources: [story, story] },
      { ...answered, sources: [{ ...story, slug: '../admin' }] },
      { ...answered, sources: [{ ...story, publishedAt: 'invalid' }] },
    ]) {
      session.send('Games');
      post().flush(payload);
      expect(session.turns().at(-1)).toMatchObject({ status: 'error', sources: [] });
      expect(session.busy()).toBe(false);
    }
  });
});
