import { randomUUID } from "node:crypto";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DAY_EVENT_LIMIT,
  LIBRARY_CHOICE_LIMIT,
  MILESTONE_PAGE_SIZE,
  addPlaySession,
  deletePlaySession,
  getDayEvents,
  getMonthCalendar,
  getYearOverview,
  listLibraryGameChoices,
  listMilestones,
  startGameOn,
  type CalendarUser,
} from "@/features/calendar/calendar";
import { NotInLibraryError } from "@/features/library/library";
import { GameNotFoundError } from "@/features/ratings/ratings";
import type { CalendarEventType } from "@/lib/calendar-events";
import { withVerifyFull } from "@/server/db/connection";
import { runAsUser } from "@/server/db/with-user";

// 앱과 같은 방식으로 접속한다: RLS가 적용되는 app_user, 풀링 연결. 동시 시험을 위해 연결을 여럿 둔다.
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
// 정리·준비 전용 소유자 연결. 기록 날짜·시각처럼 앱이 정할 수 없는 값을 시험 데이터로 정하려고 쓴다.
const admin = new Client({ connectionString: withVerifyFull(process.env.DATABASE_URL_ADMIN as string) });

const RUN = randomUUID().slice(0, 8);
const PREFIX = `cs-${RUN}-`;
let seq = 0;
const next = () => (seq++).toString(36);

async function makeUser(): Promise<CalendarUser> {
  const authUserId = `${PREFIX}${next()}`;
  const { rows } = await admin.query("insert into profiles (auth_user_id, handle, nickname) values ($1, $2, '기록자') returning id", [authUserId, `v${RUN}${next()}`]);
  return { authUserId, profileId: rows[0].id };
}

type GameFields = { title?: string; titleKo?: string; cover?: [string, number, number] };
async function makeGame(fields: GameFields = {}): Promise<string> {
  const { rows } = await admin.query(
    "insert into games (source, slug, title, title_ko, cover_url, cover_width, cover_height) values ('manual', $1, $2, $3, $4, $5, $6) returning id",
    [`${PREFIX}g${next()}`, fields.title ?? `Calendar ${RUN} ${next()}`, fields.titleKo ?? null, fields.cover?.[0] ?? null, fields.cover?.[1] ?? null, fields.cover?.[2] ?? null],
  );
  return rows[0].id;
}
const makeGames = (count: number) => Promise.all(Array.from({ length: count }, () => makeGame()));

type EventSeed = { on: string; minutes?: number; note?: string | null; isPublic?: boolean; at?: string };
/** 소유자 권한으로 기록을 직접 만든다(날짜·시각·공개 여부를 시험 데이터로 정한다). 플레이 기록만 직접 입력(`manual`)이다. */
async function seed(user: CalendarUser, game: string, type: CalendarEventType | "library_added", e: EventSeed): Promise<string> {
  const session = type === "play_session";
  const { rows } = await admin.query(
    `insert into game_play_events (user_id, game_id, event_type, occurred_on, occurred_at, source, minutes, note, is_public)
     values ($1, $2, $3, $4, coalesce($5::timestamptz, now()), $6, $7, $8, $9) returning id`,
    [user.profileId, game, type, e.on, e.at ?? null, session ? "manual" : "derived", session ? (e.minutes ?? 30) : null, session ? (e.note ?? null) : null, e.isPublic ?? true],
  );
  return rows[0].id;
}

const enter = (user: CalendarUser, game: string, fields: Record<string, string | null> = {}) => {
  const columns = ["user_id", "game_id", ...Object.keys(fields)];
  const values = [user.profileId, game, ...Object.values(fields)];
  return runAsUser(pool, user, (_t, c) => c.query(`insert into user_games (${columns.join(", ")}) values (${values.map((_, i) => `$${i + 1}`).join(", ")})`, values));
};

/** 날짜는 문자열로 읽는다(드라이버가 `date`를 서버 시간대의 Date로 바꾸면 하루가 어긋나 보일 수 있다). */
const entry = async (user: CalendarUser, game: string) =>
  (
    await admin.query(
      "select status, started_on::text as started_on, cleared_on::text as cleared_on, perfected_on::text as perfected_on, progress_percent, progress_text, playtime_minutes from user_games where user_id = $1 and game_id = $2",
      [user.profileId, game],
    )
  ).rows[0];
const eventRows = async (user: CalendarUser, game: string, type: string) =>
  (await admin.query("select * from game_play_events where user_id = $1 and game_id = $2 and event_type = $3", [user.profileId, game, type])).rows;

beforeAll(async () => {
  await admin.connect();
});

afterAll(async () => {
  await admin.query("delete from games where slug like $1", [`${PREFIX}%`]);
  await admin.query("delete from profiles where auth_user_id like $1", [`${PREFIX}%`]);
  await admin.end();
  await pool.end();
});

