#!/usr/bin/env python3
"""Keep a plugin's installed skills while controlling which ones may run."""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import tomllib
from contextlib import contextmanager
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]


class ActivationError(RuntimeError):
    pass


def catalog() -> tuple[str, list[str], dict[str, str]]:
    data = json.loads((ROOT / "catalog.json").read_text(encoding="utf-8"))
    plugin = data["plugin"]["name"]
    names = [item["name"] for item in data["skills"]]
    parents: dict[str, str] = {}
    for group in data.get("activation_groups", []):
        parent = group["parent"]
        if parent not in names:
            raise ActivationError(f"알 수 없는 상위 스킬: {parent}")
        for child in group["children"]:
            if child not in names or child == parent or child in parents:
                raise ActivationError(f"잘못된 하위 스킬: {child}")
            parents[child] = parent
    return plugin, names, parents


def config_dir() -> Path:
    if os.environ.get("APPDATA"):
        return Path(os.environ["APPDATA"]) / "DooN" / "skill-activation"
    base = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config"))
    return base / "doon" / "skill-activation"


def state_path(plugin: str) -> Path:
    return config_dir() / f"{plugin}.json"


def read_state(plugin: str) -> dict[str, Any]:
    path = state_path(plugin)
    if not path.is_file():
        return {"schema_version": 1, "disabled_skills": [], "managed_claude_denies": []}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ActivationError(f"활성화 설정을 읽을 수 없습니다: {path}: {error}") from error
    if not isinstance(data, dict) or data.get("schema_version") != 1:
        raise ActivationError(f"지원하지 않는 활성화 설정입니다: {path}")
    for key in ("disabled_skills", "managed_claude_denies"):
        if not isinstance(data.get(key), list) or not all(isinstance(x, str) for x in data[key]):
            raise ActivationError(f"잘못된 활성화 설정입니다: {path}: {key}")
    return data


def effective_disabled(names: list[str], parents: dict[str, str], disabled: set[str]) -> list[str]:
    return sorted(name for name in names if name in disabled or parents.get(name) in disabled)


@contextmanager
def activation_lock():
    """Serialize state, Codex and Claude updates across DooN module managers."""
    directory = config_dir()
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / ".activation.lock").open("a+b") as handle:
        if os.name == "nt":
            import msvcrt
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
        yield  # Closing the handle releases the OS lock, including on failure.


def write_text(path: Path, content: str) -> None:
    if path.is_file() and path.read_text(encoding="utf-8") == content:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    original_mode = stat.S_IMODE(path.stat().st_mode) if path.exists() else 0o600
    descriptor, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
            stream.write(content)
        os.chmod(temporary, original_mode)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def save_state(plugin: str, state: dict[str, Any]) -> None:
    write_text(state_path(plugin), json.dumps(state, ensure_ascii=False, indent=2) + "\n")


def plugin_skill_at_path(raw: str, plugin: str, cache: Path) -> str | None:
    directory = Path(raw).expanduser().resolve()
    if directory.name == "SKILL.md":
        directory = directory.parent
    if directory.parent == (ROOT / "skills").resolve():
        return directory.name
    if directory.is_relative_to(cache):
        parts = directory.relative_to(cache).parts
        if len(parts) == 5 and parts[1] == plugin and parts[3] == "skills":
            return parts[-1]
    return None


