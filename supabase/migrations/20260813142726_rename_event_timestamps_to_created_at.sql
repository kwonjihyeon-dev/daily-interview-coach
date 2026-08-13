-- answers.answered_at, answer_feedback.requested_at을 created_at으로 통일한다.
--
-- 초기 스키마는 엔티티 테이블(users/sources/questions/push_subscriptions)에는 created_at을,
-- 사건 기록 테이블(answers/answer_feedback)에는 사건 이름(answered_at/requested_at)을 썼다.
-- 두 값이 실제로 가리키는 것은 "행이 처음 생성된 시각"으로 동일하고(둘 다 default now(),
-- 갱신하지 않음), 답변 교체 시에도 이 값을 보존하기로 결정해 앞으로도 동일하게 유지된다.
-- 컬럼 이름을 하나로 통일해 테이블마다 다른 이름을 기억할 필요를 없앤다.
--
-- 두 테이블 모두 0행이고 이 컬럼을 읽는 애플리케이션 코드가 아직 없는 시점이라
-- 데이터 이관이나 코드 수정 없이 rename만으로 끝난다.

alter table answers rename column answered_at to created_at;
alter table answer_feedback rename column requested_at to created_at;
