# 기능 명세: AI 답변 피드백

- **기능명 슬러그**: `answer-feedback`
- **상태**: Specification Complete (v2 — 2026-08-25: `today/page.tsx` key 수정 절 삭제[별도 커밋 `7034480`에서 이미 완료], `bedrockClient` 리네임 영향 파일을 확정 목록으로 교체, 409 흐름에서 피드백 의도를 이어받도록 결정 번복) — Approved
- **근거 문서**: [`prd.md`](../../docs/prd.md) 4절(핵심 플로우 5번), 5절(데이터 모델), 3.1(Bedrock), 2.1(답변 개선 루프, 후속 비차단 확인), [`답변-저장_spec.md`](./답변-저장_spec.md) (v3) 7~9절, [`질문-생성_spec.md`](./질문-생성_spec.md) 프롬프트/파싱 선례, [`클라이언트-데이터-계층-전환_spec.md`](./클라이언트-데이터-계층-전환_spec.md) 설계 판단 3

## 개요

`/today`의 답변 입력 폼에 버튼을 하나 추가해, 저장만 하는 기존 경로와 별개로 "저장 + AI 피드백"을 온디맨드로 받을 수 있게 한다. 피드백은 질문+답변을 Bedrock(Claude, `global.anthropic.claude-sonnet-4-6`)에 보내 강점/개선점/예상 후속 질문 형태로 받아 `answer_feedback`에 저장하고 화면에 보여준다. 피드백을 원하지 않는 사용자(기본 경로)는 이번 변경으로 어떤 추가 클릭·대기도 겪지 않는다.

## 결정 사항 요약

| # | 항목 | 결정 |
| --- | --- | --- |
| 1 | 버튼 문구/위계 | 주 버튼(indigo, 상단, 변경 없음) "답변 저장하기" / 보조 버튼(outline, 하단, 신규) "저장하고 피드백 받기" |
| 2 | 상태 기계 | `AnswerForm`의 기존 5-state 불변. "피드백 성공" 결과만 `feedbackAnswer` 로컬 상태로 분리해 신규 `FeedbackFlow.tsx`(3-state: loading/ready/failed)에 위임 |
| 3 | 비대칭 실패 | 저장은 이미 끝난 뒤 피드백만 실패 → "답변은 저장됐어요" 고정 안내 + 에러 메시지 + "다시 시도"/"다음 질문으로" 2버튼 |
| 4 | 409와의 관계 (v2 — 결정 번복) | **피드백 의도로 409가 나면, 비교 화면에서 사용자가 확정한 답변(교체된 새 답변 또는 유지한 기존 답변)으로 `FeedbackFlow`에 이어진다.** "답변 저장하기"(피드백 의도 없음)로 409가 난 경우는 기존대로 선택 후 `router.refresh()`로 다음 질문 |
| 5 | 백엔드 | `POST /api/answers/:id/feedback` 신규. `answer_feedback.answer_id` UNIQUE 마이그레이션 + 멱등 재사용. `bedrockClient.ts` 함수 `generateInterviewQuestions`→`invokeBedrockModel` 리네임(영향 파일 4개, 확정) |
| 6 | 통신 방식 | Route Handler(`/api/answers/[id]/feedback`), Server Action 아님 |

> **`today/page.tsx`의 `<AnswerForm>` `key` 수정은 이 스펙 스코프가 아니다.** 별도 발견·별도 커밋(`7034480`)으로 이미 완료됐다 — `body`/`status="submitting"`이 다음 질문으로 새어들어가 두 번째 질문에서 폼이 잠기는 회귀를 재현 테스트(`page.remount.test.tsx`)로 확인하고 `key={question.id}`로 고쳤다. 이 스펙에서 새로 추가하는 `feedbackAnswer` 상태도 같은 종류의 위험(질문이 바뀌어도 이전 피드백이 남아있는 것)을 가질 수 있었지만, **리마운트 전제가 이미 보장돼 있어** 별도 조치가 필요 없다(아래 6절에서 한 줄로 재확인).

---

## 상세 명세

### 1. 데이터 모델 변경 — 마이그레이션 (신규)

**파일(신규)**: `supabase/migrations/<타임스탬프>_add_answer_feedback_answer_id_unique.sql`

```sql
alter table answer_feedback add constraint answer_feedback_answer_id_key unique (answer_id);
```

**근거**: `답변-저장_spec.md` 1절이 `answers.question_id`에 건 UNIQUE 제약과 동일한 논리다 — "같은 답변에 두 번 피드백 요청"을 애플리케이션 레벨(사전 조회) 체크만으로 막으면, `FeedbackFlow`의 자동 트리거(마운트 시 1회 호출)가 React StrictMode의 이펙트 이중 실행이나 "다시 시도" 연타 같은 레이스에서 중복 행을 만들 수 있다(이 코드베이스에 StrictMode 이중 실행이 실제로 문제였던 선례: `ResumeUploadForm`의 `generationRequestedSourceIdRef` 가드). DB 제약을 이중 방어로 둔다.

