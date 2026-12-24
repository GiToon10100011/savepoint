-- 달력·피드 이벤트(데이터 모델 §4.4·§5, 8단계): 사용자의 기록(라이브러리·평가·리뷰)에서 파생된 이벤트와, 사용자가 직접 남기는 플레이 기록.
--
-- 이벤트는 원본의 사본이 아니라 **날짜별로 찾아보기 위한 색인**이다. 마일스톤(등록·시작·엔딩·100%·평가·리뷰)은 사용자·게임당 하나이고
-- 원본이 바뀌면 트리거가 따라 바꾼다(날짜를 지우면 이벤트도 사라진다). 플레이 기록(play_session)만 사용자가 직접 넣고 지운다.
-- 평가·리뷰·라이브러리는 서로 FK로 묶지 않으므로 이벤트도 도메인을 넘어 다른 행을 만들지 않는다: 엔딩일을 기록해도 평가가 생기지 않는다.
-- 날짜의 기준 시간대는 Asia/Seoul이다(DB 기본 UTC로 자르면 한국 오전 9시 전의 기록이 하루 전 날짜로 들어간다).
-- 전제: `npm run db:setup-roles`로 app_user·trigger_owner 역할이 먼저 있어야 한다.

CREATE TYPE "play_event_type" AS ENUM ('library_added', 'play_started', 'ending_reached', 'completed_100', 'rated', 'reviewed', 'play_session');
--> statement-breakpoint

CREATE TYPE "event_source" AS ENUM ('derived', 'manual');
--> statement-breakpoint

CREATE TABLE "game_play_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"event_type" "play_event_type" NOT NULL,
	-- 달력의 날짜. 사용자가 정한 달력 날짜(시작일 등)이거나 기록된 시각의 한국 날짜다.
	"occurred_on" date NOT NULL,
	-- 피드 정렬용. 마일스톤은 그 일이 **기록된 시각**이다(날짜를 나중에 입력해도 피드에서는 입력한 때 올라온다).
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" "event_source" DEFAULT 'derived' NOT NULL,
	"minutes" integer,
	"note" text,
	-- 비공개 리뷰의 이벤트는 false라 본인에게만 보인다.
	"is_public" boolean DEFAULT true NOT NULL,
	CONSTRAINT "game_play_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "profiles" ("id") ON DELETE CASCADE,
	CONSTRAINT "game_play_events_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "games" ("id") ON DELETE CASCADE,
	CONSTRAINT "game_play_events_date_range" CHECK ("occurred_on" BETWEEN DATE '1970-01-01' AND DATE '2100-12-31'),
	-- 플레이 기록만 사용자가 직접 넣고(manual) 나머지는 원본에서 파생된다(derived).
	CONSTRAINT "game_play_events_source_matches_type" CHECK (("event_type" = 'play_session') = ("source" = 'manual')),
	-- 시간·메모는 플레이 기록에만 있다. 시간은 1분–24시간이고, 메모는 선택이다. `IS NOT NULL`을 따로 두는 이유: NULL이면 BETWEEN이
	-- NULL(알 수 없음)이 되어 CHECK가 통과해 버린다.
	CONSTRAINT "game_play_events_session_fields" CHECK (
		("event_type" = 'play_session' AND "minutes" IS NOT NULL AND "minutes" BETWEEN 1 AND 1440)
		OR ("event_type" <> 'play_session' AND "minutes" IS NULL AND "note" IS NULL)
	),
	-- 비어 있으면 NULL로 저장한다(빈 문자열은 두지 않는다).
	CONSTRAINT "game_play_events_note_length" CHECK (char_length("note") BETWEEN 1 AND 200)
);
--> statement-breakpoint

-- 마일스톤은 사용자·게임·종류마다 하나다(플레이 기록은 같은 날 여러 번 남길 수 있다). 트리거의 upsert도 이 인덱스를 쓴다.
CREATE UNIQUE INDEX "game_play_events_milestone_unique" ON "game_play_events" ("user_id", "game_id", "event_type") WHERE "event_type" <> 'play_session';
--> statement-breakpoint

-- 달력: 한 달 범위(`occurred_on >= $2 AND occurred_on < $3`)만 읽는다.
CREATE INDEX "game_play_events_user_on_idx" ON "game_play_events" ("user_id", "occurred_on");
--> statement-breakpoint

-- 피드·프로필(9·12단계): 한 사용자의 최근 활동 순.
CREATE INDEX "game_play_events_user_at_idx" ON "game_play_events" ("user_id", "occurred_at" DESC, "id" DESC);
--> statement-breakpoint

