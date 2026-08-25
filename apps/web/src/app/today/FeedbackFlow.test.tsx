import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import type { Answer } from "@daily-interview-coach/shared-types";
import { FeedbackFlow } from "./FeedbackFlow";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-피드백_spec.md (v2) 7절(`FeedbackFlow.tsx`) +
 * Acceptance Criteria F.
 *
 * 신규 컴포넌트이고 사용자 신뢰(피드백 실패 시 "답변은 저장됐어요" 고지)와 직결되므로
 * 촘촘하게 검증한다. `EmptyQuestionState.test.tsx`/`ResumeUploadForm.test.tsx`와 동일하게
 * `global.fetch`를 `vi.stubGlobal`로 모킹하고, `next/navigation`의 `useRouter`를 모킹한다.
 *
 * StrictMode 이중 실행 방어(`requestedAnswerIdRef` 가드)는 `ResumeUploadForm`의
 * `generationRequestedSourceIdRef` 선례와 동일한 패턴으로 검증한다.
 */

const routerReplaceMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplaceMock }),
}));

const fetchMock = vi.hoisted(() => vi.fn());

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function pendingForever(): Promise<never> {
  return new Promise(() => undefined);
}

function buildAnswer(overrides: Partial<Answer> = {}): Answer {
  return {
    id: "a1",
    questionId: "q1",
    userId: "user-1",
    body: "제 강점은 꾸준함입니다",
    createdAt: "2026-08-25T09:00:00+09:00",
    ...overrides,
  };
}

function nextQuestionButton() {
  return screen.getByRole("button", { name: "다음 질문으로" });
}

