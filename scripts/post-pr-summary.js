// scripts/post-pr-summary.js
//
// Parses SARIF and posts PR check summary + annotations via GitHub Checks API.
// Exported as a function compatible with actions/github-script@v7.
//
const fs = require('fs');

function getVerdict(result) {
  const properties = result.properties || {};
  if (Object.hasOwn(properties, 'verdict')) return properties.verdict;
  if (result.kind === 'fail') return 'fail';
  if (result.kind === 'review') return 'warn';
}

function annotation(result, level, title) {
  const message = result.message?.text || (result.ruleId ? `Rule: ${result.ruleId}` : 'ATHelper finding');
  return {
    path: '.athelper', // ATHelper findings have no source-code line.
    start_line: 1,
    end_line: 1,
    annotation_level: level,
    message: message.slice(0, 4000),
    title: title.slice(0, 255),
  };
}

module.exports = async function ({ github, context, core }) {
  let sarif;
  try {
    sarif = JSON.parse(fs.readFileSync('report.sarif', 'utf8'));
  } catch (e) {
    core.warning(`Could not parse report.sarif: ${e.message}`);
    return;
  }

  const results = (sarif.runs || []).flatMap(run => run.results || []);

  const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  const confirmed = [];
  const reviews = [];
  for (const result of results) {
    const verdict = getVerdict(result);
    if (verdict === 'fail') {
      const reportedSeverity = result.properties?.severity;
      const severity = Object.hasOwn(counts, reportedSeverity) ? reportedSeverity : 'info';
      counts[severity] += 1;
      confirmed.push({ result, severity });
    } else if (verdict === 'warn') {
      reviews.push(result);
    }
  }

  const summary =
    `## ATHelper findings\n\n` +
    `| Severity | Confirmed issues |\n|---|---|\n` +
    `| Critical | ${counts.critical} |\n` +
    `| High     | ${counts.high} |\n` +
    `| Medium   | ${counts.medium} |\n` +
    `| Low      | ${counts.low} |\n` +
    `| Info     | ${counts.info} |\n` +
    `\n**Confirmed issues** ${confirmed.length}\n\n**Needs review** ${reviews.length}`;

  // GitHub Checks API limits annotations to 50 per check.
  const annotations = confirmed.slice(0, 50).map(({ result, severity }) => {
    const level = severity === 'critical' || severity === 'high' ? 'failure' : 'warning';
    return annotation(result, level, `[${severity.toUpperCase()}] ${result.ruleId || 'ATHelper'}`);
  });
  for (const result of reviews.slice(0, 50 - annotations.length)) {
    annotations.push(annotation(result, 'warning', `[Needs review] ${result.ruleId || 'ATHelper'}`));
  }

  // Post a check run only on PRs (not pushes to main)
  if (context.payload.pull_request) {
    try {
      await github.rest.checks.create({
        owner: context.repo.owner,
        repo: context.repo.repo,
        name: 'ATHelper findings',
        head_sha: context.payload.pull_request.head.sha,
        status: 'completed',
        conclusion: 'neutral',  // never blocks; threshold-gate.sh handles PR fail
        output: {
          title: `${confirmed.length} confirmed issues, ${reviews.length} needs review`,
          summary,
          annotations,
        },
      });
    } catch (e) {
      core.warning(`checks.create failed: ${e.message}`);
    }
  }

  // Always also write to the step summary (visible in workflow run logs even for non-PR triggers)
  await core.summary.addRaw(summary).write();
};