-- RLS: 공개 이벤트는 모두에게(피드·프로필), 비공개 이벤트는 본인에게만 보인다. 사용자가 직접 쓸 수 있는 것은 **자기 라이브러리에 있는 게임의
-- 플레이 기록**뿐이고(파생 이벤트는 트리거만), 지울 수 있는 것도 자기 플레이 기록뿐이다. 수정 권한은 주지 않는다.
ALTER TABLE "game_play_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE POLICY "game_play_events_select" ON "game_play_events" FOR SELECT TO app_user USING ("is_public" OR "user_id" = app_me());
--> statement-breakpoint

-- 안쪽 서브쿼리의 `game_id`는 user_games의 것이라, 새 행의 값은 테이블 이름을 붙여 가리킨다.
CREATE POLICY "game_play_events_insert" ON "game_play_events" FOR INSERT TO app_user WITH CHECK (
	"user_id" = app_me()
	AND "source" = 'manual'
	AND "event_type" = 'play_session'
	AND EXISTS (SELECT 1 FROM "user_games" ug WHERE ug."user_id" = app_me() AND ug."game_id" = "game_play_events"."game_id")
);
--> statement-breakpoint

CREATE POLICY "game_play_events_delete" ON "game_play_events" FOR DELETE TO app_user USING ("user_id" = app_me() AND "source" = 'manual');
--> statement-breakpoint

GRANT SELECT, DELETE ON "game_play_events" TO app_user;
--> statement-breakpoint

GRANT INSERT ("user_id", "game_id", "event_type", "occurred_on", "source", "minutes", "note") ON "game_play_events" TO app_user;
--> statement-breakpoint

-- 동기화 트리거. 원본(라이브러리·평가·리뷰)이 바뀔 때 같은 문장 안에서 이벤트를 맞춘다. 앱 역할은 파생 이벤트를 쓸 수 없으므로
-- SECURITY DEFINER로 함수 소유자(trigger_owner)의 권한으로 돈다. search_path를 고정하고 값은 NEW/OLD에서만 읽는다(문자열을 조립하지 않는다).
-- 부모(게임·프로필)가 지워져 연쇄로 원본이 지워질 때도 돌지만, 이벤트도 같은 연쇄로 이미 지워져 아무 일도 하지 않는다.

-- 라이브러리: 등록하면 `library_added`(와, 등록과 동시에 입력한 날짜의 마일스톤), 날짜를 바꾸면 따라 바꾸고 지우면 지운다.
-- 라이브러리에서 지우면 그 게임의 라이브러리 유래 이벤트와 플레이 기록을 지우되 **평가·리뷰 이벤트는 남긴다**(독립).
CREATE FUNCTION sync_user_game_events() RETURNS trigger
	LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		INSERT INTO public.game_play_events (user_id, game_id, event_type, occurred_on, occurred_at)
		VALUES (NEW.user_id, NEW.game_id, 'library_added', (NEW.added_at AT TIME ZONE 'Asia/Seoul')::date, NEW.added_at)
		ON CONFLICT (user_id, game_id, event_type) WHERE event_type <> 'play_session'
		DO UPDATE SET occurred_on = EXCLUDED.occurred_on, occurred_at = EXCLUDED.occurred_at;

		INSERT INTO public.game_play_events (user_id, game_id, event_type, occurred_on)
		SELECT NEW.user_id, NEW.game_id, m.event_type, m.on_date
		FROM (VALUES ('play_started'::play_event_type, NEW.started_on), ('ending_reached', NEW.cleared_on), ('completed_100', NEW.perfected_on)) AS m(event_type, on_date)
		WHERE m.on_date IS NOT NULL
		ON CONFLICT (user_id, game_id, event_type) WHERE event_type <> 'play_session'
		DO UPDATE SET occurred_on = EXCLUDED.occurred_on;
	ELSIF TG_OP = 'UPDATE' THEN
		-- 값이 생기거나 날짜가 바뀐 마일스톤만 upsert한다(같은 값을 다시 저장해도 이벤트를 건드리지 않는다).
		INSERT INTO public.game_play_events (user_id, game_id, event_type, occurred_on)
		SELECT NEW.user_id, NEW.game_id, m.event_type, m.new_on
		FROM (VALUES
			('play_started'::play_event_type, NEW.started_on, OLD.started_on),
			('ending_reached', NEW.cleared_on, OLD.cleared_on),
			('completed_100', NEW.perfected_on, OLD.perfected_on)
		) AS m(event_type, new_on, old_on)
		WHERE m.new_on IS NOT NULL AND m.new_on IS DISTINCT FROM m.old_on
		ON CONFLICT (user_id, game_id, event_type) WHERE event_type <> 'play_session'
		DO UPDATE SET occurred_on = EXCLUDED.occurred_on WHERE game_play_events.occurred_on IS DISTINCT FROM EXCLUDED.occurred_on;

		-- 날짜를 지우면 이벤트도 지운다.
		DELETE FROM public.game_play_events e
		USING (VALUES
			('play_started'::play_event_type, NEW.started_on, OLD.started_on),
			('ending_reached', NEW.cleared_on, OLD.cleared_on),
			('completed_100', NEW.perfected_on, OLD.perfected_on)
		) AS m(event_type, new_on, old_on)
		WHERE e.user_id = NEW.user_id AND e.game_id = NEW.game_id AND e.event_type = m.event_type AND m.new_on IS NULL AND m.old_on IS NOT NULL;
	ELSE
		DELETE FROM public.game_play_events
		WHERE user_id = OLD.user_id AND game_id = OLD.game_id
			AND event_type IN ('library_added', 'play_started', 'ending_reached', 'completed_100', 'play_session');
	END IF;
	RETURN NULL;