function retryButton() {
  return screen.getByRole("button", { name: "다시 시도" });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("FeedbackFlow", () => {
  describe("정상 시나리오", () => {
    it("마운트 시 POST /api/answers/:id/feedback이 정확히 1회 호출되고 로딩 문구가 표시된다", () => {
      // Given
      fetchMock.mockReturnValue(pendingForever());
      const onDone = vi.fn();

      // When
      render(<FeedbackFlow answer={buildAnswer()} onDone={onDone} />);

      // Then
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/answers/a1/feedback");
      expect(options).toMatchObject({ method: "POST" });
      expect(screen.getByText(/AI가 답변을 검토하고 있어요/)).toBeInTheDocument();
    });

    it("200 응답을 받으면 feedbackText가 표시되고 '다음 질문으로' 버튼이 나타난다", async () => {
      // Given
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          feedback: {
            id: "f1",
            answerId: "a1",
            feedbackText: "## 강점\n꾸준함이 잘 드러납니다.",
            createdAt: "2026-08-25T09:00:00+09:00",
          },
        }),
      );

      // When
      render(<FeedbackFlow answer={buildAnswer()} onDone={vi.fn()} />);

      // Then
      // normalizer를 항등 함수로 넘겨 공백 정규화를 끈다. 기본 동작은 DOM 텍스트만
      // 정규화하고(개행 → 공백) 문자열 매처는 그대로 비교하므로, 개행이 든 매처는
      // 정규화된 DOM 텍스트와 절대 일치할 수 없다. 여기서는 피드백 원문이 개행까지
      // 그대로 렌더되는지(whitespace-pre-wrap)를 확인하는 게 목적이라 정규화를 끈다.
      expect(
        await screen.findByText("## 강점\n꾸준함이 잘 드러납니다.", {
          normalizer: (text) => text,
        }),
      ).toBeInTheDocument();
      expect(nextQuestionButton()).toBeInTheDocument();
    });

    it("'다음 질문으로' 버튼을 클릭하면 onDone()이 호출된다", async () => {
      // Given
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          feedback: { id: "f1", answerId: "a1", feedbackText: "피드백 본문", createdAt: "x" },
        }),
      );
      const onDone = vi.fn();
      const user = userEvent.setup();
      render(<FeedbackFlow answer={buildAnswer()} onDone={onDone} />);
      await screen.findByText("피드백 본문");

      // When
      await user.click(nextQuestionButton());

      // Then
      expect(onDone).toHaveBeenCalledTimes(1);
    });
  });

  describe("엣지 케이스", () => {
    it("React StrictMode로 effect가 2회 실행되어도 동일 answer.id에 대한 fetch 호출은 정확히 1회만 발생한다", async () => {
      // Given
      fetchMock.mockReturnValue(pendingForever());

      // When
      render(
        <StrictMode>
          <FeedbackFlow answer={buildAnswer()} onDone={vi.fn()} />
        </StrictMode>,
      );

      // Then
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      await new Promise((resolve) => setImmediate(resolve));
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("서버가 500 feedback_generation_failed를 반환하면 '답변은 저장됐어요.'와 에러 메시지(role=alert), '다시 시도'/'다음 질문으로' 버튼이 표시된다", async () => {
      // Given
      fetchMock.mockResolvedValue(
        jsonResponse(500, {
          error: "feedback_generation_failed",
          message: "피드백 생성에 실패했습니다. 잠시 후 다시 시도해주세요.",
        }),
      );

      // When
      render(<FeedbackFlow answer={buildAnswer()} onDone={vi.fn()} />);

      // Then
      expect(await screen.findByText("답변은 저장됐어요.")).toBeInTheDocument();
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("피드백 생성에 실패했습니다. 잠시 후 다시 시도해주세요.");
      expect(retryButton()).toBeInTheDocument();
      expect(nextQuestionButton()).toBeInTheDocument();
    });

    it("실패 화면에서 '다시 시도'를 클릭하면 fetch가 다시 호출되고 화면이 로딩 상태로 돌아간다", async () => {
      // Given
      fetchMock.mockResolvedValueOnce(
        jsonResponse(500, {
          error: "feedback_generation_failed",
          message: "피드백 생성에 실패했습니다. 잠시 후 다시 시도해주세요.",
        }),
      );
      const user = userEvent.setup();
      render(<FeedbackFlow answer={buildAnswer()} onDone={vi.fn()} />);
      await screen.findByText("답변은 저장됐어요.");
      fetchMock.mockReturnValueOnce(pendingForever());

      // When
      await user.click(retryButton());

      // Then
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(screen.getByText(/AI가 답변을 검토하고 있어요/)).toBeInTheDocument();
    });

    it("실패 화면에서 '다음 질문으로'를 클릭하면 추가 fetch 없이 onDone()이 즉시 호출된다", async () => {
      // Given
      fetchMock.mockResolvedValue(
        jsonResponse(500, {
          error: "feedback_generation_failed",
          message: "피드백 생성에 실패했습니다. 잠시 후 다시 시도해주세요.",
        }),
      );
      const onDone = vi.fn();
      const user = userEvent.setup();
      render(<FeedbackFlow answer={buildAnswer()} onDone={onDone} />);
      await screen.findByText("답변은 저장됐어요.");
      fetchMock.mockClear();

      // When
      await user.click(nextQuestionButton());

      // Then
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("에러 케이스", () => {
    it("fetch 응답 status가 401이면 router.replace('/gate?reason=expired&next=%2Ftoday')가 호출된다", async () => {
      // Given
      fetchMock.mockResolvedValue(jsonResponse(401, { error: "unauthorized", message: "인증되지 않은 요청입니다." }));

      // When
      render(<FeedbackFlow answer={buildAnswer()} onDone={vi.fn()} />);

      // Then
      await vi.waitFor(() =>
        expect(routerReplaceMock).toHaveBeenCalledWith("/gate?reason=expired&next=%2Ftoday"),
      );
    });

    it("fetch 자체가 네트워크 예외를 던지면 '답변은 저장됐어요.'와 일반 오류 메시지가 표시된다", async () => {
      // Given
      fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

      // When
      render(<FeedbackFlow answer={buildAnswer()} onDone={vi.fn()} />);

      // Then
      expect(await screen.findByText("답변은 저장됐어요.")).toBeInTheDocument();
      expect(
        await screen.findByText("일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요."),
      ).toBeInTheDocument();
    });
  });
});