def apply_codex(plugin: str, disabled: list[str], path: Path | None = None) -> bool:
    config = path or Path(os.environ.get("CODEX_HOME", Path.home() / ".codex")) / "config.toml"
    existing = config.read_text(encoding="utf-8") if config.is_file() else ""
    start = f"# >>> DooN skill activation: {plugin} >>>"
    end = f"# <<< DooN skill activation: {plugin} <<<"
    pattern = re.compile(rf"(?m)^{re.escape(start)}\n.*?^{re.escape(end)}(?:\n|\Z)", re.DOTALL)
    match = pattern.search(existing)
    if existing.count(start) != int(bool(match)) or existing.count(end) != int(bool(match)):
        raise ActivationError(f"Codex 활성화 블록을 안전하게 갱신할 수 없습니다: {config}")
    base = pattern.sub("", existing)
    try:
        parsed = tomllib.loads(base)
    except tomllib.TOMLDecodeError as error:
        raise ActivationError(f"Codex 설정 문법 오류: {config}: {error}") from error
    entries = parsed.get("skills", {}).get("config", [])
    manual = {item.get("name"): item.get("enabled", True) for item in entries if isinstance(item, dict)}
    selectors = [f"{plugin}:{name}" for name in sorted(set(disabled))]
    conflicts = [key for key in selectors if manual.get(key) is True]
    cache = (config.parent / "plugins/cache").resolve()
    for item in entries:
        if not isinstance(item, dict) or not item.get("enabled", True):
            continue
        raw = item.get("path")
        if isinstance(raw, str) and plugin_skill_at_path(raw, plugin, cache) in disabled:
            conflicts.append(raw)
    if conflicts:
        raise ActivationError("Codex에 같은 스킬의 수동 활성 설정이 있습니다: " + ", ".join(conflicts))
    managed = [key for key in selectors if key not in manual]
    block = ""
    if managed:
        lines = [start]
        for key in managed:
            lines.extend(("[[skills.config]]", f"name = {json.dumps(key)}", "enabled = false"))
        lines.append(end)
        block = "\n".join(lines) + "\n"
    if match:
        # Preserve the position of every other managed block on repeated applies.
        result = existing[:match.start()] + block + existing[match.end():]
    else:
        separator = "\n" if existing and block and not existing.endswith("\n") else ""
        result = existing + separator + block
    if result == existing:
        return False
    tomllib.loads(result)
    write_text(config, result)
    return True


def claude_deny_rules(plugin: str, disabled: list[str]) -> list[str]:
    rules = []
    for name in disabled:
        rules.extend((f"Skill({plugin}:{name})", f"Skill({plugin}:{name} *)"))
    return rules


def other_marketplace_installs(agent: str, plugin: str, target_marketplace: str) -> list[str]:
    """Find an already installed copy without relying on a particular marketplace name."""
    if agent not in {"codex", "claude"}:
        raise ActivationError(f"지원하지 않는 에이전트: {agent}")
    try:
        result = subprocess.run(
            [agent, "plugin", "list", "--json"], capture_output=True, text=True, check=False, timeout=30
        )
    except subprocess.TimeoutExpired as error:
        raise ActivationError(f"{agent} 플러그인 목록 조회가 30초를 초과했습니다. {agent} plugin list --json 연결 상태를 확인하세요.") from error
    if result.returncode != 0:
        raise ActivationError(f"{agent}의 플러그인 설치 목록을 확인할 수 없습니다: {result.stderr.strip()}")
    try:
        data = json.loads(result.stdout)
    except json.JSONDecodeError as error:
        raise ActivationError(f"{agent}의 플러그인 설치 목록이 유효한 JSON이 아닙니다") from error
    entries = data.get("installed", []) if isinstance(data, dict) else data
    if not isinstance(entries, list):
        raise ActivationError(f"{agent}의 플러그인 설치 목록 형식이 잘못됐습니다")
    conflicts = []
    for entry in entries:
        if not isinstance(entry, dict) or entry.get("installed", True) is False:
            continue
        identity = entry.get("pluginId", entry.get("id"))
        if not isinstance(identity, str) or "@" not in identity:
            continue
        name, marketplace = identity.split("@", 1)
        if name == plugin and marketplace != target_marketplace:
            conflicts.append(identity)
    return sorted(set(conflicts))


