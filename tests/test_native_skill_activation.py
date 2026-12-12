"""Test a native plugin upgrade with a disposable local marketplace and Codex home."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/skill_activation.py"
SKILL = "development-environment"


@unittest.skipUnless(shutil.which("codex"), "Codex CLI unavailable")
class NativeSkillActivationTests(unittest.TestCase):
    def test_native_upgrade_preserves_scoped_disable_then_enable(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            home = root / "codex"
            home.mkdir()
            env = {
                **os.environ,
                "HOME": temporary, "USERPROFILE": temporary, "CODEX_HOME": str(home),
                "XDG_CONFIG_HOME": str(root / "config"), "APPDATA": "",
            }
            marketplace = root / "market"
            entries = []
            for plugin in ("doon-dev", "other-plugin"):
                package = marketplace / plugin
                skill = package / "skills" / SKILL
                skill.mkdir(parents=True)
                (skill / "SKILL.md").write_text(
                    f"---\nname: {SKILL}\ndescription: Local fixture.\n---\nFixture.\n",
                    encoding="utf-8",
                )
                self.write_manifest(package, "1.0.0")
                entries.append({"name": plugin, "source": {"source": "local", "path": f"./{plugin}"}})
            index = marketplace / ".agents/plugins/marketplace.json"
            index.parent.mkdir(parents=True)
            index.write_text(json.dumps({"name": "local-test", "plugins": entries}), encoding="utf-8")

            def run(*argv: str) -> None:
                result = subprocess.run(argv, cwd=root, env=env, capture_output=True, text=True, timeout=20)
                self.assertEqual(0, result.returncode, result.stderr)

            run("codex", "plugin", "marketplace", "add", str(marketplace), "--json")
            for plugin in ("doon-dev", "other-plugin"):
                run("codex", "plugin", "add", f"{plugin}@local-test", "--json")
            run(sys.executable, str(SCRIPT), "disable", SKILL, "--skip-claude")
            self.assert_skills(root, env, "1.0.0", enabled=False)
            self.write_manifest(marketplace / "doon-dev", "2.0.0")
            run("codex", "plugin", "add", "doon-dev@local-test", "--json")
            self.assert_skills(root, env, "2.0.0", enabled=False)
            run(sys.executable, str(SCRIPT), "enable", SKILL, "--skip-claude")
            self.assert_skills(root, env, "2.0.0", enabled=True)

    @staticmethod
    def write_manifest(package: Path, version: str) -> None:
        manifest = package / ".codex-plugin/plugin.json"
        manifest.parent.mkdir(exist_ok=True)
        manifest.write_text(json.dumps({
            "name": package.name, "version": version,
            "description": "Local fixture", "skills": "./skills/",
        }), encoding="utf-8")

    def assert_skills(self, cwd: Path, env: dict, version: str, *, enabled: bool) -> None:
        requests = [
            {"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "fixture", "version": "1"}}},
            {"method": "initialized", "params": {}},
            {"id": 2, "method": "skills/list", "params": {"cwds": [str(cwd)], "forceReload": True}},
        ]
        with subprocess.Popen(
            ["codex", "app-server", "--stdio"], cwd=cwd, env=env,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
        ) as process:
            timer = threading.Timer(15, process.kill)
            timer.start()
            try:
                for request in requests:
                    process.stdin.write(json.dumps({"jsonrpc": "2.0", **request}) + "\n")
                process.stdin.flush()
                for line in process.stdout:
                    response = json.loads(line)
                    if response.get("id") == 2:
                        self.assertNotIn("error", response, response)
                        skills = {
                            item["name"]: item for item in response["result"]["data"][0]["skills"]
                        }
                        actual = skills[f"doon-dev:{SKILL}"]
                        self.assertIn(version, Path(actual["path"]).parts)
                        self.assertEqual(enabled, actual["enabled"])
                        self.assertTrue(skills[f"other-plugin:{SKILL}"]["enabled"])
                        return
                self.fail("Codex app-server exited before skills/list returned")
            finally:
                timer.cancel()
                process.kill()
