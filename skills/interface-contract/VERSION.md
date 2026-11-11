# interface-contract 버전·출처

현재 버전: `v1.1.0`
내용 SHA-256: `sha256:082dab2898fe14e7a0c8d578d8e6f0d7307cd11740f252c2645c2e179f5fc028`

## 출처

| ID | 분류 | 자료 | 반영 범위 |
|---|---|---|---|
| `S1` | 자체 생성 | 2026-10-01 사용자 요청과 DooN 개발 흐름 | 조건부 발동과 독립 실행 계약 |
| `S2` | 외부 참고 | [Addy Osmani api-and-interface-design](https://github.com/addyosmani/agent-skills/blob/main/skills/api-and-interface-design/SKILL.md), 2026-10-01 조회 | 공개 경계의 소비자·오류·호환성 계약의 판단 기준을 재구성 |

| `S3` | 자체 생성 | 2026-11-04 사용자 제공 공통 사용자 경험·데이터 정확성 QA 9개 항목과 추가 보완 요청 | 값·시간대·파일 검증·검색 응답 순서·중복 및 동시 처리의 조건부 계약을 보강했다. |

| `S4` | 외부 참고 | [mattpocock/skills domain-modeling](https://github.com/mattpocock/skills/blob/4ae2317ddb22b046e26455e4f9c9b3aaaf62212d/skills/engineering/domain-modeling/SKILL.md), commit `4ae2317ddb22b046e26455e4f9c9b3aaaf62212d`, 2026-11-04 조회; 사용자 승인 보완안 | 업무 의미가 바뀌거나 해석이 충돌할 때만 기존 용어·결정을 대조하고 확정 정의의 부분 갱신을 연결했다. 원문 도입 없이 기존 DooN 범위에 맞게 재구성했다. |

## 버전 이력

| 버전 | 날짜 | 변경 요약 | 출처 ID |
|---|---|---|---|
| `v1.1.0` | 2026-11-04 | 업무 의미가 바뀌거나 해석이 충돌할 때만 기존 용어·결정을 대조하고 확정 정의의 부분 갱신을 연결했다. | `S4` |
| `v1.0.1` | 2026-11-04 | 값·시간대·파일 검증·검색 응답 순서·중복 및 동시 처리의 조건부 계약을 보강했다. | `S3` |
| `v1.0.0` | 2026-10-01 | 공개 경계의 소비자·오류·호환성 계약 절차를 처음 등록했다. | `S1`, `S2` |
