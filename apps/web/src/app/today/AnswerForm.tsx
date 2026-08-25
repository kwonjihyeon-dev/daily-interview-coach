"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Answer } from "@daily-interview-coach/shared-types";
import styles from "../paperCard.module.scss";
import { replaceAnswer, submitAnswer } from "./answerActions";
import { FeedbackFlow } from "./FeedbackFlow";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-저장_spec.md (v3) 8절(`AnswerForm.tsx`) +
 * Acceptance Criteria F.
 *
 * 상태 기계: idle → submitting → (success | error | comparing → finalizing).
 * 409(`already_answered`)를 받으면 `comparing`으로 전환해 기존 답변/새 답변을 나란히
 * 보여주고 사용자가 "새 답변으로 교체" 또는 "기존 답변 유지"를 선택하게 한다(8.2절).
 *
 * draft(sessionStorage)는 (a) "기존 답변 유지" 선택 시, (b) `replaceAnswer` 성공 시에만
 * 삭제한다 — `comparing` 진입 자체나 `unauthenticated` 응답만으로는 지우지 않는다(8.1절,
 * 사용자 데이터 손실 방지).
 *
 * 대상 스펙(추가): .claude/artifacts/spec/답변-피드백_spec.md (v2) 6절(`AnswerForm.tsx` 변경) +
 * 6.1절(409 흐름과 피드백 의도 승계) + Acceptance Criteria E.
 *
 * 상태 기계 자체는 늘리지 않는다(명시적 결정) — `pendingAction`(어느 버튼이 클릭됐는지)과
 * `feedbackAnswer`(피드백으로 이어갈 확정 답변)만 추가한다. `today/page.tsx`가
 * `<AnswerForm key={question.id}>`로 질문마다 강제 리마운트하므로 `feedbackAnswer`가 다음
 * 질문으로 새어드는 위험은 이미 차단돼 있다(별도 조치 불필요).
 */

type SubmitStatus = "idle" | "submitting" | "comparing" | "finalizing" | "error";
type PendingAction = "save" | "feedback";

interface AnswerFormProps {
  questionId: string;
}

function draftKey(questionId: string): string {
  return `dic_answer_draft:${questionId}`;
}

function readDraft(questionId: string): string {
  try {
    return window.sessionStorage.getItem(draftKey(questionId)) ?? "";
  } catch {
    return "";
  }
}

function writeDraft(questionId: string, value: string): void {
  try {
    window.sessionStorage.setItem(draftKey(questionId), value);
  } catch {
    // 사파리 프라이빗 모드 등 접근 실패는 무시한다 — draft는 보조 방어선일 뿐이다.
  }
}

function clearDraft(questionId: string): void {
  try {
    window.sessionStorage.removeItem(draftKey(questionId));
  } catch {
    // 삭제 실패도 무시한다.
  }
}

