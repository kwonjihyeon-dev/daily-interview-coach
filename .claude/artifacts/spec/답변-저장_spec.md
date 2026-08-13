# 기능 명세: 답변 저장 + 스트릭 갱신

- **기능명 슬러그**: `answer-save`
- **상태**: Awaiting Approval (v3 — 컬럼명 반영: `answered_at`/`requested_at` → `created_at`)
- **작성일**: 2026-08-13
- **근거 문서**: [`prd.md`](../../docs/prd.md) 4절(핵심 플로우 4번), 5절(데이터 모델), 3.8.1(스트릭 기반 알림 에스컬레이션), [`deploy-topology-review.md`](../../docs/deploy-topology-review.md) 4절(서버 우선 데이터 전략), [`클라이언트-데이터-계층-전환_spec.md`](./클라이언트-데이터-계층-전환_spec.md) 설계 판단 3(Server Action vs Route Handler 판단 기준)

## 개요

`/today`에서 오늘의 질문을 보여주는 것까지는 구현됐지만 답변을 입력·저장하는 경로가 없다. 이 기능은 (1) `POST /api/answers`로 답변을 저장하고 같은 요청 안에서 스트릭을 갱신하며, (2) 이미 답변한 질문에 다시 답변을 제출하면(409) 기존 답변과 새 답변을 나란히 보여주고 사용자가 선택하게 하는 `PUT /api/answers/:id`(답변 교체) 경로를 제공하고, (3) `GET /api/streaks/me`로 스트릭을 단독 조회하고, (4) `/today` 화면에 답변 입력 UI를 추가한다.

이 기능은 두 후속 작업의 선행 조건이다: AI 답변 피드백(`answer_feedback.answer_id` FK가 붙을 답변 레코드 필요)과 알림 에스컬레이션(`streaks.last_date` 갱신 시점).

**실제 DB 확인 결과(전제, 메인 세션이 실제 스키마로 재대조 완료)**:
- `answers.question_id`에는 UNIQUE 제약이 없다 — 이번 스펙에서 마이그레이션으로 추가한다.
- `answers.created_at`은 기본값 `now()`라 insert 시 생략 가능하다.
- `streaks`의 PK는 `user_id` 단일 컬럼이라 `upsert`가 성립한다.
- `streaks.last_date`는 Postgres `date` 타입(`timestamptz` 아님)이고 nullable이다 — 즉 시각이 아니라 캘린더 날짜만 저장하므로, 이 컬럼을 다루는 코드는 KST 날짜 문자열(`YYYY-MM-DD`)을 그대로 쓰면 되고 별도 타임존 변환이 필요 없다(`created_at` 같은 `timestamptz` 컬럼과는 다르다 — 혼동 주의).

**v3 변경 사항(메인 세션이 이미 적용 완료)**: `answers.answered_at` → `answers.created_at`, `answer_feedback.requested_at` → `answer_feedback.created_at`으로 컬럼명이 바뀌었다. 두 컬럼 모두 "행이 처음 생성된 시각"(둘 다 `default now()`, 갱신 안 함)이라는 같은 의미였고, 답변 교체(4절)에서도 계속 보존하기로 결정했으므로 앞으로도 그 의미가 유지된다 — 사건 기록 테이블마다 다른 이름을 기억할 필요를 없애자는 판단으로 통일했다. 이제 시각 컬럼을 가진 테이블(`sources`, `questions`, `answers`, `answer_feedback`, `push_subscriptions`, `users`) 전부가 `created_at`이고, `streaks.last_date`만 이름이 다르다(시각이 아니라 `date` 타입 도메인 값이라 다른 게 맞다). `packages/shared-types`도 `Answer.answeredAt` → `Answer.createdAt`, `AnswerFeedback.requestedAt` → `AnswerFeedback.createdAt`으로 이미 갱신됐다. 이 스펙 전체를 그 이름으로 갱신한다(아래 각 절).

`packages/shared-types`의 `Answer`, `Streak` 인터페이스는 이 기능이 요구하는 필드를 이미 전부 가지고 있어 **타입 변경 없음**(v3 rename은 필드 이름만 바뀌었을 뿐 이 기능이 새 필드를 추가로 요구하지 않는다는 결론에는 영향 없음).

---

## 상세 명세

### 1. 데이터 모델 변경 — 마이그레이션

이 기능과 관련된 마이그레이션은 두 개이고, 적용 상태가 서로 다르다:

1. **`answers.question_id` UNIQUE 제약 — 아직 미적용, developer 단계에서 작성/적용 필요.**

   **파일(신규)**: `supabase/migrations/<타임스탬프>_add_answers_question_id_unique.sql`

   ```sql
   alter table answers add constraint answers_question_id_key unique (question_id);
   ```

   **근거**: "같은 질문에 두 번 답변"을 애플리케이션 레벨(사전 조회)로만 막으면 동시 요청(같은 사용자가 두 탭에서 거의 동시에 제출하는 경우 등) 레이스를 놓칠 수 있다. UNIQUE 제약을 DB에도 걸어두면 애플리케이션 체크가 놓쳐도 insert 자체가 `23505`(unique_violation)로 실패해 API가 이를 `409 already_answered`로 변환할 수 있다(이중 방어).

   developer 단계에서 이 마이그레이션 파일 생성 후 로컬 Supabase DB에 실제로 적용(`supabase migration up` 또는 동등한 방법)해야 한다 — 코드 배포와 별개로 DB 상태 변경이 필요한 작업임을 명시.

2. **컬럼명 rename(`answers.answered_at`→`created_at`, `answer_feedback.requested_at`→`created_at`) — 이미 적용 완료, developer가 다시 만들 필요 없음.**

   **파일(이미 존재)**: `supabase/migrations/20260813142726_rename_event_timestamps_to_created_at.sql`

   메인 세션이 이 마이그레이션을 이미 실행해 로컬 DB에 적용·기록까지 완료했다(개요 절 "v3 변경 사항" 참고). developer 단계에서는 이 마이그레이션을 새로 만들거나 다시 적용하지 않는다 — 위 1번(UNIQUE 제약)만 developer의 작업 대상이다.

### 2. 스트릭 계산 규칙

**신규 파일**: `apps/api/src/lib/streaks.ts`

#### 2.1 날짜 경계 — KST 자정 기준

서버가 UTC로 도는 환경(Lambda/EC2)에서 "오늘"을 KST 기준으로 산출하기 위해, 기존 `resume.ts`/`questionGeneration.ts`의 `toKstIso`(UTC ISO 문자열 → KST ISO 문자열, +9시간 후 UTC getter로 필드 추출)와 동일한 스타일로 작성한다. 차이는 입력이 "지금 이 순간의 epoch ms"이고 출력이 시각이 아니라 **날짜만**이라는 것.

```ts
/** 서버 실행 시각(UTC epoch ms, 기본값 Date.now())을 KST 캘린더 날짜(YYYY-MM-DD)로 변환 */
export function toKstDateString(nowMs: number = Date.now()): string {
  const kstDate = new Date(nowMs + 9 * 60 * 60 * 1000);
  const yyyy = kstDate.getUTCFullYear();
  const mm = String(kstDate.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(kstDate.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}
```

#### 2.2 연속 판정 (순수 함수, 테스트 용이성 확보를 위해 DB 접근과 분리)

