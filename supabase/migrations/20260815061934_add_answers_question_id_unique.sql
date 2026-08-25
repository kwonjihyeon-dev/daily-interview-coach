-- 대상 스펙: .claude/artifacts/spec/답변-저장_spec.md (v3) 1절("데이터 모델 변경 — 마이그레이션")
--
-- "같은 질문에 두 번 답변"을 애플리케이션 레벨(사전 조회)로만 막으면 동시 요청(같은 사용자가
-- 두 탭에서 거의 동시에 제출하는 경우 등) 레이스를 놓칠 수 있다. UNIQUE 제약을 DB에도
-- 걸어두면 애플리케이션 체크가 놓쳐도 insert 자체가 23505(unique_violation)로 실패해
-- POST /api/answers가 이를 409 already_answered로 변환할 수 있다(이중 방어).
alter table answers add constraint answers_question_id_key unique (question_id);