developer 단계에서 이 마이그레이션을 로컬 Supabase DB에 실제로 적용해야 한다(코드 배포와 별개).

**PRD 2.1(답변 개선 루프) 비차단 확인**: 이 제약은 "답변 하나(현재는 곧 하나의 버전)당 피드백 하나"를 강제할 뿐이다. 2.1이 도입될 때 `answers.question_id`의 UNIQUE를 풀어 버전을 여러 개 허용하게 되어도, 각 버전은 여전히 별개의 `answers.id`를 가지므로 `answer_feedback.answer_id` UNIQUE는 "각 버전마다 최대 하나의 피드백"이라는, 2.1이 명시적으로 원하는 의미("피드백이 실제로 평가한 그 버전에 붙는다")를 오히려 강화한다 — 막지 않는다.

### 2. 프롬프트/생성 — `apps/api/src/lib/answerFeedback.ts` (신규)

`questionGeneration.ts`와 동일한 책임 분리 패턴(프롬프트 빌드 + 호출 + 에러 클래스).

```ts
export class FeedbackGenerationFailedError extends Error {}

export function buildAnswerFeedbackPrompt(questionText: string, answerBody: string): string;
export async function generateAnswerFeedback(questionText: string, answerBody: string): Promise<string>;
```

**프롬프트 (developer가 그대로 구현, 핵심 문구는 리터럴로 고정)**:

```
당신은 15년차 이상 소프트웨어 개발자로 일하고 있는 면접관입니다. 아래 면접 질문과 지원자의
답변을 검토하고 피드백을 작성해주세요.

[면접 질문]
{questionText}

[지원자의 답변]
{answerBody}

[작성 규칙]
1. 아래 형식을 정확히 지켜 작성하세요. 다른 설명이나 인사말은 넣지 마세요.
2. "개선점"은 지적을 위한 지적이 아니라, 답변을 더 설득력 있게 만들 수 있는 구체적인
방향을 제시하세요.
3. "예상 후속 질문"은 AI가 즉시 답할 수 있는 단순 개념 설명형 질문(예: "이 개념이
무엇인가요")이 아니라, 이 답변에서 드러난 구체적인 근거나 선택을 더 깊이 파고드는
질문으로 만드세요.
4. 한국어 존댓말로 작성하세요.

[출력 형식]
## 강점
(2~3문장)

## 개선점
(2~3문장)

## 예상 후속 질문
(1~2개, 각 항목을 줄바꿈으로 구분)
```

- 페르소나("15년차 이상")와 규칙 3(즉답형 회피)은 `questionGeneration.ts`의 기존 페르소나·"AI 즉답형 개념 설명 회피" 규칙(2026-08-25 추가분)과 어휘를 통일한 것 — 서로 다른 AI 기능이 다른 목소리를 내지 않게 함.
- **파싱하지 않는다(명시적 결정)**: 질문 생성과 달리 이 출력은 구조화된 배열이 아니라 `feedback_text`(단일 `text` 컬럼)에 그대로 저장할 자유 텍스트다. "강점/개선점/후속질문 3단 구성을 실제로 지켰는지"는 질문-생성 스펙이 이미 정리한 것과 같은 이유(모델의 비결정적 출력, 자동화 테스트로 검증 불가)로 코드 레벨 검증 대상이 아니다 — 프롬프트에 그 지시가 포함되는지(substring)까지만 테스트한다.
- **실패 조건**: (a) `invokeBedrockModel` 호출 자체가 예외를 던짐, (b) 응답을 trim한 결과 길이가 0. 두 경우 모두 `FeedbackGenerationFailedError`를 던진다. 그 외 길이 상한 검증은 두지 않는다(Postgres `text` 컬럼은 실질적 제약이 없고, PRD가 별도 상한을 요구하지 않음 — YAGNI).

### 3. `bedrockClient.ts` 리네임 (`generateInterviewQuestions` → `invokeBedrockModel`)

**결정: 리네임한다.** 이 함수는 원래도 프롬프트 텍스트 하나를 받아 텍스트 하나를 돌려주는 범용 Bedrock 호출 래퍼였고, 질문 생성 전용 이름(`generateInterviewQuestions`)을 단 것은 당시 유일한 호출부가 그것뿐이었기 때문이다. 지금 두 번째 호출부(답변 피드백)가 생기는 시점이 바로 이름을 바로잡을 시점이다 — 이후 AI 기능이 더 늘어날수록 잘못된 이름의 오해 비용이 커진다. 리네임은 순수 이름 변경(동작 변화 없음)이라 위험이 낮다.

```ts
// apps/api/src/lib/bedrockClient.ts
export async function invokeBedrockModel(prompt: string): Promise<string>;
```

**영향 파일(확정, 정확히 4개 — 메인 세션이 저장소 검색으로 확인)**:

| 파일 | 역할 | 필요한 변경 |
| --- | --- | --- |
| `apps/api/src/lib/bedrockClient.ts` | 정의부 | `export function generateInterviewQuestions` → `export function invokeBedrockModel` |
| `apps/api/src/lib/questionGeneration.ts` | 유일한 호출부(`generateAndSaveQuestionBatch` 내부) | import·호출부 이름 갱신 |
| `apps/api/src/routes/questions.test.ts` | 모킹 | `vi.mock`/스파이 대상 이름 갱신 |
| `apps/api/src/app.test.ts` | 모킹 | `vi.mock`/스파이 대상 이름 갱신 |

이 4개 외에는 `generateInterviewQuestions`를 참조하는 곳이 없다. developer 단계에서 이 4개 파일만 갱신하면 되고, 그 이상 찾아 헤맬 필요가 없다.

### 4. 백엔드 API — `POST /api/answers/:id/feedback` (신규)

**같은 파일**: `apps/api/src/routes/answers.ts` (`router.post("/:id/feedback", requireAuthenticatedUser, createAnswerFeedback)`)

**요청**: 바디 없음(피드백은 이미 저장된 답변 텍스트를 대상으로 하므로 클라이언트가 보낼 것이 없다).

**처리 순서**:
1. `req.user` 없으면 401 `unauthorized`.
2. `answers`에서 `id = req.params.id AND user_id = req.user.id`로 `id, question_id, body` 조회. 없으면(다른 사용자 소유 포함) 404 `answer_not_found`, "답변을 찾을 수 없습니다." 조회 자체가 DB 에러면 500 `internal_error`.
3. **멱등성 체크**: `answer_feedback`에서 `answer_id = req.params.id`로 기존 행을 조회한다.
   - 이미 존재하면 Bedrock을 다시 호출하지 않고 **200** `{ feedback: <AnswerFeedback> }`을 즉시 반환한다(생성이 아니라 조회이므로 201이 아니라 200). **근거**: 별도의 "회고/조회" 엔드포인트 없이도 재요청(재시도 버튼, StrictMode 이중 마운트, 새로고침 등)이 자연스럽게 안전해진다 — 비용 낭비(Bedrock 재호출)도 막는다.
   - 조회 자체가 DB 에러면 500 `internal_error`.
4. `questions`에서 `id = answer.question_id`로 `text` 조회(FK로 항상 존재해야 하는 방어적 조회). 실패하거나 없으면 500 `internal_error`(서버 로그에 상세 기록 — 정상 경로에서는 발생하지 않아야 함).
5. `generateAnswerFeedback(question.text, answer.body)` 호출. `FeedbackGenerationFailedError`가 던져지면 500 `feedback_generation_failed`, "피드백 생성에 실패했습니다. 잠시 후 다시 시도해주세요."
6. `answer_feedback`에 `{ id: randomUUID(), answer_id: req.params.id, feedback_text: <생성된 텍스트> }` insert.
   - **`23505`(unique_violation, 3단계 조회 이후 발생한 레이스)**: 다시 `answer_id`로 SELECT해 200으로 반환(3단계와 동일 처리). 그 재조회마저 실패하면 500 `internal_error`.
   - 그 외 insert 에러면 500 `internal_error`.
7. insert된 행을 `AnswerFeedback`으로 매핑(`created_at` → `toKstIso`)해 **201** `{ feedback }` 반환.

**에러 코드 표**:

| error 코드 | 상태코드 | message |
| --- | --- | --- |
| `unauthorized` | 401 | "인증되지 않은 요청입니다." |
| `answer_not_found` | 404 | "답변을 찾을 수 없습니다." |
| `feedback_generation_failed` | 500 | "피드백 생성에 실패했습니다. 잠시 후 다시 시도해주세요." |
| `internal_error` | 500 | "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요." |

**조회 경로(`GET`)를 두지 않는 이유(명시적 스코프 결정)**: 회고 화면 자체가 없어 "받은 직후가 아닌 시점에 다시 보여줄" UI가 없다. 3단계의 "이미 있으면 재사용" 로직이 사실상 get-or-create 역할을 하므로, 지금 별도 `GET`을 추가하는 것은 쓰일 곳 없는 엔드포인트를 만드는 것(YAGNI)이다. 회고 화면이 생기면 그때 `GET /api/answers/:id/feedback`(또는 답변 조회 응답에 피드백을 포함하는 방식)을 추가한다.

### 5. 프론트엔드 — 통신 방식: Route Handler (판단 근거)

`클라이언트-데이터-계층-전환_spec.md` 설계 판단 3과 동일한 근거가 그대로 적용된다: 피드백 생성은 Bedrock 호출로 수 초~수십 초가 걸릴 수 있고, Next는 같은 브라우저 탭의 모든 Server Action을 전역적으로 직렬 처리한다("Next.js dispatches Server Actions one at a time per client"). `FeedbackFlow`는 `useState`로 로컬 상태를 직접 관리하며 `revalidatePath`도 필요 없다(피드백 자체는 RSC가 아니라 클라이언트 상태로 렌더링된다) — Server Action의 이점을 전혀 활용하지 않는 순수 "서버에 물어보고 JSON 받기" 용도라는 점도 동일하다.