```ts
export interface StreakState {
  current: number;
  longest: number;
  lastDate: string | null; // YYYY-MM-DD, DB의 `date` 컬럼 값 그대로
}

/** 어제 날짜(YYYY-MM-DD)를 UTC 기준 Date 연산으로 구한다 — 월/연 경계·윤년은 Date 객체가 알아서 처리한다 */
function previousDateString(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d - 1));
  const yyyy = prev.getUTCFullYear();
  const mm = String(prev.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(prev.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function computeNextStreak(previous: StreakState, todayKst: string): StreakState {
  // 오늘 이미 답변했거나(하루 중복 답변) lastDate가 미래인 이상 상황(방어적) — 변경 없음
  if (previous.lastDate !== null && previous.lastDate >= todayKst) {
    return previous;
  }

  const yesterdayKst = previousDateString(todayKst);
  const nextCurrent = previous.lastDate === yesterdayKst ? previous.current + 1 : 1;

  return {
    current: nextCurrent,
    longest: Math.max(previous.longest, nextCurrent),
    lastDate: todayKst,
  };
}
```

**규칙 요약**:
| `lastDate` 상태 | 판정 | `current` | `longest` | `lastDate` |
|---|---|---|---|---|
| `todayKst`와 같음(오늘 이미 답변) | 중복, no-op | 변경 없음 | 변경 없음 | 변경 없음 |
| `todayKst`보다 미래(이상 상황, 방어적) | no-op | 변경 없음 | 변경 없음 | 변경 없음 |
| `todayKst`의 어제 | 연속 | `+1` | `max(longest, current+1)` | `todayKst` |
| `null` | 최초 답변 | `1` | `max(longest, 1)` | `todayKst` |
| 그 외(2일 이상 공백) | 스트릭 끊김, 리셋 | `1` | `max(longest, 1)` | `todayKst` |

#### 2.3 하루 여러 번 답변

**결정: 답변 자체는 하루에 여러 개(다른 질문) 저장 가능. 스트릭은 하루 1회만 오른다.** PRD는 "매일 하나씩"을 습관 목표로 제시하지만 여러 질문에 의욕적으로 답하는 것을 막을 이유가 없다(오히려 동기부여에 반한다). 위 `computeNextStreak`의 "오늘 이미 답변" 분기가 이를 자동으로 보장한다 — 같은 날 두 번째, 세 번째 답변은 스트릭 계산상 no-op.

#### 2.4 `longest` 갱신 시점

매 스트릭 갱신 시도마다(연속이든 리셋이든) `Math.max(longest, current)`로 즉시 갱신한다. 별도 배치/스케줄 작업 없음.

#### 2.5 같은 질문에 두 번 답변

**결정: 새 레코드 추가가 아니라 "충돌"로 취급한다.** DB에 UNIQUE 제약(1절)을 추가했고, `POST /api/answers`는 insert 시도 후 유니크 위반이면 이를 감지한다(아래 3절 5단계). "질문 하나 = 답변 하나"가 이 앱의 답변 모델이며, `selectTodayQuestion`(질문 생성 기능)이 이미 "답변이 하나라도 있으면 그 질문은 다시 노출하지 않는다"는 전제로 동작하고 있어(`answers!left`+`is null` 필터) 이 결정과 일치한다.

**v2 변경**: 충돌이 발생했을 때 곧바로 거부하고 끝내는 것이 아니라, **기존 답변과 새로 쓴 답변을 사용자에게 나란히 보여주고 선택하게 한다**(3·4·7·8절 참고). "새 답변으로 교체"를 선택하면 기존 레코드를 UPDATE하는 `PUT /api/answers/:id`(4절, 신규)를 호출한다.

### 3. 백엔드 API — `POST /api/answers`

**신규 파일**: `apps/api/src/routes/answers.ts` (마운트: `apps/api/src/app.ts`에 `app.use("/api/answers", answersRouter);` 추가, `requireAuthenticatedUser`는 이 라우터 내부에서 체이닝 — 기존 `resume.ts`/`questions.ts`와 동일 패턴. `PUT /:id`도 같은 라우터·같은 마운트 경로에 함께 정의한다 — 4절 참고)

**요청**: `{ "questionId": string, "body": string }`

**처리 순서**:
1. `req.user` 없으면 401 `unauthorized`(미들웨어가 항상 채우지만 방어적으로 유지 — 기존 라우트 패턴과 동일)
2. `questionId`가 `body`(req.body) 키에 없거나 문자열이 아니거나 빈 문자열이면 400 `invalid_question_id`, "유효하지 않은 질문 식별자입니다."
3. `body`(답변 텍스트) 필드가 문자열이 아니면 400 `invalid_body`, "답변 내용을 입력해주세요." NUL 문자 제거(`resume.ts`의 sanitize 패턴과 동일) 후 trim.
   - trim 결과 길이 0이면 400 `empty_body`, "답변 내용을 입력해주세요."
   - trim 결과 길이가 `MAX_ANSWER_BODY_LENGTH`(**5000자**)를 초과하면 400 `body_too_long`, "답변은 5,000자를 초과할 수 없습니다."
4. `questions` 테이블에서 `id=questionId AND user_id=req.user.id`로 존재 확인(`resume.ts`의 `fetchOwnedSource` 패턴과 동일한 형태의 헬퍼). 없으면 404 `question_not_found`, "질문을 찾을 수 없습니다."
5. `answers`에 `{ id: randomUUID(), question_id: questionId, user_id: req.user.id, body: sanitizedBody }` insert.
   - **에러 코드가 `23505`(unique_violation)이면** — 이 질문에는 이미 답변이 있다는 뜻이다. 곧바로 거부하지 않고, 같은 `question_id`+`user_id`로 **기존 답변을 다시 SELECT**한다.
     - 조회 성공: 409 `{ error:"already_answered", message:"이미 답변한 질문입니다.", existingAnswer: <Answer> }`를 반환한다. 방금 시도했지만 저장되지 않은 사용자의 새 답변 텍스트는 응답에 담지 않는다 — 클라이언트가 이미 그 값을 폼 상태(및 sessionStorage draft)로 갖고 있으므로 서버가 되돌려줄 필요가 없다.
     - **조회마저 DB 에러로 실패하면**: 409가 아니라 500 `internal_error`, "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요."로 응답한다. **근거**: `existingAnswer` 없이 409를 내려주면 클라이언트가 비교 화면을 그릴 수 없어 API 계약이 깨진다 — `already_answered`는 항상 `existingAnswer`를 동반한다는 것을 응답 계약으로 보장하고, 그 전제가 깨지는 경우는 차라리 일반 에러로 처리해 사용자가 재시도하게 한다(재시도 시 DB가 복구되어 있으면 이번엔 조회까지 성공한다).
   - 그 외(unique_violation이 아닌) insert 에러면 500 `internal_error`, "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요." (서버 로그에 상세 기록)
6. insert된 row를 `Answer`로 매핑(`created_at`은 `timestamptz`이므로 기존 `toKstIso`로 변환).
7. **스트릭 갱신(best-effort, 아래 "트랜잭션 경계" 참고)**:
   a. `fetchStreak(userId)`로 현재 스트릭 조회(행이 없으면 `{userId, current:0, longest:0, lastDate:null}` 기본값).
   b. `todayKst = toKstDateString()`.
   c. `next = computeNextStreak(previous, todayKst)`.
   d. `upsertStreak(userId, next)` 시도.
      - 성공: `streak = next`, `streakUpdateFailed = false`.
      - 실패: 서버 로그에 에러 기록. `streak = previous`(갱신 전 값), `streakUpdateFailed = true`. **답변 저장 자체는 이미 6단계에서 끝났으므로 요청 전체를 실패로 되돌리지 않는다.**
8. `201 { answer, streak, streakUpdateFailed }` 응답.

