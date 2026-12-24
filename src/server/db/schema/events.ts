import { boolean, date, integer, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { games } from "./catalog";
import { profiles } from "./profiles";

/** 이벤트 종류. `lib/calendar-events.ts`의 종류와 같은 값이다(라이브러리 등록은 피드용이라 달력에서는 쓰지 않는다). */
export const playEventType = pgEnum("play_event_type", ["library_added", "play_started", "ending_reached", "completed_100", "rated", "reviewed", "play_session"]);

/** `derived`는 원본(라이브러리·평가·리뷰)에서 트리거가 만든 것, `manual`은 사용자가 직접 남긴 플레이 기록이다. */
export const eventSource = pgEnum("event_source", ["derived", "manual"]);

/**
 * 달력·피드 이벤트([데이터 모델 §4.4](../../../../docs/architecture/data-model.md)). 원본의 사본이 아니라 날짜별로 찾아보기 위한
 * 색인이다. 값 범위 CHECK, 마일스톤 유일 인덱스, RLS, 컬럼 권한, 동기화 트리거는 `drizzle/0006_calendar_events.sql`에 있고,
 * 여기는 타입이 있는 쿼리를 위한 정의다. 날짜(`occurred_on`)는 한국 날짜라 시각이 아니라 `YYYY-MM-DD` 문자열로 다룬다.
 */
export const gamePlayEvents = pgTable("game_play_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
  gameId: uuid("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
  eventType: playEventType("event_type").notNull(),
  occurredOn: date("occurred_on", { mode: "string" }).notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  source: eventSource("source").notNull().default("derived"),
  /** 플레이 기록의 시간(분). 다른 종류는 NULL. */
  minutes: integer("minutes"),
  /** 플레이 기록의 메모(1–200자). 다른 종류는 NULL. */
  note: text("note"),
  /** 비공개 리뷰의 이벤트는 false라 본인에게만 보인다. */
  isPublic: boolean("is_public").notNull().default(true),
});

export type GamePlayEvent = typeof gamePlayEvents.$inferSelect;