**결정: Route Handler.** `apps/web/src/app/api/answers/[id]/feedback/route.ts` (신규)

Next 16.3 공식 문서 확인(`apps/web/node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md:82-91`, 664-668절 "Version History" — "`context.params` is now a promise"): 동적 세그먼트의 `params`는 `Promise<{ id: string }>`이므로 반드시 `await params`로 풀어야 한다.

```ts
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse>
```

동작(`questions/generate/route.ts`와 동일한 패스스루 패턴):
1. `const { id } = await params;`
2. `apiPost(\`/api/answers/${id}/feedback\`)` 호출(바디 없음).
3. `result.kind === "unauthenticated"` → `NextResponse.json({error:"unauthorized", message:"인증되지 않은 요청입니다."}, {status:401})`.
4. `result.kind === "ok"` → `NextResponse.json(await result.response.json(), { status: result.response.status })` — apps/api의 상태코드(200/201/404/500)와 바디를 그대로 통과.
5. 전체 try/catch, 예외는 `NextResponse.json({error:"internal_error", message:"일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요."}, {status:500})`.

클라이언트(`FeedbackFlow.tsx`)는 `apiClient.ts`가 `import "server-only"`라 쓸 수 없으므로(EmptyQuestionState와 동일한 이유) `fetch(\`/api/answers/${answer.id}/feedback\`, { method: "POST" })`를 상대경로로 직접 호출한다.

### 6. 프론트엔드 — `AnswerForm.tsx` 변경

**상태 기계는 늘리지 않는다(명시적 결정)**: 기존 `SubmitStatus`(`idle | submitting | comparing | finalizing | error`)는 그대로 둔다. 대신 신규 로컬 상태 두 개를 추가한다:

```ts
const [pendingAction, setPendingAction] = useState<"save" | "feedback" | null>(null);
const [feedbackAnswer, setFeedbackAnswer] = useState<Answer | null>(null);
```

`feedbackAnswer`가 새로 생기지만, `today/page.tsx`가 이미 `<AnswerForm key={question.id}>`로 질문마다 강제 리마운트하도록 되어 있어(별도 커밋 `7034480`, `page.remount.test.tsx`로 검증됨) 다음 질문으로 넘어갈 때 이 상태가 새어들어갈 위험은 이미 차단돼 있다 — 이 스펙에서 추가 조치가 필요 없다.

`submit`은 어느 버튼이 클릭됐는지 인자로 받는다:

```ts
async function submit(action: "save" | "feedback"): Promise<void> {
  setPendingAction(action);
  setStatus("submitting");
  setErrorMessage(null);

  const result = await submitAnswer(questionId, body);

  if (result.kind === "unauthenticated") { router.replace(result.redirectTo); return; }
  if (result.kind === "already_answered") {
    setExistingAnswer(result.existingAnswer);
    setNewBody(body);
    setStatus("comparing");
    return; // pendingAction은 그대로 유지된다 — 비교 화면 선택 이후 아래 로직이 참조한다.
  }
  if (result.kind === "failed") {
    setErrorMessage(result.message);
    setStatus("error");
    return;
  }

  clearDraft(questionId);
  if (action === "feedback") {
    setFeedbackAnswer(result.answer); // FeedbackFlow가 이어받는다.
    return; // router.refresh()는 아직 호출하지 않는다 — 이것이 이 설계의 핵심.
  }
  router.refresh();
}
```

**입력 폼 — 버튼 두 개**:

```tsx
<div className="flex flex-col gap-2">
  <button
    type="button"
    onClick={() => void submit("save")}
    disabled={isSubmitDisabled}
    className="...기존 indigo 주 버튼 클래스 그대로..."
  >
    {status === "submitting" && pendingAction === "save" ? "저장 중..." : "답변 저장하기"}
  </button>
  <button
    type="button"
    onClick={() => void submit("feedback")}
    disabled={isSubmitDisabled}
    className="...keepButton과 동일한 outline 보조 버튼 클래스..."
  >
    {status === "submitting" && pendingAction === "feedback" ? "저장 중..." : "저장하고 피드백 받기"}
  </button>
</div>
```

`isSubmitDisabled = status === "submitting" || body.trim().length === 0`(변경 없음, 두 버튼에 동일 적용 — 한쪽이 제출 중이면 다른 쪽도 비활성화되어 중복 제출을 막는다).

**버튼 문구/위계 근거(1번 결정 상세)**: "답변 저장하기"를 계속 주 버튼(indigo, 상단)으로 둔 것은 이 경로가 매일 반복되는 기본 동작이기 때문이다 — 새 버튼을 주 버튼 자리에 넣으면 시각적으로 "권장 경로가 바뀌었다"는 잘못된 신호를 준다. "저장하고 피드백 받기"는 "정확하지만 길다"는 우려가 있었지만, **보조(outline) 버튼이라 매일 보는 주 시선 경로에 부담을 주지 않고, 전체 폭 버튼(`w-full`)이라 11자 한글 문구가 390px 화면에서 줄바꿈 없이 들어간다** — 길이보다 "저장도 된다"는 정확성을 우선했다.

