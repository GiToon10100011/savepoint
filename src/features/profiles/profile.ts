import type { Pool, QueryResult, QueryResultRow } from "pg";
import { decodeReviewCursor, encodeReviewCursor } from "@/features/reviews/reviews";
import { addMonths, toDateKey, type DateKey } from "@/lib/calendar";
import type { CalendarEventType, DayEvents } from "@/lib/calendar-events";
import { storedToStars, type Stars } from "@/lib/rating";
import type { ReviewVisibility } from "@/lib/review";
import { runAsUser } from "@/server/db/with-user";
import { HANDLE_PATTERN } from "./handle";

/** 프로필을 보는 사람. 방문자는 null이다. */
export type ProfileViewer = { authUserId: string; profileId: string } | null;

export type PublicProfile = { id: string; handle: string; nickname: string; bio: string | null; avatarUrl: string | null };
export type ProfileStats = { rated: number; reviews: number; cleared: number; perfected: number };
export type GameRef = { id: string; slug: string; title: string; coverUrl: string | null; coverWidth: number | null; coverHeight: number | null };
export type RecentRating = { game: GameRef; stars: Stars };
export type ProfileReview = { id: string; game: GameRef; body: string; hasSpoiler: boolean; visibility: ReviewVisibility; createdAt: string; likeCount: number };
export type ProfileEvent = { id: string; type: CalendarEventType; date: DateKey; minutes: number | null; note: string | null; game: GameRef };

type GameRow = { game_id: string; slug: string; title: string; cover_url: string | null; cover_width: number | null; cover_height: number | null };

const GAME_COLUMNS = "g.id as game_id, g.slug, coalesce(g.title_ko, g.title) as title, g.cover_url, g.cover_width, g.cover_height";

const toGame = (row: GameRow): GameRef => ({
  id: row.game_id,
  slug: row.slug,
  title: row.title,
  coverUrl: row.cover_url,
  coverWidth: row.cover_width,
  coverHeight: row.cover_height,
});

/**
 * 본인이면 세션 컨텍스트로, 아니면 컨텍스트 없이 읽는다. 타인에게 감추는 조건은 쿼리가 직접 거르고 RLS가 한 번 더 막는다:
 * 컨텍스트 없는 연결은 비공개 행을 볼 수 없다.
 */
async function read<T extends QueryResultRow>(pool: Pool, viewer: ProfileViewer, profileId: string, sql: (mine: boolean) => string, params: unknown[]): Promise<T[]> {
  const mine = viewer?.profileId === profileId;
  const result: QueryResult<T> = mine
    ? await runAsUser(pool, viewer, (_tx, client) => client.query<T>(sql(true), params))
    : await pool.query<T>(sql(false), params);
  return result.rows;
}

/** 핸들은 URL에서 온다. 형식에 맞지 않으면 DB에 묻지 않고 없는 것으로 본다. */
export async function findProfileByHandle(pool: Pool, handle: string): Promise<PublicProfile | null> {
  const normalized = handle.toLowerCase();
  if (!HANDLE_PATTERN.test(normalized)) return null;
  const { rows } = await pool.query<{ id: string; handle: string; nickname: string; bio: string | null; avatar_url: string | null }>(
    "select id, handle, nickname, bio, avatar_url from profiles where handle = $1",
    [normalized],
  );
  const row = rows[0];
  return row ? { id: row.id, handle: row.handle, nickname: row.nickname, bio: row.bio, avatarUrl: row.avatar_url } : null;
}

export async function getProfileStats(pool: Pool, viewer: ProfileViewer, profileId: string): Promise<ProfileStats> {
  const [row] = await read<ProfileStats>(
    pool,
    viewer,
    profileId,
    (mine) => `select
      (select count(*)::int from game_ratings where user_id = $1) as rated,
      (select count(*)::int from game_reviews where user_id = $1 ${mine ? "" : "and visibility = 'public'"}) as reviews,
      (select count(*)::int from user_games where user_id = $1 and (cleared_on is not null or status in ('cleared', 'perfected'))) as cleared,
      (select count(*)::int from user_games where user_id = $1 and (perfected_on is not null or status = 'perfected')) as perfected`,
    [profileId],
  );
  return row;
}

export async function getRecentRatings(pool: Pool, profileId: string, limit = 6): Promise<RecentRating[]> {
  const { rows } = await pool.query<GameRow & { rating: number }>(
    `select ${GAME_COLUMNS}, rt.rating
     from game_ratings rt join games g on g.id = rt.game_id
     where rt.user_id = $1
     order by rt.updated_at desc, rt.game_id
     limit $2`,
    [profileId, limit],
  );
  return rows.map((row) => ({ game: toGame(row), stars: storedToStars(row.rating) }));
}

