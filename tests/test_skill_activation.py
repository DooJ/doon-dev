from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/skill_activation.py"
SPEC = importlib.util.spec_from_file_location("skill_activation", SCRIPT)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class SkillActivationTests(unittest.TestCase):
    def test_existing_other_marketplace_is_detected(self) -> None:
        plugin, _, _ = MODULE.catalog()
        codex_listing = {"installed": [{"pluginId": f"{plugin}@shared", "installed": True}]}
        claude_listing = [{"id": f"{plugin}@shared"}]
        with patch.object(MODULE.subprocess, "run") as run:
            run.return_value.returncode = 0
            run.return_value.stdout = json.dumps(codex_listing)
            self.assertEqual([f"{plugin}@shared"], MODULE.other_marketplace_installs("codex", plugin, plugin))
            self.assertEqual([], MODULE.other_marketplace_installs("codex", plugin, "shared"))
            run.return_value.stdout = json.dumps(claude_listing)
            self.assertEqual([f"{plugin}@shared"], MODULE.other_marketplace_installs("claude", plugin, plugin))

    def test_cli_keeps_child_choice_when_parent_toggles(self) -> None:
        plugin, names, parents = MODULE.catalog()
        if not parents:
            self.skipTest("no hierarchy")
        child, parent = next(iter(parents.items()))
        with tempfile.TemporaryDirectory() as temporary:
            env = {**os.environ, "XDG_CONFIG_HOME": temporary}

            def run(*args: str) -> dict:
                result = subprocess.run(
                    [sys.executable, str(SCRIPT), *args, "--skip-codex", "--skip-claude"],
                    env=env, capture_output=True, text=True, check=True,
                )
                return json.loads(result.stdout)

            run("disable", child)
            state = run("disable", parent)
            self.assertIn(child, state["effective_disabled"])
            state = run("enable", parent)
            self.assertEqual([child], state["effective_disabled"])
            self.assertEqual([child], state["disabled_skills"])
            self.assertEqual(plugin, state["plugin"])

    def test_parent_off_cascades_and_child_choice_survives(self) -> None:
        plugin, names, parents = MODULE.catalog()
        self.assertTrue(plugin.startswith("doon-"))
        if not parents:
            self.assertEqual([names[0]], MODULE.effective_disabled(names, parents, {names[0]}))
            return
        child, parent = next(iter(parents.items()))
        self.assertIn(child, MODULE.effective_disabled(names, parents, {parent}))
        self.assertIn(parent, MODULE.effective_disabled(names, parents, {parent}))
        self.assertEqual([child], MODULE.effective_disabled(names, parents, {child}))
        self.assertIn(child, MODULE.effective_disabled(names, parents, {parent, child}))
        self.assertIn(child, MODULE.effective_disabled(names, parents, {child}))

    def test_migrates_only_own_block_and_is_stable_next_to_another_block(self) -> None:
        plugin, names, _ = MODULE.catalog()
        with tempfile.TemporaryDirectory() as temporary:
            config = Path(temporary) / "config.toml"
            before = 'model = "gpt-6-sol"\n'
            after = '# other managed settings\n[plugins."second@shared"]\nenabled = true\n'
            legacy = (
                f"# >>> DooN skill activation: {plugin} >>>\n[[skills.config]]\n"
                'path = "/cache/1/skills/legacy"\nenabled = false\n'
                f"# <<< DooN skill activation: {plugin} <<<\n"
            )
            config.write_text(before + legacy + after, encoding="utf-8")
            self.assertTrue(MODULE.apply_codex(plugin, [names[0]], config))
            actual = config.read_text(encoding="utf-8")
            self.assertTrue(actual.endswith(after))
            self.assertEqual(tomllib.loads(actual)["skills"]["config"], [
                {"name": f"{plugin}:{names[0]}", "enabled": False},
            ])
            self.assertFalse(MODULE.apply_codex(plugin, [names[0]], config))
            self.assertTrue(MODULE.apply_codex(plugin, [], config))
            self.assertEqual(before + after, config.read_text(encoding="utf-8"))

    def test_respects_manual_skill_selection(self) -> None:
        plugin, names, _ = MODULE.catalog()
        with tempfile.TemporaryDirectory() as temporary:
            config = Path(temporary) / "config.toml"
            entry = f'[[skills.config]]\nname = "{plugin}:{names[0]}"\n'
            config.write_text(entry + "enabled = false\n", encoding="utf-8")
            self.assertFalse(MODULE.apply_codex(plugin, [names[0]], config))
            self.assertFalse(MODULE.apply_codex(plugin, [], config))
            config.write_text(entry + "enabled = true\n", encoding="utf-8")
            with self.assertRaises(MODULE.ActivationError):
                MODULE.apply_codex(plugin, [names[0]], config)
            self.assertEqual(entry + "enabled = true\n", config.read_text(encoding="utf-8"))

    def test_manual_source_and_cache_path_conflicts_do_not_overwrite_settings(self) -> None:
        plugin, names, _ = MODULE.catalog()
        with tempfile.TemporaryDirectory() as temporary:
            config = Path(temporary) / "config.toml"
            source = MODULE.ROOT / "skills" / names[0]
            cache = config.parent / "plugins/cache/market" / plugin / "1/skills" / names[0]
            for entry in (source, cache / "SKILL.md"):
                with self.subTest(entry=entry):
                    manual = f'[[skills.config]]\npath = {json.dumps(str(entry))}\nenabled = true\n'
                    config.write_text(manual, encoding="utf-8")
                    with self.assertRaises(MODULE.ActivationError):
                        MODULE.apply_codex(plugin, [names[0]], config)
                    self.assertEqual(manual, config.read_text(encoding="utf-8"))
            manual = f'[[skills.config]]\npath = {json.dumps(str(cache))}\nenabled = false\n'
            config.write_text(manual, encoding="utf-8")
            self.assertTrue(MODULE.apply_codex(plugin, [names[0]], config))
            self.assertTrue(MODULE.apply_codex(plugin, [], config))
            self.assertEqual(manual, config.read_text(encoding="utf-8"))

    def test_apply_recovers_partial_provider_failure_without_claiming_manual_rule(self) -> None:
        plugin, names, _ = MODULE.catalog()
        with tempfile.TemporaryDirectory() as temporary:
            env = {
                "HOME": temporary, "USERPROFILE": temporary, "XDG_CONFIG_HOME": temporary,
                "CODEX_HOME": temporary, "APPDATA": "",
            }
            settings = Path(temporary) / ".claude/settings.json"
            settings.parent.mkdir()
            settings.write_text("invalid JSON", encoding="utf-8")
            config = Path(temporary) / "config.toml"
            def run(*args: str) -> None:
                with patch.object(sys, "argv", [str(SCRIPT), *args]):
                    MODULE.main()
            with patch.dict(os.environ, env), patch.object(MODULE.shutil, "which", return_value="installed"), patch("builtins.print"):
                with self.assertRaisesRegex(MODULE.ActivationError, "apply"):
                    run("disable", names[0])
                self.assertIn(names[0], MODULE.read_state(plugin)["disabled_skills"])
                self.assertIn(f"{plugin}:{names[0]}", config.read_text())
                self.assertEqual("invalid JSON", settings.read_text())
                manual, owned = MODULE.claude_deny_rules(plugin, [names[0]])
                settings.write_text(json.dumps({"permissions": {"deny": [manual]}}))
                run("apply")
                self.assertEqual([owned], MODULE.read_state(plugin)["managed_claude_denies"])
                self.assertEqual([manual, owned], json.loads(settings.read_text())["permissions"]["deny"])

                save = MODULE.save_state
                def fail_final_write(target: str, state: dict) -> None:
                    if not state["managed_claude_denies"]:
                        raise OSError("simulated full disk")
                    save(target, state)
                with patch.object(MODULE, "save_state", side_effect=fail_final_write):
                    with self.assertRaisesRegex(MODULE.ActivationError, "apply"):
                        run("enable", names[0])
                self.assertEqual([], MODULE.read_state(plugin)["disabled_skills"])
                run("apply")
                self.assertEqual([], MODULE.read_state(plugin)["managed_claude_denies"])
                self.assertEqual([manual], json.loads(settings.read_text())["permissions"]["deny"])
                self.assertNotIn(f"{plugin}:{names[0]}", config.read_text())
                with patch.object(MODULE, "save_state", side_effect=OSError("unwritable")), patch.object(MODULE, "apply_codex") as codex:
                    with self.assertRaisesRegex(MODULE.ActivationError, "원래 명령"):
                        run("disable", names[0])
                    codex.assert_not_called()

    def test_two_concurrent_disable_commands_preserve_both_choices(self) -> None:
        plugin, names, _ = MODULE.catalog()
        with tempfile.TemporaryDirectory() as temporary:
            env = {**os.environ, "XDG_CONFIG_HOME": temporary, "APPDATA": ""}
            jobs = [subprocess.Popen(
                [sys.executable, str(SCRIPT), "disable", name, "--skip-codex", "--skip-claude"],
                env=env, stdout=subprocess.DEVNULL,
            ) for name in names[:2]]
            for job in jobs:
                self.assertEqual(0, job.wait(timeout=15))
            state = Path(temporary) / "doon/skill-activation" / f"{plugin}.json"
            self.assertEqual(sorted(names[:2]), json.loads(state.read_text())["disabled_skills"])

    def test_claude_denies_only_managed_skill_rules(self) -> None:
        plugin, names, _ = MODULE.catalog()
        with tempfile.TemporaryDirectory() as temporary, patch.object(MODULE, "config_dir") as directory:
            directory.return_value = Path(temporary)
            settings = Path(temporary) / "settings.json"
            settings.write_text(json.dumps({"permissions": {"deny": ["Bash(rm *)"]}}), encoding="utf-8")
            state = {"managed_claude_denies": []}
            self.assertTrue(MODULE.apply_claude(plugin, [names[0]], state, settings))
            denied = json.loads(settings.read_text(encoding="utf-8"))["permissions"]["deny"]
            self.assertIn(f"Skill({plugin}:{names[0]})", denied)
            self.assertTrue(MODULE.apply_claude(plugin, [], state, settings))
            self.assertEqual(["Bash(rm *)"], json.loads(settings.read_text(encoding="utf-8"))["permissions"]["deny"])


if __name__ == "__main__":
    unittest.main()