END;
$$;
--> statement-breakpoint

-- 평가: 처음 남기면 `rated`, 취소하면 지운다. 별점을 바꾸는 것은 이벤트가 아니다.
CREATE FUNCTION sync_rating_events() RETURNS trigger
	LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		INSERT INTO public.game_play_events (user_id, game_id, event_type, occurred_on, occurred_at)
		VALUES (NEW.user_id, NEW.game_id, 'rated', (NEW.created_at AT TIME ZONE 'Asia/Seoul')::date, NEW.created_at)
		ON CONFLICT (user_id, game_id, event_type) WHERE event_type <> 'play_session'
		DO UPDATE SET occurred_on = EXCLUDED.occurred_on, occurred_at = EXCLUDED.occurred_at;
	ELSE
		DELETE FROM public.game_play_events WHERE user_id = OLD.user_id AND game_id = OLD.game_id AND event_type = 'rated';
	END IF;
	RETURN NULL;
END;
$$;
--> statement-breakpoint

-- 리뷰: 쓰면 `reviewed`(비공개면 is_public = false), 지우면 지우고, 공개 범위를 바꾸면 따라 바꾼다.
CREATE FUNCTION sync_review_events() RETURNS trigger
	LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		INSERT INTO public.game_play_events (user_id, game_id, event_type, occurred_on, occurred_at, is_public)
		VALUES (NEW.user_id, NEW.game_id, 'reviewed', (NEW.created_at AT TIME ZONE 'Asia/Seoul')::date, NEW.created_at, NEW.visibility = 'public')
		ON CONFLICT (user_id, game_id, event_type) WHERE event_type <> 'play_session'
		DO UPDATE SET occurred_on = EXCLUDED.occurred_on, occurred_at = EXCLUDED.occurred_at, is_public = EXCLUDED.is_public;
	ELSIF TG_OP = 'UPDATE' THEN
		UPDATE public.game_play_events SET is_public = (NEW.visibility = 'public')
		WHERE user_id = NEW.user_id AND game_id = NEW.game_id AND event_type = 'reviewed' AND is_public IS DISTINCT FROM (NEW.visibility = 'public');
	ELSE
		DELETE FROM public.game_play_events WHERE user_id = OLD.user_id AND game_id = OLD.game_id AND event_type = 'reviewed';
	END IF;
	RETURN NULL;
END;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION sync_user_game_events() FROM PUBLIC;
--> statement-breakpoint

REVOKE ALL ON FUNCTION sync_rating_events() FROM PUBLIC;
--> statement-breakpoint

REVOKE ALL ON FUNCTION sync_review_events() FROM PUBLIC;
--> statement-breakpoint

-- 트리거를 먼저 걸고 채운다: CREATE TRIGGER의 잠금이 커밋까지 원본 테이블의 쓰기를 막아, 채우는 동안 바뀐 기록을 놓치지 않는다.
CREATE TRIGGER "user_games_sync_events" AFTER INSERT OR DELETE OR UPDATE OF "started_on", "cleared_on", "perfected_on" ON "user_games"
	FOR EACH ROW EXECUTE FUNCTION sync_user_game_events();
--> statement-breakpoint

CREATE TRIGGER "game_ratings_sync_events" AFTER INSERT OR DELETE ON "game_ratings"
	FOR EACH ROW EXECUTE FUNCTION sync_rating_events();
--> statement-breakpoint

CREATE TRIGGER "game_reviews_sync_events" AFTER INSERT OR DELETE OR UPDATE OF "visibility" ON "game_reviews"
	FOR EACH ROW EXECUTE FUNCTION sync_review_events();
--> statement-breakpoint

-- 기존 기록으로 이벤트를 채운다. `ON CONFLICT DO NOTHING`이라 다시 실행해도 안전하다(시험이 이 문장들을 그대로 실행한다).
-- backfill: library_added
INSERT INTO "game_play_events" ("user_id", "game_id", "event_type", "occurred_on", "occurred_at")
SELECT "user_id", "game_id", 'library_added', ("added_at" AT TIME ZONE 'Asia/Seoul')::date, "added_at" FROM "user_games"
ON CONFLICT ("user_id", "game_id", "event_type") WHERE "event_type" <> 'play_session' DO NOTHING;
--> statement-breakpoint