type ReviewRow = GameRow & { id: string; body: string; has_spoiler: boolean; visibility: ReviewVisibility; created_at: Date; created_text: string; like_count: number };

const REVIEW_SELECT = `select r.id, r.body, r.has_spoiler, r.visibility, r.created_at, r.created_at::text as created_text, r.like_count, ${GAME_COLUMNS}
  from game_reviews r join games g on g.id = r.game_id`;

const toReview = (row: ReviewRow): ProfileReview => ({
  id: row.id,
  game: toGame(row),
  body: row.body,
  hasSpoiler: row.has_spoiler,
  visibility: row.visibility,
  createdAt: row.created_at.toISOString(),
  likeCount: row.like_count,
});

export async function getRecentReviews(pool: Pool, viewer: ProfileViewer, profileId: string, limit = 3): Promise<ProfileReview[]> {
  const rows = await read<ReviewRow>(
    pool,
    viewer,
    profileId,
    (mine) => `${REVIEW_SELECT}
      where r.user_id = $1 ${mine ? "" : "and r.visibility = 'public'"}
      order by r.created_at desc, r.id desc
      limit $2`,
    [profileId, limit],
  );
  return rows.map(toReview);
}

/** 한 사람의 공개 리뷰를 최신순으로. 본인이 봐도 공개 목록이다. */
export async function listPublicReviewsByUser(pool: Pool, profileId: string, cursor?: string | null, limit = 10): Promise<{ items: ProfileReview[]; nextCursor: string | null }> {
  const keys = decodeReviewCursor(cursor, "recent");
  const { rows } = await pool.query<ReviewRow>(
    `${REVIEW_SELECT}
     where r.user_id = $1 and r.visibility = 'public'
       and ($2::timestamptz is null or (r.created_at, r.id) < ($2::timestamptz, $3::uuid))
     order by r.created_at desc, r.id desc
     limit $4`,
    [profileId, keys?.[0] ?? null, keys?.[1] ?? null, limit + 1],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toReview),
    nextCursor: rows.length > limit && last ? encodeReviewCursor([last.created_text, last.id]) : null,
  };
}

/** 타인에게 보이는 이벤트. 플레이 기록(시간·메모)은 본인만 본다. */
const visibleEvents = (mine: boolean) => (mine ? "" : "and e.is_public and e.event_type <> 'play_session'");

export async function getRecentPlayEvents(pool: Pool, viewer: ProfileViewer, profileId: string, limit = 5): Promise<ProfileEvent[]> {
  const rows = await read<GameRow & { id: string; event_type: CalendarEventType; on: DateKey; minutes: number | null; note: string | null }>(
    pool,
    viewer,
    profileId,
    (mine) => `select e.id, e.event_type, to_char(e.occurred_on, 'YYYY-MM-DD') as "on", e.minutes, e.note, ${GAME_COLUMNS}
      from game_play_events e join games g on g.id = e.game_id
      where e.user_id = $1 and e.event_type <> 'library_added' ${visibleEvents(mine)}
      order by e.occurred_at desc, e.id desc
      limit $2`,
    [profileId, limit],
  );
  return rows.map((row) => ({ id: row.id, type: row.event_type, date: row.on, minutes: row.minutes, note: row.note, game: toGame(row) }));
}

/** 한 달의 날짜별 이벤트 종류별 건수. */
export async function getPlayMonth(pool: Pool, viewer: ProfileViewer, profileId: string, year: number, month: number): Promise<Record<DateKey, DayEvents>> {
  const next = addMonths(year, month, 1);
  const rows = await read<{ day: DateKey; event_type: CalendarEventType; n: number }>(
    pool,
    viewer,
    profileId,
    (mine) => `select to_char(e.occurred_on, 'YYYY-MM-DD') as day, e.event_type, count(*)::int as n
      from game_play_events e
      where e.user_id = $1 and e.occurred_on >= $2::date and e.occurred_on < $3::date and e.event_type <> 'library_added' ${visibleEvents(mine)}
      group by e.occurred_on, e.event_type`,
    [profileId, toDateKey(year, month, 1), toDateKey(next.year, next.month, 1)],
  );
  const days: Record<DateKey, DayEvents> = {};
  for (const row of rows) (days[row.day] ??= {})[row.event_type] = row.n;
  return days;
}
