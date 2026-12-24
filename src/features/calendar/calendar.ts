import type { Pool } from "pg";
import { NotInLibraryError } from "@/features/library/library";
import { GameNotFoundError } from "@/features/ratings/ratings";
import { addMonths, toDateKey, type DateKey } from "@/lib/calendar";
import { CALENDAR_EVENT_TYPES, type CalendarEventType, type DayEvents } from "@/lib/calendar-events";
import { isRealDate } from "@/lib/keyset";
import { runAsUser } from "@/server/db/with-user";

/** 달력을 보는 사용자. 세션의 인증 ID와 앱 프로필 ID가 모두 있어야 RLS를 통과한다. 달력은 본인의 기록만 보여 준다. */
export type CalendarUser = { authUserId: string; profileId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 쿼리의 날짜는 DB 캐스트가 받는 값만 쓴다(없는 날짜는 `::date`에서 실패해 요청이 오류로 끝난다). 호출하는 쪽이 먼저 거른다. */
function assertDate(...values: string[]) {
  for (const value of values) if (!isRealDate(value)) throw new RangeError(`invalid date: ${value}`);
}

/** 한 달의 첫날과 다음 달 첫날(`occurred_on >= first AND occurred_on < next`). */
function monthRange(year: number, month: number): [DateKey, DateKey] {
  const next = addMonths(year, month, 1);
  return [toDateKey(year, month, 1), toDateKey(next.year, next.month, 1)];
}

/**
 * 달력에 나오는 종류만 센다: `library_added`는 피드용이라 달력에서는 쓰지 않는다. 필터가 있으면 그 종류만 남긴다.
 * 종류 이름은 호출하는 쪽의 값이 아니라 이 파일의 목록(`CALENDAR_EVENT_TYPES`)과 맞는 것만 매개변수로 넘긴다.
 */
function typeFilter(types: CalendarEventType[]): string[] | null {
  const allowed = types.filter((type) => CALENDAR_EVENT_TYPES.includes(type));
  return allowed.length > 0 ? allowed : null;
}

/* ───────────────────────────── 월간 ───────────────────────────── */

export type MonthStats = {
  /** 종류별 건수(필터와 상관없이 그 달 전체). `play_session`은 플레이 기록 횟수다. */
  counts: Record<CalendarEventType, number>;
  /** 그 달 플레이 기록의 시간 합(분). */
  playMinutes: number;
};

export type MonthCalendar = {
  /** 날짜(YYYY-MM-DD)별 이벤트 종류별 건수. 필터가 있으면 그 종류만 담긴다. */
  days: Record<DateKey, DayEvents>;
  stats: MonthStats;
};

/**
 * 한 달의 달력(칸별 건수)과 월간 통계. 필요한 **한 달 범위만** 읽는다(`(user_id, occurred_on)` 인덱스). 통계는 필터와 상관없이 그 달 전체를 센다.
 */
export async function getMonthCalendar(pool: Pool, user: CalendarUser, year: number, month: number, types: CalendarEventType[] = []): Promise<MonthCalendar> {
  const [first, next] = monthRange(year, month);
  const { rows } = await runAsUser(pool, user, (_tx, client) =>
    client.query<{ day: string; event_type: CalendarEventType; n: number; minutes: number }>(
      `select to_char(occurred_on, 'YYYY-MM-DD') as day, event_type, count(*)::int as n, coalesce(sum(minutes), 0)::int as minutes
       from game_play_events
       where user_id = $1 and occurred_on >= $2::date and occurred_on < $3::date and event_type <> 'library_added'
       group by occurred_on, event_type`,
      [user.profileId, first, next],
    ),
  );

  const filter = typeFilter(types);
  const counts = Object.fromEntries(CALENDAR_EVENT_TYPES.map((type) => [type, 0])) as Record<CalendarEventType, number>;
  const days: Record<DateKey, DayEvents> = {};
  let playMinutes = 0;
  for (const row of rows) {
    counts[row.event_type] += row.n;
    // `minutes`는 플레이 기록에만 있다(제약 `game_play_events_session_fields`). 다른 종류의 합은 항상 0이라 종류를 가르지 않는다.
    playMinutes += row.minutes;
    if (filter && !filter.includes(row.event_type)) continue;
    (days[row.day] ??= {})[row.event_type] = row.n;
  }
  return { days, stats: { counts, playMinutes } };
}

/* ───────────────────────────── 일별 ───────────────────────────── */

export type DayEvent = {
  id: string;
  type: CalendarEventType;
  /** 직접 남긴 플레이 기록이라 지울 수 있다. */
  deletable: boolean;
  minutes: number | null;
  note: string | null;
  game: { id: string; slug: string; title: string; coverUrl: string | null; coverWidth: number | null; coverHeight: number | null };
};

type EventRow = {
  id: string;
  event_type: CalendarEventType;
  source: "derived" | "manual";
  minutes: number | null;
  note: string | null;
  game_id: string;
  slug: string;
  title: string;
  cover_url: string | null;
  cover_width: number | null;
  cover_height: number | null;
};

const EVENT_COLUMNS = `e.id, e.event_type, e.source, e.minutes, e.note, g.id as game_id, g.slug, coalesce(g.title_ko, g.title) as title, g.cover_url, g.cover_width, g.cover_height`;

const toDayEvent = (row: EventRow): DayEvent => ({
  id: row.id,
  type: row.event_type,
  deletable: row.source === "manual",
  minutes: row.minutes,
  note: row.note,
  game: { id: row.game_id, slug: row.slug, title: row.title, coverUrl: row.cover_url, coverWidth: row.cover_width, coverHeight: row.cover_height },
});

/** 하루의 기록(기록한 순서). 하루에 이 정도를 넘는 기록은 쓸 수 없는 범위라 상한만 둔다. */
export const DAY_EVENT_LIMIT = 200;

export async function getDayEvents(pool: Pool, user: CalendarUser, date: DateKey, types: CalendarEventType[] = []): Promise<DayEvent[]> {
  assertDate(date);
  const { rows } = await runAsUser(pool, user, (_tx, client) =>
    client.query<EventRow>(
      `select ${EVENT_COLUMNS}
       from game_play_events e join games g on g.id = e.game_id
       where e.user_id = $1 and e.occurred_on = $2::date and e.event_type <> 'library_added'
         and ($3::text[] is null or e.event_type::text = any($3))
       order by e.occurred_at, e.id
       limit ${DAY_EVENT_LIMIT}`,
      [user.profileId, date, typeFilter(types)],
    ),
  );
  return rows.map(toDayEvent);
}

/* ───────────────────────────── 연도별 ───────────────────────────── */

/** 한 해의 월별 이벤트 수(길이 12, 1월부터). 필터가 있으면 그 종류만 센다. */
export async function getYearOverview(pool: Pool, user: CalendarUser, year: number, types: CalendarEventType[] = []): Promise<number[]> {
  const first = toDateKey(year, 1, 1);
  const next = toDateKey(year + 1, 1, 1);
  const { rows } = await runAsUser(pool, user, (_tx, client) =>
    client.query<{ month: number; n: number }>(
      `select extract(month from occurred_on)::int as month, count(*)::int as n
       from game_play_events
       where user_id = $1 and occurred_on >= $2::date and occurred_on < $3::date and event_type <> 'library_added'
         and ($4::text[] is null or event_type::text = any($4))
       group by 1`,
      [user.profileId, first, next, typeFilter(types)],
    ),
  );
  const months = Array<number>(12).fill(0);
  for (const row of rows) months[row.month - 1] = row.n;
  return months;
}

/* ───────────────────────────── 기간별 엔딩 ───────────────────────────── */

export const MILESTONE_TYPES = ["ending_reached", "completed_100"] as const;
export type MilestoneType = (typeof MILESTONE_TYPES)[number];
export const MILESTONE_PAGE_SIZE = 30;

export type MilestoneItem = DayEvent & { on: DateKey };
export type MilestonePage = { items: MilestoneItem[]; nextCursor: string | null };

/** 키셋 커서: 마지막 항목의 (날짜, id). 날짜는 DB 캐스트가 받는 값이어야 한다. */
export function encodeMilestoneCursor(date: DateKey, id: string): string {
  return Buffer.from(JSON.stringify([date, id])).toString("base64url");
}

/** 형식이 틀리거나 없는 날짜를 담은 커서는 첫 페이지로 취급한다(오류로 끝내지 않는다). */
export function decodeMilestoneCursor(value: string | null | undefined): { date: DateKey; id: string } | null {
  if (!value || value.length > 200) return null;
  try {
    const [date, id] = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as unknown[];
    if (typeof date !== "string" || typeof id !== "string" || !isRealDate(date) || !UUID.test(id)) return null;
    return { date, id };
  } catch {
    return null;
  }
}

export type MilestoneQuery = { types?: MilestoneType[]; from: DateKey; to: DateKey; cursor?: string | null; limit?: number };

/**
 * 기간(시작일~종료일, 양끝 포함) 안의 엔딩·100% 기록을 최근 날짜순으로 읽는다. `from > to`이면 빈 목록이다.
 * 같은 날짜는 id로 순서를 고정해 끝까지 이어 읽어도 겹치거나 빠지지 않는다.
 */
export async function listMilestones(pool: Pool, user: CalendarUser, query: MilestoneQuery): Promise<MilestonePage> {
  assertDate(query.from, query.to);
  const limit = Math.min(Math.max(query.limit ?? MILESTONE_PAGE_SIZE, 1), 100);
  const types = (query.types ?? []).filter((type) => MILESTONE_TYPES.includes(type));
  const cursor = decodeMilestoneCursor(query.cursor);
  const { rows } = await runAsUser(pool, user, (_tx, client) =>
    client.query<EventRow & { on: string }>(
      `select ${EVENT_COLUMNS}, to_char(e.occurred_on, 'YYYY-MM-DD') as "on"
       from game_play_events e join games g on g.id = e.game_id
       where e.user_id = $1 and e.event_type::text = any($2)
         and e.occurred_on >= $3::date and e.occurred_on <= $4::date
         and ($5::date is null or (e.occurred_on, e.id) < ($5::date, $6::uuid))
       order by e.occurred_on desc, e.id desc
       limit $7`,
      [user.profileId, types.length > 0 ? types : [...MILESTONE_TYPES], query.from, query.to, cursor?.date ?? null, cursor?.id ?? null, limit + 1],
    ),
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map((row) => ({ ...toDayEvent(row), on: row.on })),
    nextCursor: rows.length > limit && last ? encodeMilestoneCursor(last.on, last.id) : null,
  };
}

/* ───────────────────────────── 플레이 기록 ───────────────────────────── */

export type PlaySessionInput = { gameId: string; date: DateKey; minutes: number; note: string | null };

/**
 * 내 라이브러리에 있는 게임의 플레이 기록을 남긴다(`play_session`, 직접 입력한 것). 라이브러리에 없는 게임이면 RLS가 막아 NotInLibraryError다.
 * 없는 게임도 같다: 삽입 정책이 `user_games` 행을 먼저 보기 때문에 FK 검사까지 가지 않는다(그래서 GameNotFoundError는 나오지 않는다).
 * 시간(1–1440분)·메모(1–200자)·날짜 범위는 DB 제약이 마지막 방어선이다.
 */
export async function addPlaySession(pool: Pool, user: CalendarUser, input: PlaySessionInput): Promise<string> {
  assertDate(input.date);
  return runAsUser(pool, user, async (_tx, client) => {
    try {
      // 라이브러리 행을 잠근다. 동시에 진행 중인 `라이브러리에서 제거`가 있으면 끝나기를 기다렸다가 거절하고, 이쪽이 먼저면 제거가
      // 기다렸다가 이 기록까지 지운다. 삽입 정책의 `exists`만으로는 커밋 전의 제거를 보지 못해 주인 없는 기록이 남는다.
      const owned = await client.query("select 1 from user_games where user_id = $1 and game_id = $2 for share", [user.profileId, input.gameId]);
      if (!owned.rowCount) throw new NotInLibraryError();
      const { rows } = await client.query<{ id: string }>(
        `insert into game_play_events (user_id, game_id, event_type, occurred_on, source, minutes, note)
         values ($1, $2, 'play_session', $3::date, 'manual', $4, $5) returning id`,
        [user.profileId, input.gameId, input.date, input.minutes, input.note],
      );
      return rows[0].id;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "42501") throw new NotInLibraryError(); // RLS: 내 라이브러리에 없는(또는 없는) 게임
      throw error;
    }
  });
}

