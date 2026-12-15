from __future__ import annotations

import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SKILLS = ROOT / "skills"


class SkillRelationTests(unittest.TestCase):
    def read_skill(self, name: str) -> str:
        return (SKILLS / name / "SKILL.md").read_text(encoding="utf-8")

    def test_design_build_has_capability_fallbacks(self) -> None:
        skill = self.read_skill("development-orchestrator")
        for capability in (
            "design.concept-direction",
            "design.screen-handoff",
            "design.system-governance",
            "content.ux-copy",
        ):
            with self.subTest(capability=capability):
                self.assertIn(f"`{capability}`", skill)
        self.assertIn("provider_mode: preferred|equivalent|inline|handoff", skill)

    def test_document_links_do_not_silently_fallback_to_markdown(self) -> None:
        analyzer = self.read_skill("feature-analyzer")
        self.assertIn("`document.living-current-state`", analyzer)
        self.assertIn("`living_doc_handoff`", analyzer)
        self.assertIn("단순 Markdown 생성", analyzer)

        sentry = self.read_skill("sentry-observability")
        self.assertIn("`document.snapshot-report`", sentry)
        self.assertIn("`snapshot_report_handoff`", sentry)
        self.assertIn("일반 Markdown 파일로 조용히 대체하지 않는다", sentry)

    def test_qa_reuses_the_development_bug_before_creating_one(self) -> None:
        flow = self.read_skill("linear-qa").split("## 버그와 재검증")[1].split("## ")[0]
        self.assertLess(flow.index("검색"), flow.index("재사용"))
        self.assertLess(flow.index("재사용"), flow.index("없을 때만"))
        self.assertIn("재시도", flow)

    def test_qa_mixed_result_includes_both_case_outcomes(self) -> None:
        template = (SKILLS / "linear-qa/references/linear-qa-templates.md").read_text(encoding="utf-8")
        mixed = template.split("이슈와 미실행이 함께 남음:")[-1].split("```markdown", 1)[-1].split("```", 1)[0]
        self.assertIn("개발 버그 링크", mixed)
        self.assertIn("미실행", mixed)
        self.assertIn("사유", mixed)
        self.assertNotIn("QA 완료", mixed)

    def test_sentry_confirmation_does_not_start_deferred_work(self) -> None:
        skill = self.read_skill("sentry-observability")
        self.assertIn("고영향 단건", skill.split("## 활성화 Gate")[1].split("## ")[0])
        confirmation = next(line for line in skill.splitlines() if "사용자가 이슈로 확인" in line)
        self.assertIn("`Backlog`", confirmation)
        self.assertNotIn("`In Progress`", confirmation)
        self.assertRegex(skill, r"수정에 착수할 때만.*`In Progress`")


if __name__ == "__main__":
    unittest.main()