#### 6.1 409 흐름과 피드백 의도 (v2 — 결정 번복)

**결정: 피드백 의도로 409가 나면, 비교 화면에서 사용자가 확정한 답변으로 `FeedbackFlow`에 이어진다.** 애초에 폐기했던 근거(복잡도)가 실제로는 크지 않다 — `AnswerForm`은 이미 `pendingAction`으로 어느 버튼이었는지 알고 있고, 비교 화면의 두 함수는 지금도 "확정 답변 객체를 손에 쥔 채" `clearDraft()` + `router.refresh()`로 끝난다. 그 마지막 분기만 `pendingAction`으로 갈라주면 된다.

**두 경로 모두 피드백으로 이어진다 — 피드백 대상은 사용자가 선택한 답변이다**:
- **"새 답변으로 교체"** → `replaceAnswer` 성공 시 반환된 답변(`result.answer`)이 대상.
- **"기존 답변 유지"** → `existingAnswer`가 대상. **서버 호출 없이** 곧바로 `FeedbackFlow`로 진입한다(원래도 이 선택은 DB를 건드리지 않았다 — 그 성질은 그대로 유지된다).

근거: 어느 쪽을 골랐든 그게 지금 그 질문에 대한 **확정 답변**이고, 피드백은 확정본에 붙는 게 일관적이다. 원래 원했던 결과(피드백)가 충돌 해소 과정에서 조용히 사라지면 사용자가 "내가 뭘 잘못 눌렀나" 헷갈리게 된다.

```ts
async function keepExisting(): Promise<void> {
  setStatus("finalizing");
  clearDraft(questionId);
  if (pendingAction === "feedback" && existingAnswer) {
    setFeedbackAnswer(existingAnswer);
    return;
  }
  router.refresh();
}

async function replaceWithNewAnswer(): Promise<void> {
  if (!existingAnswer) return;
  setStatus("finalizing");
  setErrorMessage(null);

  const result = await replaceAnswer(existingAnswer.id, newBody);

  if (result.kind === "unauthenticated") { router.replace(result.redirectTo); return; }
  if (result.kind === "failed") { setErrorMessage(result.message); setStatus("comparing"); return; }

  clearDraft(questionId);
  if (pendingAction === "feedback") {
    setFeedbackAnswer(result.answer);
    return;
  }
  router.refresh();
}
```

**"답변 저장하기"(피드백 의도 없음)로 409가 난 경우는 완전히 기존과 동일하다** — `pendingAction === "save"`이므로 위 두 함수 모두 `router.refresh()` 분기를 그대로 탄다. 이 경로는 이번 기능으로 어떤 동작 변화도 겪지 않는다.

**렌더 우선순위(변경 없음)**:
1. `status === "comparing" || "finalizing"` → 기존 비교 화면.
2. `feedbackAnswer !== null` → `<FeedbackFlow answer={feedbackAnswer} onDone={() => router.refresh()} />`.
3. 그 외 → 입력 폼.

### 7. 프론트엔드 — `FeedbackFlow.tsx` (신규, Client Component)

**파일**: `apps/web/src/app/today/FeedbackFlow.tsx`

```ts
interface FeedbackFlowProps {
  answer: Answer;
  onDone: () => void;
}
type FeedbackStatus = "loading" | "ready" | "failed";
```

**동작**:
- 마운트 시(및 `answer.id`가 바뀔 때) 정확히 1회 `requestFeedback()`을 자동 호출한다. `ResumeUploadForm`/`EmptyQuestionState`와 동일한 이유(React StrictMode 이펙트 이중 실행 방어)로 `requestedAnswerIdRef` 가드를 쓴다.
- `requestFeedback()`: `status="loading"` → `fetch(\`/api/answers/${answer.id}/feedback\`, {method:"POST"})`.
  - `response.status === 401` → `router.replace("/gate?reason=expired&next=%2Ftoday")`.
  - `!response.ok` → `status="failed"`, `errorMessage = body.message ?? "피드백을 가져오지 못했습니다. 잠시 후 다시 시도해주세요."`.
  - `response.ok` → `feedbackText = body.feedback.feedbackText`, `status="ready"`.
  - 네트워크 예외 → `status="failed"`, `errorMessage="일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요."`.

**렌더링**:
- `"loading"`: "AI가 답변을 검토하고 있어요 · 20초쯤 걸릴 수 있어요."(`aria-live="polite"`) — `EmptyQuestionState`의 대기 문구와 어휘 통일.
- `"ready"`: 라벨 "AI 피드백" + `feedbackText`를 `whitespace-pre-wrap`으로 표시 + 버튼 "다음 질문으로"(주 버튼, indigo) → `onDone()`.
- `"failed"`: 고정 안내 "답변은 저장됐어요."(`text-mute`, 일반 문구) + `errorMessage`(`role="alert"`) + 버튼 두 개(세로 스택): **"다시 시도"**(주 버튼, indigo, 상단) → `requestFeedback()` 재호출, **"다음 질문으로"**(보조 버튼, outline, 하단) → `onDone()`(피드백 없이 건너뜀).

**"다시 시도"를 주 버튼으로 둔 이유**: 이 화면에 진입한 사용자는 이미 피드백을 원한다고 명시적으로 선택한 사람이다("저장하고 피드백 받기" 클릭, 또는 409 이후에도 그 의도를 유지). 실패는 대부분 일시적(네트워크, Bedrock 일시 오류)이므로 사용자가 원래 원했던 결과로 되돌아가는 경로를 기본값으로 두되, 건너뛰는 탈출구는 항상 보조 버튼으로 남긴다(3절 비대칭 실패 처리 원칙과 일치).

---

## 스코프 경계

**포함**:
- `POST /api/answers/:id/feedback`(생성 + 멱등 재사용), `answer_feedback.answer_id` UNIQUE 마이그레이션.
- `AnswerForm`의 버튼 추가 및 의도 분기(409 비교 화면에서의 피드백 의도 승계 포함), `FeedbackFlow` 신규 컴포넌트.
- `bedrockClient.ts` 리네임(`invokeBedrockModel`) 및 4개 파일 갱신(3절 표 참고).

**포함하지 않음(후속)**:
- 회고/기록 조회 화면과 거기서의 피드백 열람 — 화면 자체가 없음. `GET /api/answers/:id/feedback`도 함께 후속으로 미룸.
- PRD 2.1 "답변 개선 루프" — 이번 구조가 막지 않음을 1절에서 확인함.
- 마크다운 내보내기.

---

## 기존 테스트에 미치는 영향 (미리 표시)

- `apps/web/src/app/today/AnswerForm.test.tsx`: **확장 필요.** 기존 케이스(단일 버튼 기준 이름 조회: `"답변 저장하기"`, `"저장 중..."`, 비교 화면의 `"새 답변으로 교체"`/`"기존 답변 유지"`)는 대부분 그대로 통과할 것으로 예상되나(테스트가 전부 이름 지정 쿼리를 쓰고 있어 새 버튼 추가 자체로 깨질 요소는 적음), 새 버튼("저장하고 피드백 받기"), `feedbackAnswer`/`FeedbackFlow` 전환 경로, **409 + 피드백 의도 승계 경로**(6.1절)에 대한 신규 테스트가 다수 추가돼야 한다.
- `apps/api/src/lib/bedrockClient.ts`, `apps/api/src/lib/questionGeneration.ts`, `apps/api/src/routes/questions.test.ts`, `apps/api/src/app.test.ts`: `generateInterviewQuestions` → `invokeBedrockModel` 이름 갱신이 **확실히 필요**(3절 표, 정확히 이 4개 파일).
- `apps/api/src/routes/answers.ts`의 기존 `POST /`/`PUT /:id` 테스트는 새 라우트 추가로 영향받지 않음(Express가 메서드+path로 구분). `POST /:id/feedback`에 대한 신규 describe 블록 추가 필요.
- 현재 web 137 / api 125 Green 기준, 이번 변경으로 **직접 깨지는 것은 bedrockClient 모킹 관련 2개 테스트 파일**이고, `AnswerForm.test.tsx`는 깨지기보다 **확장**이 필요한 쪽에 가깝다.

---

## Acceptance Criteria

### A. `POST /api/answers/:id/feedback` — 정상 시나리오

```
Given answers 행 a1(id="a1", question_id="q1", user_id="u1", body="제 강점은 꾸준함입니다")가 있고
      q1.text="본인의 강점은 무엇인가요?"이며, a1에 대한 기존 피드백이 없다
When POST /api/answers/a1/feedback을 호출하면
Then Bedrock 호출 prompt에 "15년차 이상", "## 강점", "## 개선점", "## 예상 후속 질문",
     "제 강점은 꾸준함입니다", "본인의 강점은 무엇인가요?"가 모두 포함되고,
     201과 함께 { feedback: { id, answerId:"a1", feedbackText:<Bedrock 응답 trim>, createdAt } }를
     반환하며 answer_feedback에 새 행 1개가 생긴다
```

### A. — 엣지 케이스

```
Given a1에 대한 피드백이 이미 존재한다(기존 feedbackText="이전 피드백")
When POST /api/answers/a1/feedback을 다시 호출하면
Then Bedrock이 호출되지 않고, 200과 함께 기존 피드백 { feedback: {..., feedbackText:"이전 피드백"} }를
     그대로 반환하며 answer_feedback에 새 행이 추가되지 않는다
```

```
Given a1에 대한 피드백이 존재하지 않다가, insert 시도 시점에 다른 요청이 먼저 성공해
      unique_violation(23505)이 발생한다
When POST /api/answers/a1/feedback을 처리하면
Then 재조회한 기존 행을 200 { feedback }으로 반환하고, 서버 로그 외에는 에러가 노출되지 않는다
```