describe("getMonthCalendar", () => {
  it("칸별·종류별 건수와 월간 통계를 센다(라이브러리 등록은 달력에 나오지 않는다)", async () => {
    const [user, g] = [await makeUser(), await makeGames(4)];
    await seed(user, g[0], "ending_reached", { on: "2026-11-03" });
    await seed(user, g[1], "rated", { on: "2026-11-03" });
    await seed(user, g[0], "play_session", { on: "2026-11-03", minutes: 30 });
    await seed(user, g[0], "play_session", { on: "2026-11-03", minutes: 45 });
    await seed(user, g[3], "library_added", { on: "2026-11-03" });
    await seed(user, g[2], "play_started", { on: "2026-11-01" });
    await seed(user, g[0], "reviewed", { on: "2026-11-30" });
    const month = await getMonthCalendar(pool, user, 2026, 11);
    expect(month.days).toEqual({
      "2026-11-01": { play_started: 1 },
      "2026-11-03": { ending_reached: 1, rated: 1, play_session: 2 },
      "2026-11-30": { reviewed: 1 },
    });
    expect(month.stats).toEqual({ counts: { play_started: 1, ending_reached: 1, completed_100: 0, reviewed: 1, rated: 1, play_session: 2 }, playMinutes: 75 });
  });

  it("월간 플레이 시간은 서로 다른 날의 플레이 기록을 모두 더한다(다른 종류의 기록은 더하지 않는다)", async () => {
    const [user, g] = [await makeUser(), await makeGames(2)];
    await seed(user, g[0], "play_session", { on: "2026-11-02", minutes: 30 });
    await seed(user, g[1], "play_session", { on: "2026-11-09", minutes: 45 });
    await seed(user, g[0], "play_session", { on: "2026-11-20", minutes: 60 });
    await seed(user, g[1], "rated", { on: "2026-11-09" });
    await seed(user, g[1], "play_session", { on: "2026-12-01", minutes: 500 }); // 다음 달
    expect((await getMonthCalendar(pool, user, 2026, 11)).stats.playMinutes).toBe(135);
  });

  it("알 수 없는 종류는 걸러 낸다. 남는 종류가 없으면 필터 없음으로 읽는다", async () => {
    const [user, g] = [await makeUser(), await makeGames(2)];
    await seed(user, g[0], "ending_reached", { on: "2026-11-03" });
    await seed(user, g[1], "rated", { on: "2026-11-05" });
    const bogus = "no_such_type" as never;
    expect((await getMonthCalendar(pool, user, 2026, 11, [bogus])).days).toEqual({ "2026-11-03": { ending_reached: 1 }, "2026-11-05": { rated: 1 } });
    expect((await getMonthCalendar(pool, user, 2026, 11, [bogus, "rated"])).days).toEqual({ "2026-11-05": { rated: 1 } });
  });

  it("기록이 없는 달은 비어 있고 통계는 0이다", async () => {
    const user = await makeUser();
    expect(await getMonthCalendar(pool, user, 2026, 2)).toEqual({
      days: {},
      stats: { counts: { play_started: 0, ending_reached: 0, completed_100: 0, reviewed: 0, rated: 0, play_session: 0 }, playMinutes: 0 },
    });
  });

  it("그 달의 첫날과 마지막 날은 포함하고 앞뒤 달은 빼며, 12월·1월도 해를 넘어 어긋나지 않는다", async () => {
    const [user, g] = [await makeUser(), await makeGames(8)];
    const dates = ["2026-10-31", "2026-11-01", "2026-11-30", "2026-12-01", "2026-12-31", "2027-01-01", "2027-01-31", "2027-02-01"];
    for (const [i, on] of dates.entries()) await seed(user, g[i], "ending_reached", { on });
    const days = async (year: number, month: number) => Object.keys((await getMonthCalendar(pool, user, year, month)).days).sort();
    expect(await days(2026, 11)).toEqual(["2026-11-01", "2026-11-30"]);
    expect(await days(2026, 12)).toEqual(["2026-12-01", "2026-12-31"]);
    expect(await days(2027, 1)).toEqual(["2027-01-01", "2027-01-31"]);
    expect(await days(2027, 2)).toEqual(["2027-02-01"]);
  });

  it("다른 사용자의 기록은 공개여도 내 달력에 섞이지 않는다", async () => {
    const [me, other, g] = [await makeUser(), await makeUser(), await makeGames(2)];
    await seed(me, g[0], "ending_reached", { on: "2026-11-03" });
    await seed(other, g[0], "ending_reached", { on: "2026-11-03", isPublic: true });
    await seed(other, g[1], "rated", { on: "2026-11-04" });
    const mine = await getMonthCalendar(pool, me, 2026, 11);
    expect(mine.days).toEqual({ "2026-11-03": { ending_reached: 1 } });
    expect(mine.stats.counts.rated).toBe(0);
    expect((await getMonthCalendar(pool, other, 2026, 11)).days).toEqual({ "2026-11-03": { ending_reached: 1 }, "2026-11-04": { rated: 1 } });
  });

  it("비공개 기록(비공개 리뷰)도 내 달력에는 보인다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await seed(user, game, "reviewed", { on: "2026-11-03", isPublic: false });
    expect((await getMonthCalendar(pool, user, 2026, 11)).days).toEqual({ "2026-11-03": { reviewed: 1 } });
  });

  it("종류 필터는 칸만 줄이고 월간 통계는 그 달 전체를 센다", async () => {
    const [user, g] = [await makeUser(), await makeGames(4)];
    await seed(user, g[0], "ending_reached", { on: "2026-11-03" });
    await seed(user, g[1], "rated", { on: "2026-11-03" });
    await seed(user, g[2], "rated", { on: "2026-11-05" });
    await seed(user, g[3], "play_session", { on: "2026-11-07", minutes: 20 });
    const rated = await getMonthCalendar(pool, user, 2026, 11, ["rated"]);
    expect(rated.days).toEqual({ "2026-11-03": { rated: 1 }, "2026-11-05": { rated: 1 } });
    expect(rated.stats).toEqual({ counts: { play_started: 0, ending_reached: 1, completed_100: 0, reviewed: 0, rated: 2, play_session: 1 }, playMinutes: 20 });
    expect((await getMonthCalendar(pool, user, 2026, 11, ["ending_reached", "play_session"])).days).toEqual({ "2026-11-03": { ending_reached: 1 }, "2026-11-07": { play_session: 1 } });
    expect(Object.keys((await getMonthCalendar(pool, user, 2026, 11, [])).days)).toHaveLength(3); // 빈 필터 = 전체
  });
});

