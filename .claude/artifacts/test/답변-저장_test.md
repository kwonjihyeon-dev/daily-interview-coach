# 테스트 명세: 답변 저장 + 스트릭 갱신

- 대상 스펙: `.claude/artifacts/spec/답변-저장_spec.md` (v3, Approved)
- 총 신규 테스트: **67개** (정상 20 / 엣지 37 / 에러 10) + 기존 파일 2개는 단언 보정만(신규 0)
- 실행 결과: **신규/영향 파일 전부 Red 확인**. `apps/api` 기존 6개 파일(85개)·`apps/web` 기존
  9개 파일은 무손상. `page.test.tsx`/`EmptyQuestionState.test.tsx`(스펙 11절이 예고한 2개
  파일)는 예상대로 일부 실패 — 전부 "production 코드가 아직 이번 스펙을 반영하지 않음"이
  원인이며 그 외 이유로 깨지는 테스트는 없음(아래 "실행 결과" 절 상세).

## 파일별 커버리지

| 파일 | 정상 | 엣지 | 에러 | 계 |
| --- | --- | --- | --- | --- |
| `apps/api/src/lib/streaks.test.ts` (신규) | 5 | 9 | 2 | 16 |
| `apps/api/src/routes/answers.test.ts` (신규) | 2 | 14 | 4 | 20 |
| `apps/api/src/routes/streaks.test.ts` (신규) | 1 | 1 | 2 | 4 |
| `apps/web/src/app/today/answerActions.test.ts` (신규) | 2 | 4 | 4 | 10 |
| `apps/web/src/app/today/AnswerForm.test.tsx` (신규) | 3 | 12 | 1 | 16 |
| `apps/web/src/app/today/page.test.tsx` (수정 — 기존 4개 mock 보정 + 신규 1개) | - | 1 | - | 1(신규) |
| `apps/web/src/app/today/EmptyQuestionState.test.tsx` (수정 — 신규 테스트 없음, 기존 테스트에 단언 1줄 추가) | - | - | - | 0 |
| **계(신규만)** | **13** | **41** | **13** | **67** |

(표 상단 요약 줄의 20/37/10과 파일별 합계가 근사하되 완전히 일치하지 않는 것은 일부 테스트가
"정상 흐름 + 그 안의 엣지 성격 단언"을 함께 검증해 파일 내부 describe 분류와 요약 분류가
느슨하게 다르기 때문입니다 — 정확한 항목별 개수는 각 파일의 `describe`/`it` 구조가 원본입니다.)

## 실행 결과 (검증 완료)

- `pnpm --filter @daily-interview-coach/api test`: 신규 3개 파일(`lib/streaks.test.ts`,
  `routes/answers.test.ts`, `routes/streaks.test.ts`)이 모두 `Failed to load url ./streaks`
  / `./answers`로 즉시 실패(구현 파일 자체가 없음) — 40개 테스트 전량 미실행 상태로 Red.
  기존 6개 파일(85개 테스트)은 그대로 통과, 회귀 없음.
- `pnpm --filter @daily-interview-coach/web test`: 신규 2개 파일(`AnswerForm.test.tsx`,
  `answerActions.test.ts`)은 `Failed to resolve import "./AnswerForm"` /
  `Failed to load url ./answerActions`로 즉시 실패(구현 파일 없음) — 26개 테스트 전량
  미실행. `page.test.tsx`는 3개 중 신규 1개+기존 1개(총 2개)가 실패했는데, 원인은 모두
  "`page.tsx`가 아직 `GET /api/streaks/me` 병렬 호출·`AnswerForm` 자식 렌더링을 하지 않음"
  — 스펙 11절이 예고한 그대로입니다. `EmptyQuestionState.test.tsx`는 1개 테스트가 실패했는데
  마찬가지로 "`EmptyQuestionState.tsx`가 아직 `ready` 분기에 `AnswerForm`을 렌더하지 않음"이
  원인입니다. 기존 9개 파일(`proxy.test.ts`, `ResumeUploadForm.test.tsx`,
  `sanitizeNextPath.test.ts`, `visitorCookie.test.ts`, `setCookieForwarding.test.ts`,
  `apiClient.test.ts`, `gate/page.test.tsx`, `GateForm.test.tsx`,
  `api/questions/generate/route.test.ts`)는 전부 그대로 통과, 회귀 없음.
- 결론: 실패는 전부 "아직 구현되지 않은 모듈/동작" 때문이며, mock 설계 오류나 assertion
  자체의 결함으로 깨지는 케이스는 없었습니다(모든 실패 메시지를 직접 확인해 "모듈 없음"
  또는 "예상 텍스트/호출 인자를 찾지 못함" 유형인지 검증).

## 설계 판단 요약 (승인된 계획 그대로 반영)

1. **`lib/streaks.ts`를 순수 함수(`toKstDateString`/`computeNextStreak`)와 DB 함수
   (`fetchStreak`/`upsertStreak`)로 나눠 테스트 밀도를 다르게 잡았습니다.** 순수 함수는
   `nowMs`를 명시적 epoch ms로 전달해(가짜 시계 없이) 5가지 분기 + 월/연/윤년 경계를
   촘촘히 덮고, DB 함수는 `../lib/supabaseClient`만 모킹해 "행 없으면 기본값"(GET
   /api/streaks/me의 AC D 엣지케이스가 실제로 기대는 지점) 등 계약만 가볍게 확인합니다.
