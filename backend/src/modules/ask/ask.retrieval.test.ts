import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retrieveEvidence } from './ask.retrieval';

function story(slug: string, content: string, title = 'Campus news', status = 'Published') {
  return { slug, title, category: 'News', publishedAt: '2026-07-15T00:00:00Z', status, content, revision: 'original' };
}

function fixtures(...rows: ReturnType<typeof story>[]) {
  return {
    search: async () => rows.map(row => row.slug),
    load: async (slugs: string[]) => rows.filter(row => slugs.includes(row.slug)),
  };
}

test('sports discovery uses category and excludes stale and future hits', async () => {
  const match = { ...story('final', 'Volleyball finals ended Tuesday.'), category: 'Sports' };
  const result = await retrieveEvidence('What are the latest sports updates?', fixtures(
    story('news', 'The campus held a press conference.'), match,
    { ...match, slug: 'scheduled', publishedAt: '2999-01-01' },
  ));
  assert.deepEqual(result.evidence.map(item => item.source.slug), ['final']);
});

test('an explicit year must match evidence', async () => {
  const result = await retrieveEvidence('2025 scholarship deadline', fixtures(
    story('wrong', 'The 2026 scholarship deadline is June 1.'),
  ));
  assert.equal(result.code, 'insufficient');
});

test('ranks matching evidence ahead of a weaker search hit and skips unrelated paragraphs', async () => {
  const result = await retrieveEvidence('When is the scholarship deadline?', fixtures(
    story('clubs', '<p>Members attended a scholarship orientation in the gym.</p>'),
    story('awards', '<p>The orchestra performed before dinner.</p>' +
      '<p>The scholarship deadline is September 15 for incoming students.</p>', 'Scholarship deadline'),
  ));
  assert.equal(result.code, 'ready');
  assert.equal(result.evidence[0]?.source.slug, 'awards');
  assert.match(result.evidence[0]!.paragraphs.join(' '), /September 15/);
  assert.doesNotMatch(JSON.stringify(result), /orchestra/);
});

test('ignores stories no longer published at the time their bodies are loaded', async () => {
  const rows = ['Draft', 'Archived', 'Pending'].map(status =>
    story(status.toLowerCase(), '<p>Enrollment reached 700 students.</p>', 'Enrollment', status));
  const result = await retrieveEvidence('Enrollment', fixtures(...rows));
  assert.equal(result.code, 'insufficient');
  assert.deepEqual(result.evidence, []);
});

test('strips executable content, attributes and markup without exposing full article bodies', async () => {
  const result = await retrieveEvidence('Enrollment', fixtures(
    story('figures', '<script>Enrollment hiddenScript</script><style>Enrollment hiddenStyle</style>' +
      '<p class="privateAttribute">Enrollment reached <strong>2,395</strong> students.</p>' +
      '<p>Unrelated footer.</p>', 'Enrollment figures'),
  ));
  assert.equal(result.code, 'ready');
  assert.match(result.evidence[0]!.paragraphs.join(' '), /2,395/);
  assert.doesNotMatch(JSON.stringify(result), /hiddenScript|hiddenStyle|privateAttribute|Unrelated footer|<|>/);
  assert.ok(!('content' in result.evidence[0]!.source));
});

test('unrelated candidates provide insufficient evidence even when search returned results', async () => {
  const result = await retrieveEvidence('Volleyball finals', fixtures(
    story('library', '<p>The library acquired five new books this semester.</p>', 'Library acquisitions'),
  ));
  assert.equal(result.code, 'insufficient');
  assert.deepEqual(result.evidence, []);
});

test('limits evidence to three distinct sources and two relevant paragraphs per source', async () => {
  const rows = Array.from({ length: 5 }, (_, i) => story('campus-' + i,
    '<p>Enrollment at campus ' + i + ' starts on Monday.</p>' +
    '<p>Enrollment closes on Friday at campus ' + i + '.</p>' +
    '<p>Enrollment forms for campus ' + i + ' are available online.</p>', 'Enrollment at campus ' + i));
  const result = await retrieveEvidence('Enrollment', fixtures(...rows));
  assert.equal(result.evidence.length, 3);
  assert.equal(new Set(result.evidence.map(item => item.source.slug)).size, 3);
  for (const item of result.evidence) {
    assert.ok(item.paragraphs.length > 0 && item.paragraphs.length <= 2);
  }
});

test('empty or overlong questions never reach search or article loading', async () => {
  for (const question of ['', '   ', 'x'.repeat(251)]) {
    let calls = 0;
    const result = await retrieveEvidence(question, {
      search: async () => { calls++; return []; },
      load: async () => { calls++; return []; },
    });
    assert.equal(calls, 0);
    assert.equal(result.code, 'insufficient');
    assert.deepEqual(result.evidence, []);
  }
});
