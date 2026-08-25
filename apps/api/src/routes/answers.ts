import { randomUUID } from "crypto";
import { Router, type Request, type Response } from "express";
import type { Answer, AnswerFeedback } from "@daily-interview-coach/shared-types";
import { supabase } from "../lib/supabaseClient";
import { requireAuthenticatedUser } from "../middleware/requireAuthenticatedUser";
import { computeNextStreak, fetchStreak, toKstDateString, upsertStreak } from "../lib/streaks";
import { FeedbackGenerationFailedError, generateAnswerFeedback } from "../lib/answerFeedback";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-저장_spec.md (v3) 3절(`POST /api/answers`) +
 * 4절(`PUT /api/answers/:id`).
 *
 * 인증 미들웨어(requireAuthenticatedUser)는 이 라우터 자신이 각 핸들러 체인의 맨 앞에서
 * 직접 사용한다(resume.ts/questions.ts와 동일 패턴).
 *
 * `PUT /:id`는 4절 6단계의 명시적 결정에 따라 `../lib/streaks`의 어떤 함수도 호출하지
 * 않는다 — 과거 답변 교체가 오늘 날짜 기준으로 스트릭을 잘못 앞당기는 것을 막기 위함.
 */

const MAX_ANSWER_BODY_LENGTH = 5000;

const router: ReturnType<typeof Router> = Router();

function sendError(res: Response, status: number, error: string, message: string): void {
  res.status(status).json({ error, message });
}