export function AnswerForm({ questionId }: AnswerFormProps) {
  const router = useRouter();
  const [status, setStatus] = useState<SubmitStatus>("idle");
  const [body, setBody] = useState(() => readDraft(questionId));
  const [newBody, setNewBody] = useState("");
  const [existingAnswer, setExistingAnswer] = useState<Answer | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [feedbackAnswer, setFeedbackAnswer] = useState<Answer | null>(null);

  function updateBody(value: string): void {
    setBody(value);
    writeDraft(questionId, value);
  }

  async function submit(action: PendingAction): Promise<void> {
    setPendingAction(action);
    setStatus("submitting");
    setErrorMessage(null);

    const result = await submitAnswer(questionId, body);

    if (result.kind === "unauthenticated") {
      router.replace(result.redirectTo);
      return;
    }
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

    if (result.kind === "unauthenticated") {
      router.replace(result.redirectTo);
      return;
    }
    if (result.kind === "failed") {
      setErrorMessage(result.message);
      setStatus("comparing");
      return;
    }

    clearDraft(questionId);
    if (pendingAction === "feedback") {
      setFeedbackAnswer(result.answer);
      return;
    }
    router.refresh();
  }

  if (feedbackAnswer) {
    return <FeedbackFlow answer={feedbackAnswer} onDone={() => router.refresh()} />;
  }

  if (status === "comparing" || status === "finalizing") {
    const isFinalizing = status === "finalizing";
    return (
      <div className="space-y-6">
        <div className="space-y-2">
          <p className="text-xs font-medium tracking-[0.2em] text-mute">기존 답변</p>
          <p className="rounded-sm bg-stone px-4 py-3 text-sm leading-relaxed text-ink whitespace-pre-wrap">
            {existingAnswer?.body}
          </p>
        </div>

        <div aria-hidden className={styles.perforation} />

        <div className="space-y-2">
          <label htmlFor={`new-answer-${questionId}`} className="text-xs font-medium tracking-[0.2em] text-mute">
            새로 쓴 답변
          </label>
          <textarea
            id={`new-answer-${questionId}`}
            aria-label="새로 쓴 답변"
            value={newBody}
            onChange={(event) => setNewBody(event.target.value)}
            disabled={isFinalizing}
            rows={6}
            className="w-full rounded-sm border border-ink/15 bg-paper px-3 py-2 text-sm leading-relaxed text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:cursor-not-allowed disabled:bg-ink/5"
          />
        </div>

        {errorMessage && (
          <p role="alert" className="rounded-sm bg-clay-dim px-3 py-2 text-sm text-clay">
            {errorMessage}
          </p>
        )}

        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => void replaceWithNewAnswer()}
            disabled={isFinalizing}
            className="w-full rounded-sm bg-indigo px-4 py-2.5 text-sm font-medium text-paper transition-colors hover:enabled:bg-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:cursor-not-allowed disabled:bg-ink/20 disabled:text-mute"
          >
            새 답변으로 교체
          </button>
          <button
            type="button"
            onClick={() => void keepExisting()}
            disabled={isFinalizing}
            className="w-full rounded-sm border border-ink/15 px-4 py-2.5 text-sm font-medium text-mute transition-colors hover:enabled:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:cursor-not-allowed disabled:text-ink/30"
          >
            기존 답변 유지
          </button>
        </div>
      </div>
    );
  }

  const isSubmitting = status === "submitting";
  const isSubmitDisabled = isSubmitting || body.trim().length === 0;

  return (
    <div className="space-y-4">
      <textarea
        aria-label="답변"
        value={body}
        onChange={(event) => updateBody(event.target.value)}
        disabled={isSubmitting}
        rows={6}
        placeholder="소리 내어 답한 뒤, 정리해서 적어보세요."
        className="w-full rounded-sm border border-ink/15 bg-paper px-3 py-2 text-sm leading-relaxed text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:cursor-not-allowed disabled:bg-ink/5"
      />

      {errorMessage && (
        <p role="alert" className="rounded-sm bg-clay-dim px-3 py-2 text-sm text-clay">
          {errorMessage}
        </p>
      )}

      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => void submit("save")}
          disabled={isSubmitDisabled}
          className="w-full rounded-sm bg-indigo px-4 py-2.5 text-sm font-medium text-paper transition-colors hover:enabled:bg-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:cursor-not-allowed disabled:bg-ink/20 disabled:text-mute"
        >
          {isSubmitting && pendingAction === "save" ? "저장 중..." : "답변 저장하기"}
        </button>
        <button
          type="button"
          onClick={() => void submit("feedback")}
          disabled={isSubmitDisabled}
          className="w-full rounded-sm border border-ink/15 px-4 py-2.5 text-sm font-medium text-mute transition-colors hover:enabled:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:cursor-not-allowed disabled:text-ink/30"
        >
          {isSubmitting && pendingAction === "feedback" ? "저장 중..." : "저장하고 피드백 받기"}
        </button>
      </div>
    </div>
  );
}