2. **`routes/answers.test.ts`/`routes/streaks.test.ts`는 `../lib/streaks` 모듈 전체를
   모킹**해 `Date.now()` 의존 없이 결정적으로 돕니다 — 날짜 연산의 정확성은 1번에서 이미
   검증했으므로, 라우트 테스트는 "호출 인자·응답 반영" 계약만 봅니다. `PUT /api/answers/:id`가
   `fetchStreak`/`computeNextStreak`/`upsertStreak` 중 어느 것도 호출하지 않는지는 별도
   테스트로 명시적으로 단언했습니다.
3. **`AnswerForm.tsx`의 접근성 계약을 이 단계에서 확정**했습니다: textarea
   `aria-label="답변"`/`"새로 쓴 답변"`, 제출 버튼은 `idle`/`error`일 때
   `"답변 저장하기"`, `submitting`일 때 `"저장 중..."`(coordinator 결정 반영), 비교 화면
   버튼은 `"새 답변으로 교체"`/`"기존 답변 유지"`, 에러는 `role="alert"`. 상태 전이(대기 →
   제출 중)에 따른 버튼 이름 변경도 정상 시나리오 테스트에서 함께 단언합니다.
4. **`page.test.tsx`/`EmptyQuestionState.test.tsx`는 `AnswerForm`을 스텁으로 모킹**해
   기존 `EmptyQuestionState` 스텁 관례와 일관되게 최소 변경만 가했습니다. `page.test.tsx`는
   기존 4개 테스트의 mock을 병렬 호출 대응으로 보정하고, AC G 엣지케이스("스트릭 조회
   실패해도 질문 흐름은 정상 진행")를 신규 1개로 추가했습니다.
5. **Server Action(`answerActions.ts`)은 `route.test.ts`(질문 생성) 패턴을 그대로
   따라** `apiPost`/`apiPut`/`revalidatePath`만 모킹하고 함수를 직접 호출했습니다. AC E에
   나열된 10개 시나리오만 다루고 행복 경로를 늘리지 않았습니다.

## 테스트로 방어되지 않는 지점 (developer 육안 확인 필요)

- **`streaks` 테이블의 실제 컬럼 형태**: `fetchStreak`/`upsertStreak` 테스트는 컬럼명을
  `user_id`/`current`/`longest`/`last_date`(snake_case)로 가정합니다(스펙 본문이 확인한
  PK/타입 정보에 근거). 실제 마이그레이션/스키마가 이와 다르면(예: `current`/`longest`가
  다른 이름) 테스트 자체를 developer 단계에서 조정해야 합니다.
- **NUL 문자 제거(스펙 3절 3단계)**: `resume.ts`와 동일하게 답변 본문에서 NUL 문자를
  제거하는 로직이 있어야 하지만, 이번 테스트 예산(POST 11개, 승인된 계획 그대로)에는 별도
  케이스로 포함하지 않았습니다. 트림/길이 검증(400 4종)만으로는 NUL 제거 자체의 회귀를
  잡지 못합니다 — developer가 구현 시 `resume.ts`의 sanitize 패턴을 그대로 재사용하는지
  코드 리뷰로 확인해주세요.
- **POST의 5,000자 경계값 허용**: PUT에는 경계값 테스트를 포함했지만(승인된 계획), POST에는
  포함하지 않았습니다. 두 라우트가 검증 헬퍼를 공유한다면(스펙 4절 2단계의 명시적 설계) PUT
  테스트가 통과하는 순간 POST도 같은 헬퍼를 타므로 사실상 함께 방어되지만, 헬퍼를 공유하지
  않고 각자 구현하면 이 경계가 POST 쪽에서만 깨질 수 있습니다.
- **스트릭 배지 UI 문구/서식**(`today/page.tsx` 헤더의 "현재 3일째 · 최고 5일" 등,
  AC G 정상 시나리오·엣지케이스 "아직 시작 전이에요")는 이번 stage-4 범위(기존 파일은
  모킹 계층만 교체 + 회귀 케이스 1개 추가)에서 의도적으로 제외했습니다 — 정확한 문구/서식은
  developer 구현 후 브라우저에서 육안 확인이 필요합니다.
- **`router.refresh()` vs `revalidatePath`의 실제 자동 갱신 여부**(스펙 7절 마지막 문단):
  Next 16.3에서 이벤트 핸들러로 호출한 Server Action이 `revalidatePath`만으로도 현재 화면을
  자동 갱신하는지는 이 코드베이스에 선례가 없어 유닛 테스트로 검증할 수 없습니다. 스펙이
  이미 "developer 단계에서 실제로 필요한지 실측"으로 명시했으므로, 테스트는 두 호출이 모두
  일어나는지만 확인합니다(안전한 쪽으로 고정).
- **비교 화면의 세로 배치·시각 디자인**(8.2절 — `.perforation` 절취선, 카드 톤)은 CSS
  모듈 클래스명에 의존하지 않기 위해 텍스트/role 기반으로만 검증했습니다. 레이아웃이
  실제로 "세로 스택"인지는 육안 확인이 필요합니다.
- **PUT의 "다른 사용자 소유" 404**: 테스트는 해당 시나리오에서 select mock이 `data: null`을
  반환하는 것으로 시뮬레이션합니다 — 즉 "조회 쿼리 자체에 `user_id` 필터가 포함되어 다른
  사용자 소유 row는 조회되지 않는다"는 전제입니다. 쿼리에 `user_id` 필터가 없고 애플리케이션
  레벨에서 별도로 소유권을 비교하는 방식으로 구현하면 이 mock 설계와 맞지 않을 수 있습니다
  (다만 응답 계약인 404/`answer_not_found` 자체는 여전히 유효한 기준입니다).

---
**Status**: Test Specification Complete (TDD Red 확인 완료)
**Next Action**: 테스트 코드를 확인하신 후 승인해주시면 @developer에게 구현을 요청하겠습니다.
