# Debugging Triage Playbook

로그가 길거나 원인 후보가 여러 개인 장애, 간헐적·반복 오류, 원인이 불명확한 성능 회귀를 좁힐 때 읽는다. 원인이 명확한 단일 실패에는 본문 기준만 사용한다.

## 1. 실패 유형 분류

| 유형 | 첫 확인 |
|---|---|
| Build | 실패 task, compiler error, dependency/plugin/version change |
| Test | 첫 실패 테스트, expected/actual, seed/time/order 의존성 |
| Runtime | exception type, first app frame, user action, device/env |
| Integration | upstream/downstream status, request/response, timeout, auth |
| Deploy | release version, rollout %, config/env, migration, feature flag |

## 2. 로그 압축 순서

1. 가장 이른 실패 시각을 찾는다.
2. `FATAL`, `Exception`, `Caused by`, exit code, failed assertion을 찾는다.
3. 외부 프레임보다 코드베이스 내부 첫 실패 프레임을 우선한다.
4. 같은 에러가 반복되면 첫 발생과 마지막 발생만 비교한다.
5. 직전 변경사항, 설정 변경, 데이터 변경, 배포 버전을 연결한다.

## 3. 원인 후보 분리

| 후보 | 확인 방법 |
|---|---|
| 입력 데이터 문제 | 실패 입력, null/empty/invalid, 특정 계정/권한 |
| 상태 전이 문제 | lifecycle, async callback, cancellation, stale state |
| 의존성 문제 | SDK/library/plugin version, API contract, env variable |
| 인프라 문제 | network, DB, queue, rate limit, timeout |
| 배포 문제 | migration, feature flag, config, rollback 가능성 |
| 테스트 문제 | test isolation, clock, random seed, fixture, order dependency |

후보마다 확인된 근거와 반증 가능한 예측을 붙인다. 예를 들어 "응답 순서가 원인이면 앞 요청을 늦출 때만 이전 결과가 화면을 덮는다"처럼 어떤 조건에서 결과가 달라질지 적는다. 증거로 후보가 하나로 좁혀졌으면 후보 수를 채우지 않는다. 계측·실험은 후보를 구분할 지점에서 한 조건씩 바꾸며, 성능 문제는 같은 조건의 측정값으로 비교한다.

## 4. Hotfix 와 Solid Fix

| 구분 | 기준 |
|---|---|
| Hotfix | 장애 확산 차단, null/invalid 방어, feature flag off, retry 제한, rollback |
| Solid fix | 상태 소유권 정리, 계약 명확화, migration 보강, 테스트 추가, 계측 추가 |

Hotfix는 원인을 가리지 않아야 한다. catch-all, 무한 재시도, 로그만 추가, 실패 무시는 마지막 수단으로만 쓴다.

## 5. 재현과 검증

| 단계 | 확인 |
|---|---|
| Reproduce | 사용자가 말한 증상을 판정하는 명령 또는 관찰 절차를 실제 실행했는가? 단순히 종료 코드가 0인지만 보지 않고 기대/실제 차이를 확인한다. |
| Narrow | 입력·설정·호출 순서를 하나씩 줄여도 같은 실패가 유지되는가? 버전·시간·난수 등 재현에 필요한 조건을 고정한다. |
| Patch | 실패 조건을 직접 막는가, 아니면 증상만 숨기는가? |
| Verify | 최소 재현과 원래 사용자 시나리오를 모두 재검증했는가? |
| Regression | 인접 경로와 edge case가 깨지지 않는가? |

간헐적 오류는 시도 횟수와 발생 횟수·환경을 남기며 한 번 미발생한 결과로 해결을 단정하지 않는다. 중요한 회귀는 실제 호출 경로에서 실패를 잡는 기존 테스트를 재사용하거나 수정 전에 실패 테스트를 추가한다. 경로를 재현할 수 없으면 시도·제약·필요 자료를 밝히고 원인과 수정 효과를 미확정으로 둔다. 분석만 요청받았으면 패치·운영 계측으로 확대하지 않는다. 임시 로그·추적 파일에는 식별 표식을 두고 진단 종료 시 제거하거나 유지 이유를 남긴다. 재현 자료를 보관·공유할 때 비밀값과 개인정보를 제거한다.

## 6. 추가 정보가 필요한 경우

재현 불가능하거나 로그가 부족하면 아래를 요청한다.

- 전체 stacktrace의 첫 발생 구간
- 실패 직전 사용자 행동 또는 command
- 앱/서버 버전, OS, device, runtime, env
- request id, correlation id, user/session id의 비식별 값
- 최근 배포, feature flag, config, migration 변경
- 실패 입력의 민감정보 제거 샘플

## 7. 출력 템플릿

- 실패 유형:
- 실패 위치:
- 가장 가능성 높은 원인:
- 근거:
- 즉시 조치:
- 영구 수정:
- 검증 방법:
- 남은 불확실성:
- 재발 방지:
