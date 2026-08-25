import { redirect } from "next/navigation";
import type { Question, Streak } from "@daily-interview-coach/shared-types";
import { apiGet, type ApiResult } from "../../lib/apiClient";
import { AnswerForm } from "./AnswerForm";
import { EmptyQuestionState } from "./EmptyQuestionState";
import { QuestionCard } from "./QuestionCard";

/**
 * 대상 스펙: .claude/artifacts/spec/질문-생성_spec.md (v2) "프론트엔드 — 신규 /today 페이지"
 * 절 + .claude/artifacts/spec/답변-저장_spec.md (v3) 9절("today/page.tsx 변경").
 *
 * Server Component — GET /api/questions/today와 GET /api/streaks/me를 `Promise.all`로
 * 병렬 호출한다. `question`이 null이면(v2 — "질문 소진"으로 간주) `EmptyQuestionState`
 * (Client Component)를 렌더링해 재생성 흐름을 맡긴다.
 *
 * 스트릭 조회 실패는 질문/답변 핵심 흐름을 막지 않는다 — 스트릭 표시 영역만 실패 안내로
 * 대체하고 나머지는 정상 진행한다(9절, "부가 기능 실패가 핵심 기능을 막지 않도록").
 */
export default async function TodayPage() {
  const [questionResult, streakResult] = await Promise.all([
    apiGet("/api/questions/today", undefined, "/today"),
    apiGet("/api/streaks/me", undefined, "/today"),
  ]);

  // 실질적으로 둘 다 동시에 unauthenticated이거나 둘 다 아니므로, 먼저 발견된 것 기준으로
  // 리다이렉트한다(순서는 무관).
  if (questionResult.kind === "unauthenticated") {
    redirect(questionResult.redirectTo);
    return null;
  }
  if (streakResult.kind === "unauthenticated") {
    redirect(streakResult.redirectTo);
    return null;
  }

  const streakBadge = await resolveStreakBadge(streakResult);

  if (!questionResult.response.ok) {
    return (
      <TodayShell streakBadge={streakBadge}>
        <div className="w-full max-w-xl rounded-sm bg-clay-dim px-5 py-4">
          <p role="alert" className="text-sm leading-relaxed text-clay">
            질문을 불러오지 못했습니다. 잠시 후 다시 시도해주세요.
          </p>
        </div>
      </TodayShell>
    );
  }

  const body = (await questionResult.response.json()) as { question: Question | null };

  if (!body.question) {
    return (
      <TodayShell streakBadge={streakBadge}>
        <EmptyQuestionState />
      </TodayShell>
    );
  }

  return (
    <TodayShell streakBadge={streakBadge}>
      <QuestionCard question={body.question}>
        {/*
          key는 장식이 아니다. router.refresh()는 클라이언트 상태를 의도적으로 보존하므로,
          key 없이 두면 질문이 바뀌어도 같은 위치·같은 타입의 AnswerForm 인스턴스가 재사용되어
          이전 질문의 답변 텍스트와 status("submitting")가 그대로 남는다 — 다음 질문 화면에서
          폼이 잠긴 채로 열린다. questionId를 key로 주어 질문마다 강제로 리마운트한다.
        */}
        <AnswerForm key={body.question.id} questionId={body.question.id} />
      </QuestionCard>
    </TodayShell>
  );
}

const STREAK_FETCH_FAILED_MESSAGE = "스트릭 정보를 불러오지 못했습니다";

/** 스트릭 조회 응답을 헤더에 표시할 배지 문구로 변환한다. 조회 실패는 실패 안내 문구로 대체한다. */
async function resolveStreakBadge(streakResult: Extract<ApiResult, { kind: "ok" }>): Promise<string> {
  if (!streakResult.response.ok) {
    return STREAK_FETCH_FAILED_MESSAGE;
  }

  const body = (await streakResult.response.json()) as { streak: Streak };
  const { current, longest } = body.streak;

  if (current === 0) {
    return "아직 시작 전이에요";
  }

  return `현재 ${current}일째 · 최고 ${longest}일`;
}

function TodayShell({
  children,
  streakBadge,
}: {
  children: React.ReactNode;
  streakBadge: string;
}) {
  return (
    <main className="screen-shell">
      <header className="w-full max-w-xl space-y-1">
        <div className="flex items-center justify-between gap-3">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">
            매일 면접 코치
          </h1>
          <p className="whitespace-nowrap text-xs font-medium text-mute">{streakBadge}</p>
        </div>
        <p className="text-sm text-mute">하루 한 문제, 소리 내어 답해보세요.</p>
      </header>
      {children}
    </main>
  );
}
