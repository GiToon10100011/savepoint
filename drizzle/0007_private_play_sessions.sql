-- 플레이 기록(시간·메모)은 본인에게만 보인다. 피드는 `play_session`을 싣지 않으므로(데이터 모델 §5) 남이 읽을 일이 없는데,
-- 0006의 읽기 정책은 `is_public`만 보아 사용자가 적은 메모까지 누구나 읽을 수 있었다. 파생 이벤트의 공개 범위는 그대로다.
ALTER POLICY "game_play_events_select" ON "game_play_events" USING (("is_public" AND "event_type" <> 'play_session') OR "user_id" = app_me());
