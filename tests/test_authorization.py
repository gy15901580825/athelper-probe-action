import os
from pathlib import Path
import subprocess
import tempfile
import unittest

import yaml


ACTION = Path(__file__).resolve().parents[1] / "action.yml"


class AuthorizationInputTest(unittest.TestCase):
    def test_run_forwards_only_explicit_true(self):
        action = yaml.safe_load(ACTION.read_text())
        inputs = action["inputs"]
        step = next(step for step in action["runs"]["steps"] if step["name"] == "Run probes")
        script = step["run"]

        self.assertEqual(inputs["authorized"]["default"], "false")
        for choice, expected in (("false", []), ("true", ["--authorized"]), ("TRUE", [])):
            with self.subTest(choice=choice), tempfile.TemporaryDirectory() as temporary:
                binary = Path(temporary) / "athelper-probe"
                binary.write_text('#!/usr/bin/env bash\nprintf "%s\\n" "$@"\n')
                binary.chmod(0o755)
                values = {
                    "api-token": "fixture",
                    "target-config": "target.json",
                    "probes": inputs["probes"]["default"],
                    "per-run-cap": inputs["per-run-cap"]["default"],
                    "authorized": choice,
                }
                env = {**os.environ, "PATH": temporary + os.pathsep + os.environ["PATH"]}
                configured_script = script
                for name, value in values.items():
                    expression = "${{ inputs." + name + " }}"
                    configured_script = configured_script.replace(expression, value)
                    for key, setting in step["env"].items():
                        if setting == expression:
                            env[key] = value
                result = subprocess.run(["bash", "-c", configured_script], env=env,
                                        capture_output=True, text=True, check=True)
                self.assertEqual(result.stdout.splitlines(), [
                    "run", "--target", "target.json", "--probes", "all", "--format", "sarif",
                    "--out", "report.sarif", "--token", "fixture", "--per-run-cap", "0.50",
                    *expected,
                ])
