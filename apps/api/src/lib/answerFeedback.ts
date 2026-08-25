import { invokeBedrockModel } from "./bedrockClient";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-피드백_spec.md (v2) 2절.
 *
 * `questionGeneration.ts`와 동일한 책임 분리 패턴(프롬프트 빌드 + 호출 + 에러 클래스)을
 * 따른다. 질문 생성과 달리 이 출력은 구조화된 배열이 아니라 자유 텍스트(`feedback_text`)로
 * 그대로 저장되므로 파싱하지 않는다 — "강점/개선점/후속질문 3단 구성을 실제로 지켰는지"는
 * 모델의 비결정적 출력이라 자동 검증 대상이 아니다(스펙 2절 명시적 결정).
 */

/** Bedrock 호출 자체 실패 또는 응답이 공백뿐인 경우 — 500 feedback_generation_failed로 매핑된다. */
export class FeedbackGenerationFailedError extends Error {}

export function buildAnswerFeedbackPrompt(questionText: string, answerBody: string): string {
  return `당신은 15년차 이상 소프트웨어 개발자로 일하고 있는 면접관입니다. 아래 면접 질문과 지원자의
답변을 검토하고 피드백을 작성해주세요.

[면접 질문]
${questionText}

[지원자의 답변]
${answerBody}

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
(1~2개, 각 항목을 줄바꿈으로 구분)`;
}

export async function generateAnswerFeedback(
  questionText: string,
  answerBody: string,
): Promise<string> {
  const prompt = buildAnswerFeedbackPrompt(questionText, answerBody);

  let rawResponse: string;
  try {
    rawResponse = await invokeBedrockModel(prompt);
  } catch {
    throw new FeedbackGenerationFailedError("Bedrock 호출 실패");
  }

  const trimmed = rawResponse.trim();
  if (trimmed.length === 0) {
    throw new FeedbackGenerationFailedError("Bedrock 응답이 비어 있습니다.");
  }

  return trimmed;
}
