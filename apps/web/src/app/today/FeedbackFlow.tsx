"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Answer } from "@daily-interview-coach/shared-types";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-피드백_spec.md (v2) 7절(`FeedbackFlow.tsx`) +
 * Acceptance Criteria F.
 *
 * `apiClient.ts`는 `import "server-only"`가 붙어 있어 Client Component에서 쓸 수 없으므로
 * (`EmptyQuestionState`/`ResumeUploadForm`과 동일한 이유), 상대경로 `fetch`로 apps/web의
 * Route Handler(`/api/answers/[id]/feedback`)를 직접 호출한다.
 *
 * 마운트 시(및 `answer.id`가 바뀔 때) 정확히 1회 자동 호출한다 — `ResumeUploadForm`의
 * `generationRequestedSourceIdRef`와 동일한 패턴(React StrictMode 이펙트 이중 실행 방어)으로
 * `requestedAnswerIdRef` 가드를 쓴다.
 */

type FeedbackStatus = "loading" | "ready" | "failed";

interface FeedbackFlowProps {
  answer: Answer;
  onDone: () => void;
}

export function FeedbackFlow({ answer, onDone }: FeedbackFlowProps) {
  const router = useRouter();
  const [status, setStatus] = useState<FeedbackStatus>("loading");
  const [feedbackText, setFeedbackText] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const requestedAnswerIdRef = useRef<string | null>(null);

  async function requestFeedback(): Promise<void> {
    setStatus("loading");
    setErrorMessage(null);

    try {
      const response = await fetch(`/api/answers/${answer.id}/feedback`, { method: "POST" });

      if (response.status === 401) {
        router.replace("/gate?reason=expired&next=%2Ftoday");
        return;
      }

      const body = await response.json();

      if (!response.ok) {
        setStatus("failed");
        setErrorMessage(body.message ?? "피드백을 가져오지 못했습니다. 잠시 후 다시 시도해주세요.");
        return;
      }

      setFeedbackText(body.feedback.feedbackText);
      setStatus("ready");
    } catch {
      setStatus("failed");
      setErrorMessage("일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요.");
    }
  }

  useEffect(() => {
    if (requestedAnswerIdRef.current === answer.id) return;
    requestedAnswerIdRef.current = answer.id;
    void requestFeedback();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer.id]);

  if (status === "loading") {
    return (
      <p aria-live="polite" className="text-sm leading-relaxed text-mute">
        AI가 답변을 검토하고 있어요 · 20초쯤 걸릴 수 있어요.
      </p>
    );
  }

  if (status === "ready") {
    return (
      <div className="space-y-4">
        <p className="text-xs font-medium tracking-[0.2em] text-mute">AI 피드백</p>
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{feedbackText}</p>
        <button
          type="button"
          onClick={onDone}
          className="w-full rounded-sm bg-indigo px-4 py-2.5 text-sm font-medium text-paper transition-colors hover:enabled:bg-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo"
        >
          다음 질문으로
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-mute">답변은 저장됐어요.</p>
      {errorMessage && (
        <p role="alert" className="rounded-sm bg-clay-dim px-3 py-2 text-sm text-clay">
          {errorMessage}
        </p>
      )}
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => void requestFeedback()}
          className="w-full rounded-sm bg-indigo px-4 py-2.5 text-sm font-medium text-paper transition-colors hover:enabled:bg-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo"
        >
          다시 시도
        </button>
        <button
          type="button"
          onClick={onDone}
          className="w-full rounded-sm border border-ink/15 px-4 py-2.5 text-sm font-medium text-mute transition-colors hover:enabled:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo"
        >
          다음 질문으로
        </button>
      </div>
    </div>
  );
}
