import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import type { Question } from "@daily-interview-coach/shared-types";
import TodayPage from "./page";

/**
 * 질문이 바뀔 때 AnswerForm이 확실히 리마운트되는지만 보는 회귀 테스트.
 *
 * 왜 별도 파일인가: `page.test.tsx`는 AnswerForm을 스텁으로 모킹하고,
 * `AnswerForm.test.tsx`는 컴포넌트를 단독으로 렌더한다. 그래서 "부모가 key를 주는가"는
 * 양쪽 어디에도 걸리지 않는 틈이었고, 실제로 버그가 그 틈으로 빠져나갔다 —
 * `router.refresh()`가 클라이언트 상태를 보존하는 탓에 이전 질문의 답변 텍스트와
 * status("submitting")가 다음 질문 화면까지 따라와 폼이 잠긴 채 열렸다.
 * 이 파일만 AnswerForm을 실제로 렌더해 그 틈을 메운다.
 */

const apiGetMock = vi.hoisted(() => vi.fn());
vi.mock("../../lib/apiClient", () => ({ apiGet: apiGetMock }));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
}));

vi.mock("./answerActions", () => ({ submitAnswer: vi.fn(), replaceAnswer: vi.fn() }));
vi.mock("./EmptyQuestionState", () => ({ EmptyQuestionState: () => <div /> }));

function buildQuestion(id: string, text: string): Question {
  return {
    id, userId: "u1", sourceId: null, category: "기술 기본기",
    text, origin: "seed", createdAt: "2026-08-25T10:00:00+09:00",
  };
}

function mockResponses(question: Question): void {
  apiGetMock.mockImplementation((path: string) => {
    if (path === "/api/questions/today") {
      return Promise.resolve({ kind: "ok", response: { ok: true, json: () => Promise.resolve({ question }) } });
    }
    return Promise.resolve({
      kind: "ok",
      response: { ok: true, json: () => Promise.resolve({ streak: { userId: "u1", current: 0, longest: 0, lastDate: null } }) },
    });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
});

describe("TodayPage — 질문 전환 시 AnswerForm 리마운트", () => {
  it("질문이 바뀌면 이전 질문의 답변 텍스트가 새 질문 화면에 남지 않는다", async () => {
    // Given: Q1에 작성 중이던 draft가 남아 있는 상태로 /today가 렌더된다
    window.sessionStorage.setItem("dic_answer_draft:q1", "Q1에 쓰던 답변");
    mockResponses(buildQuestion("q1", "첫 번째 질문입니다"));
    const { rerender } = render((await TodayPage()) as ReactElement);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Q1에 쓰던 답변");

    // When: 답변 저장 후 router.refresh()로 Q2가 내려온 상황(같은 루트에 재렌더)
    mockResponses(buildQuestion("q2", "두 번째 질문입니다"));
    rerender((await TodayPage()) as ReactElement);

    // Then: 새 질문이 보이고, textarea는 비어 있어야 한다
    expect(screen.getByText("두 번째 질문입니다")).toBeInTheDocument();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
  });
});