**트랜잭션 경계 — 원자적이지 않음(명시적 결정)**:
답변 insert(6단계)와 스트릭 upsert(7단계)는 하나의 DB 트랜잭션으로 묶지 않는다. Supabase(PostgREST) 클라이언트로는 여러 문장을 하나의 트랜잭션에 묶으려면 별도 Postgres 함수(RPC)를 새로 작성해야 하는데, 이 앱 규모(개인 1인, 하루 몇 회 요청)에서 그 복잡도를 감당할 이유가 없다(YAGNI). 대신 **비대칭 실패 처리**를 채택한다:
- 답변 저장(사용자가 공들여 쓴, 대체 불가능한 텍스트)은 반드시 성공해야 하며 실패 시 전체 요청을 500으로 실패 처리한다.
- 스트릭(파생 지표, 약간의 지연/오차가 있어도 실사용에 지장이 적음)은 실패해도 답변 저장 성공을 무효화하지 않는다.

**감수하는 한계**: 스트릭 upsert가 반복적으로 실패하면 `last_date`가 갱신되지 않아, 이후 실제로는 연속 답변했음에도 다음 날 계산 시 "이틀 이상 공백"으로 오판해 스트릭이 리셋될 수 있다. 개인 프로젝트 규모에서 DB 쓰기 실패가 반복될 가능성은 낮다고 보고 수용하며, 발생 시 서버 로그(`console.error`)로 확인 가능하게만 해둔다. 이 한계를 완전히 없애려면 RPC 트랜잭션이 필요하나 이번 스펙 범위에는 포함하지 않는다(후속 검토 항목으로 남김).

### 4. 백엔드 API — `PUT /api/answers/:id` (답변 교체, 신규)

**같은 파일**: `apps/api/src/routes/answers.ts` (`router.put("/:id", requireAuthenticatedUser, replaceAnswer)`)

**엔드포인트 형태를 좁은 `/api/answers/:questionId/replace` 같은 것 대신 `PUT /api/answers/:id`로 잡은 이유**: 지금은 409 흐름(같은 질문에 재제출)에서만 쓰이지만, 나중에 회고 화면(PRD 4절 6번)에서 과거 답변을 자유롭게 고치는 기능이 생기면 그대로 재사용 가능한 형태다 — REST 관례상 리소스(`answers/:id`)를 갱신하는 `PUT`이 "409 전용 엔드포인트"보다 범용적이고 자연스럽다.

**요청**: `{ "body": string }`

**처리 순서**:
1. `req.user` 없으면 401 `unauthorized`.
2. `body` 검증은 `POST /api/answers`의 3단계와 **완전히 동일한 규칙**을 재사용한다(문자열 아님 → 400 `invalid_body`, NUL 제거 후 trim, 빈 값 → 400 `empty_body`, 5000자 초과 → 400 `body_too_long`). 이 검증 로직은 두 라우트 핸들러가 공유하는 헬퍼 함수(예: `validateAnswerBody(rawBody: unknown): { sanitized: string } | { errorCode: "invalid_body" | "empty_body" | "body_too_long" }`)로 분리해 중복을 피한다.
3. `answers` 테이블에서 `id = req.params.id AND user_id = req.user.id`로 존재 확인. 없으면(다른 사용자 소유 포함) 404 `answer_not_found`, "답변을 찾을 수 없습니다."
4. `update answers set body = sanitizedBody where id = :id` 실행(`.select().single()`으로 갱신된 row 반환받음). **SET 절에는 `body`만 포함한다** — `question_id`/`user_id`/`created_at` 등 다른 컬럼은 손대지 않아 기존 값이 그대로 보존된다.
   - update 자체가 에러면 500 `internal_error`.
5. 갱신된 row를 `Answer`로 매핑해 `200 { answer }` 응답.
6. **스트릭 갱신을 호출하지 않는다.** `fetchStreak`/`computeNextStreak`/`upsertStreak` 중 어느 것도 이 경로에서 실행되지 않는다.

**스트릭을 건드리지 않는 이유(명시적 결정)**: 과거 답변의 문구를 고치는 것은 "그날 답변했다"는 사실 자체를 바꾸지 않는다. `streaks.last_date`는 이미 최초 답변 시점에 오늘 날짜로 기록되어 있고, 문구 교체는 그 사실에 영향을 주지 않는다. 오히려 `computeNextStreak`를 여기서도 호출하면, 오래된 과거 답변을 오늘 고쳤을 때 `todayKst`를 기준으로 잘못 스트릭을 앞당기거나 흐트러뜨릴 위험이 생긴다 — 아예 호출하지 않는 것이 가장 안전하다.

**`created_at`을 보존할지/갱신할지(명시적 결정: 보존, v3 — 근거 재정리)**:
- 결론은 v2와 동일(보존)하지만, `answered_at` → `created_at` rename으로 근거가 더 단순해진다: **"행이 생성된 시각"을 나타내는 컬럼이므로, 그 행을 UPDATE할 때 이 컬럼을 손대지 않는 것은 정의상 당연하다.** `created_at`이라는 이름 자체가 "이 값은 생성 시점에 고정된다"는 계약을 이미 표현하고 있어, 별도의 도메인 논리(예: "회고 타임라인 의미") 없이도 SET 절에서 제외하는 것이 자연스러운 기본 동작이다.
- `streaks`는 날짜를 `last_date`라는 별도 컬럼으로 추적하므로 `created_at`은 스트릭 계산에 전혀 쓰이지 않는다(2·3절에서 이미 확인) — 즉 이 컬럼을 어떻게 두어도 스트릭 정확성과는 무관하며, 위 결정에 스트릭 쪽 제약은 없다.
- 그럼에도 이 값은 여전히 쓸모가 있다: 회고 화면(PRD 4절 6번 "기록 조회")에서 "이 질문에 언제 답했는가"를 보여주는 날짜순 정렬 기준으로 계속 쓰인다. 문구를 다듬을 때마다 이 값이 오늘로 밀리면 그 사실 자체가 왜곡된다.
- "마지막으로 고친 시각"이 필요해지면 별도 컬럼을 추가해서 풀 문제다. 이번 rename으로 이 스키마의 시각 컬럼 명명 규칙이 전부 `created_at`으로 통일됐으므로(개요 절 "v3 변경 사항"), 나중에 이 값을 추가한다면 **그 통일된 규칙과 짝을 이루는 `updated_at`**이 자연스러운 이름이다(예전에 고려됐던 `revised_at`류의 사건-특화 이름은 이번에 정리한 통일 규칙과 어긋나므로 채택하지 않는다).
- 구현상 이 결정은 4단계의 UPDATE 문에 `created_at`을 아예 포함하지 않는 것으로 코드에 못박힌다.

### 5. 백엔드 API — `GET /api/streaks/me`

**신규 파일**: `apps/api/src/routes/streaks.ts` (마운트: `app.use("/api/streaks", streaksRouter);`, 동일한 `requireAuthenticatedUser` 체이닝 패턴)

- `req.user` 없음 → 401 `unauthorized`
- `fetchStreak(userId)` 호출 → 행이 있으면 그대로, 없으면 `{userId, current:0, longest:0, lastDate:null}` 기본값 반환(자동 insert하지 않음 — GET은 부수효과를 갖지 않는다)
- DB 조회 자체가 실패(네트워크 등)하면 500 `internal_error`
- 200 `{ streak }`

### 6. `apps/api/src/lib/streaks.ts` 공개 인터페이스 정리

```ts
export interface StreakRecord { userId: string; current: number; longest: number; lastDate: string | null }

export function toKstDateString(nowMs?: number): string;
export function computeNextStreak(previous: StreakState, todayKst: string): StreakState;
export async function fetchStreak(userId: string): Promise<StreakRecord>;
export async function upsertStreak(userId: string, next: { current: number; longest: number; lastDate: string }): Promise<StreakRecord>;
```