def apply_claude(plugin: str, disabled: list[str], state: dict[str, Any], path: Path | None = None) -> bool:
    settings = path or Path.home() / ".claude" / "settings.json"
    if not settings.is_file() and not disabled and not state["managed_claude_denies"]:
        return False
    try:
        data = json.loads(settings.read_text(encoding="utf-8")) if settings.is_file() else {}
    except (OSError, json.JSONDecodeError) as error:
        raise ActivationError(f"Claude 설정을 읽을 수 없습니다: {settings}: {error}") from error
    if not isinstance(data, dict):
        raise ActivationError(f"Claude 설정은 JSON 객체여야 합니다: {settings}")
    permissions = data.setdefault("permissions", {})
    if not isinstance(permissions, dict) or not isinstance(permissions.get("deny", []), list):
        raise ActivationError(f"Claude 권한 설정 형식이 잘못됐습니다: {settings}")
    current = permissions.get("deny", [])
    managed = set(state["managed_claude_denies"])
    retained = [rule for rule in current if rule not in managed]
    desired = claude_deny_rules(plugin, disabled)
    new_managed = [rule for rule in desired if rule not in retained]
    updated = retained + new_managed
    # Record only rules we are about to add. Keep prior ownership until removal
    # succeeds, so a retry can distinguish DooN entries from manual rules.
    pending = managed.union(new_managed)
    if pending != managed:
        save_state(plugin, {**state, "managed_claude_denies": sorted(pending)})
    if updated != current:
        permissions["deny"] = updated
        write_text(settings, json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    state["managed_claude_denies"] = new_managed
    save_state(plugin, state)
    return updated != current


def main() -> int:
    parser = argparse.ArgumentParser(description="설치된 플러그인 스킬의 사용 상태를 관리합니다.")
    parser.add_argument("command", choices=("status", "enable", "disable", "apply", "conflict"))
    parser.add_argument("skill", nargs="?")
    parser.add_argument("--marketplace")
    parser.add_argument("--skip-codex", action="store_true")
    parser.add_argument("--skip-claude", action="store_true")
    args = parser.parse_args()
    plugin, names, parents = catalog()
    if args.command == "conflict":
        if args.skill not in {"codex", "claude"}:
            parser.error("conflict에는 codex 또는 claude를 지정하세요.")
        conflicts = other_marketplace_installs(args.skill, plugin, args.marketplace or plugin)
        if conflicts:
            print("다른 마켓플레이스에 이미 설치됨: " + ", ".join(conflicts))
            return 0
        return 1
    if args.marketplace:
        parser.error("--marketplace는 conflict에서만 사용합니다.")
    if args.command in {"enable", "disable"}:
        if not args.skill:
            parser.error("스킬 이름을 지정하세요.")
    elif args.skill:
        parser.error("status와 apply에는 스킬 이름을 지정하지 않습니다.")
    if args.command == "status":
        state = read_state(plugin)
        unavailable = effective_disabled(names, parents, set(state["disabled_skills"]))
    else:
        with activation_lock():
            state = read_state(plugin)
            disabled = set(state["disabled_skills"])
            if args.command in {"enable", "disable"}:
                if args.skill not in names and not (args.command == "enable" and args.skill in disabled):
                    parser.error("catalog.json에 등록된 스킬 이름을 지정하세요.")
                if args.command == "disable":
                    disabled.add(args.skill)
                else:
                    disabled.discard(args.skill)
            # Retain a user's choice for temporarily removed skills.
            state["disabled_skills"] = sorted(disabled)
            unavailable = effective_disabled(names, parents, disabled)
            try:
                save_state(plugin, state)
            except OSError as error:
                raise ActivationError(f"스킬 선택을 저장할 수 없습니다. 저장 경로 확인 후 원래 명령을 다시 실행하세요: {error}") from error
            try:
                if not args.skip_codex and shutil.which("codex"):
                    apply_codex(plugin, sorted(disabled | set(unavailable)))
                if not args.skip_claude and shutil.which("claude"):
                    apply_claude(plugin, unavailable, state)
            except (ActivationError, OSError) as error:
                raise ActivationError(f"스킬 선택은 저장됐습니다. 다음 문제를 해결한 뒤 apply를 실행하세요: {error}") from error
    print(json.dumps({
        "plugin": plugin,
        "disabled_skills": state["disabled_skills"],
        "effective_disabled": unavailable,
        "activation_groups": [
            {"parent": parent, "children": sorted(child for child, owner in parents.items() if owner == parent)}
            for parent in sorted(set(parents.values()))
        ],
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ActivationError, OSError) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(2) from error
