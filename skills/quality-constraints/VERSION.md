# quality-constraints 버전·출처

현재 버전: `v1.1.0`
내용 SHA-256: `sha256:79104c996460065906e5259488fdbcae60ebed2fbc62884a7b076e21bf6ed968`

## 출처

| ID | 분류 | 자료 | 반영 범위 |
|---|---|---|---|
| `S1` | 자체 생성 | 2026-10-01 사용자 요청과 DooN 개발 흐름 | 조건부 발동과 독립 실행 계약 |
| `S2` | 외부 참고 | [Addy Osmani constraint-driven-development](https://github.com/addyosmani/agent-skills/blob/main/skills/constraint-driven-development/SKILL.md), 2026-10-01 조회 | 기존 검사 기준선과 우회 방지의 판단 기준을 재구성 |

| `S3` | 외부 참고 | [mattpocock/skills tdd](https://github.com/mattpocock/skills/blob/4ae2317ddb22b046e26455e4f9c9b3aaaf62212d/skills/engineering/tdd/SKILL.md), commit `4ae2317ddb22b046e26455e4f9c9b3aaaf62212d`, 2026-11-04 조회; 사용자 승인 보완안 | 공개 인터페이스의 행동 검증·독립 기대값·중요 변경의 실패→통과 루프를 보완하고 작은 변경의 제외 범위를 유지했다. 원문 도입 없이 기존 DooN 범위에 맞게 재구성했다. |

## 버전 이력

| 버전 | 날짜 | 변경 요약 | 출처 ID |
|---|---|---|---|
| `v1.1.0` | 2026-11-04 | 공개 인터페이스의 행동 검증·독립 기대값·중요 변경의 실패→통과 루프를 보완하고 작은 변경의 제외 범위를 유지했다. | `S3` |
| `v1.0.0` | 2026-10-01 | 기존 검사 기준선과 우회 방지 절차를 처음 등록했다. | `S1`, `S2` |