/** 내가 남긴 플레이 기록을 지운다(파생 이벤트와 남의 기록은 RLS가 막아 지워지지 않는다). 지웠으면 true. */
export async function deletePlaySession(pool: Pool, user: CalendarUser, eventId: string): Promise<boolean> {
  return runAsUser(pool, user, async (_tx, client) => {
    // `user_id`·`source` 조건은 삭제 정책(`user_id = app_me() AND source = 'manual'`)과 겹친다. 정책이 틀어져도 남의 기록·파생 이벤트가 지워지지 않게 두는 이중 방어다.
    const { rowCount } = await client.query("delete from game_play_events where id = $1 and user_id = $2 and source = 'manual'", [eventId, user.profileId]);
    return (rowCount ?? 0) > 0;
  });
}

/** 선택 목록에 담는 게임 수의 상한. 라이브러리가 이보다 크면 이름순 앞쪽 500개만 고를 수 있다(드롭다운이 무한정 길어지지 않게 한 한계). */
export const LIBRARY_CHOICE_LIMIT = 500;

/** 플레이 기록을 남길 게임을 고르는 목록: 내 라이브러리의 게임을 이름순으로(최대 `LIBRARY_CHOICE_LIMIT`개). */
export async function listLibraryGameChoices(pool: Pool, user: CalendarUser): Promise<{ id: string; title: string }[]> {
  const { rows } = await runAsUser(pool, user, (_tx, client) =>
    client.query<{ id: string; title: string }>(
      `select g.id, coalesce(g.title_ko, g.title) as title
       from user_games ug join games g on g.id = ug.game_id
       where ug.user_id = $1
       order by lower(coalesce(g.title_ko, g.title)), g.id
       limit $2`,
      [user.profileId, LIBRARY_CHOICE_LIMIT],
    ),
  );
  return rows;
}

