-- 대상 스펙: .claude/artifacts/spec/답변-피드백_spec.md (v2) 1절("데이터 모델 변경 — 마이그레이션")
--
-- "같은 답변에 두 번 피드백 요청"을 애플리케이션 레벨(사전 조회) 체크만으로 막으면,
-- `FeedbackFlow`의 자동 트리거(마운트 시 1회 호출)가 React StrictMode의 이펙트 이중 실행이나
-- "다시 시도" 연타 같은 레이스에서 중복 행을 만들 수 있다(answers.question_id UNIQUE와 동일한
-- 논리, `20260815061934_add_answers_question_id_unique.sql` 선례). DB 제약을 이중 방어로 둔다.
alter table answer_feedback add constraint answer_feedback_answer_id_key unique (answer_id);