### A. — 에러 케이스

```
Given req.user가 없으면
When POST /api/answers/a1/feedback을 호출하면
Then 401 { error:"unauthorized", message:"인증되지 않은 요청입니다." }를 반환한다
```

```
Given id="a1"이 존재하지 않거나 다른 사용자(u2) 소유이면
When POST /api/answers/a1/feedback을 호출하면
Then 404 { error:"answer_not_found", message:"답변을 찾을 수 없습니다." }를 반환한다
```

```
Given 사전 검증을 통과했지만 Bedrock 호출(invokeBedrockModel)이 예외를 던진다
When POST /api/answers/a1/feedback을 호출하면
Then 500 { error:"feedback_generation_failed", message:"피드백 생성에 실패했습니다. 잠시 후 다시 시도해주세요." }를
     반환하고 answer_feedback에 어떤 행도 추가되지 않는다
```

```
Given Bedrock 응답 텍스트가 공백뿐이다(trim 결과 빈 문자열)
When POST /api/answers/a1/feedback을 호출하면
Then 500 { error:"feedback_generation_failed", ... }를 반환한다
```

```
Given answer_feedback insert가 unique_violation이 아닌 다른 DB 에러로 실패한다
When POST /api/answers/a1/feedback을 호출하면
Then 500 { error:"internal_error", message:"요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요." }를 반환한다
```

### B. `answerFeedback.ts` (단위 테스트 대상)

```
Given questionText="본인의 강점은?", answerBody="꾸준함입니다"
When buildAnswerFeedbackPrompt(questionText, answerBody)를 호출하면
Then 반환된 문자열에 "15년차 이상", "## 강점", "## 개선점", "## 예상 후속 질문",
     "본인의 강점은?", "꾸준함입니다", "즉시 답할 수 있는"이 모두 포함된다
```

```
Given invokeBedrockModel이 "  ## 강점\n...  "(앞뒤 공백 포함)를 반환한다
When generateAnswerFeedback(questionText, answerBody)를 호출하면
Then 앞뒤 공백이 제거된 문자열을 반환한다
```

```
Given invokeBedrockModel이 예외를 던진다
When generateAnswerFeedback(...)를 호출하면
Then FeedbackGenerationFailedError를 던진다
```

```
Given invokeBedrockModel이 "   "(공백만)을 반환한다
When generateAnswerFeedback(...)를 호출하면
Then FeedbackGenerationFailedError를 던진다
```

### C. `bedrockClient.ts` 리네임 회귀 방지

```
Given apps/api/src/lib/bedrockClient.ts가 invokeBedrockModel을 export한다
When questionGeneration.ts가 이를 import해 generateAndSaveQuestionBatch를 호출하면
Then 기존과 동일하게 동작한다(질문 생성 기존 Acceptance Criteria 전부 재통과 — 동작 변경 없음, 이름만 변경)
```

### D. Web Route Handler `/api/answers/[id]/feedback`

```
Given apps/api가 201 { feedback:{...} }를 반환하면
When POST /api/answers/a1/feedback(Route Handler)을 호출하면
Then 상태코드 201과 동일한 바디를 그대로 통과시켜 반환한다
```

```
Given apiPost 결과가 { kind:"unauthenticated" }이면
When Route Handler가 이를 받으면
Then 401 { error:"unauthorized", message:"인증되지 않은 요청입니다." }를 반환한다
```

```
Given apps/api 호출 자체가 예외를 던진다(프로세스 다운)
When Route Handler의 try/catch가 이를 잡으면
Then 500 { error:"internal_error", message:"일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요." }를 반환한다
```

### E. `AnswerForm.tsx` — 정상 시나리오

```
Given questionId="q1"이고 textarea에 "제 강점은..."을 입력한 뒤
When "저장하고 피드백 받기" 버튼을 클릭하면
Then submitAnswer("q1", "제 강점은...")가 호출되고, 그동안 "답변 저장하기" 버튼도 함께 비활성화되며
     클릭한 버튼의 이름만 "저장 중..."으로 바뀐다
```

```
Given "저장하고 피드백 받기" 클릭 후 submitAnswer가 { kind:"success", answer } 를 반환하면(409 없이 바로 성공)
When AnswerForm이 이를 받으면
Then router.refresh()는 아직 호출되지 않고, FeedbackFlow(answer=result.answer)가 렌더링된다
And sessionStorage의 draft는 삭제된다
```

```
Given "답변 저장하기"(기존 주 버튼)를 클릭해 성공하면
When 결과를 받으면
Then 기존과 동일하게 즉시 router.refresh()가 호출되고 FeedbackFlow는 렌더되지 않는다
     (피드백 의도가 없는 경로는 어떤 추가 단계도 겪지 않는다)
```

### E. — 엣지 케이스 (409 + 피드백 의도 승계, v2)

