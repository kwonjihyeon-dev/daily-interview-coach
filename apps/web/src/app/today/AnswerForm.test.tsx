import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Answer } from "@daily-interview-coach/shared-types";
import { AnswerForm } from "./AnswerForm";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-저장_spec.md (v3) 8절(`AnswerForm.tsx`) +
 * Acceptance Criteria F.
 *
 * ## 이 파일이 정하는 접근성 계약 (구현 전 — developer가 따라야 함)
 *
 * `AnswerForm.tsx`는 신규 컴포넌트라 이 테스트가 먼저 인터페이스를 못박는다:
 * - 최초 제출 textarea: `aria-label="답변"`
 * - 제출 버튼: 대기(`idle`/`error`) 시 이름 `"답변 저장하기"`, 제출 중(`submitting`) 시
 *   이름 `"저장 중..."`으로 바뀌며 비활성화된다(coordinator 결정 — "제출"은 결과를 말해주지
 *   않으므로 배제. 다른 컴포넌트의 관례("업로드 중...", "생성 중...")를 따라 "저장 중..."을
 *   진행형 문구로 채택).
 * - 비교 화면(`comparing`/`finalizing`)의 새 답변 textarea: `aria-label="새로 쓴 답변"`
 * - 비교 화면 버튼: `"새 답변으로 교체"`(주 버튼), `"기존 답변 유지"`(보조 버튼)
 * - 에러 메시지: `role="alert"` (기존 `GateForm`/`EmptyQuestionState`와 동일 관례)
 * - 기존 답변 텍스트는 읽기 전용 표시이므로 텍스트 자체로 조회한다(`getByText`).
 *
 * `next/navigation`의 `useRouter`(`replace`/`refresh`)와 `./answerActions`
 * (`submitAnswer`/`replaceAnswer`)를 모킹한다. `sessionStorage`는 실제 jsdom
 * `sessionStorage`를 쓰되 `setItem`/`getItem`/`removeItem`을 스파이해 호출 여부·인자와
 * "접근 자체가 예외를 던져도 죽지 않는지"(사파리 프라이빗 모드 시뮬레이션)를 함께 검증한다.
 */

const QUESTION_ID = "q1";
const DRAFT_KEY = `dic_answer_draft:${QUESTION_ID}`;
const REDIRECT_TO = "/gate?reason=expired&next=%2Ftoday";

const routerReplaceMock = vi.hoisted(() => vi.fn());
const routerRefreshMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplaceMock, refresh: routerRefreshMock }),
}));

const submitAnswerMock = vi.hoisted(() => vi.fn());
const replaceAnswerMock = vi.hoisted(() => vi.fn());
vi.mock("./answerActions", () => ({
  submitAnswer: submitAnswerMock,
  replaceAnswer: replaceAnswerMock,
}));

/**
 * 대상 스펙: .claude/artifacts/spec/답변-피드백_spec.md (v2) 6절(`AnswerForm.tsx` 변경) +
 * Acceptance Criteria E.
 *
 * `FeedbackFlow.tsx`는 자체 fetch/로딩/재시도 로직을 갖는 독립 컴포넌트이고 그 동작은
 * `FeedbackFlow.test.tsx`가 전담하므로(`EmptyQuestionState.test.tsx`가 `AnswerForm`을
 * 스텁으로 대체하는 것과 동일한 이유), 여기서는 모듈째로 모킹해 "AnswerForm이 어떤 answer로
 * FeedbackFlow를 렌더링하는지"와 "onDone이 router.refresh()로 연결되는지"만 검증한다.
 */
const feedbackFlowPropsSpy = vi.hoisted(() => vi.fn());
vi.mock("./FeedbackFlow", () => ({
  FeedbackFlow: (props: { answer: Answer; onDone: () => void }) => {
    feedbackFlowPropsSpy(props);
    return (
      <div>
        <p>FeedbackFlow 진입: {props.answer.id}</p>
        <button type="button" onClick={props.onDone}>
          FeedbackFlow 완료(테스트용)
        </button>
      </div>
    );
  },
}));

function buildExistingAnswer(overrides: Partial<Answer> = {}): Answer {
  return {
    id: "a1",
    questionId: QUESTION_ID,
    userId: "user-1",
    body: "이전에 쓴 답변",
    createdAt: "2026-08-10T09:00:00+09:00",
    ...overrides,
  };
}

