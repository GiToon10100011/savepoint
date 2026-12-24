import { pgTable, primaryKey, timestamp, uuid } from "drizzle-orm/pg-core";
import { profiles } from "./profiles";

/**
 * 팔로우([데이터 모델](../../../../docs/architecture/data-model.md)). 사용자당 상대당 한 건이다(PK).
 * 자기 팔로우 CHECK, RLS, 컬럼 권한, 인덱스는 `drizzle/0008_user_follows.sql`에 있다.
 */
export const userFollows = pgTable(
  "user_follows",
  {
    followerId: uuid("follower_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
    followeeId: uuid("followee_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "user_follows_pkey", columns: [t.followerId, t.followeeId] })],
);
