import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GenerationResult } from './ask.generation';
import type { Story } from './ask.repository';
import { validateDraft } from './ask.validation';

function item(slug: string, title: string, sentence: string) {
  const source = { slug, title, category: 'News', publishedAt: '2025-08-01T00:00:00.000Z' };
  const story: Story = {
    ...source, revision: 'original', status: 'Published', content: '<p>' + sentence + '</p><p>Unselected body text.</p>',
  };
  return { evidence: { source, revision: story.revision, paragraphs: [sentence] }, story };
}

const enrollment = item('enrollment', 'Enrollment report', 'Enrollment reached 730 students.');
const event = item('event', 'Campus talk', 'Ana Reyes spoke on July 10, 2025.');
const extra = item('library', 'Library hours', 'The library opens on Monday.');
const articles = [enrollment, extra, event];
const valid = 'Enrollment reached 730 students [1].';

test('checks the quoted sentence against the requested year and topic across languages', async () => {
  const correct = 'Enrollment reached 730 students in 2025.';
  const distractors = [
    'Enrollment reached 650 students in 2024.',
    'Students visited the cafeteria in 2025.',
    'Enrollment reached 650 students.',
  ];
  const mixed = item('report', 'Enrollment 2025', [correct, ...distractors].join(' '));
  for (const query of [
    'How many students enrolled in 2025?',
    'Ilang mag-aaral ang nagpatala noong 2025?',
    'Ilang students ang nag-enroll noong 2025?',
  ]) {
    const check = (sentence: string) => validateDraft(
      draft(sentence.slice(0, -1) + ' [1].', [mixed]), async () => [mixed.story], query,
    );
    assert.equal((await check(correct)).code, 'answered', query);
    for (const sentence of distractors) {
      assert.equal((await check(sentence)).code, 'fallback', query + ' ' + sentence);
    }
  }
});

function draft(answer: string, entries = articles): GenerationResult {
  return { code: 'draft', answer, evidence: entries.map(entry => entry.evidence) };
}

async function load(slugs: string[]) {
  return articles.map(entry => entry.story).filter(story => slugs.includes(story.slug));
}

test('returns only cited public metadata, remapping nonconsecutive references by first appearance', async () => {
  const result = await validateDraft(draft('Ana Reyes spoke on July 10, 2025 [3].\n' + valid), load);
  assert.equal(result.code, 'answered');
  assert.deepEqual(result.sources.map(source => source.slug), ['event', 'enrollment']);
  assert.deepEqual(result.answer.match(/\[\d+\]/g), ['[1]', '[2]']);
  assert.doesNotMatch(JSON.stringify(result), /Unselected body text|"content"|"paragraphs"|"evidence"|"status"/);
});

test('accepts a supported sentence with the citation before its period', async () => {
  const result = await validateDraft(draft(valid), load);
  assert.equal(result.code, 'answered');
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0]?.slug, 'enrollment');
});

test('refuses invented figures, names, dates, missing citations and mismatched evidence', async () => {
  for (const answer of [
    'Enrollment reached 731 students [1].',
    'Enrollment did not reach 730 students [1].',
    'Ana Cruz spoke on July 10, 2025 [3].',
    'Ana Reyes spoke on July 11, 2025 [3].',
    'Enrollment reached 730 students.',
    'Enrollment reached 730 students [3].',
    'Enrollment reached 730 students [1] [2].',
    'Enrollment reached 730 students [4].',
    'Enrollment doubled. ' + valid,
    valid + ' Tuition was waived.',
    valid + ' https://untrusted.invalid/story',
    valid + ' <a href="/article/event">Read more</a>',
  ]) {
    const result = await validateDraft(draft(answer), load);
    assert.notEqual(result.code, 'answered', answer);
    assert.ok(!('answer' in result), answer);
  }
});

test('fresh publication and passage checks fail closed after removal, scheduling or correction', async () => {
  for (const rows of [
    [],
    [{ ...enrollment.story, status: 'Draft' }],
    [{ ...enrollment.story, status: 'Archived' }],
    [{ ...enrollment.story, publishedAt: '2999-01-01T00:00:00Z' }],
    [{ ...enrollment.story, content: '<p>Enrollment reached 735 students.</p>' }],
    [{ ...enrollment.story, revision: 'corrected', content: enrollment.story.content + '<p>Correction: 250.</p>' }],
  ]) {
    const result = await validateDraft(draft(valid, [enrollment]), async () => rows);
    assert.notEqual(result.code, 'answered');
    assert.doesNotMatch(JSON.stringify(result), /730 students|"content"|"paragraphs"/);
  }
});

test('unsafe article slugs cannot become source links', async () => {
  for (const slug of ['../staff', 'https://untrusted.invalid', 'news?redirect=admin', 'news%2Fadmin']) {
    const unsafe = item(slug, 'Enrollment report', 'Enrollment reached 730 students.');
    const result = await validateDraft(draft(valid, [unsafe]), async () => [unsafe.story]);
    assert.notEqual(result.code, 'answered');
    assert.ok(!JSON.stringify(result).includes(slug));
  }
});

test('localized attribution preserves evidence, rejecting partial sentences and external thumbnails', async () => {
  const story = { ...enrollment.story, image: 'https://untrusted.invalid/tracker.png' };
  const result = await validateDraft(draft('Ayon sa PARAGON: ' + valid, [enrollment]), async () => [story]);
  assert.equal(result.code, 'answered');
  assert.equal(result.sources[0]?.image, undefined);
  assert.doesNotMatch(JSON.stringify(result), /revision|original|tracker/);
  const partial = await validateDraft(draft(valid, [enrollment]), async () => [
    { ...story, content: '<p>It is false that Enrollment reached 730 students.</p>' },
  ]);
  assert.equal(partial.code, 'fallback');
});

test('fallback and insufficient results use fresh metadata and drop unpublished sources', async () => {
  for (const code of ['fallback', 'insufficient'] as const) {
    const result = await validateDraft({ code, sources: articles.map(entry => entry.evidence.source) }, async () => [
      { ...enrollment.story, title: 'Corrected headline' },
      { ...event.story, status: 'Archived' },
    ]);
    assert.equal(result.code, code);
    assert.ok('sources' in result);
    assert.deepEqual(result.sources.map(source => source.title), ['Corrected headline']);
    assert.doesNotMatch(JSON.stringify(result), /Unselected body text|"status"|"content"/);
  }
});

test('does not publish stale drafts or database details if the visibility check fails', async () => {
  const result = await validateDraft(draft(valid), async () => { throw new Error('test-private-diagnostic'); });
  assert.equal(result.code, 'unavailable');
  assert.doesNotMatch(JSON.stringify(result), /730 students|test-private-diagnostic|Enrollment report/);
});