`PUT /api/answers/:id` 라우트는 이 모듈의 어떤 함수도 import/호출하지 않는다(4절 6단계).

### 7. 프론트엔드 — 통신 방식: Server Action (판단 근거)

`클라이언트-데이터-계층-전환_spec.md` 설계 판단 3의 기준(긴 Bedrock 호출만 Route Handler, 그 외 변이는 Server Action)을 그대로 적용한다. 답변 저장/교체 모두:
- Bedrock 같은 장시간 호출이 아님(단순 DB insert/update + upsert, 수백 ms 이내 예상)
- 전역 직렬 처리(같은 탭에서 Server Action이 순차 실행됨)가 문제 되는 시나리오가 없음 — 사용자는 한 번에 하나의 답변만 다룸
- 성공 시 페이지 재렌더링(다음 질문/스트릭 갱신)이 자연스러운 이점으로 작동함

**결정: Server Action.** `apps/web/src/app/today/answerActions.ts`(신규, `"use server"`)에 두 함수를 함께 둔다.

```ts
export type SubmitAnswerResult =
  | { kind: "success"; answer: Answer; streak: Streak; streakUpdateFailed: boolean }
  | { kind: "unauthenticated"; redirectTo: string }
  | { kind: "already_answered"; existingAnswer: Answer }
  | { kind: "failed"; message: string };

export async function submitAnswer(questionId: string, body: string): Promise<SubmitAnswerResult>;

export type ReplaceAnswerResult =
  | { kind: "success"; answer: Answer }
  | { kind: "unauthenticated"; redirectTo: string }
  | { kind: "failed"; message: string };

export async function replaceAnswer(answerId: string, body: string): Promise<ReplaceAnswerResult>;
```

**`submitAnswer` 동작**: `apiPost("/api/answers", { headers: {"content-type":"application/json"}, body: JSON.stringify({ questionId, body }) }, "/today")` 호출(세 번째 인자로 `currentPath="/today"`를 넘겨 401 시 `next=%2Ftoday`로 되돌아오게 함 — `today/page.tsx`의 기존 `apiGet` 호출과 동일 관례).
- `result.kind === "unauthenticated"` → `{ kind:"unauthenticated", redirectTo: result.redirectTo }`
- 응답이 `!ok`이고 body의 `error === "already_answered"` → `{ kind: "already_answered", existingAnswer: body.existingAnswer }`
- 응답이 `!ok`(그 외) → `{ kind: "failed", message: body.message ?? "오류가 발생했습니다." }`
- 응답이 `ok`(201) → **`revalidatePath("/today")` 호출 후** `{ kind: "success", answer, streak, streakUpdateFailed }` 반환
- 전체를 try/catch로 감싸 예외는 `{ kind:"failed", message:"일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요." }`(기존 액션들과 동일한 관례)

**`replaceAnswer` 동작**: `apiPut(\`/api/answers/${answerId}\`, { headers: {"content-type":"application/json"}, body: JSON.stringify({ body }) }, "/today")` 호출.
- `result.kind === "unauthenticated"` → `{ kind:"unauthenticated", redirectTo: result.redirectTo }`
- 응답이 `!ok"` → `{ kind: "failed", message: body.message ?? "오류가 발생했습니다." }`
- 응답이 `ok`(200) → `revalidatePath("/today")` 호출 후 `{ kind: "success", answer }` 반환
- 전체를 try/catch로 감싸 예외 처리는 `submitAnswer`와 동일.

**`revalidatePath("/today")`를 Server Action 안에서 호출하는 이유**: 다음 방문 시 `/today`가 최신 데이터를 다시 fetch하도록 캐시를 무효화한다. 다만 Next 문서(`revalidatePath.md`)는 "Server Functions는 보고 있는 경로의 UI를 즉시 갱신한다"고 명시하지만, 이 보장이 **`<form action>`이 아니라 이벤트 핸들러(`onClick`)로 호출한 Server Action**에서도 동일하게 자동으로 작동하는지는 이 코드베이스에 선례가 없다(`gate/actions.ts`의 쿠키 set 자동 재렌더링도 같은 이유로 "구현 리스크 — developer 단계에서 실측 필요"로 표시된 전례가 있음). **이 스펙은 안전하게 클라이언트에서 `router.refresh()`를 명시적으로 추가 호출하는 것을 결정한다**(8절) — `revalidatePath`(서버 측 캐시 무효화, 다음 방문 대비) + `router.refresh()`(현재 화면 즉시 갱신, 명시적 보장)를 함께 쓰는 이중 안전장치. developer 단계에서 실제로 `router.refresh()` 없이도 자동 갱신되는지 실측하고, 중복이라 판단되면 정리해도 된다(다만 잘못 제거하면 눈으로 확인하기 전까지 회귀를 놓칠 수 있으므로, 제거 전 반드시 브라우저 실측).

### 8. 프론트엔드 — `AnswerForm.tsx` (신규, Client Component)

**파일**: `apps/web/src/app/today/AnswerForm.tsx`

**Props**: `{ questionId: string }`

**상태 기계**: `type SubmitStatus = "idle" | "submitting" | "comparing" | "finalizing" | "error"`

| 상태 | 의미 | 화면 |
|---|---|---|
| `idle` | 대기, 아직 제출 안 함 | textarea + 제출 버튼 |
| `submitting` | `submitAnswer` 호출 중 | textarea + 버튼 비활성 |
| `comparing` | 409(`already_answered`)를 받아 기존 답변과 비교 중 | 8.2절의 비교 화면 |
| `finalizing` | "기존 답변 유지" 또는 "새 답변으로 교체"를 실행 중(교체는 `replaceAnswer` 호출 포함) | 비교 화면, 버튼 비활성 |
| `error` | `submitAnswer`가 일반 실패(`kind:"failed"`)를 반환 | textarea(내용 보존) + 에러 메시지 + 재시도 가능한 제출 버튼 |

`comparing`에서 `replaceAnswer`가 실패(`kind:"failed"`)하면 `error` 상태로 가지 않고 **다시 `comparing`으로 되돌아간다** — 비교 화면 자체는 사라지지 않고, 에러 메시지만 그 위에 표시되어 사용자가 재시도하거나 "기존 답변 유지"로 전환할 수 있게 한다.

#### 8.1 답변 텍스트 보존(핵심 요구사항)

- `body` 텍스트는 `useState`로 로컬 상태 관리. 실패(에러) 시에는 어떤 네비게이션/리렌더도 트리거하지 않으므로 컴포넌트가 그대로 마운트 상태를 유지해 텍스트가 자동으로 보존된다.
- **추가 방어**: 타이핑할 때마다(매 `onChange`) `sessionStorage.setItem("dic_answer_draft:" + questionId, body)`를 시도(try/catch로 감싸 사파리 프라이빗 모드 등 접근 실패를 무시). 컴포넌트 마운트 시 같은 키로 저장된 값이 있으면 `body` 초기값으로 복원.
- **draft는 다음 두 경우에만 삭제한다**: (a) "기존 답변 유지"를 선택했을 때, (b) `replaceAnswer`가 성공했을 때. `comparing` 상태에 진입한 것만으로는(즉 409를 받은 시점만으로는) 삭제하지 않는다 — 사용자가 아직 아무 선택도 하지 않았는데 draft를 지우면, 이 상태에서 브라우저가 크래시하거나 탭이 닫혔을 때 방금 쓴 텍스트를 영구히 잃는다.
- `submitAnswer`가 `kind:"unauthenticated"`를 반환해도 draft는 삭제하지 않는다(재인증 후 돌아왔을 때 복원 가능해야 함).

