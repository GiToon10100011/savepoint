-- 팔로우(10단계). 승인 없는 단방향 관계다. PK(follower_id, followee_id)가 중복 팔로우를, CHECK가 자기 팔로우를 막는다.
-- 팔로워·팔로잉 수는 컬럼에 쌓지 않고 조회할 때 센다(아래 두 인덱스). 고칠 것이 없어 UPDATE 권한은 주지 않는다.

CREATE TABLE "user_follows" (
	"follower_id" uuid NOT NULL,
	"followee_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_follows_pkey" PRIMARY KEY ("follower_id", "followee_id"),
	CONSTRAINT "user_follows_follower_id_fkey" FOREIGN KEY ("follower_id") REFERENCES "profiles" ("id") ON DELETE CASCADE,
	CONSTRAINT "user_follows_followee_id_fkey" FOREIGN KEY ("followee_id") REFERENCES "profiles" ("id") ON DELETE CASCADE,
	CONSTRAINT "user_follows_not_self" CHECK ("follower_id" <> "followee_id")
);
--> statement-breakpoint

-- 팔로워 목록·수(최근 팔로우 순).
CREATE INDEX "user_follows_followee_idx" ON "user_follows" ("followee_id", "created_at" DESC, "follower_id");
--> statement-breakpoint

-- 팔로잉 목록·수.
CREATE INDEX "user_follows_follower_idx" ON "user_follows" ("follower_id", "created_at" DESC, "followee_id");
--> statement-breakpoint

-- RLS: 팔로우 관계는 공개다. 만들고 지우는 것은 팔로우하는 본인만이다.
ALTER TABLE "user_follows" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE POLICY "user_follows_select" ON "user_follows" FOR SELECT TO app_user USING (true);
--> statement-breakpoint

CREATE POLICY "user_follows_insert" ON "user_follows" FOR INSERT TO app_user WITH CHECK ("follower_id" = app_me());
--> statement-breakpoint

CREATE POLICY "user_follows_delete" ON "user_follows" FOR DELETE TO app_user USING ("follower_id" = app_me());
--> statement-breakpoint

GRANT SELECT, DELETE ON "user_follows" TO app_user;
--> statement-breakpoint

GRANT INSERT ("follower_id", "followee_id") ON "user_follows" TO app_user;