```
Given "저장하고 피드백 받기"를 클릭했고 submitAnswer가 { kind:"already_answered", existingAnswer }를 반환한다
When 결과를 받으면
Then comparing 화면으로 전환되고(기존과 동일), pendingAction은 "feedback"으로 유지된다
     (FeedbackFlow는 아직 렌더되지 않는다 — 사용자가 아직 선택하지 않았다)
```

```
Given 위 상태(pendingAction="feedback", comparing)에서 사용자가 새로 쓴 답변을 다듬은 뒤
      "새 답변으로 교체"를 클릭해 replaceAnswer가 { kind:"success", answer:교체된답변 }를 반환하면
When 결과를 받으면
Then router.refresh()는 호출되지 않고, FeedbackFlow(answer=교체된답변)가 렌더링된다
     (피드백 대상은 방금 교체에 성공한 새 답변이다)
```

```
Given 위 상태(pendingAction="feedback", comparing)에서 사용자가 "기존 답변 유지"를 클릭하면
When 클릭 핸들러가 실행되면
Then submitAnswer/replaceAnswer 어느 쪽도 추가로 호출되지 않고(서버 쓰기 없음),
     draft가 삭제된 뒤 곧바로 FeedbackFlow(answer=existingAnswer)가 렌더링된다
     (피드백 대상은 유지하기로 한 기존 답변이다)
```

```
Given "답변 저장하기"(pendingAction="save")를 클릭했다가 already_answered를 받아 comparing에 진입한 뒤
      "새 답변으로 교체" 또는 "기존 답변 유지" 중 무엇을 선택하든
When 그 선택이 처리되면
Then 기존과 완전히 동일하게 router.refresh()만 호출되고 FeedbackFlow는 전혀 렌더되지 않는다
     (피드백 의도가 없던 경로는 이번 기능으로 어떤 동작도 바뀌지 않는다)
```

```
Given pendingAction="feedback"인 comparing 상태에서 "새 답변으로 교체"를 클릭했으나
      replaceAnswer가 { kind:"failed", message }를 반환하면
When 결과를 받으면
Then (기존과 동일하게) status가 다시 "comparing"으로 돌아가 에러 메시지가 표시되고,
     FeedbackFlow는 렌더되지 않는다(아직 확정된 답변이 없으므로 피드백으로 넘어가지 않는다)
```

### E. — 에러 케이스

```
Given "저장하고 피드백 받기"를 클릭했으나 submitAnswer가 { kind:"failed", message }를 반환하면
When 결과를 받으면
Then status가 "error"로 전환되고 textarea 내용이 보존되며, 두 버튼 모두 재활성화된다
```

### F. `FeedbackFlow.tsx` — 정상 시나리오

```
Given answer={id:"a1", body:"...", ...}로 마운트된다
When 컴포넌트가 렌더되면
Then fetch("/api/answers/a1/feedback", {method:"POST"})가 정확히 1회 호출되고
     "AI가 답변을 검토하고 있어요"가 표시된다
```

```
Given 서버가 200 { feedback:{ feedbackText:"## 강점\n..." } }를 반환하면
When 응답을 받으면
Then feedbackText가 화면에 표시되고 "다음 질문으로" 버튼이 나타난다
```

```
Given "다음 질문으로" 버튼이 보이는 상태에서
When 버튼을 클릭하면
Then onDone()이 호출된다(AnswerForm이 이를 router.refresh()로 연결)
```

### F. — 엣지 케이스

```
Given React StrictMode 등으로 동일 answer.id에 대해 effect가 2회 실행된다
When 컴포넌트가 마운트/업데이트되면
Then fetch 호출은 정확히 1회만 발생한다
```

```
Given 서버가 500 { error:"feedback_generation_failed", message:"피드백 생성에 실패했습니다..." }를 반환하면
When 응답을 받으면
Then "답변은 저장됐어요."와 해당 message(role="alert"), "다시 시도"(주 버튼)/"다음 질문으로"(보조 버튼)가 표시된다
```

```
Given 실패 화면에서 "다시 시도"를 클릭하면
When 클릭 핸들러가 실행되면
Then fetch("/api/answers/a1/feedback", ...)가 다시 호출되고 화면은 로딩 상태로 돌아간다
```

```
Given 실패 화면에서 "다음 질문으로"를 클릭하면
When 클릭 핸들러가 실행되면
Then 추가 fetch 없이 onDone()이 즉시 호출된다(피드백 없이 다음으로 진행)
```

### F. — 에러 케이스

```
Given fetch 응답 status가 401이면
When 응답을 받으면
Then router.replace("/gate?reason=expired&next=%2Ftoday")가 호출된다
```

```
Given fetch 자체가 네트워크 예외를 던진다
When catch 블록이 이를 잡으면
Then "답변은 저장됐어요."와 "일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요."가 표시된다
```

---

**Status**: Specification Complete (v2 — 2026-08-25) — Approved
**Next Action**: 메인 세션이 승인을 확인했으므로 이어서 @test-architect에게 테스트 작성을 요청합니다.