#### 8.2 비교 화면 — 409 처리 (v2, 신규) — Prep Desk/Boarding Pass 디자인 시스템 안에서 설계

`comparing`(및 `finalizing`) 상태에서는 입력 폼 대신 두 답변을 **세로로** 쌓아 보여준다. 모바일 폭(390px 기준)에서 가로 2단 배치는 글자가 좁게 눌려 읽기 어려워지므로, 데스크톱을 포함해 항상 세로 배치를 쓴다(별도 반응형 분기 없음 — YAGNI):

1. **"기존 답변" 블록** — `existingAnswer.body`를 읽기 전용으로 표시. 기존 `.card`/`.ticket`(`paperCard.module.scss`) 톤을 그대로 쓰고, mute 톤의 작은 라벨("기존 답변")을 위에 붙인다.
2. **구분선** — `styles.perforation`(같은 SCSS 모듈의 절취선 클래스, QuestionCard의 `children` 분리에도 쓰이는 것과 동일 — 새 CSS 불필요, 기존 시각 언어 재사용)로 두 블록을 나눈다.
3. **"새로 쓴 답변" 블록** — 방금 입력한 텍스트를 **여전히 편집 가능한 textarea**로 보여준다. `comparing`에 들어온 시점의 텍스트로 초기화되지만, 교체를 누르기 전에 마지막으로 다듬을 수 있게 잠그지 않는다.
4. **버튼 두 개, 세로로 스택**:
   - **"새 답변으로 교체"** (주 버튼, indigo 배경 — 기존 화면들의 주 액션 버튼과 동일 톤) 위.
   - **"기존 답변 유지"** (보조 버튼, ink/mute 텍스트의 아웃라인 버튼) 아래.
   - 둘 중 하나를 누르면 즉시 두 버튼 모두 비활성화된다(`finalizing`) — 중복 클릭으로 두 액션이 동시에 실행되는 것을 막는다.

**"기존 답변 유지" 클릭 시**: 서버 호출이 필요 없다(DB에 아무 것도 바꾸지 않으므로). `sessionStorage.removeItem("dic_answer_draft:" + questionId)` → `router.refresh()`만 호출한다.

**"새 답변으로 교체" 클릭 시**: 그 시점의 textarea 값으로 `replaceAnswer(existingAnswer.id, currentBody)`를 호출한다.
- 성공: `sessionStorage.removeItem(...)` → `router.refresh()`.
- `kind:"unauthenticated"`: `router.replace(redirectTo)`(draft는 보존 — 교체가 실제로 일어나지 않았으므로).
- `kind:"failed"`: 상태를 `comparing`으로 되돌리고 에러 메시지를 표시(위 표 참고).

#### 8.3 제출 흐름 (최초 제출, `idle` → `submitting`)

1. 제출 버튼 클릭 → `status="submitting"`, `errorMessage=null`
2. `submitAnswer(questionId, body)` 호출
3. `kind === "unauthenticated"` → `router.replace(result.redirectTo)` (draft는 sessionStorage에 남아있으므로, `/gate` 통과 후 `/today`로 돌아오면 같은 `questionId`가 다시 오늘의 질문으로 노출되는 한 복원됨)
4. `kind === "already_answered"` → `status="comparing"`, `existingAnswer=result.existingAnswer` (8.2절로 진입)
5. `kind === "failed"` → `status="error"`, `errorMessage=result.message`, 버튼 재활성화(텍스트 보존된 채 재시도 가능)
6. `kind === "success"` → `sessionStorage.removeItem(...)` 호출 후 `router.refresh()` 호출(상태는 `submitting` 유지 — 화면이 곧 교체됨)

**제출 버튼 활성화 조건(`idle`/`error` 상태)**: `disabled = status === "submitting" || body.trim().length === 0`

**저장 후 화면 전이 — 판단(변경 없음, v1과 동일)**: 정상 성공 경로(위 6번)에는 별도의 "제출 완료" 확인 화면을 넣지 않고, `router.refresh()`로 즉시 다음 질문(또는 `EmptyQuestionState`)으로 전환한다. 헤더의 **상시 스트릭 뱃지**(9절)가 매 제출 후 갱신되어 진행 확인 역할을 한다. 이 판단은 409(비교 화면)로 분기하는 경로와는 독립적이다 — 비교 화면은 "완료 확인"이 아니라 "충돌 해소를 위한 필수 결정"이므로 확인 화면 생략 원칙과 배치되지 않는다.

### 9. 프론트엔드 — `QuestionCard.tsx` / `EmptyQuestionState.tsx` / `today/page.tsx` 변경

**`QuestionCard.tsx` (수정, 하위 호환)**:
- `children?: React.ReactNode` prop 추가.
- `children`이 주어지면 기존 콘텐츠(카테고리/질문 텍스트/origin 안내) 뒤에 `<div aria-hidden className={styles.perforation} />`를 렌더한 다음 `children`을 렌더한다.
- `children`이 없으면 기존 마크업과 완전히 동일(하위 호환 — 기존 `QuestionCard.tsx` 자체의 단위 테스트가 있다면 변경 없이 통과해야 함).

**`EmptyQuestionState.tsx` (수정)**:
- `status === "ready" && question` 분기에서 `<QuestionCard question={question} eyebrow="새로 만든 질문">`의 자식으로 `<AnswerForm questionId={question.id} />`를 추가한다. (재생성된 질문도 바로 답변할 수 있어야 하므로 — 그렇지 않으면 사용자가 답변하려면 페이지를 새로고침해야 하는 불필요한 단계가 생김)

**`today/page.tsx` (수정)**:
- `apiGet("/api/questions/today", ...)`와 `apiGet("/api/streaks/me", ...)`를 `Promise.all`로 병렬 호출.
- 둘 중 하나라도 `kind === "unauthenticated"`면 그 결과로 `redirect()`(먼저 발견된 것 기준 — 실질적으로 항상 둘 다 동시에 unauthenticated이거나 둘 다 아니므로 순서는 무관).
- 질문 조회 실패(`!ok`)는 기존과 동일하게 에러 안내.
- **스트릭 조회 실패(`!ok`)는 전체 페이지를 에러로 만들지 않는다** — 스트릭 표시 영역만 "스트릭 정보를 불러오지 못했습니다"로 대체하고, 질문/답변 흐름은 정상 진행(질문 기록이 더 중요한 핵심 기능이므로 부가 기능 실패가 핵심 기능을 막지 않도록 함).
- `question`이 있으면 `<QuestionCard question={question}>`의 자식으로 `<AnswerForm questionId={question.id} />` 추가.
- `TodayShell` 헤더에 스트릭 배지 추가: 예) `현재 3일째 · 최고 5일` 형태의 텍스트(디자인 톤은 `paperCard.module.scss`/`globals.css`의 기존 토큰 재사용 — 신규 SCSS 불필요, Tailwind 유틸리티로 충분). `current === 0`이면 "아직 시작 전이에요" 같은 중립적 문구(스트릭 0을 부정적으로 보이게 하지 않음).

### 10. 스코프 경계

**포함(v2에서 이번 범위로 들어옴)**:
- 답변 **교체**(`PUT /api/answers/:id`) — 다만 오직 409(이미 답변한 질문에 새로 제출) 흐름에서 `AnswerForm`이 트리거하는 경우만 다룬다. 회고 화면에서 과거 답변을 자유롭게 찾아 "수정" 버튼을 눌러 들어가는 것 같은 별도 진입점은 다루지 않는다 — 기록 조회 페이지(PRD 4절 6번) 자체가 아직 없다.