function saveButton() {
  return screen.getByRole("button", { name: "답변 저장하기" });
}

function savingButton() {
  return screen.getByRole("button", { name: "저장 중..." });
}

function answerTextbox() {
  return screen.getByRole("textbox", { name: "답변" });
}

function newAnswerTextbox() {
  return screen.getByRole("textbox", { name: "새로 쓴 답변" });
}

function replaceButton() {
  return screen.getByRole("button", { name: "새 답변으로 교체" });
}

function keepButton() {
  return screen.getByRole("button", { name: "기존 답변 유지" });
}

function feedbackButton() {
  return screen.getByRole("button", { name: "저장하고 피드백 받기" });
}

function feedbackFlowDoneButton() {
  return screen.getByRole("button", { name: "FeedbackFlow 완료(테스트용)" });
}

/** 명시적으로 resolve를 제어할 수 있는 pending Promise. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

let setItemSpy: MockInstance<typeof window.sessionStorage.setItem>;
let getItemSpy: MockInstance<typeof window.sessionStorage.getItem>;
let removeItemSpy: MockInstance<typeof window.sessionStorage.removeItem>;

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  setItemSpy = vi.spyOn(window.sessionStorage, "setItem");
  getItemSpy = vi.spyOn(window.sessionStorage, "getItem");
  removeItemSpy = vi.spyOn(window.sessionStorage, "removeItem");
});

afterEach(() => {
  setItemSpy.mockRestore();
  getItemSpy.mockRestore();
  removeItemSpy.mockRestore();
});

describe("AnswerForm", () => {
  describe("정상 시나리오", () => {
    it("답변을 입력하고 제출하면 submitAnswer가 호출되고, 성공하면 draft를 지운 뒤 router.refresh()가 호출된다(제출 중에는 버튼이 '저장 중...'으로 바뀐다)", async () => {
      // Given
      const user = userEvent.setup();
      const { promise, resolve } = deferred<{ kind: "success"; answer: Answer; streak: unknown; streakUpdateFailed: boolean }>();
      submitAnswerMock.mockReturnValue(promise);
      render(<AnswerForm questionId={QUESTION_ID} />);

      // When
      await user.type(answerTextbox(), "제 강점은...");
      await user.click(saveButton());

      // Then: 제출 중에는 버튼 문구가 바뀌고 비활성화된다
      expect(savingButton()).toBeDisabled();

      // When: 서버 응답 도착
      resolve({
        kind: "success",
        answer: buildExistingAnswer({ body: "제 강점은..." }),
        streak: { userId: "u1", current: 1, longest: 1, lastDate: "2026-08-13" },
        streakUpdateFailed: false,
      });
      await promise;

      // Then
      expect(submitAnswerMock).toHaveBeenCalledWith(QUESTION_ID, "제 강점은...");
      await vi.waitFor(() => {
        expect(removeItemSpy).toHaveBeenCalledWith(DRAFT_KEY);
        expect(routerRefreshMock).toHaveBeenCalledTimes(1);
      });
    });

    it("textarea가 빈 문자열이면 제출 버튼은 비활성화 상태다", () => {
      // Given / When
      render(<AnswerForm questionId={QUESTION_ID} />);

      // Then
      expect(saveButton()).toBeDisabled();
    });

    it("공백만 입력해도(trim 결과 빈 문자열) 제출 버튼은 비활성화 상태로 유지된다", async () => {
      // Given
      const user = userEvent.setup();
      render(<AnswerForm questionId={QUESTION_ID} />);

      // When
      await user.type(answerTextbox(), "   ");

      // Then
      expect(saveButton()).toBeDisabled();
    });
  });

  describe("엣지 케이스 — 텍스트 보존", () => {
    it("입력할 때마다 sessionStorage.setItem(draft key, 현재 값)이 호출된다", async () => {
      // Given
      const user = userEvent.setup();
      render(<AnswerForm questionId={QUESTION_ID} />);

      // When
      await user.type(answerTextbox(), "abc");

      // Then
      expect(setItemSpy.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(setItemSpy).toHaveBeenLastCalledWith(DRAFT_KEY, "abc");
    });

    it("마운트 시 sessionStorage에 저장된 draft가 있으면 textarea 초기값으로 복원된다", () => {
      // Given
      window.sessionStorage.setItem(DRAFT_KEY, "이전에 쓰던 답변");

      // When
      render(<AnswerForm questionId={QUESTION_ID} />);

      // Then
      expect(answerTextbox()).toHaveValue("이전에 쓰던 답변");
    });

    it("제출이 실패(kind:'failed')하면 textarea 내용이 보존되고, 버튼이 재활성화되며, draft는 삭제되지 않는다", async () => {
      // Given
      const user = userEvent.setup();
      submitAnswerMock.mockResolvedValue({
        kind: "failed",
        message: "일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요.",
      });
      render(<AnswerForm questionId={QUESTION_ID} />);

      // When
      await user.type(answerTextbox(), "긴 답변 초안");
      await user.click(saveButton());

      // Then
      expect(
        await screen.findByText("일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요."),
      ).toBeInTheDocument();
      expect(answerTextbox()).toHaveValue("긴 답변 초안");
      expect(saveButton()).not.toBeDisabled();
      expect(removeItemSpy).not.toHaveBeenCalled();
    });

    it("submitAnswer가 kind:'unauthenticated'를 반환하면 router.replace(redirectTo)가 호출되고 draft는 삭제되지 않는다", async () => {
      // Given
      const user = userEvent.setup();
      submitAnswerMock.mockResolvedValue({ kind: "unauthenticated", redirectTo: REDIRECT_TO });
      render(<AnswerForm questionId={QUESTION_ID} />);

      // When
      await user.type(answerTextbox(), "내용");
      await user.click(saveButton());

      // Then
      await vi.waitFor(() => expect(routerReplaceMock).toHaveBeenCalledWith(REDIRECT_TO));
      expect(removeItemSpy).not.toHaveBeenCalled();
    });

    it("sessionStorage.setItem이 예외를 던져도(사파리 프라이빗 모드 등) 컴포넌트가 죽지 않고 입력이 계속 반영된다", async () => {
      // Given
      setItemSpy.mockImplementation(() => {
        throw new DOMException("QuotaExceededError");
      });
      const user = userEvent.setup();
      render(<AnswerForm questionId={QUESTION_ID} />);

      // When / Then: 예외 없이 타이핑이 끝까지 반영된다
      await user.type(answerTextbox(), "abc");
      expect(answerTextbox()).toHaveValue("abc");
    });

    it("마운트 시 sessionStorage.getItem이 예외를 던져도 컴포넌트가 죽지 않고 빈 초기값으로 렌더된다", () => {
      // Given
      getItemSpy.mockImplementation(() => {
        throw new DOMException("SecurityError");
      });

      // When / Then
      render(<AnswerForm questionId={QUESTION_ID} />);
      expect(answerTextbox()).toHaveValue("");
    });
  });

  describe("엣지 케이스 — 409 비교 화면", () => {
    it("submitAnswer가 already_answered를 반환하면 comparing 상태로 전환되어 기존 답변과 새로 쓴 답변이 모두 표시되고, draft는 유지된다", async () => {
      // Given
      const user = userEvent.setup();
      const existingAnswer = buildExistingAnswer({ body: "이전에 쓴 답변" });
      submitAnswerMock.mockResolvedValue({ kind: "already_answered", existingAnswer });
      render(<AnswerForm questionId={QUESTION_ID} />);

      // When
      await user.type(answerTextbox(), "새로 쓴 답변");
      await user.click(saveButton());

      // Then
      expect(await screen.findByText("이전에 쓴 답변")).toBeInTheDocument();
      expect(newAnswerTextbox()).toHaveValue("새로 쓴 답변");
      expect(removeItemSpy).not.toHaveBeenCalled();
    });

    it("'기존 답변 유지'를 클릭하면 submitAnswer/replaceAnswer 어느 쪽도 호출되지 않고, draft를 지운 뒤 router.refresh()만 호출된다", async () => {
      // Given
      const user = userEvent.setup();
      const existingAnswer = buildExistingAnswer();
      submitAnswerMock.mockResolvedValue({ kind: "already_answered", existingAnswer });
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "새로 쓴 답변");
      await user.click(saveButton());
      await screen.findByText(existingAnswer.body);
      submitAnswerMock.mockClear();

      // When
      await user.click(keepButton());

      // Then
      expect(submitAnswerMock).not.toHaveBeenCalled();
      expect(replaceAnswerMock).not.toHaveBeenCalled();
      await vi.waitFor(() => {
        expect(removeItemSpy).toHaveBeenCalledWith(DRAFT_KEY);
        expect(routerRefreshMock).toHaveBeenCalledTimes(1);
      });
    });

    it("새로 쓴 답변을 다듬은 뒤 '새 답변으로 교체'를 클릭하면 replaceAnswer(existingAnswer.id, 수정된 값)가 호출되고, 성공 시 draft를 지운 뒤 router.refresh()가 호출된다", async () => {
      // Given
      const user = userEvent.setup();
      const existingAnswer = buildExistingAnswer();
      submitAnswerMock.mockResolvedValue({ kind: "already_answered", existingAnswer });
      replaceAnswerMock.mockResolvedValue({
        kind: "success",
        answer: buildExistingAnswer({ body: "다시 다듬은 답변" }),
      });
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "새로 쓴 답변");
      await user.click(saveButton());
      await screen.findByText(existingAnswer.body);

      // When
      await user.type(newAnswerTextbox(), " (다시 다듬음)");
      await user.click(replaceButton());

      // Then
      expect(replaceAnswerMock).toHaveBeenCalledWith(
        existingAnswer.id,
        "새로 쓴 답변 (다시 다듬음)",
      );
      await vi.waitFor(() => {
        expect(removeItemSpy).toHaveBeenCalledWith(DRAFT_KEY);
        expect(routerRefreshMock).toHaveBeenCalledTimes(1);
      });
    });

    it("'새 답변으로 교체'가 kind:'failed'를 반환하면 comparing 화면이 유지되고 에러 메시지가 표시되며 draft는 삭제되지 않는다", async () => {
      // Given
      const user = userEvent.setup();
      const existingAnswer = buildExistingAnswer();
      submitAnswerMock.mockResolvedValue({ kind: "already_answered", existingAnswer });
      replaceAnswerMock.mockResolvedValue({
        kind: "failed",
        message: "일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요.",
      });
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "새로 쓴 답변");
      await user.click(saveButton());
      await screen.findByText(existingAnswer.body);

      // When
      await user.click(replaceButton());

      // Then: 비교 화면(기존 답변 + 새 답변 textarea)이 그대로 남아있다
      expect(
        await screen.findByText("일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요."),
      ).toBeInTheDocument();
      expect(screen.getByText(existingAnswer.body)).toBeInTheDocument();
      expect(newAnswerTextbox()).toBeInTheDocument();
      expect(removeItemSpy).not.toHaveBeenCalled();
      expect(replaceButton()).not.toBeDisabled();
      expect(keepButton()).not.toBeDisabled();
    });

    it("'새 답변으로 교체'가 kind:'unauthenticated'를 반환하면 router.replace(redirectTo)가 호출되고 draft는 삭제되지 않는다", async () => {
      // Given
      const user = userEvent.setup();
      const existingAnswer = buildExistingAnswer();
      submitAnswerMock.mockResolvedValue({ kind: "already_answered", existingAnswer });
      replaceAnswerMock.mockResolvedValue({ kind: "unauthenticated", redirectTo: REDIRECT_TO });
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "새로 쓴 답변");
      await user.click(saveButton());
      await screen.findByText(existingAnswer.body);

      // When
      await user.click(replaceButton());

      // Then
      await vi.waitFor(() => expect(routerReplaceMock).toHaveBeenCalledWith(REDIRECT_TO));
      expect(removeItemSpy).not.toHaveBeenCalled();
    });

    it("'기존 답변 유지' 또는 '새 답변으로 교체' 클릭 직후(finalizing) 두 버튼 모두 즉시 비활성화된다", async () => {
      // Given
      const user = userEvent.setup();
      const existingAnswer = buildExistingAnswer();
      submitAnswerMock.mockResolvedValue({ kind: "already_answered", existingAnswer });
      const { promise } = deferred<{ kind: "success"; answer: Answer }>();
      replaceAnswerMock.mockReturnValue(promise);
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "새로 쓴 답변");
      await user.click(saveButton());
      await screen.findByText(existingAnswer.body);

      // When
      await user.click(replaceButton());

      // Then: 응답이 오기 전인데도 두 버튼이 즉시 비활성화된다
      expect(replaceButton()).toBeDisabled();
      expect(keepButton()).toBeDisabled();
    });
  });

  describe("에러 케이스", () => {
    it("제출 중(submitting) 상태에서 버튼을 다시 클릭(더블클릭)해도 submitAnswer는 1회만 호출된다", async () => {
      // Given
      const user = userEvent.setup();
      const { promise } = deferred<{ kind: "success"; answer: Answer }>();
      submitAnswerMock.mockReturnValue(promise);
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "내용");

      // When: 빠르게 두 번 클릭 — 첫 클릭 이후 버튼이 비활성화되어 두 번째 클릭은 무시된다
      const button = saveButton();
      await user.click(button);
      await user.click(button);

      // Then
      expect(submitAnswerMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("피드백 의도 — '저장하고 피드백 받기'", () => {
    it("클릭하면 submitAnswer가 호출되고, '답변 저장하기' 버튼도 함께 비활성화되며 클릭한 버튼만 '저장 중...'으로 바뀐다", async () => {
      // Given
      const user = userEvent.setup();
      const { promise } = deferred<{ kind: "success"; answer: Answer; streak: unknown; streakUpdateFailed: boolean }>();
      submitAnswerMock.mockReturnValue(promise);
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "제 강점은...");

      // When
      await user.click(feedbackButton());

      // Then
      expect(submitAnswerMock).toHaveBeenCalledWith(QUESTION_ID, "제 강점은...");
      expect(savingButton()).toBeDisabled();
      expect(saveButton()).toBeDisabled();
    });

    it("submitAnswer가 성공(409 없이)하면 router.refresh()는 아직 호출되지 않고 FeedbackFlow(answer=result.answer)가 렌더링되며 draft가 삭제된다", async () => {
      // Given
      const user = userEvent.setup();
      const answer = buildExistingAnswer({ id: "a2", body: "제 강점은..." });
      submitAnswerMock.mockResolvedValue({
        kind: "success",
        answer,
        streak: { userId: "u1", current: 1, longest: 1, lastDate: "2026-08-25" },
        streakUpdateFailed: false,
      });
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "제 강점은...");

      // When
      await user.click(feedbackButton());

      // Then
      expect(await screen.findByText(`FeedbackFlow 진입: ${answer.id}`)).toBeInTheDocument();
      expect(routerRefreshMock).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(removeItemSpy).toHaveBeenCalledWith(DRAFT_KEY));
    });

    it("'답변 저장하기'(기존 경로)로 성공하면 피드백 의도가 없으므로 즉시 router.refresh()가 호출되고 FeedbackFlow는 렌더되지 않는다(회귀 방지)", async () => {
      // Given
      const user = userEvent.setup();
      submitAnswerMock.mockResolvedValue({
        kind: "success",
        answer: buildExistingAnswer(),
        streak: { userId: "u1", current: 1, longest: 1, lastDate: "2026-08-25" },
        streakUpdateFailed: false,
      });
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "내용");

      // When
      await user.click(saveButton());

      // Then
      await vi.waitFor(() => expect(routerRefreshMock).toHaveBeenCalledTimes(1));
      expect(feedbackFlowPropsSpy).not.toHaveBeenCalled();
    });

    it("클릭 후 already_answered를 받으면 comparing 화면으로 전환되고, 사용자가 아직 선택하지 않았으므로 FeedbackFlow는 렌더되지 않는다", async () => {
      // Given
      const user = userEvent.setup();
      const existingAnswer = buildExistingAnswer();
      submitAnswerMock.mockResolvedValue({ kind: "already_answered", existingAnswer });
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "새로 쓴 답변");

      // When
      await user.click(feedbackButton());

      // Then
      expect(await screen.findByText(existingAnswer.body)).toBeInTheDocument();
      expect(feedbackFlowPropsSpy).not.toHaveBeenCalled();
    });

    it("피드백 의도로 comparing 진입 후 '새 답변으로 교체'가 성공하면 교체된 답변으로 FeedbackFlow가 렌더링되고 router.refresh는 호출되지 않는다", async () => {
      // Given
      const user = userEvent.setup();
      const existingAnswer = buildExistingAnswer();
      const replacedAnswer = buildExistingAnswer({ id: "a3", body: "다시 다듬은 답변" });
      submitAnswerMock.mockResolvedValue({ kind: "already_answered", existingAnswer });
      replaceAnswerMock.mockResolvedValue({ kind: "success", answer: replacedAnswer });
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "새로 쓴 답변");
      await user.click(feedbackButton());
      await screen.findByText(existingAnswer.body);

      // When
      await user.click(replaceButton());

      // Then
      expect(
        await screen.findByText(`FeedbackFlow 진입: ${replacedAnswer.id}`),
      ).toBeInTheDocument();
      expect(routerRefreshMock).not.toHaveBeenCalled();
    });

    it("피드백 의도로 comparing 진입 후 '기존 답변 유지'를 클릭하면 서버 호출 없이(submitAnswer/replaceAnswer 추가 호출 없음) draft를 지운 뒤 기존 답변으로 FeedbackFlow가 렌더링된다", async () => {
      // Given
      const user = userEvent.setup();
      const existingAnswer = buildExistingAnswer();
      submitAnswerMock.mockResolvedValue({ kind: "already_answered", existingAnswer });
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "새로 쓴 답변");
      await user.click(feedbackButton());
      await screen.findByText(existingAnswer.body);
      submitAnswerMock.mockClear();

      // When
      await user.click(keepButton());

      // Then
      expect(submitAnswerMock).not.toHaveBeenCalled();
      expect(replaceAnswerMock).not.toHaveBeenCalled();
      expect(
        await screen.findByText(`FeedbackFlow 진입: ${existingAnswer.id}`),
      ).toBeInTheDocument();
      expect(routerRefreshMock).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(removeItemSpy).toHaveBeenCalledWith(DRAFT_KEY));
    });

    it("피드백 의도로 comparing 진입 후 '새 답변으로 교체'가 실패하면 comparing이 유지되고 에러 메시지가 표시되며 FeedbackFlow는 렌더되지 않는다", async () => {
      // Given
      const user = userEvent.setup();
      const existingAnswer = buildExistingAnswer();
      submitAnswerMock.mockResolvedValue({ kind: "already_answered", existingAnswer });
      replaceAnswerMock.mockResolvedValue({
        kind: "failed",
        message: "일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요.",
      });
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "새로 쓴 답변");
      await user.click(feedbackButton());
      await screen.findByText(existingAnswer.body);

      // When
      await user.click(replaceButton());

      // Then
      expect(
        await screen.findByText("일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요."),
      ).toBeInTheDocument();
      expect(newAnswerTextbox()).toBeInTheDocument();
      expect(feedbackFlowPropsSpy).not.toHaveBeenCalled();
    });

    it("FeedbackFlow의 onDone이 호출되면 AnswerForm이 router.refresh()를 호출한다(렌더 우선순위 2번 — onDone={() => router.refresh()} 배선)", async () => {
      // Given
      const user = userEvent.setup();
      submitAnswerMock.mockResolvedValue({
        kind: "success",
        answer: buildExistingAnswer(),
        streak: { userId: "u1", current: 1, longest: 1, lastDate: "2026-08-25" },
        streakUpdateFailed: false,
      });
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "내용");
      await user.click(feedbackButton());
      await screen.findByRole("button", { name: "FeedbackFlow 완료(테스트용)" });

      // When
      await user.click(feedbackFlowDoneButton());

      // Then
      expect(routerRefreshMock).toHaveBeenCalledTimes(1);
    });

    it("submitAnswer가 실패(kind:'failed')를 반환하면 status가 error로 전환되고, textarea 내용이 보존되며 두 버튼 모두 재활성화된다", async () => {
      // Given
      const user = userEvent.setup();
      submitAnswerMock.mockResolvedValue({
        kind: "failed",
        message: "일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요.",
      });
      render(<AnswerForm questionId={QUESTION_ID} />);
      await user.type(answerTextbox(), "긴 답변 초안");

      // When
      await user.click(feedbackButton());

      // Then
      expect(
        await screen.findByText("일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요."),
      ).toBeInTheDocument();
      expect(answerTextbox()).toHaveValue("긴 답변 초안");
      expect(saveButton()).not.toBeDisabled();
      expect(feedbackButton()).not.toBeDisabled();
    });
  });
});
