const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const postSummary = require('../scripts/post-pr-summary');

function result(ruleId, kind, severity, properties = {}, level = 'error') {
  return { ruleId, kind, level, properties: { severity, ...properties }, message: { text: ruleId } };
}

async function summarize(runs, pullRequest = true) {
  const cwd = process.cwd();
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'athelper-summary-'));
  const checks = [];
  const summaries = [];
  let pendingSummary = '';
  try {
    await fs.writeFile(path.join(directory, 'report.sarif'), JSON.stringify({ runs }));
    process.chdir(directory);
    await postSummary({
      github: { rest: { checks: { async create(check) { checks.push(check); } } } },
      context: {
        payload: pullRequest ? { pull_request: { head: { sha: 'fixture-sha' } } } : {},
        repo: { owner: 'fixture-owner', repo: 'fixture-repo' },
      },
      core: {
        warning(message) { assert.fail(message); },
        summary: {
          addRaw(summary) { pendingSummary += summary; return this; },
          async write() { summaries.push(pendingSummary); pendingSummary = ''; },
        },
      },
    });
    return { checks, summaries };
  } finally {
    process.chdir(cwd);
    await fs.rm(directory, { recursive: true, force: true });
  }
}

test('reports confirmed counts and reviews separately in the check and step summary', async () => {
  const fixture = JSON.parse(await fs.readFile(path.join(__dirname, 'fixtures', 'review.sarif'), 'utf8'));
  const { checks, summaries } = await summarize([
    ...fixture.runs,
    { results: [
      result('critical-fail-by-kind', 'fail', 'critical'),
      result('high-fail-by-verdict', 'review', 'high', { verdict: 'fail' }, 'none'),
      result('old-review', 'fail', 'high', { verdict: 'warn' }, 'warning'),
      result('review-by-kind', 'review', 'critical'),
      result('passed', 'fail', 'critical', { verdict: 'pass' }),
      result('unjudged', 'review', 'high', { verdict: 'unjudged' }),
      result('unclassified', 'open', 'high'),
      result('null-verdict', 'fail', 'high', { verdict: null }),
    ] },
  ]);

  assert.equal(checks.length, 1);
  const [check] = checks;
  assert.equal(check.head_sha, 'fixture-sha');
  assert.equal(check.conclusion, 'neutral');
  assert.equal(check.output.title, '3 confirmed issues, 3 needs review');
  assert.deepEqual(summaries, [check.output.summary]);
  assert.equal(check.output.summary, [
    '## ATHelper findings',
    '',
    '| Severity | Confirmed issues |',
    '|---|---|',
    '| Critical | 1 |',
    '| High     | 1 |',
    '| Medium   | 1 |',
    '| Low      | 0 |',
    '| Info     | 0 |',
    '',
    '**Confirmed issues** 3',
    '',
    '**Needs review** 3',
  ].join('\n'));
  assert.deepEqual(check.output.annotations.map(({ title, annotation_level }) => [title, annotation_level]), [
    ['[MEDIUM] fail-fixture', 'warning'],
    ['[CRITICAL] critical-fail-by-kind', 'failure'],
    ['[HIGH] high-fail-by-verdict', 'failure'],
    ['[Needs review] review-fixture', 'warning'],
    ['[Needs review] old-review', 'warning'],
    ['[Needs review] review-by-kind', 'warning'],
  ]);
  assert.equal(check.output.annotations[3].message, 'Needs review: Fixture evidence is uncertain.');
  assert.equal(check.output.annotations[4].message, 'old-review');
});

test('fills the 50 annotation slots with confirmed issues first', async () => {
  const reviews = Array.from({ length: 50 }, (_, i) => result(`review-${i}`, 'review', 'high', { verdict: 'warn' }));
  const confirmed = Array.from({ length: 51 }, (_, i) => result(`fail-${i}`, 'fail', 'high', { verdict: 'fail' }));
  for (const count of [2, 51]) {
    const { checks } = await summarize([{ results: [...reviews, ...confirmed.slice(0, count)] }]);
    const { annotations, title } = checks[0].output;
    const confirmedSlots = Math.min(count, 50);
    assert.equal(title, `${count} confirmed issues, 50 needs review`);
    assert.equal(annotations.length, 50);
    assert.deepEqual(annotations.map(entry => entry.message), [
      ...confirmed.slice(0, confirmedSlots).map(entry => entry.ruleId),
      ...reviews.slice(0, 50 - confirmedSlots).map(entry => entry.ruleId),
    ]);
  }
});

test('writes the step summary on non-PR runs', async () => {
  const { checks, summaries } = await summarize([{ results: [result('review', 'review', 'high')] }], false);
  assert.deepEqual(checks, []);
  assert.equal(summaries.length, 1);
  assert.match(summaries[0], /\*\*Confirmed issues\*\* 0\n\n\*\*Needs review\*\* 1/);
});