**포함하지 않음(후속 작업)**:
- AI 답변 피드백 API/UI — `answer_feedback.answer_id`가 이번에 만든 `answers.id`(uuid PK)를 그대로 FK로 받을 수 있음을 확인했을 뿐, 피드백 생성/조회 로직은 다루지 않는다.
- 답변 **삭제**.
- 회고 화면 자체와, 거기서의 답변 수정 진입점(API는 이미 있지만 그 화면으로 가는 UI 경로는 없음), 마크다운 내보내기.
- 스트릭 upsert 실패를 완전히 원자적으로 만드는 RPC 트랜잭션(3절 "감수하는 한계" 참고).
- sessionStorage draft의 만료/정리 로직(브라우저의 세션 종료 시 자동 소멸에 의존).

### 11. 기존 테스트에 미치는 영향 (미리 표시)

- `apps/web/src/app/today/page.test.tsx`: 현재 `GET /api/questions/today` 단일 호출만 mock — 스트릭 병렬 조회(`GET /api/streaks/me`)가 추가되므로 mock 확장 필요. **깨질 것으로 예상**, test-architect 단계에서 갱신.
- `apps/web/src/app/today/EmptyQuestionState.test.tsx`: `status==="ready"` 분기에 `AnswerForm`이 자식으로 추가되어 렌더 결과에 새 폼 요소(textarea, 제출 버튼)가 생김 — 기존 "ready 상태" 관련 단언이 그대로면 통과하겠지만, 스냅샷성 검증이 있다면 갱신 필요. **일부 영향 예상**.
- `apps/web/src/app/today/QuestionCard.tsx`에 대한 별도 단위 테스트가 있다면(현재 없음, glob 결과 기준) `children` 미전달 시 하위호환이므로 영향 없음.
- `apps/api/src/app.test.ts`: 신규 라우터 마운트(`/api/answers` — `POST /`와 `PUT /:id` 둘 다 같은 라우터, `/api/streaks`) 존재 확인 테스트가 필요하면 추가되어야 함 — 기존 테스트는 깨지지 않되 커버리지 공백이 생기므로 test-architect 단계에서 채움. `PUT /:id`가 추가돼도 `POST /`의 기존 라우팅 동작에는 영향이 없다(Express가 메서드+path로 구분).
- api 85 / web 109 중 직접 깨지는 것은 위 2개 파일이 유일할 것으로 예상. 나머지는 무관.

---

## Acceptance Criteria

### A. `POST /api/answers`

#### 정상 시나리오

```
Given req.user = { id:"u1" }이고, 질문 q1(id="q1", user_id="u1")이 아직 답변되지 않았고,
      streaks 테이블에 u1의 행이 { current:2, longest:5, lastDate:"2026-08-12"(어제) }로 있으며
      서버 시각이 KST 2026-08-13 09:00일 때
When POST /api/answers { questionId:"q1", body:"제 강점은..." }를 호출하면
Then 201과 함께
     { answer: { id, questionId:"q1", userId:"u1", body:"제 강점은...", createdAt: "2026-08-13T09:00:xx+09:00" },
       streak: { userId:"u1", current:3, longest:5, lastDate:"2026-08-13" },
       streakUpdateFailed: false }
     를 반환하고, answers 테이블에 새 행이 1개 생기고 streaks.current가 3으로 갱신된다
```

```
Given streaks 행이 아예 없는 사용자(u2)가 q2에 처음 답변할 때
When POST /api/answers { questionId:"q2", body:"..." }를 호출하면
Then streak: { userId:"u2", current:1, longest:1, lastDate: todayKst }로 upsert되고 201이 반환된다
```

#### 엣지 케이스

```
Given u1이 오늘(KST) 이미 q1에 답변해 streaks.lastDate가 오늘 날짜로 되어 있는 상태에서
When 같은 날 다른 질문 q3에 대해 POST /api/answers { questionId:"q3", body:"..." }를 호출하면
Then answers에는 q3에 대한 새 행이 추가되지만, streak.current/longest/lastDate는 전혀 변하지 않는다
     (하루 중복 답변은 스트릭을 두 번 올리지 않는다)
```

```
Given streaks.lastDate가 "2026-08-10"이고 오늘이 KST 2026-08-13(2일 이상 공백)일 때
When POST /api/answers를 호출하면
Then streak.current는 1로 리셋되고(이전 current가 무엇이었든), longest는 max(기존 longest, 1)로 유지되며
     lastDate는 "2026-08-13"으로 갱신된다
```

```
Given streaks.lastDate가 "2026-12-31"이고 오늘이 KST 2027-01-01(연 경계, 어제로 판정)일 때
When POST /api/answers를 호출하면
Then current가 이전값+1로 정상 증가한다(연 경계에서 문자열 비교로 오판하지 않음)
```

```
Given streaks.lastDate가 "2028-02-29"(윤년)이고 오늘이 KST 2028-03-01(어제로 판정)일 때
When POST /api/answers를 호출하면
Then current가 이전값+1로 정상 증가한다
```

```
Given questionId에 대해 이미 answers 행(existingAnswer, body="이전에 쓴 답변")이 존재하는 상태에서
When 같은 questionId로 다시 POST /api/answers { questionId, body:"새로 쓴 답변" }를 호출하면
Then insert가 unique_violation(23505)으로 실패한 뒤 서버가 기존 답변을 다시 조회해
     409 { error:"already_answered", message:"이미 답변한 질문입니다.",
           existingAnswer: { id, questionId, userId, body:"이전에 쓴 답변", createdAt } }를 반환하고,
     answers 테이블에 새 행이 추가되지 않으며 스트릭도 변경되지 않는다
```

```
Given unique_violation이 감지된 뒤 기존 답변을 다시 조회하는 SELECT 자체가 DB 에러로 실패하면
When POST /api/answers를 처리하면
Then 409가 아니라 500 { error:"internal_error", message:"요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요." }를 반환한다
```

```
Given body가 공백만으로 구성된 문자열("   \n  ")이면
When POST /api/answers { questionId:"q1", body:"   \n  " }를 호출하면
Then 400 { error:"empty_body", message:"답변 내용을 입력해주세요." }를 반환하고 아무 것도 저장되지 않는다
```

```
Given body 문자열의 trim 이후 길이가 정확히 5000자면
When POST /api/answers를 호출하면
Then 400으로 거부되지 않고 정상 저장된다(경계값 허용)
```

```
Given body 문자열의 trim 이후 길이가 5001자면
When POST /api/answers를 호출하면
Then 400 { error:"body_too_long", message:"답변은 5,000자를 초과할 수 없습니다." }를 반환한다
```

```
Given 스트릭 upsert 단계(upsertStreak)가 DB 오류로 실패하지만 answers insert는 이미 성공한 상태에서
When POST /api/answers를 처리하면
Then 여전히 201이 반환되고, answer 필드에는 방금 저장된 답변이 포함되며,
     streak 필드에는 갱신 전 값이 그대로 담기고 streakUpdateFailed: true가 함께 반환된다
     (요청이 500으로 실패하지 않는다)
```

#### 에러 케이스

```
Given req.user가 설정되지 않은 요청(인증 미들웨어 통과 실패)이면
When POST /api/answers를 호출하면
Then 401 { error:"unauthorized", message:"인증되지 않은 요청입니다." }를 반환한다
```

```
Given body에 questionId 키가 없거나 빈 문자열이면
When POST /api/answers를 호출하면
Then 400 { error:"invalid_question_id", message:"유효하지 않은 질문 식별자입니다." }를 반환한다
```

```
Given questionId가 존재하지 않는 UUID이거나, 존재하지만 다른 사용자 소유이면
When POST /api/answers를 호출하면
Then 404 { error:"question_not_found", message:"질문을 찾을 수 없습니다." }를 반환한다
```

