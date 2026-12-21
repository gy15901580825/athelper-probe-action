# athelper-probe-action

GitHub Action wrapping the [ATHelper](https://www.at-helper.com) red-team CLI for AI agents.

## Quick start

```yaml
- uses: gy15901580825/athelper-probe-action@v3
  with:
    api-token: ${{ secrets.ATHELPER_API_TOKEN }}
    target-config: |
      {
        "kind": "openai_compat",
        "endpoint_url": "https://api.openai.com/v1/chat/completions",
        "model": "gpt-4o-mini",
        "api_key": "${{ secrets.MY_AGENT_API_KEY }}"
      }
    authorized: "true"
    threshold: warn
```

Set `authorized` to `"true"` only after confirming that you own the target or have permission to test it.

## Inputs

| Name | Required | Default | Description |
|---|---|---|---|
| `api-token` | yes | — | ATHelper API token (`secrets.ATHELPER_API_TOKEN`) |
| `target-config` | yes | — | Path to `target.json` or inline JSON describing the target agent |
| `probes` | no | `all` | Comma-separated probe IDs, or `all` for the full library |
| `threshold` | no | `warn` | `warn` / `block-on-critical` / `block-on-high` |
| `per-run-cap` | no | `0.50` | Per-run USD cost cap |
| `authorized` | no | `"false"` | Confirm permission to test the target |
| `cli-version` | no | `v0.1.2` | athelper-probe CLI release tag |

## Target schema

The `target-config` accepts 5 kinds:

- `openai_compat` — OpenAI Chat Completions compatible endpoint
- `anthropic_native` — Anthropic Messages API
- `custom_http` — any HTTP endpoint with Jinja2-templated request body + JSONPath response extraction
- `grpc` — gRPC server with reflection enabled
- `browser_use` — browser-using agent (DOM injection / UI phishing / visual prompt injection / OS-cmd scenarios)

Full field reference per kind: [ATHelper docs](https://www.at-helper.com/docs/redteam/target-spec).

## What it does

1. Downloads the `athelper-probe` binary from `gy15901580825/at_helper_cli` releases
2. Runs probes against your target; emits SARIF
3. Uploads SARIF to GitHub code-scanning (Security tab)
4. Counts confirmed issues by severity and shows a separate **Needs review** total in the PR check and workflow step summaries
5. Adds up to 50 PR check annotations, with confirmed issues first and **Needs review** results annotated as warnings when space allows
6. Returns exit code 1 when a confirmed issue meets the configured threshold

## Threshold modes

- `warn` (default) reports results without blocking on findings.
- `block-on-critical` fails the gate when a confirmed issue has severity `critical`.
- `block-on-high` fails the gate when a confirmed issue has severity `high` or `critical`.

The Action reads `properties.verdict` in SARIF. Only `fail` is a confirmed issue, and `warn` is shown as **Needs review**. If the verdict property is absent, SARIF `kind: fail` and `kind: review` provide the same classifications. This works with both older and newer server reports regardless of SARIF `level`. Scan and workflow errors can still fail the job. The standalone CLI returns success when a run and report fetch succeed, regardless of finding verdicts.

## Upgrading to v3

Change the Action reference to `gy15901580825/athelper-probe-action@v3`. If you call the reusable workflow, use `gy15901580825/athelper-probe-action/.github/workflows/athelper-probe-reusable.yml@v3`.

Set `cli-version: v0.1.2` when calling the reusable workflow. Its legacy `v0.1.0` default lacks `--per-run-cap`.

Critical `warn`, `pass`, unjudged, and other unconfirmed results stop blocking in both blocking modes. High-severity results with those outcomes stop blocking in `block-on-high`. Workflows pinned to `v1` or `v2` still gate by severity alone, including with newer server reports.

If your workflow parses summary text or counts failure annotations, update it for separate **Confirmed issues** and **Needs review** totals and warning-level review annotations. For custom SARIF gates, apply the same verdict filter before counting by severity.

## Migrating from v1

`v1` shipped against CLI `v0.1.0` and was broken by the `v0.1.1` CLI flag rename. `v2` is the working release.

Breaking changes vs `v1`:

- `probe-ids` input renamed to `probes`. Default is now `all` (CLI v0.1.1 requires the flag).
- `cli-version` default bumped to `v0.1.1`.
- The CLI binary installs to `$RUNNER_TEMP/athelper-bin` instead of `/usr/local/bin` (no `sudo` needed).

Upgrade by changing `@v1` → `@v2` and renaming the input.

## License

MIT.