describe("getDayEvents", () => {
  it("그날의 기록만 기록한 순서(같은 시각이면 id 순)로 주고, 게임 정보와 지울 수 있는지를 함께 준다", async () => {
    const user = await makeUser();
    const [plain, korean, covered] = [await makeGame({ title: "Plain" }), await makeGame({ title: "Original", titleKo: "한글 제목" }), await makeGame({ title: "Covered", cover: ["https://img.example.com/c.jpg", 600, 800] })];
    const [late, early, tieA, tieB, session] = [
      await seed(user, plain, "ending_reached", { on: "2026-11-08", at: "2026-11-08T10:00:03Z" }),
      await seed(user, korean, "rated", { on: "2026-11-08", at: "2026-11-08T10:00:01Z" }),
      await seed(user, covered, "reviewed", { on: "2026-11-08", at: "2026-11-08T10:00:02Z" }),
      await seed(user, plain, "completed_100", { on: "2026-11-08", at: "2026-11-08T10:00:02Z" }),
      await seed(user, covered, "play_session", { on: "2026-11-08", at: "2026-11-08T10:00:04Z", minutes: 95, note: "보스전" }),
    ];
    await seed(user, korean, "ending_reached", { on: "2026-11-09" }); // 다른 날
    await seed(user, covered, "library_added", { on: "2026-11-08" }); // 달력에 나오지 않는 종류
    const events = await getDayEvents(pool, user, "2026-11-08");
    const ties = [tieA, tieB].sort();
    expect(events.map((e) => e.id)).toEqual([early, ...ties, late, session]);
    expect(events.find((e) => e.id === early)).toMatchObject({ type: "rated", deletable: false, minutes: null, note: null, game: { id: korean, title: "한글 제목", coverUrl: null, coverWidth: null, coverHeight: null } });
    expect(events.find((e) => e.id === late)?.game.title).toBe("Plain");
    expect(events.find((e) => e.id === session)).toMatchObject({
      type: "play_session",
      deletable: true,
      minutes: 95,
      note: "보스전",
      game: { id: covered, slug: expect.stringContaining(PREFIX), title: "Covered", coverUrl: "https://img.example.com/c.jpg", coverWidth: 600, coverHeight: 800 },
    });
  });

  it("종류 필터를 걸면 그 종류만 준다(빈 필터는 전체)", async () => {
    const [user, g] = [await makeUser(), await makeGames(3)];
    await seed(user, g[0], "ending_reached", { on: "2026-11-08" });
    await seed(user, g[1], "rated", { on: "2026-11-08" });
    await seed(user, g[2], "play_session", { on: "2026-11-08" });
    const types = async (filter: CalendarEventType[]) => (await getDayEvents(pool, user, "2026-11-08", filter)).map((e) => e.type).sort();
    expect(await types(["rated"])).toEqual(["rated"]);
    expect(await types(["ending_reached", "play_session"])).toEqual(["ending_reached", "play_session"]);
    expect(await types([])).toEqual(["ending_reached", "play_session", "rated"]);
  });

  it("알 수 없는 종류는 걸러 낸다. 남는 종류가 없으면 필터 없음으로 읽는다", async () => {
    const [user, g] = [await makeUser(), await makeGames(2)];
    await seed(user, g[0], "ending_reached", { on: "2026-11-08" });
    await seed(user, g[1], "rated", { on: "2026-11-08" });
    const types = async (filter: CalendarEventType[]) => (await getDayEvents(pool, user, "2026-11-08", filter)).map((e) => e.type).sort();
    const bogus = "no_such_type" as never;
    expect(await types([bogus])).toEqual(["ending_reached", "rated"]);
    expect(await types([bogus, "rated"])).toEqual(["rated"]);
  });

  it("다른 사용자의 기록은 공개여도 내 일별 목록에 섞이지 않는다", async () => {
    const [me, other, game] = [await makeUser(), await makeUser(), await makeGame()];
    await seed(other, game, "ending_reached", { on: "2026-11-08", isPublic: true });
    expect(await getDayEvents(pool, me, "2026-11-08")).toEqual([]);
    expect(await getDayEvents(pool, other, "2026-11-08")).toHaveLength(1);
  });

  it("실제 있는 날짜가 아니면 RangeError다(요청이 DB 오류로 끝나지 않는다)", async () => {
    const user = await makeUser();
    for (const date of ["2026-02-30", "2026-13-01", "1969-12-31", "2101-01-01", "2026-1-1", ""]) {
      await expect(getDayEvents(pool, user, date), date).rejects.toBeInstanceOf(RangeError);
    }
  });

  it("하루에 읽는 기록은 상한(200건)까지다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await admin.query(
      "insert into game_play_events (user_id, game_id, event_type, occurred_on, source, minutes) select $1, $2, 'play_session', '2026-11-08', 'manual', 1 from generate_series(1, $3::int)",
      [user.profileId, game, DAY_EVENT_LIMIT + 5],
    );
    expect(DAY_EVENT_LIMIT).toBe(200);
    expect(await getDayEvents(pool, user, "2026-11-08")).toHaveLength(200);
  });
});