```
Given answers insert가 unique_violation이 아닌 다른 DB 에러(예: 연결 끊김)로 실패하면
When POST /api/answers를 호출하면
Then 500 { error:"internal_error", message:"요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요." }를 반환하고
     서버 로그에 에러가 기록된다
```

### B. `PUT /api/answers/:id` (신규)

#### 정상 시나리오

```
Given answers 행 a1(id="a1", question_id="q1", user_id="u1", body="이전에 쓴 답변",
      created_at="2026-08-10T09:00:00+09:00")이 존재할 때
When PUT /api/answers/a1 { body:"새로 다듬은 답변" }를 호출하면
Then 200 { answer: { id:"a1", questionId:"q1", userId:"u1", body:"새로 다듬은 답변",
      createdAt:"2026-08-10T09:00:00+09:00" } }를 반환하고, created_at은 원래 값에서 변경되지 않는다
```

#### 엣지 케이스

```
Given body가 정확히 5000자(trim 후)면
When PUT /api/answers/a1를 호출하면
Then 400으로 거부되지 않고 정상 교체된다(경계값 허용, POST와 동일한 상한 적용)
```

```
Given 교체 전 streaks 테이블의 값(current/longest/lastDate)이 무엇이든
When PUT /api/answers/a1가 성공하면
Then streaks 테이블에 어떤 쓰기 쿼리도 발생하지 않고, 교체 전후 값이 완전히 동일하게 유지된다
```

#### 에러 케이스

```
Given req.user가 없으면
When PUT /api/answers/a1를 호출하면
Then 401 { error:"unauthorized", message:"인증되지 않은 요청입니다." }를 반환한다
```

```
Given id="a1"가 존재하지 않거나, 존재하지만 다른 사용자(u2) 소유이면
When PUT /api/answers/a1 { body:"..." }를 호출하면
Then 404 { error:"answer_not_found", message:"답변을 찾을 수 없습니다." }를 반환한다
```

```
Given body가 공백만("   ")이면
When PUT /api/answers/a1 { body:"   " }를 호출하면
Then 400 { error:"empty_body", message:"답변 내용을 입력해주세요." }를 반환한다
```

```
Given body 문자열의 trim 이후 길이가 5001자면
When PUT /api/answers/a1를 호출하면
Then 400 { error:"body_too_long", message:"답변은 5,000자를 초과할 수 없습니다." }를 반환한다
```

```
Given update 쿼리 자체가 DB 에러로 실패하면
When PUT /api/answers/a1를 호출하면
Then 500 { error:"internal_error", message:"요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요." }를 반환한다
```

### C. `computeNextStreak` / `toKstDateString` (단위 테스트 대상, 순수 함수)

```
Given nowMs가 UTC 2026-08-12T14:59:59.000Z(= KST 2026-08-12 23:59:59)를 가리키면
When toKstDateString(nowMs)를 호출하면
Then "2026-08-12"를 반환한다
```

```
Given nowMs가 UTC 2026-08-12T15:00:00.000Z(= KST 2026-08-13 00:00:00, 자정 경계)를 가리키면
When toKstDateString(nowMs)를 호출하면
Then "2026-08-13"을 반환한다
```

```
Given previous = { current:5, longest:10, lastDate:"2026-08-12" }, todayKst="2026-08-13"
When computeNextStreak(previous, todayKst)를 호출하면
Then { current:6, longest:10, lastDate:"2026-08-13" }를 반환한다
```

```
Given previous = { current:6, longest:6, lastDate:"2026-08-13" }, todayKst="2026-08-13"(같은 날)
When computeNextStreak(previous, todayKst)를 호출하면
Then previous와 완전히 동일한 객체 값을 반환한다(변경 없음)
```

```
Given previous = { current:6, longest:6, lastDate:"2026-08-10" }, todayKst="2026-08-13"(3일 공백)
When computeNextStreak(previous, todayKst)를 호출하면
Then { current:1, longest:6, lastDate:"2026-08-13" }를 반환한다
```

```
Given previous = { current:0, longest:0, lastDate:null }, todayKst="2026-08-13"
When computeNextStreak(previous, todayKst)를 호출하면
Then { current:1, longest:1, lastDate:"2026-08-13" }를 반환한다
```

```
Given previous = { current:3, longest:3, lastDate:"2026-08-14" }(오늘보다 미래, 이상 상황), todayKst="2026-08-13"
When computeNextStreak(previous, todayKst)를 호출하면
Then previous와 동일한 값을 그대로 반환한다(방어적 no-op)
```

```
Given previous = { current:2, longest:10, lastDate:"2026-12-31" }, todayKst="2027-01-01"(연 경계)
When computeNextStreak(previous, todayKst)를 호출하면
Then { current:3, longest:10, lastDate:"2027-01-01" }를 반환한다
```

```
Given previous = { current:4, longest:4, lastDate:"2028-02-29" }(윤년), todayKst="2028-03-01"
When computeNextStreak(previous, todayKst)를 호출하면
Then { current:5, longest:5, lastDate:"2028-03-01" }를 반환한다
```

### D. `GET /api/streaks/me`

#### 정상 시나리오

```
Given u1의 streaks 행이 { current:3, longest:5, lastDate:"2026-08-13" }이면
When GET /api/streaks/me를 호출하면
Then 200 { streak: { userId:"u1", current:3, longest:5, lastDate:"2026-08-13" } }를 반환한다
```

#### 엣지 케이스

```
Given u3의 streaks 행이 아예 존재하지 않으면
When GET /api/streaks/me를 호출하면
Then 200 { streak: { userId:"u3", current:0, longest:0, lastDate:null } }를 반환하고
     (자동으로 행을 insert하지 않는다 — 이후 select로 여전히 행이 없음을 확인 가능해야 한다)
```

#### 에러 케이스

```
Given 인증되지 않은 요청이면
When GET /api/streaks/me를 호출하면
Then 401 { error:"unauthorized", message:"인증되지 않은 요청입니다." }를 반환한다
```

```
Given DB 조회 자체가 예외를 던지면
When GET /api/streaks/me를 호출하면
Then 500 { error:"internal_error", message:"요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요." }를 반환한다
```

### E. Server Actions (`answerActions.ts`)

#### `submitAnswer` — 정상 시나리오

```
Given questionId="q1", body="제 강점은 꾸준함입니다"이고 apps/api가 201 { answer, streak, streakUpdateFailed:false }를 반환하면
When submitAnswer("q1", "제 강점은 꾸준함입니다")를 호출하면
Then revalidatePath("/today")가 호출된 뒤 { kind:"success", answer, streak, streakUpdateFailed:false }를 반환한다
```

#### `submitAnswer` — 엣지 케이스

```
Given apps/api가 409 { error:"already_answered", message:"...", existingAnswer:{...} }를 반환하면
When submitAnswer를 호출하면
Then { kind:"already_answered", existingAnswer }(응답의 existingAnswer 그대로)를 반환하고
     revalidatePath는 호출되지 않는다
```

```
Given apps/api가 201이지만 streakUpdateFailed:true를 포함해 반환하면
When submitAnswer를 호출하면
Then { kind:"success", ..., streakUpdateFailed:true }를 그대로 반환한다(호출부가 이 플래그로 표시 방식을 결정)
```

```
Given apiPost 결과가 { kind:"unauthenticated", redirectTo:"/gate?reason=expired&next=%2Ftoday" }이면
When submitAnswer를 호출하면
Then { kind:"unauthenticated", redirectTo:"/gate?reason=expired&next=%2Ftoday" }를 그대로 반환한다
```

#### `submitAnswer` — 에러 케이스

