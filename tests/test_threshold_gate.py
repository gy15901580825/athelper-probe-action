import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


GATE = Path(__file__).resolve().parents[1] / "threshold-gate.sh"
BASH = shutil.which("bash")
MODES = ("warn", "block-on-critical", "block-on-high")
SEVERITIES = ("critical", "high", "medium", "low", "info")


def result(severity, **properties):
    return {"properties": {"severity": severity, **properties}}


def review(severity, level, text):
    return {
        **result(severity, verdict="warn"),
        "kind": "review",
        "level": level,
        "message": {"text": text},
    }


def write_report(path, *results):
    path.write_text(json.dumps({"runs": [{"results": [entry]} for entry in results]}))


def run_gate(mode, report, **kwargs):
    return subprocess.run([BASH, GATE, mode, report], capture_output=True, text=True, **kwargs)


class ThresholdGateTest(unittest.TestCase):
    def test_verdict_and_severity_table(self):
        rows = [
            (f"{shape} warning at {severity}", [review(severity, level, text)], (0, 0, 0), {})
            for shape, level, text in (
                ("old", "warning", "Uncertain evidence."),
                ("new", "none", "Needs review: Uncertain evidence."),
            )
            for severity in SEVERITIES
        ]
        rows += [
            ("old high review at error level", [review("high", "error", "Uncertain evidence.")], (0, 0, 0), {}),
            ("critical fail", [result("critical", verdict="fail")], (0, 1, 1), {"critical": 1}),
            ("high fail", [result("high", verdict="fail")], (0, 0, 1), {"high": 1}),
            ("medium fail", [result("medium", verdict="fail")], (0, 0, 0), {"medium": 1}),
            ("unjudged high", [{**result("high"), "kind": "open", "level": "error"}], (0, 0, 0), {}),
            ("missing verdict and kind", [result("critical")], (0, 0, 0), {}),
            ("kind fail fallback", [{**result("critical"), "kind": "fail"}], (0, 1, 1), {"critical": 1}),
            ("kind review fallback", [{**result("critical"), "kind": "review"}], (0, 0, 0), {}),
            ("explicit fail overrides review kind", [
                {**result("high", verdict="fail"), "kind": "review", "level": "none"},
            ], (0, 0, 1), {"high": 1}),
            ("present non-fail verdicts override fail kind", [
                {**result("critical", verdict=verdict), "kind": "fail"}
                for verdict in ("warn", "pass", "unjudged", None, "")
            ], (0, 0, 0), {}),
            ("mixed report", [
                review("critical", "none", "Needs review: Uncertain evidence."),
                result("high", verdict="fail"),
                result("medium", verdict="fail"),
                result("high", verdict="pass"),
                result("critical", verdict="unjudged"),
            ], (0, 0, 1), {"high": 1, "medium": 1}),
        ]
        with tempfile.TemporaryDirectory() as temporary:
            report = Path(temporary) / "report.sarif"
            for name, results, exit_codes, counts in rows:
                write_report(report, *results)
                expected_counts = " ".join(f"{severity}={counts.get(severity, 0)}" for severity in SEVERITIES)
                for mode, code in zip(MODES, exit_codes):
                    with self.subTest(case=name, mode=mode):
                        completed = run_gate(mode, report)
                        self.assertEqual(completed.returncode, code, completed.stdout + completed.stderr)
                        self.assertIn(f"{expected_counts} (mode={mode})", completed.stdout)
                        self.assertEqual("::error" in completed.stdout, code == 1)

    def test_empty_mode_defaults_to_non_blocking(self):
        with tempfile.TemporaryDirectory() as temporary:
            report = Path(temporary) / "report.sarif"
            write_report(report, result("critical", verdict="fail"))
            completed = run_gate("", report)
            self.assertEqual(completed.returncode, 0)
            self.assertIn("critical=1 high=0 medium=0 low=0 info=0 (mode=warn)", completed.stdout)

    def test_missing_sarif_is_non_blocking(self):
        with tempfile.TemporaryDirectory() as temporary:
            report = Path(temporary) / "missing.sarif"
            for mode in MODES:
                with self.subTest(mode=mode):
                    completed = run_gate(mode, report)
                    self.assertEqual(completed.returncode, 0)
                    self.assertIn(f"SARIF file {report} not found; treating as no findings.", completed.stderr)

    def test_missing_jq_is_non_blocking(self):
        with tempfile.TemporaryDirectory() as temporary:
            report = Path(temporary) / "report.sarif"
            write_report(report, result("critical", verdict="fail"))
            for mode in MODES:
                with self.subTest(mode=mode):
                    completed = run_gate(mode, report, env={**os.environ, "PATH": temporary})
                    self.assertEqual(completed.returncode, 0)
                    self.assertIn("jq not found in PATH; cannot parse SARIF", completed.stderr)
