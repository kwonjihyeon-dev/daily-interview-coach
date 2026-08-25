import type { Question } from "@daily-interview-coach/shared-types";
import styles from "../paperCard.module.scss";

/**
 * 질문 하나를 티켓 카드로 렌더하는 표시 전용 컴포넌트.
 *
 * `today/page.tsx`(Server Component)와 `EmptyQuestionState.tsx`(Client Component)가
 * 모두 질문을 그려야 해서 공유한다 — 훅을 쓰지 않으므로 양쪽 컨텍스트에서 안전하다.
 *
 * `origin`을 화면에 드러내는 이유: 이 질문이 사용자의 이력서에서 나온 것인지
 * 기본 세트에서 나온 것인지가 이 서비스의 핵심 가치(맞춤 질문)와 직결되는 정보라,
 * 장식이 아니라 사용자가 실제로 알고 싶어 하는 사실이기 때문이다.
 */

interface QuestionCardProps {
  question: Question;
  /** 카드 상단 라벨. 기본값은 "오늘의 질문"이고, 재생성 직후처럼 맥락이 다르면 바꿔 넘긴다. */
  eyebrow?: string;
  /**
   * 질문 다음에 이어 붙일 콘텐츠(예: 답변 입력 폼). 주어지면 절취선(`.perforation`)으로
   * 구분해 렌더한다. 주어지지 않으면 기존 마크업과 완전히 동일하다(하위 호환).
   */
  children?: React.ReactNode;
}

export function QuestionCard({ question, eyebrow = "오늘의 질문", children }: QuestionCardProps) {
  const isFromResume = question.origin === "ai";

  return (
    <div className={`${styles.card} relative w-full max-w-xl p-8 sm:p-10`}>
      <span aria-hidden className={styles.cornerFold} />
      <article className={`${styles.ticket} space-y-6`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="flex items-center gap-1.5 text-xs font-medium tracking-[0.2em] text-mute">
            <span aria-hidden className="inline-block h-1.5 w-1.5 rounded-full bg-indigo" />
            {eyebrow}
          </p>
          <span aria-hidden className="h-3 w-px bg-ink/15" />
          <p className="font-mono text-xs text-mute">{question.category}</p>
        </div>

        <p
          className={`${styles.quoteMark} relative font-display text-xl font-semibold leading-relaxed text-ink sm:text-2xl`}
        >
          {question.text}
        </p>

        <p
          className={`text-xs ${isFromResume ? "text-moss" : "text-mute"}`}
        >
          {isFromResume ? "내 이력서를 읽고 만든 질문이에요" : "기본 질문 세트에서 골랐어요"}
        </p>

        {children && (
          <>
            <div aria-hidden className={styles.perforation} />
            {children}
          </>
        )}
      </article>
    </div>
  );
}
