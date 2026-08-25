import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-피드백_spec.md (v2) 2절(`answerFeedback.ts`) +
 * Acceptance Criteria B.
 *
 * `questionGeneration.test.ts`에 준하는 선례가 없어(질문 생성 프롬프트/파싱 로직은
 * `questions.test.ts`가 라우트 계약과 함께 간접 검증한다) 이 파일이 `buildAnswerFeedbackPrompt`/
 * `generateAnswerFeedback`를 직접 단위 테스트하는 첫 사례다.
 *
 * ## 이 파일이 다루지 않는 것 (스펙 2절의 명시적 결정)
 * "강점/개선점/후속질문 3단 구성을 실제로 지켰는지"는 모델의 비결정적 출력이라 자동
 * 검증 대상이 아니다 — 그 출력 형식 지시가 프롬프트에 **포함되는지**(substring)까지만
 * 검증한다. `generateAnswerFeedback`은 응답을 파싱하지 않고 trim만 하므로, 그 이상의
 * 가공 로직에 대한 테스트는 없다.
 *
 * `../lib/bedrockClient`(`invokeBedrockModel`)를 모킹해 실제 AWS 호출 없이 결정적으로
 * 테스트한다.
 */

const bedrockMock = vi.hoisted(() => ({
  invokeBedrockModel: vi.fn(),
}));
vi.mock("./bedrockClient", () => bedrockMock);

import {
  buildAnswerFeedbackPrompt,
  generateAnswerFeedback,
  FeedbackGenerationFailedError,
} from "./answerFeedback";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("buildAnswerFeedbackPrompt", () => {
  it("질문/답변 원문과 페르소나·출력 형식·즉답형 회피 지시 문구가 모두 포함된 프롬프트를 만든다", () => {
    // Given
    const questionText = "본인의 강점은?";
    const answerBody = "꾸준함입니다";

    // When
    const prompt = buildAnswerFeedbackPrompt(questionText, answerBody);

    // Then
    expect(prompt).toContain("15년차 이상");
    expect(prompt).toContain("## 강점");
    expect(prompt).toContain("## 개선점");
    expect(prompt).toContain("## 예상 후속 질문");
    expect(prompt).toContain("본인의 강점은?");
    expect(prompt).toContain("꾸준함입니다");
    expect(prompt).toContain("즉시 답할 수 있는");
  });
});

describe("generateAnswerFeedback", () => {
  describe("정상 시나리오", () => {
    it("invokeBedrockModel 응답의 앞뒤 공백을 제거한 문자열을 반환한다", async () => {
      // Given
      bedrockMock.invokeBedrockModel.mockResolvedValue("  ## 강점\n내용...  ");

      // When
      const result = await generateAnswerFeedback("질문", "답변");

      // Then
      expect(result).toBe("## 강점\n내용...");
      expect(bedrockMock.invokeBedrockModel).toHaveBeenCalledTimes(1);
    });

    it("questionText/answerBody가 invokeBedrockModel에 전달되는 prompt에 그대로 포함된다", async () => {
      // Given
      bedrockMock.invokeBedrockModel.mockResolvedValue("피드백 본문");

      // When
      await generateAnswerFeedback("면접 질문 원문", "지원자 답변 원문");

      // Then
      const promptArg = bedrockMock.invokeBedrockModel.mock.calls[0][0] as string;
      expect(promptArg).toContain("면접 질문 원문");
      expect(promptArg).toContain("지원자 답변 원문");
    });
  });

  describe("에러 케이스", () => {
    it("invokeBedrockModel이 예외를 던지면 FeedbackGenerationFailedError를 던진다", async () => {
      // Given
      bedrockMock.invokeBedrockModel.mockRejectedValue(new Error("timeout"));

      // When / Then
      await expect(generateAnswerFeedback("질문", "답변")).rejects.toBeInstanceOf(
        FeedbackGenerationFailedError,
      );
    });

    it("invokeBedrockModel이 공백만(trim 결과 빈 문자열)을 반환하면 FeedbackGenerationFailedError를 던진다", async () => {
      // Given
      bedrockMock.invokeBedrockModel.mockResolvedValue("   \n  ");

      // When / Then
      await expect(generateAnswerFeedback("질문", "답변")).rejects.toBeInstanceOf(
        FeedbackGenerationFailedError,
      );
    });
  });
});