-- backfill: milestones
INSERT INTO "game_play_events" ("user_id", "game_id", "event_type", "occurred_on", "occurred_at")
SELECT ug."user_id", ug."game_id", m."event_type", m."on_date", ug."updated_at"
FROM "user_games" ug
CROSS JOIN LATERAL (VALUES ('play_started'::play_event_type, ug."started_on"), ('ending_reached', ug."cleared_on"), ('completed_100', ug."perfected_on")) AS m("event_type", "on_date")
WHERE m."on_date" IS NOT NULL
ON CONFLICT ("user_id", "game_id", "event_type") WHERE "event_type" <> 'play_session' DO NOTHING;
--> statement-breakpoint

-- backfill: rated
INSERT INTO "game_play_events" ("user_id", "game_id", "event_type", "occurred_on", "occurred_at")
SELECT "user_id", "game_id", 'rated', ("created_at" AT TIME ZONE 'Asia/Seoul')::date, "created_at" FROM "game_ratings"
ON CONFLICT ("user_id", "game_id", "event_type") WHERE "event_type" <> 'play_session' DO NOTHING;
--> statement-breakpoint

-- backfill: reviewed
INSERT INTO "game_play_events" ("user_id", "game_id", "event_type", "occurred_on", "occurred_at", "is_public")
SELECT "user_id", "game_id", 'reviewed', ("created_at" AT TIME ZONE 'Asia/Seoul')::date, "created_at", "visibility" = 'public' FROM "game_reviews"
ON CONFLICT ("user_id", "game_id", "event_type") WHERE "event_type" <> 'play_session' DO NOTHING;
--> statement-breakpoint

-- trigger_owner가 할 수 있는 일은 이벤트 행을 만들고(upsert에 쓰이는 열을 읽고) 날짜·공개 여부를 바꾸고 지우는 것뿐이다. 원본 테이블은 건드리지 않는다.
-- `ON CONFLICT DO UPDATE SET occurred_at = EXCLUDED.occurred_at`은 그 열을 **읽으므로** 쓰는 열(occurred_on·occurred_at·is_public)은 읽기 권한도 필요하다.
-- 플레이 기록의 시간·메모는 읽지도 못한다. game_play_events는 RLS가 켜져 있어 정책도 필요하다.
GRANT SELECT ("id", "user_id", "game_id", "event_type", "occurred_on", "occurred_at", "is_public") ON "game_play_events" TO trigger_owner;
--> statement-breakpoint

GRANT INSERT ("user_id", "game_id", "event_type", "occurred_on", "occurred_at", "is_public") ON "game_play_events" TO trigger_owner;
--> statement-breakpoint

GRANT UPDATE ("occurred_on", "occurred_at", "is_public") ON "game_play_events" TO trigger_owner;
--> statement-breakpoint

GRANT DELETE ON "game_play_events" TO trigger_owner;
--> statement-breakpoint

CREATE POLICY "game_play_events_select_sync" ON "game_play_events" FOR SELECT TO trigger_owner USING (true);
--> statement-breakpoint

CREATE POLICY "game_play_events_insert_sync" ON "game_play_events" FOR INSERT TO trigger_owner WITH CHECK (true);
--> statement-breakpoint

CREATE POLICY "game_play_events_update_sync" ON "game_play_events" FOR UPDATE TO trigger_owner USING (true) WITH CHECK (true);
--> statement-breakpoint

CREATE POLICY "game_play_events_delete_sync" ON "game_play_events" FOR DELETE TO trigger_owner USING (true);
--> statement-breakpoint

-- 함수 소유자를 trigger_owner로 바꾼다(0003·0005와 같은 방식: 필요한 동안만 SET·CREATE를 주고 바로 회수하며 INHERIT는 남긴다).
GRANT trigger_owner TO CURRENT_USER WITH SET TRUE;
--> statement-breakpoint

GRANT CREATE ON SCHEMA public TO trigger_owner;
--> statement-breakpoint

ALTER FUNCTION sync_user_game_events() OWNER TO trigger_owner;
--> statement-breakpoint

ALTER FUNCTION sync_rating_events() OWNER TO trigger_owner;
--> statement-breakpoint

ALTER FUNCTION sync_review_events() OWNER TO trigger_owner;
--> statement-breakpoint

REVOKE CREATE ON SCHEMA public FROM trigger_owner;
--> statement-breakpoint

REVOKE SET OPTION FOR trigger_owner FROM CURRENT_USER;
