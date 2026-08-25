"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Question } from "@daily-interview-coach/shared-types";
import styles from "../paperCard.module.scss";
import { AnswerForm } from "./AnswerForm";
import { QuestionCard } from "./QuestionCard";

/**
 * 대상 스펙: .claude/artifacts/spec/질문-생성_spec.md (v2) "프론트엔드 — 신규 /today 페이지
 * > EmptyQuestionState.tsx (Client Component, v2 신규)" 절,
 * .claude/artifacts/spec/클라이언트-데이터-계층-전환_spec.md "설계 판단 3" 절.
 *
 * `apiClient.ts`는 `import "server-only"`가 붙어 있어 이 컴포넌트에서 쓸 수 없으므로, 질문
 * 생성은 apps/web 자체의 Route Handler(`/api/questions/generate`, 상대경로)를 거친다 —
 * apps/api를 직접 호출하지 않으므로 `NEXT_PUBLIC_API_BASE_URL`도 `credentials:"include"`도
 * 더 이상 필요 없다(동일 출처 요청이라 브라우저가 쿠키를 기본으로 포함한다). "다시 시도"는
 * GET /api/questions/today가 아니라 POST /api/questions/generate를 sourceId 없이({})
 * 직접 호출한다(v2 확정 지침) — 별도의 GET /today 재호출은 하지 않는다.
 */

type RegenerationStatus = "idle" | "generating" | "ready" | "error";

export function EmptyQuestionState() {
  const router = useRouter();
  const [status, setStatus] = useState<RegenerationStatus>("idle");
  const [question, setQuestion] = useState<Question | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function regenerateQuestions(): Promise<void> {
    setStatus("generating");
    setErrorMessage(null);

    try {
      const response = await fetch("/api/questions/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });

      if (response.status === 401) {
        router.replace("/gate?reason=expired&next=%2Ftoday");
        return;
      }

      const body = await response.json();

      if (!response.ok) {
        setStatus("error");
        setErrorMessage(body.message ?? "질문 생성에 실패했습니다. 잠시 후 다시 시도해주세요.");
        return;
      }

      setQuestion(body.question);
      setStatus("ready");
    } catch {
      setStatus("error");
      setErrorMessage("일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요.");
    }
  }

  if (status === "ready" && question) {
    return (
      <QuestionCard question={question} eyebrow="새로 만든 질문">
        <AnswerForm questionId={question.id} />
      </QuestionCard>
    );
  }

  const isGenerating = status === "generating";

  return (
    <div className={`${styles.card} relative w-full max-w-xl p-8 sm:p-10`}>
      <span aria-hidden className={styles.cornerFold} />
      <div className={`${styles.ticket} space-y-6`}>
        <div className="space-y-1.5">
          <p className="flex items-center gap-1.5 text-xs font-medium tracking-[0.2em] text-mute">
            <span aria-hidden className="inline-block h-1.5 w-1.5 rounded-full bg-mute" />
            대기 중
          </p>
          <p className="font-display text-lg font-semibold leading-snug text-ink">
            질문 생성에 문제가 있어요. 한번 더 시도해주세요
          </p>
          <p className="text-sm leading-relaxed text-mute">
            이력서를 다시 읽고 새 질문을 만들어옵니다. 20초쯤 걸릴 수 있어요.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void regenerateQuestions()}
          disabled={isGenerating}
          className="w-full rounded-sm bg-indigo px-4 py-2.5 text-sm font-medium text-paper transition-colors hover:enabled:bg-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:cursor-not-allowed disabled:bg-ink/20 disabled:text-mute"
        >
          {isGenerating ? "생성 중..." : "다시 시도"}
        </button>

        {errorMessage && (
          <p role="alert" className="rounded-sm bg-clay-dim px-3 py-2 text-sm text-clay">
            {errorMessage}
          </p>
        )}
      </div>
    </div>
  );
}