describe("getYearOverview", () => {
  it("월별 건수를 12칸으로 주고 해의 경계(12월 31일·1월 1일)를 정확히 가른다", async () => {
    const [user, g] = [await makeUser(), await makeGames(8)];
    await seed(user, g[0], "ending_reached", { on: "2025-12-31" });
    await seed(user, g[1], "ending_reached", { on: "2026-01-01" });
    await seed(user, g[2], "rated", { on: "2026-01-31" });
    await seed(user, g[3], "play_session", { on: "2026-01-31" });
    await seed(user, g[4], "reviewed", { on: "2026-06-15" });
    await seed(user, g[5], "completed_100", { on: "2026-12-31" });
    await seed(user, g[6], "ending_reached", { on: "2027-01-01" });
    await seed(user, g[7], "library_added", { on: "2026-06-15" });
    expect(await getYearOverview(pool, user, 2026)).toEqual([3, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1]);
  });

  it("알 수 없는 종류는 걸러 낸다. 남는 종류가 없으면 필터 없음으로 읽는다", async () => {
    const [user, g] = [await makeUser(), await makeGames(2)];
    await seed(user, g[0], "ending_reached", { on: "2026-03-10" });
    await seed(user, g[1], "rated", { on: "2026-04-11" });
    const bogus = "no_such_type" as never;
    expect(await getYearOverview(pool, user, 2026, [bogus])).toEqual([0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(await getYearOverview(pool, user, 2026, [bogus, "rated"])).toEqual([0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("기록이 없는 해는 열두 칸이 모두 0이다", async () => {
    expect(await getYearOverview(pool, await makeUser(), 2026)).toEqual(Array(12).fill(0));
  });

  it("종류 필터를 걸면 그 종류만 센다. 다른 사용자의 기록은 섞이지 않는다", async () => {
    const [me, other, g] = [await makeUser(), await makeUser(), await makeGames(3)];
    await seed(me, g[0], "ending_reached", { on: "2026-03-10" });
    await seed(me, g[1], "rated", { on: "2026-03-11" });
    await seed(me, g[2], "rated", { on: "2026-04-11" });
    await seed(other, g[0], "rated", { on: "2026-03-12", isPublic: true });
    expect(await getYearOverview(pool, me, 2026, ["rated"])).toEqual([0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(await getYearOverview(pool, me, 2026, [])).toEqual([0, 0, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe("listMilestones", () => {
  async function setup() {
    const [user, g] = [await makeUser(), await makeGames(8)];
    const items = [
      { id: await seed(user, g[0], "ending_reached", { on: "2026-11-10" }), on: "2026-11-10", type: "ending_reached" },
      { id: await seed(user, g[1], "ending_reached", { on: "2026-11-10" }), on: "2026-11-10", type: "ending_reached" },
      { id: await seed(user, g[2], "completed_100", { on: "2026-11-10" }), on: "2026-11-10", type: "completed_100" },
      { id: await seed(user, g[3], "ending_reached", { on: "2026-11-09" }), on: "2026-11-09", type: "ending_reached" },
      { id: await seed(user, g[4], "completed_100", { on: "2026-11-05" }), on: "2026-11-05", type: "completed_100" },
      { id: await seed(user, g[5], "ending_reached", { on: "2026-10-01" }), on: "2026-10-01", type: "ending_reached" },
    ];
    await seed(user, g[6], "rated", { on: "2026-11-10" }); // 엔딩·100%가 아니다
    await seed(user, g[7], "library_added", { on: "2026-11-10" });
    // 최근 날짜순, 같은 날짜는 id 내림차순
    const expected = [...items].sort((a, b) => (a.on === b.on ? (a.id < b.id ? 1 : -1) : a.on < b.on ? 1 : -1));
    return { user, expected };
  }
  const range = { from: "2026-01-01", to: "2026-12-31" };

  it("엔딩·100% 기록만 최근 날짜순으로 주고, 같은 날짜는 id로 순서를 고정한다", async () => {
    const { user, expected } = await setup();
    const page = await listMilestones(pool, user, range);
    expect(page.items.map((i) => i.id)).toEqual(expected.map((i) => i.id));
    expect(page.items.map((i) => i.on)).toEqual(expected.map((i) => i.on));
    expect(page.items[0]).toMatchObject({ type: expected[0].type, deletable: false, game: { slug: expect.stringContaining(PREFIX) } });
    expect(page.nextCursor).toBeNull();
  });

  it("끝까지 이어 읽어도 겹치거나 빠지지 않고, 남은 개수가 한 쪽에 딱 맞으면 다음 쪽이 없다", async () => {
    const { user, expected } = await setup();
    const seen: string[] = [];
    const sizes: number[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i++) {
      const page: Awaited<ReturnType<typeof listMilestones>> = await listMilestones(pool, user, { ...range, limit: 2, cursor });
      seen.push(...page.items.map((item) => item.id));
      sizes.push(page.items.length);
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toEqual(expected.map((i) => i.id));
    expect(sizes).toEqual([2, 2, 2]);
    expect(cursor).toBeNull();
  });

  it("종류와 기간(양끝 포함)으로 좁힌다", async () => {
    const { user, expected } = await setup();
    const ids = async (query: Parameters<typeof listMilestones>[2]) => (await listMilestones(pool, user, query)).items.map((i) => i.id);
    const only = (type: string) => expected.filter((i) => i.type === type).map((i) => i.id);
    expect(await ids({ ...range, types: ["completed_100"] })).toEqual(only("completed_100"));
    expect(await ids({ ...range, types: ["ending_reached"] })).toEqual(only("ending_reached"));
    expect(await ids({ ...range, types: [] })).toEqual(expected.map((i) => i.id)); // 빈 필터 = 둘 다
    expect(await ids({ from: "2026-11-05", to: "2026-11-09" })).toEqual(expected.filter((i) => i.on >= "2026-11-05" && i.on <= "2026-11-09").map((i) => i.id));
    expect(await ids({ from: "2026-11-10", to: "2026-11-10" })).toHaveLength(3);
    expect(await ids({ from: "2026-10-02", to: "2026-11-04" })).toEqual([]);
  });

  it("엔딩·100%가 아닌 종류는 걸러 낸다. 남는 종류가 없으면 둘 다 읽는다", async () => {
    const { user, expected } = await setup();
    const ids = async (types: unknown[]) => (await listMilestones(pool, user, { ...range, types: types as never })).items.map((i) => i.id);
    expect(await ids(["rated"])).toEqual(expected.map((i) => i.id)); // 이 사용자에게는 같은 날 `rated`도 있지만 나오지 않는다
    expect(await ids(["rated", "completed_100"])).toEqual(expected.filter((i) => i.type === "completed_100").map((i) => i.id));
  });

  it("시작일이 종료일보다 늦으면 빈 목록이다", async () => {
    const { user } = await setup();
    expect(await listMilestones(pool, user, { from: "2026-12-31", to: "2026-01-01" })).toEqual({ items: [], nextCursor: null });
  });

  it("형식이 틀리거나 없는 날짜를 담은 커서는 첫 쪽으로 본다(오류로 끝나지 않는다)", async () => {
    const { user, expected } = await setup();
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const first = expected.slice(0, 2).map((i) => i.id);
    for (const cursor of ["garbage", "", "!!!", encode(["2026-02-30", randomUUID()]), encode(["2026-11-09", "not-a-uuid"]), encode(["2026-11-09"]), encode({ a: 1 }), encode([20261109, randomUUID()]), "A".repeat(500)]) {
      const page = await listMilestones(pool, user, { ...range, limit: 2, cursor });
      expect(page.items.map((i) => i.id), cursor.slice(0, 20)).toEqual(first);
    }
  });

  it("올바른 날짜·id 뒤에 값을 덧붙여 200자를 넘긴 커서는 첫 쪽으로 본다", async () => {
    const { user, expected } = await setup();
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const [at, ...rest] = expected;
    const short = encode([at.on, at.id, "x"]);
    const padded = encode([at.on, at.id, "x".repeat(300)]);
    expect(padded.length).toBeGreaterThan(200);
    expect(short.length).toBeLessThanOrEqual(200);
    const idsAfter = async (cursor: string) => (await listMilestones(pool, user, { ...range, cursor })).items.map((i) => i.id);
    expect(await idsAfter(short)).toEqual(rest.map((i) => i.id)); // 길이가 한도 안이면 커서로 읽는다(덧붙인 값은 무시)
    expect(await idsAfter(padded)).toEqual(expected.map((i) => i.id)); // 한도를 넘으면 첫 쪽
  });

  it("쪽 크기는 1–100으로 맞추고 기본은 30건이다", async () => {
    const { user } = await setup();
    expect((await listMilestones(pool, user, { ...range, limit: 0 })).items).toHaveLength(1);
    expect((await listMilestones(pool, user, { ...range, limit: -5 })).items).toHaveLength(1);

    const [big, count] = [await makeUser(), 101];
    await admin.query("insert into games (source, slug, title) select 'manual', $1::text || n, 'Bulk ' || n from generate_series(1, $2::int) n", [`${PREFIX}bulk${next()}-`, count]);
    await admin.query(
      `insert into game_play_events (user_id, game_id, event_type, occurred_on)
       select $1, id, 'ending_reached', date '2026-11-01' + (row_number() over (order by id))::int % 20 from games where slug like $2`,
      [big.profileId, `${PREFIX}bulk%`],
    );
    expect(MILESTONE_PAGE_SIZE).toBe(30);
    const byDefault = await listMilestones(pool, big, range);
    expect(byDefault.items).toHaveLength(30);
    expect(byDefault.nextCursor).not.toBeNull();
    const capped = await listMilestones(pool, big, { ...range, limit: 1000 });
    expect(capped.items).toHaveLength(100);
    expect(capped.nextCursor).not.toBeNull();
  });

  it("다른 사용자의 기록은 공개여도 섞이지 않는다", async () => {
    const [me, other, game] = [await makeUser(), await makeUser(), await makeGame()];
    await seed(other, game, "completed_100", { on: "2026-11-10", isPublic: true });
    expect((await listMilestones(pool, me, range)).items).toEqual([]);
    expect((await listMilestones(pool, other, range)).items).toHaveLength(1);
  });

  it("실제 있는 날짜가 아니면 RangeError다", async () => {
    const user = await makeUser();
    await expect(listMilestones(pool, user, { from: "2026-02-30", to: "2026-12-31" })).rejects.toBeInstanceOf(RangeError);
    await expect(listMilestones(pool, user, { from: "2026-01-01", to: "x" })).rejects.toBeInstanceOf(RangeError);
  });
});

describe("플레이 기록(addPlaySession·deletePlaySession)", () => {
  it("내 라이브러리의 게임에 남기면 달력·일별 목록에 나오고, 같은 날 여러 번 남길 수 있다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await enter(user, game);
    const first = await addPlaySession(pool, user, { gameId: game, date: "2026-11-08", minutes: 90, note: "보스전" });
    const second = await addPlaySession(pool, user, { gameId: game, date: "2026-11-08", minutes: 30, note: null });
    expect(first).not.toBe(second);
    const events = await getDayEvents(pool, user, "2026-11-08");
    expect(events.map((e) => e.id).sort()).toEqual([first, second].sort());
    expect(events.find((e) => e.id === first)).toMatchObject({ type: "play_session", deletable: true, minutes: 90, note: "보스전" });
    expect(events.find((e) => e.id === second)).toMatchObject({ minutes: 30, note: null });
    const month = await getMonthCalendar(pool, user, 2026, 11);
    expect(month.days["2026-11-08"]).toEqual({ play_session: 2 });
    expect(month.stats.playMinutes).toBe(120);
    expect((await eventRows(user, game, "play_session"))[0]).toMatchObject({ source: "manual", is_public: true });
  });

  it("남겨도 평가·리뷰는 생기지 않고 라이브러리의 날짜도 바뀌지 않는다(독립)", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await enter(user, game, { started_on: "2026-11-01" });
    await addPlaySession(pool, user, { gameId: game, date: "2026-11-08", minutes: 10, note: null });
    expect((await admin.query("select 1 from game_ratings where user_id = $1", [user.profileId])).rowCount).toBe(0);
    expect((await admin.query("select 1 from game_reviews where user_id = $1", [user.profileId])).rowCount).toBe(0);
    expect(await entry(user, game)).toMatchObject({ started_on: "2026-11-01", cleared_on: null });
  });

  it("라이브러리에 없는 게임이나 없는 게임에는 남길 수 없다(NotInLibraryError)", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await expect(addPlaySession(pool, user, { gameId: game, date: "2026-11-08", minutes: 10, note: null })).rejects.toBeInstanceOf(NotInLibraryError);
    await expect(addPlaySession(pool, user, { gameId: randomUUID(), date: "2026-11-08", minutes: 10, note: null })).rejects.toBeInstanceOf(NotInLibraryError);
    expect(await getDayEvents(pool, user, "2026-11-08")).toEqual([]);
  });

  it("남의 라이브러리에 있다고 내가 남길 수는 없다", async () => {
    const [owner, other, game] = [await makeUser(), await makeUser(), await makeGame()];
    await enter(owner, game);
    await expect(addPlaySession(pool, other, { gameId: game, date: "2026-11-08", minutes: 10, note: null })).rejects.toBeInstanceOf(NotInLibraryError);
  });

  it("파서를 거치지 않은 값이 DB 제약에 걸리면 오류로 올리고 아무것도 저장하지 않는다(마지막 방어선)", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await enter(user, game);
    const bad = [
      { minutes: 0, note: null },
      { minutes: 1441, note: null },
      { minutes: 10, note: "" },
      { minutes: 10, note: "가".repeat(201) },
    ];
    for (const over of bad) {
      await expect(addPlaySession(pool, user, { gameId: game, date: "2026-11-08", ...over }), JSON.stringify({ ...over, note: over.note?.length })).rejects.toMatchObject({ code: "23514" });
    }
    expect(await getDayEvents(pool, user, "2026-11-08")).toEqual([]);
  });

  it("실제 있는 날짜가 아니면 RangeError다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await enter(user, game);
    for (const date of ["2026-02-30", "1969-12-31", "2101-01-01", "x"]) {
      await expect(addPlaySession(pool, user, { gameId: game, date, minutes: 10, note: null }), date).rejects.toBeInstanceOf(RangeError);
    }
  });

  it("내가 남긴 기록은 지워지고(true), 이미 없으면 false다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await enter(user, game);
    const id = await addPlaySession(pool, user, { gameId: game, date: "2026-11-08", minutes: 10, note: null });
    expect(await deletePlaySession(pool, user, id)).toBe(true);
    expect(await getDayEvents(pool, user, "2026-11-08")).toEqual([]);
    expect(await deletePlaySession(pool, user, id)).toBe(false);
    expect(await deletePlaySession(pool, user, randomUUID())).toBe(false);
  });

  it("남의 기록과 자동으로 생긴 기록(엔딩 등)은 지우지 못한다", async () => {
    const [user, other, game] = [await makeUser(), await makeUser(), await makeGame()];
    await enter(other, game);
    const theirs = await addPlaySession(pool, other, { gameId: game, date: "2026-11-08", minutes: 10, note: null });
    const derived = await seed(user, game, "ending_reached", { on: "2026-11-08" });
    expect(await deletePlaySession(pool, user, theirs)).toBe(false);
    expect(await deletePlaySession(pool, user, derived)).toBe(false);
    expect(await getDayEvents(pool, other, "2026-11-08")).toHaveLength(1);
    expect(await getDayEvents(pool, user, "2026-11-08")).toHaveLength(1);
  });
});

describe("listLibraryGameChoices", () => {
  it("내 라이브러리의 게임만 이름순(대소문자 무시, 한글 제목 우선)으로 준다", async () => {
    const [user, other] = [await makeUser(), await makeUser()];
    const [banana, apple, cherry, korean, notMine] = [
      await makeGame({ title: "Banana" }),
      await makeGame({ title: "apple" }),
      await makeGame({ title: "Cherry" }),
      await makeGame({ title: "Zed", titleKo: "가나다" }),
      await makeGame({ title: "Aardvark" }),
    ];
    for (const game of [banana, apple, cherry, korean]) await enter(user, game);
    await enter(other, notMine);
    expect(await listLibraryGameChoices(pool, user)).toEqual([
      { id: apple, title: "apple" },
      { id: banana, title: "Banana" },
      { id: cherry, title: "Cherry" },
      { id: korean, title: "가나다" },
    ]);
    expect(await listLibraryGameChoices(pool, await makeUser())).toEqual([]);
  });

  it("라이브러리가 상한(500개)보다 커도 이름순 앞쪽 500개만 준다", async () => {
    const [user, total] = [await makeUser(), LIBRARY_CHOICE_LIMIT + 5];
    expect(LIBRARY_CHOICE_LIMIT).toBe(500);
    const slug = `${PREFIX}choice${next()}-`;
    await admin.query("insert into games (source, slug, title) select 'manual', $1::text || n, 'Choice ' || lpad(n::text, 4, '0') from generate_series(1, $2::int) n", [slug, total]);
    await admin.query("insert into user_games (user_id, game_id) select $1, id from games where slug like $2", [user.profileId, `${slug}%`]);
    const choices = await listLibraryGameChoices(pool, user);
    expect(choices).toHaveLength(LIBRARY_CHOICE_LIMIT);
    expect(choices[0].title).toBe("Choice 0001");
    expect(choices[choices.length - 1].title).toBe("Choice 0500");
  });
});

/** `user`의 트랜잭션이 `sql`을 실행해 잠금을 쥔 동안 `run`을 시작하고, `run`이 그 잠금을 기다리는 것을 확인한 뒤 커밋한다. */
/** `pid`의 잠금을 기다리는 백엔드가 생기면 true. 상대가 먼저 끝나면(`settled`) 막히지 않은 것이다. */
async function blocksAnother(pid: number, settled: () => boolean) {
  for (const deadline = Date.now() + 20_000; !settled() && Date.now() < deadline; ) {
    const blocked = await admin.query("select 1 from pg_stat_activity where $1::int = any(pg_blocking_pids(pid))", [pid]);
    if ((blocked.rowCount ?? 0) > 0) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

async function whileHolding(user: Awaited<ReturnType<typeof makeUser>>, sql: string, params: unknown[], run: () => Promise<unknown>) {
  let running: Promise<unknown> = Promise.resolve();
  let waited = false;
  await runAsUser(pool, user, async (_tx, client) => {
    await client.query(sql, params);
    let settled = false;
    running = run().then(
      (value) => value,
      (error: unknown) => error,
    );
    void running.then(() => (settled = true));
    // 먼저 끝나 버리면(잠금을 기다리지 않으면) 바로 빠져나와 `waited`가 false로 남는다.
    const pid = (await client.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0].pid;
    waited = await blocksAnother(pid, () => settled);
  });
  return { waited, result: await running };
}

describe("라이브러리 변경과 겹친 쓰기", () => {
  it("제거가 커밋되기 전에 들어온 기록은 제거를 기다렸다가 거절된다(남는 기록이 없다)", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await enter(user, game);
    const { waited, result } = await whileHolding(user, "delete from user_games where user_id = $1 and game_id = $2", [user.profileId, game], () =>
      addPlaySession(pool, user, { gameId: game, date: "2026-11-08", minutes: 30, note: null }),
    );
    expect(waited).toBe(true);
    expect(result).toBeInstanceOf(NotInLibraryError);
    expect(await eventRows(user, game, "play_session")).toEqual([]);
  });
});

/**
 * `startGameOn`이 라이브러리를 `after`번째로 건드린 직후에 다른 요청(`interfere`)을 끼워 넣는 풀. 그 요청이 끝나거나 잠금에 막힌 것이
 * 확인되면 이어 간다(막혔다는 것은 끼어들 틈이 없다는 뜻이다). `done`으로 끼어든 요청이 끝나기를 기다린다.
 */
function interleaved(after: number, interfere: () => Promise<unknown>) {
  let seen = 0;
  let other: Promise<unknown> = Promise.resolve();
  // 끼어든 요청이 `startGameOn`의 잠금에 막혔는가.
  let blocked = false;
  const wrapped = {
    connect: async () => {
      const client = await pool.connect();
      const query = async (text: unknown, params?: unknown[]) => {
        const result = await client.query(text as string, params);
        if (typeof text === "string" && text.includes("user_games") && ++seen === after) {
          let settled = false;
          other = interfere();
          const settle = () => (settled = true);
          void other.then(settle, settle);
          const { rows } = await client.query<{ pid: number }>("select pg_backend_pid() as pid");
          blocked = await blocksAnother(rows[0].pid, () => settled);
        }
        return result;
      };
      return { query, release: (error?: Error) => client.release(error) };
    },
  } as unknown as typeof pool;
  return { pool: wrapped, done: () => other, blocked: () => blocked };
}

describe("게임 추가 도중의 다른 요청", () => {
  it("`이미 있음`을 본 직후에 지워지면 다시 등록한다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await enter(user, game);
    const racing = interleaved(1, () => runAsUser(pool, user, (_t, c) => c.query("delete from user_games where user_id = $1 and game_id = $2", [user.profileId, game])));
    expect(await startGameOn(racing.pool, user, game, "2026-11-08")).toEqual({ added: true, startedOnSet: true });
    await racing.done();
  });

  it("시작일이 빈 항목을 읽은 뒤의 제거는 채우기가 끝날 때까지 기다린다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await enter(user, game);
    const racing = interleaved(2, () => runAsUser(pool, user, (_t, c) => c.query("delete from user_games where user_id = $1 and game_id = $2", [user.profileId, game])));
    expect(await startGameOn(racing.pool, user, game, "2026-11-08")).toEqual({ added: false, startedOnSet: true });
    expect(racing.blocked()).toBe(true);
    await racing.done();
  });

  it("시작일이 있어 건너뛴 뒤에 시작일이 지워져도 엔딩일 충돌로 알리지 않는다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await enter(user, game, { started_on: "2026-11-01" });
    const racing = interleaved(2, () => runAsUser(pool, user, (_t, c) => c.query("update user_games set started_on = null where user_id = $1 and game_id = $2", [user.profileId, game])));
    expect(await startGameOn(racing.pool, user, game, "2026-11-08")).toEqual({ added: false, startedOnSet: false });
    await racing.done();
  });
});

describe("startGameOn(게임 추가하기)", () => {
  it("라이브러리에 없으면 등록하고 시작일을 채운다. 시작 기록이 그날 생기고 등록 기록은 달력에 나오지 않는다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    expect(await startGameOn(pool, user, game, "2026-11-08")).toEqual({ added: true, startedOnSet: true });
    expect(await entry(user, game)).toMatchObject({ status: null, started_on: "2026-11-08", cleared_on: null, perfected_on: null });
    expect((await getDayEvents(pool, user, "2026-11-08")).map((e) => e.type)).toEqual(["play_started"]);
    expect(await eventRows(user, game, "library_added")).toHaveLength(1);
  });

  it("이미 있고 시작일이 비어 있으면 시작일만 채우고 다른 값은 건드리지 않는다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await enter(user, game, { status: "playing" });
    await admin.query("update user_games set progress_percent = 40, progress_text = '2장', playtime_minutes = 600 where user_id = $1 and game_id = $2", [user.profileId, game]);
    expect(await startGameOn(pool, user, game, "2026-11-08")).toEqual({ added: false, startedOnSet: true });
    expect(await entry(user, game)).toMatchObject({ status: "playing", started_on: "2026-11-08", progress_percent: 40, progress_text: "2장", playtime_minutes: 600 });
    expect(await eventRows(user, game, "play_started")).toHaveLength(1);
  });

  it("이미 시작일이 있으면 바꾸지 않는다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await enter(user, game, { started_on: "2026-10-01" });
    expect(await startGameOn(pool, user, game, "2026-11-08")).toEqual({ added: false, startedOnSet: false });
    expect(await getDayEvents(pool, user, "2026-11-08")).toEqual([]);
    expect(await getDayEvents(pool, user, "2026-10-01")).toHaveLength(1);
  });

  it("엔딩일이 그 날짜보다 앞서면 채우지 않고(제약이 거절하는 값이다), 같거나 뒤면 채운다", async () => {
    const [user, before, same, after] = [await makeUser(), await makeGame(), await makeGame(), await makeGame()];
    await enter(user, before, { cleared_on: "2026-11-01" });
    await enter(user, same, { cleared_on: "2026-11-08" });
    await enter(user, after, { cleared_on: "2026-11-20" });
    expect(await startGameOn(pool, user, before, "2026-11-08")).toEqual({ added: false, startedOnSet: false, endedBefore: true });
    expect(await startGameOn(pool, user, same, "2026-11-08")).toEqual({ added: false, startedOnSet: true });
    expect(await startGameOn(pool, user, after, "2026-11-08")).toEqual({ added: false, startedOnSet: true });
    expect((await entry(user, before)).started_on).toBeNull();
  });

  it("없는 게임이면 GameNotFoundError이고 실제 있는 날짜가 아니면 RangeError다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await expect(startGameOn(pool, user, randomUUID(), "2026-11-08")).rejects.toBeInstanceOf(GameNotFoundError);
    await expect(startGameOn(pool, user, game, "2026-02-30")).rejects.toBeInstanceOf(RangeError);
    expect(await entry(user, game)).toBeUndefined();
  });

  it("같은 게임을 동시에 여러 번 추가해도 한 건이고 모두 성공하며 등록은 한 번만 일어난다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => startGameOn(pool, user, game, "2026-11-08")));
    expect(results.filter((r) => r.status === "rejected")).toEqual([]);
    const values = results.map((r) => (r as PromiseFulfilledResult<{ added: boolean; startedOnSet: boolean }>).value);
    expect(values.filter((v) => v.added)).toHaveLength(1);
    expect((await admin.query("select 1 from user_games where user_id = $1 and game_id = $2", [user.profileId, game])).rowCount).toBe(1);
    expect(await eventRows(user, game, "play_started")).toHaveLength(1);
  });
});