/** DB(UTC ISO 8601) → KST(+09:00) ISO 8601 문자열 변환 (resume.ts의 toKstIso와 동일 규칙) */
function toKstIso(utcIso: string): string {
  const utcDate = new Date(utcIso);
  const kstDate = new Date(utcDate.getTime() + 9 * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");

  const yyyy = kstDate.getUTCFullYear();
  const mm = pad(kstDate.getUTCMonth() + 1);
  const dd = pad(kstDate.getUTCDate());
  const hh = pad(kstDate.getUTCHours());
  const min = pad(kstDate.getUTCMinutes());
  const ss = pad(kstDate.getUTCSeconds());

  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}+09:00`;
}

interface AnswerRow {
  id: string;
  question_id: string;
  user_id: string;
  body: string;
  created_at: string;
}

function mapAnswer(row: AnswerRow): Answer {
  return {
    id: row.id,
    questionId: row.question_id,
    userId: row.user_id,
    body: row.body,
    createdAt: toKstIso(row.created_at),
  };
}

interface AnswerFeedbackRow {
  id: string;
  answer_id: string;
  feedback_text: string;
  created_at: string;
}

function mapAnswerFeedback(row: AnswerFeedbackRow): AnswerFeedback {
  return {
    id: row.id,
    answerId: row.answer_id,
    feedbackText: row.feedback_text,
    createdAt: toKstIso(row.created_at),
  };
}

type ValidateAnswerBodyResult =
  | { sanitized: string }
  | { errorCode: "invalid_body" | "empty_body" | "body_too_long" };

/**
 * POST/PUT이 공유하는 답변 본문 검증 헬퍼(스펙 4절 2단계) — NUL 문자 제거는 resume.ts의
 * sanitize 패턴과 동일하다.
 */
function validateAnswerBody(rawBody: unknown): ValidateAnswerBodyResult {
  if (typeof rawBody !== "string") {
    return { errorCode: "invalid_body" };
  }

  const sanitized = rawBody.replace(new RegExp(String.fromCharCode(0), "g"), "").trim();

  if (sanitized.length === 0) {
    return { errorCode: "empty_body" };
  }
  if (sanitized.length > MAX_ANSWER_BODY_LENGTH) {
    return { errorCode: "body_too_long" };
  }

  return { sanitized };
}

function respondValidationError(
  res: Response,
  errorCode: "invalid_body" | "empty_body" | "body_too_long",
): void {
  if (errorCode === "invalid_body" || errorCode === "empty_body") {
    sendError(res, 400, errorCode, "답변 내용을 입력해주세요.");
    return;
  }
  sendError(res, 400, "body_too_long", "답변은 5,000자를 초과할 수 없습니다.");
}

/** `questions` 테이블에서 id+user_id로 소유 여부를 확인한다(resume.ts의 fetchOwnedSource 패턴). */
async function fetchOwnedQuestion(
  userId: string,
  questionId: string,
): Promise<{ id: string } | null> {
  const { data, error } = await supabase
    .from("questions")
    .select("id")
    .eq("id", questionId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw new Error(`questions 조회 실패: ${JSON.stringify(error)}`);
  }

  return (data as { id: string } | null) ?? null;
}

async function createAnswer(req: Request, res: Response): Promise<void> {
  try {
    const user = req.user;
    if (!user) {
      sendError(res, 401, "unauthorized", "인증되지 않은 요청입니다.");
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const questionId = body.questionId;
    if (typeof questionId !== "string" || questionId.length === 0) {
      sendError(res, 400, "invalid_question_id", "유효하지 않은 질문 식별자입니다.");
      return;
    }

    const validated = validateAnswerBody(body.body);
    if ("errorCode" in validated) {
      respondValidationError(res, validated.errorCode);
      return;
    }

    const question = await fetchOwnedQuestion(user.id, questionId);
    if (!question) {
      sendError(res, 404, "question_not_found", "질문을 찾을 수 없습니다.");
      return;
    }

    const { data: insertedRow, error: insertError } = await supabase
      .from("answers")
      .insert({ id: randomUUID(), question_id: questionId, user_id: user.id, body: validated.sanitized })
      .select()
      .single();

    if (insertError) {
      if ((insertError as { code?: string }).code === "23505") {
        const { data: existingRow, error: selectError } = await supabase
          .from("answers")
          .select()
          .eq("question_id", questionId)
          .eq("user_id", user.id)
          .single();

        if (selectError || !existingRow) {
          console.error("[answers] 중복 답변 재조회 실패:", selectError);
          sendError(
            res,
            500,
            "internal_error",
            "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.",
          );
          return;
        }

        res.status(409).json({
          error: "already_answered",
          message: "이미 답변한 질문입니다.",
          existingAnswer: mapAnswer(existingRow as AnswerRow),
        });
        return;
      }

      console.error("[answers] insert 실패:", insertError);
      sendError(res, 500, "internal_error", "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.");
      return;
    }

    const answer = mapAnswer(insertedRow as AnswerRow);

    // 스트릭 갱신(best-effort) — 답변 저장 자체는 이미 성공했으므로 여기서 실패해도
    // 요청 전체를 실패로 되돌리지 않는다(스펙 3절 "트랜잭션 경계" 참고).
    const previousStreak = await fetchStreak(user.id);
    const todayKst = toKstDateString();
    const nextStreak = computeNextStreak(previousStreak, todayKst);
    // computeNextStreak은 no-op 분기(오늘 이미 답변/미래 날짜)에서도 `previous.lastDate`가
    // null이 아닐 때만 그 값을 그대로 돌려주고, 그 외에는 항상 todayKst를 채운다 — 즉
    // 반환값의 lastDate는 실제로는 항상 문자열이다. `StreakState` 타입 자체는 `fetchStreak`가
    // 돌려주는 "행 없음" 케이스(lastDate:null)도 표현해야 해서 nullable로 남겨두므로, 여기서는
    // upsertStreak(항상 string을 요구)에 넘기기 위해 방어적으로 todayKst를 fallback으로 둔다.
    const nextStreakForUpsert = { ...nextStreak, lastDate: nextStreak.lastDate ?? todayKst };

    let streak = previousStreak;
    let streakUpdateFailed = false;
    try {
      streak = await upsertStreak(user.id, nextStreakForUpsert);
    } catch (streakError) {
      console.error("[answers] 스트릭 갱신 실패:", streakError);
      streakUpdateFailed = true;
    }

    res.status(201).json({ answer, streak, streakUpdateFailed });
  } catch (err) {
    console.error("[answers] POST 처리 중 예상치 못한 오류:", err);
    sendError(res, 500, "internal_error", "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.");
  }
}

async function replaceAnswer(req: Request, res: Response): Promise<void> {
  try {
    const user = req.user;
    if (!user) {
      sendError(res, 401, "unauthorized", "인증되지 않은 요청입니다.");
      return;
    }

    const validated = validateAnswerBody((req.body as Record<string, unknown> | undefined)?.body);
    if ("errorCode" in validated) {
      respondValidationError(res, validated.errorCode);
      return;
    }

    const answerId = req.params.id;
    const { data: existingRow, error: selectError } = await supabase
      .from("answers")
      .select()
      .eq("id", answerId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (selectError) {
      console.error("[answers] PUT 조회 실패:", selectError);
      sendError(res, 500, "internal_error", "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.");
      return;
    }
    if (!existingRow) {
      sendError(res, 404, "answer_not_found", "답변을 찾을 수 없습니다.");
      return;
    }

    // SET 절에는 body만 포함한다 — question_id/user_id/created_at은 손대지 않는다.
    const { data: updatedRow, error: updateError } = await supabase
      .from("answers")
      .update({ body: validated.sanitized })
      .eq("id", answerId)
      .select()
      .single();

    if (updateError || !updatedRow) {
      console.error("[answers] update 실패:", updateError);
      sendError(res, 500, "internal_error", "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.");
      return;
    }

    res.status(200).json({ answer: mapAnswer(updatedRow as AnswerRow) });
  } catch (err) {
    console.error("[answers] PUT 처리 중 예상치 못한 오류:", err);
    sendError(res, 500, "internal_error", "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.");
  }
}

/** `answer_feedback`에서 answer_id로 기존 행을 조회한다(멱등성 체크, 23505 레이스 재조회 공용). */
async function fetchExistingFeedback(
  answerId: string,
): Promise<{ data: AnswerFeedbackRow | null; error: unknown }> {
  const { data, error } = await supabase
    .from("answer_feedback")
    .select()
    .eq("answer_id", answerId)
    .maybeSingle();

  return { data: (data as AnswerFeedbackRow | null) ?? null, error };
}

async function createAnswerFeedback(req: Request, res: Response): Promise<void> {
  try {
    const user = req.user;
    if (!user) {
      sendError(res, 401, "unauthorized", "인증되지 않은 요청입니다.");
      return;
    }

    const answerId = req.params.id;

    const { data: answerRow, error: answerError } = await supabase
      .from("answers")
      .select()
      .eq("id", answerId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (answerError) {
      console.error("[answers] feedback용 answer 조회 실패:", answerError);
      sendError(res, 500, "internal_error", "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.");
      return;
    }
    if (!answerRow) {
      sendError(res, 404, "answer_not_found", "답변을 찾을 수 없습니다.");
      return;
    }
    const answer = answerRow as AnswerRow;

    // 멱등성 체크: 이미 피드백이 있으면 Bedrock을 다시 호출하지 않고 200으로 재사용한다.
    const { data: existingFeedback, error: existingFeedbackError } =
      await fetchExistingFeedback(answerId);

    if (existingFeedbackError) {
      console.error("[answers] 기존 피드백 조회 실패:", existingFeedbackError);
      sendError(res, 500, "internal_error", "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.");
      return;
    }
    if (existingFeedback) {
      res.status(200).json({ feedback: mapAnswerFeedback(existingFeedback) });
      return;
    }

    const { data: questionRow, error: questionError } = await supabase
      .from("questions")
      .select("text")
      .eq("id", answer.question_id)
      .maybeSingle();

    if (questionError || !questionRow) {
      console.error("[answers] feedback용 question 조회 실패:", questionError);
      sendError(res, 500, "internal_error", "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.");
      return;
    }
    const questionText = (questionRow as { text: string }).text;

    let feedbackText: string;
    try {
      feedbackText = await generateAnswerFeedback(questionText, answer.body);
    } catch (err) {
      if (err instanceof FeedbackGenerationFailedError) {
        sendError(
          res,
          500,
          "feedback_generation_failed",
          "피드백 생성에 실패했습니다. 잠시 후 다시 시도해주세요.",
        );
        return;
      }
      throw err;
    }

    const { data: insertedRow, error: insertError } = await supabase
      .from("answer_feedback")
      .insert({ id: randomUUID(), answer_id: answerId, feedback_text: feedbackText })
      .select()
      .single();

    if (insertError) {
      if ((insertError as { code?: string }).code === "23505") {
        const { data: raceRow, error: raceError } = await fetchExistingFeedback(answerId);

        if (raceError || !raceRow) {
          console.error("[answers] 피드백 레이스 재조회 실패:", raceError);
          sendError(
            res,
            500,
            "internal_error",
            "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.",
          );
          return;
        }

        res.status(200).json({ feedback: mapAnswerFeedback(raceRow) });
        return;
      }

      console.error("[answers] answer_feedback insert 실패:", insertError);
      sendError(res, 500, "internal_error", "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.");
      return;
    }

    res.status(201).json({ feedback: mapAnswerFeedback(insertedRow as AnswerFeedbackRow) });
  } catch (err) {
    console.error("[answers] POST /:id/feedback 처리 중 예상치 못한 오류:", err);
    sendError(res, 500, "internal_error", "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.");
  }
}

router.post("/", requireAuthenticatedUser, createAnswer);
router.put("/:id", requireAuthenticatedUser, replaceAnswer);
router.post("/:id/feedback", requireAuthenticatedUser, createAnswerFeedback);

export default router;