/* ───────────────────────────── 게임 추가하기(시작일) ───────────────────────────── */

export type StartResult = {
  /** 라이브러리에 새로 등록했다. */
  added: boolean;
  /** 시작일을 이 날짜로 채웠다(이미 시작일이 있거나 엔딩일이 그보다 앞서면 건드리지 않는다). */
  startedOnSet: boolean;
  /** 시작일은 비어 있지만 엔딩일이 이 날짜보다 앞서 채우지 않았다. */
  endedBefore?: true;
};

/**
 * 게임을 라이브러리에 등록하고 시작일을 그 날짜로 채운다(일별 기록의 `게임 추가하기`). 이미 라이브러리에 있으면 상태·진행도·메모 등은 건드리지
 * 않고, 시작일이 비어 있고 엔딩일과 어긋나지 않을 때만 채운다(엔딩일이 시작일보다 앞서면 DB 제약이 거절하는 값이다). 없는 게임이면 GameNotFoundError.
 */
export async function startGameOn(pool: Pool, user: CalendarUser, gameId: string, date: DateKey): Promise<StartResult> {
  assertDate(date);
  return runAsUser(pool, user, async (_tx, client) => {
    try {
      // 두 번 도는 것은 `이미 있음`을 본 직후에 다른 요청이 지운 경우뿐이다: 다시 등록한다.
      for (let attempt = 0; attempt < 2; attempt++) {
        const inserted = await client.query("insert into user_games (user_id, game_id, started_on) values ($1, $2, $3::date) on conflict (user_id, game_id) do nothing", [user.profileId, gameId, date]);
        if ((inserted.rowCount ?? 0) > 0) return { added: true, startedOnSet: true };
        // 행을 잠그고 읽은 값으로 판정한다. 잠그지 않으면 판정과 갱신 사이에 날짜가 바뀌어 다른 이유를 알리게 된다.
        const { rows } = await client.query<{ started: boolean; ended_before: boolean }>(
          `select started_on is not null as started, coalesce(cleared_on < $3::date, false) as ended_before
           from user_games where user_id = $1 and game_id = $2 for update`,
          [user.profileId, gameId, date],
        );
        const entry = rows[0];
        if (!entry) continue;
        if (entry.started) return { added: false, startedOnSet: false };
        if (entry.ended_before) return { added: false, startedOnSet: false, endedBefore: true };
        await client.query("update user_games set started_on = $3::date where user_id = $1 and game_id = $2", [user.profileId, gameId, date]);
        return { added: false, startedOnSet: true };
      }
      throw new Error("라이브러리 항목이 계속 바뀌어 게임을 추가하지 못했다");
    } catch (error) {
      if ((error as { code?: string }).code === "23503") throw new GameNotFoundError(); // FK: 없는 게임
      throw error;
    }
  });
}