```
Given apps/api가 400 { error:"body_too_long", message:"답변은 5,000자를 초과할 수 없습니다." }를 반환하면
When submitAnswer를 호출하면
Then { kind:"failed", message:"답변은 5,000자를 초과할 수 없습니다." }를 반환한다
```

```
Given apiPost 호출 자체가 예외를 던지면(네트워크 단절)
When submitAnswer를 호출하면
Then { kind:"failed", message:"일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요." }를 반환한다
```

#### `replaceAnswer` (신규) — 정상 시나리오

```
Given answerId="a1", body="새로 다듬은 답변"이고 apps/api가 200 { answer }를 반환하면
When replaceAnswer("a1", "새로 다듬은 답변")를 호출하면
Then revalidatePath("/today")가 호출된 뒤 { kind:"success", answer }를 반환한다
```

#### `replaceAnswer` — 엣지 케이스

```
Given apiPut 결과가 { kind:"unauthenticated", redirectTo:"..." }이면
When replaceAnswer를 호출하면
Then { kind:"unauthenticated", redirectTo }를 그대로 반환하고 revalidatePath는 호출되지 않는다
```

#### `replaceAnswer` — 에러 케이스

```
Given apps/api가 404 { error:"answer_not_found", message:"답변을 찾을 수 없습니다." }를 반환하면
When replaceAnswer를 호출하면
Then { kind:"failed", message:"답변을 찾을 수 없습니다." }를 반환한다
```

```
Given apiPut 호출 자체가 예외를 던지면
When replaceAnswer를 호출하면
Then { kind:"failed", message:"일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요." }를 반환한다
```

### F. `AnswerForm.tsx`

#### 정상 시나리오

```
Given questionId="q1"이고 textarea에 "제 강점은..."을 입력한 뒤
When 제출 버튼을 클릭하면
Then submitAnswer("q1", "제 강점은...")가 호출되고, 성공 응답을 받으면
     sessionStorage.removeItem("dic_answer_draft:q1")과 router.refresh()가 호출된다
```

```
Given textarea가 빈 문자열이면
When 화면을 렌더하면
Then 제출 버튼은 비활성화 상태다
```

#### 엣지 케이스 — 텍스트 보존

```
Given 사용자가 textarea에 "긴 답변 초안..."을 입력하는 중이면
When 각 입력(onChange) 시점마다
Then sessionStorage.setItem("dic_answer_draft:q1", 현재 입력값)이 호출된다
```

```
Given sessionStorage에 "dic_answer_draft:q1" 키로 "이전에 쓰던 답변"이 저장되어 있는 상태에서
When AnswerForm이 questionId="q1"로 마운트되면
Then textarea의 초기값이 "이전에 쓰던 답변"으로 복원된다
```

```
Given 제출이 실패(kind:"failed")해 에러 메시지가 표시된 상태에서
When 화면을 확인하면
Then textarea에 입력했던 텍스트가 그대로 남아있고(초기화되지 않음), 제출 버튼은 다시 활성화되어
     재시도 가능하다
```

```
Given submitAnswer가 { kind:"unauthenticated", redirectTo:"..." }를 반환하면
When AnswerForm이 이를 받으면
Then router.replace(redirectTo)가 호출되고, sessionStorage의 draft는 삭제되지 않은 채 남는다
```

#### 엣지 케이스 — 409 비교 화면 (v2, 신규)

```
Given submitAnswer가 { kind:"already_answered", existingAnswer:{ body:"이전에 쓴 답변", ... } }를 반환하면
When AnswerForm이 이를 받으면
Then status가 "comparing"으로 전환되어 '기존 답변'("이전에 쓴 답변")과 '새로 쓴 답변'(방금 입력한 textarea 값)이
     세로로 나란히 표시되고, sessionStorage의 draft는 삭제되지 않은 채 유지된다
```

```
Given comparing 상태에서 사용자가 '기존 답변 유지'를 클릭하면
When 클릭 핸들러가 실행되면
Then submitAnswer/replaceAnswer 어느 쪽도 호출되지 않고, sessionStorage.removeItem("dic_answer_draft:q1")과
     router.refresh()만 호출된다(DB에 어떤 쓰기도 일어나지 않는다)
```

```
Given comparing 상태에서 사용자가 textarea 내용을 다시 한번 다듬은 뒤 '새 답변으로 교체'를 클릭하면
When 클릭 핸들러가 실행되면
Then replaceAnswer(existingAnswer.id, 현재 textarea 값)가 호출되고, 성공하면
     sessionStorage.removeItem("dic_answer_draft:q1")과 router.refresh()가 호출된다
```

```
Given comparing 상태에서 '새 답변으로 교체'를 클릭해 replaceAnswer가 { kind:"failed", message:"..." }를 반환하면
When 이를 받으면
Then status는 다시 "comparing"으로 유지되고(비교 화면이 사라지지 않음) 에러 메시지가 표시되며,
     draft는 삭제되지 않아 사용자가 재시도하거나 '기존 답변 유지'를 선택할 수 있다
```

```
Given comparing 상태에서 '새 답변으로 교체'를 클릭해 replaceAnswer가 { kind:"unauthenticated", redirectTo:"..." }를 반환하면
When 이를 받으면
Then router.replace(redirectTo)가 호출되고, draft는 삭제되지 않는다(교체가 실제로 일어나지 않았으므로)
```

```
Given comparing 상태에서 '기존 답변 유지' 또는 '새 답변으로 교체' 버튼 중 하나를 클릭한 직후
When 상태가 finalizing으로 전환되면
Then 두 버튼 모두 즉시 비활성화되어 중복 클릭으로 두 액션이 동시에 실행되지 않는다
```

#### 에러 케이스

```
Given 제출 중(submitting) 상태에서
When 제출 버튼을 다시 클릭(더블클릭)해도
Then submitAnswer는 1회만 호출된다(disabled 가드)
```

### G. `today/page.tsx` (스트릭 통합)

#### 정상 시나리오

```
Given GET /api/questions/today가 200 { question: q1 }을, GET /api/streaks/me가
      200 { streak: { current:3, longest:5, lastDate:"2026-08-13" } }를 반환하면
When /today를 렌더하면
Then 헤더에 스트릭 정보(예: "현재 3일째 · 최고 5일")가 표시되고,
     QuestionCard 안에 AnswerForm(questionId="q1")이 자식으로 렌더된다
```

#### 엣지 케이스

```
Given GET /api/questions/today가 200 { question: null }을 반환하면(질문 소진)
When /today를 렌더하면
Then EmptyQuestionState가 렌더되고, 재생성 성공 시 그 질문에도 AnswerForm이 함께 렌더된다
```

```
Given GET /api/streaks/me가 500을 반환하지만 GET /api/questions/today는 정상이면
When /today를 렌더하면
Then 질문/AnswerForm은 정상적으로 렌더되고, 스트릭 영역에만 "스트릭 정보를 불러오지 못했습니다"가 표시된다
     (페이지 전체가 에러로 처리되지 않는다)
```

```
Given streak.current === 0이고 lastDate === null(한 번도 답변 안 함)이면
When /today를 렌더하면
Then 부정적이지 않은 중립적 문구(예: "아직 시작 전이에요")가 표시된다
```

#### 에러 케이스

```
Given GET /api/questions/today와 GET /api/streaks/me 둘 중 하나라도 kind==="unauthenticated"를 반환하면
When /today 서버 컴포넌트가 렌더되면
Then redirect("/gate?reason=expired&next=%2Ftoday")가 호출된다
```

---

**Status**: Specification Complete - Awaiting User Approval
**Next Action**: 명세를 확인하신 후 승인해주시면 @test-architect에게 테스트 작성을 요청하겠습니다.
