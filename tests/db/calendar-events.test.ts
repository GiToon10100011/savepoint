import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { getTableColumns } from "drizzle-orm";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withVerifyFull } from "@/server/db/connection";
import { gamePlayEvents } from "@/server/db/schema";
import { runAsUser } from "@/server/db/with-user";

// 앱과 같은 방식으로 접속한다: RLS가 적용되는 app_user, 풀링 연결.
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 6 });
// 정리·준비·검증 전용 소유자 연결(RLS 없이 실제 행을 확인하고, 앱이 정할 수 없는 시각을 시험 데이터로 정한다).
const admin = new Client({ connectionString: withVerifyFull(process.env.DATABASE_URL_ADMIN as string) });

const RUN = randomUUID().slice(0, 8);
const PREFIX = `ce-${RUN}-`;
let seq = 0;
const next = () => (seq++).toString(36);

/** mulberry32. `Math.imul`로 32비트 곱셈이 정확해서 하위 비트까지 고르게 섞인다. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type User = { authUserId: string; profileId: string };

async function makeUser(): Promise<User> {
  const authUserId = `${PREFIX}${next()}`;
  const { rows } = await admin.query("insert into profiles (auth_user_id, handle, nickname) values ($1, $2, '기록자') returning id", [authUserId, `c${RUN}${next()}`]);
  return { authUserId, profileId: rows[0].id };
}

async function makeGame(): Promise<string> {
  const { rows } = await admin.query("insert into games (source, slug, title) values ('manual', $1, $2) returning id", [`${PREFIX}g${next()}`, `Calendar ${RUN} ${next()}`]);
  return rows[0].id;
}

/* ───────── 그 사용자의 세션으로 하는 일(앱이 쓰는 권한 경로와 같다) ───────── */

const lib = (user: User, game: string, fields: Record<string, string | null> = {}) => {
  const columns = ["user_id", "game_id", ...Object.keys(fields)];
  const values = [user.profileId, game, ...Object.values(fields)];
  return runAsUser(pool, user, (_t, c) => c.query(`insert into user_games (${columns.join(", ")}) values (${values.map((_, i) => `$${i + 1}`).join(", ")})`, values));
};
const setEntry = (user: User, game: string, set: Record<string, string | null>) => {
  const names = Object.keys(set);
  return runAsUser(pool, user, (_t, c) =>
    c.query(`update user_games set ${names.map((n, i) => `${n} = $${i + 1}`).join(", ")} where user_id = $${names.length + 1} and game_id = $${names.length + 2}`, [...Object.values(set), user.profileId, game]),
  );
};
const unlib = (user: User, game: string) => runAsUser(pool, user, (_t, c) => c.query("delete from user_games where user_id = $1 and game_id = $2", [user.profileId, game]));

const rate = (user: User, game: string, rating = 8) => runAsUser(pool, user, (_t, c) => c.query("insert into game_ratings (user_id, game_id, rating) values ($1, $2, $3)", [user.profileId, game, rating]));
const reRate = (user: User, game: string, rating: number) => runAsUser(pool, user, (_t, c) => c.query("update game_ratings set rating = $3 where user_id = $1 and game_id = $2", [user.profileId, game, rating]));
const unrate = (user: User, game: string) => runAsUser(pool, user, (_t, c) => c.query("delete from game_ratings where user_id = $1 and game_id = $2", [user.profileId, game]));

const review = (user: User, game: string, visibility: "public" | "private" = "public") =>
  runAsUser(pool, user, (_t, c) => c.query("insert into game_reviews (user_id, game_id, body, visibility) values ($1, $2, '리뷰', $3)", [user.profileId, game, visibility]));
const setVisibility = (user: User, game: string, visibility: "public" | "private") =>
  runAsUser(pool, user, (_t, c) => c.query("update game_reviews set visibility = $3 where user_id = $1 and game_id = $2", [user.profileId, game, visibility]));
const editReview = (user: User, game: string, body: string) => runAsUser(pool, user, (_t, c) => c.query("update game_reviews set body = $3 where user_id = $1 and game_id = $2", [user.profileId, game, body]));
const unreview = (user: User, game: string) => runAsUser(pool, user, (_t, c) => c.query("delete from game_reviews where user_id = $1 and game_id = $2", [user.profileId, game]));

const session = (user: User, game: string, over: Partial<{ on: string; minutes: number; note: string | null; as: string }> = {}) =>
  runAsUser(pool, user, (_t, c) =>
    c.query<{ id: string }>(
      "insert into game_play_events (user_id, game_id, event_type, occurred_on, source, minutes, note) values ($1, $2, 'play_session', $3, 'manual', $4, $5) returning id",
      [over.as ?? user.profileId, game, over.on ?? "2026-05-01", over.minutes ?? 90, over.note ?? null],
    ),
  );

/* ───────── 소유자 연결로 읽는다(RLS 없이 실제 행) ───────── */

type Row = { id: string; event_type: string; on: string; is_public: boolean; source: string; minutes: number | null; note: string | null; occurred_at: Date; xmin: string };
const events = async (user: User, game?: string): Promise<Row[]> =>
  (
    await admin.query(
      `select id, event_type, to_char(occurred_on, 'YYYY-MM-DD') as "on", is_public, source, minutes, note, occurred_at, xmin::text as xmin
       from game_play_events where user_id = $1 ${game ? "and game_id = $2" : ""} order by event_type, occurred_on, id`,
      game ? [user.profileId, game] : [user.profileId],
    )
  ).rows;
const typesOf = async (user: User, game: string) => (await events(user, game)).map((e) => e.event_type).sort();
const one = async (user: User, game: string, type: string) => (await events(user, game)).find((e) => e.event_type === type);
const seoulToday = async () => (await admin.query("select to_char((now() at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as d")).rows[0].d as string;

/** 그 사용자(null이면 세션 없는 방문자)의 눈에 보이는 `owner`의 이벤트 종류. */
async function visibleTypes(viewer: User | null, owner: User, game: string): Promise<string[]> {
  const sql = "select event_type from game_play_events where user_id = $1 and game_id = $2 order by event_type";
  const params = [owner.profileId, game];
  const { rows } = viewer ? await runAsUser(pool, viewer, (_t, c) => c.query<{ event_type: string }>(sql, params)) : await pool.query<{ event_type: string }>(sql, params);
  return rows.map((r) => r.event_type);
}

beforeAll(async () => {
  await admin.connect();
});

afterAll(async () => {
  // 게임·프로필을 지우면 원본과 이벤트가 함께 지워진다(ON DELETE CASCADE).
  await admin.query("delete from games where slug like $1", [`${PREFIX}%`]);
  await admin.query("delete from profiles where auth_user_id like $1", [`${PREFIX}%`]);
  await admin.end();
  await pool.end();
});

const RLS = { code: "42501", message: expect.stringMatching(/row-level security/) };
const PRIVILEGE = { code: "42501", message: expect.stringMatching(/^permission denied/) };

describe("스키마와 제약", () => {
  it("Drizzle 정의의 컬럼이 실제 테이블과 같다(어긋남 감지)", async () => {
    const { rows } = await admin.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'game_play_events'");
    expect(Object.values(getTableColumns(gamePlayEvents)).map((c) => c.name).sort()).toEqual(rows.map((r) => r.column_name).sort());
  });

  /** 제약을 시험하려고 소유자 권한으로 직접 넣는다(트리거가 아닌 경로). */
  const insert = async (over: Record<string, unknown>) => {
    const user = await makeUser();
    const game = await makeGame();
    const row = { user_id: user.profileId, game_id: game, event_type: "play_session", occurred_on: "2026-05-01", source: "manual", minutes: 60, note: null, ...over };
    const names = Object.keys(row);
    return admin.query(`insert into game_play_events (${names.join(", ")}) values (${names.map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(row));
  };

  it("플레이 기록만 manual이고, 나머지 종류는 derived다", async () => {
    await expect(insert({ source: "derived" })).rejects.toMatchObject({ code: "23514", constraint: "game_play_events_source_matches_type" });
    await expect(insert({ event_type: "rated", source: "manual", minutes: null })).rejects.toMatchObject({ code: "23514", constraint: "game_play_events_source_matches_type" });
    await insert({ event_type: "rated", source: "derived", minutes: null });
  });

  it("플레이 기록의 시간은 1분–24시간이고, 다른 종류에는 시간·메모가 없다", async () => {
    for (const minutes of [0, -5, 1441]) await expect(insert({ minutes }), String(minutes)).rejects.toMatchObject({ code: "23514", constraint: "game_play_events_session_fields" });
    await expect(insert({ minutes: null })).rejects.toMatchObject({ code: "23514", constraint: "game_play_events_session_fields" });
    await insert({ minutes: 1 });
    await insert({ minutes: 1440 });
    await expect(insert({ event_type: "rated", source: "derived", minutes: 30 })).rejects.toMatchObject({ code: "23514", constraint: "game_play_events_session_fields" });
    await expect(insert({ event_type: "reviewed", source: "derived", minutes: null, note: "메모" })).rejects.toMatchObject({ code: "23514", constraint: "game_play_events_session_fields" });
  });

  it("메모는 1–200자다(빈 문자열은 두지 않는다)", async () => {
    await expect(insert({ note: "" })).rejects.toMatchObject({ code: "23514", constraint: "game_play_events_note_length" });
    await expect(insert({ note: "가".repeat(201) })).rejects.toMatchObject({ code: "23514", constraint: "game_play_events_note_length" });
    await insert({ note: "가".repeat(200) });
  });

  it("날짜는 1970–2100년만 받는다", async () => {
    for (const occurred_on of ["1969-12-31", "2101-01-01"]) await expect(insert({ occurred_on }), occurred_on).rejects.toMatchObject({ code: "23514", constraint: "game_play_events_date_range" });
    await insert({ occurred_on: "1970-01-01" });
    await insert({ occurred_on: "2100-12-31" });
  });

  it("마일스톤은 사용자·게임·종류마다 하나이고, 플레이 기록은 같은 날 여러 번 남길 수 있다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    const base = { user_id: user.profileId, game_id: game, occurred_on: "2026-05-01" };
    await admin.query("insert into game_play_events (user_id, game_id, event_type, occurred_on) values ($1, $2, 'rated', $3)", [base.user_id, base.game_id, base.occurred_on]);
    await expect(admin.query("insert into game_play_events (user_id, game_id, event_type, occurred_on) values ($1, $2, 'rated', $3)", [base.user_id, base.game_id, base.occurred_on])).rejects.toMatchObject({
      code: "23505",
      constraint: "game_play_events_milestone_unique",
    });
    for (let i = 0; i < 3; i += 1) {
      await admin.query("insert into game_play_events (user_id, game_id, event_type, occurred_on, source, minutes) values ($1, $2, 'play_session', $3, 'manual', 30)", [base.user_id, base.game_id, base.occurred_on]);
    }
    expect((await events(user, game)).filter((e) => e.event_type === "play_session")).toHaveLength(3);
  });
});

describe("라이브러리에서 파생", () => {
  it("등록하면 library_added가 생기고, 날짜는 한국 시간 기준이다(UTC로 자르면 하루 틀린다)", async () => {
    const [user, game, other] = [await makeUser(), await makeGame(), await makeGame()];
    // 한국 2026-03-02 01:00(= UTC 3월 1일 16:00)과 한국 3월 1일 23:59:59(= UTC 14:59:59). 등록 시각은 앱이 정할 수 없어 소유자 권한으로 넣는다.
    await admin.query("insert into user_games (user_id, game_id, added_at) values ($1, $2, '2026-03-01T16:00:00Z'), ($1, $3, '2026-03-01T14:59:59Z')", [user.profileId, game, other]);
    expect(await one(user, game, "library_added")).toMatchObject({ on: "2026-03-02", source: "derived", is_public: true });
    expect(await one(user, other, "library_added")).toMatchObject({ on: "2026-03-01" });
  });

  it("등록과 동시에 입력한 시작일·엔딩일·100% 달성일도 달력에 나타난다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await lib(user, game, { status: "perfected", started_on: "2026-04-01", cleared_on: "2026-04-10", perfected_on: "2026-04-20" });
    expect(await typesOf(user, game)).toEqual(["completed_100", "ending_reached", "library_added", "play_started"]);
    expect(await one(user, game, "play_started")).toMatchObject({ on: "2026-04-01" });
    expect(await one(user, game, "ending_reached")).toMatchObject({ on: "2026-04-10" });
    expect(await one(user, game, "completed_100")).toMatchObject({ on: "2026-04-20" });
  });

  it("날짜가 없으면 library_added만 있다. 상태·진행도·마지막 플레이일을 바꿔도 이벤트는 늘지 않는다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await lib(user, game);
    expect(await typesOf(user, game)).toEqual(["library_added"]);
    await setEntry(user, game, { status: "playing", progress_text: "챕터 3" });
    await setEntry(user, game, { status: "cleared" });
    expect(await typesOf(user, game)).toEqual(["library_added"]);
  });

  it("날짜를 기록하면 이벤트가 생기고, 바꾸면 따라 바뀌고, 지우면 사라진다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await lib(user, game);
    await setEntry(user, game, { started_on: "2026-05-01" });
    const created = await one(user, game, "play_started");
    expect(created).toMatchObject({ on: "2026-05-01", source: "derived" });

    await setEntry(user, game, { started_on: "2026-05-03" });
    const moved = await one(user, game, "play_started");
    expect(moved).toMatchObject({ id: created!.id, on: "2026-05-03" }); // 같은 이벤트의 날짜만 바뀐다
    expect(moved!.occurred_at).toEqual(created!.occurred_at); // 피드 순서는 처음 기록한 때 그대로다

    await setEntry(user, game, { started_on: null });
    expect(await one(user, game, "play_started")).toBeUndefined();
    expect(await typesOf(user, game)).toEqual(["library_added"]);
  });

  it("같은 값을 다시 저장해도 이벤트를 건드리지 않는다(저장 폼이 모든 칸을 보낸다)", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await lib(user, game);
    await setEntry(user, game, { started_on: "2026-05-01", cleared_on: "2026-05-02" });
    const before = await events(user, game);
    await setEntry(user, game, { started_on: "2026-05-01", cleared_on: "2026-05-02", status: "cleared" });
    const after = await events(user, game);
    expect(after.map((e) => e.xmin)).toEqual(before.map((e) => e.xmin)); // 행이 갱신되지 않았다
    expect(after).toEqual(before);
  });

  it("세 날짜는 서로 독립이다: 하나를 바꾸거나 지워도 다른 이벤트는 그대로다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await lib(user, game, { started_on: "2026-05-01", cleared_on: "2026-05-02", perfected_on: "2026-05-03" });
    await setEntry(user, game, { cleared_on: null });
    expect(await typesOf(user, game)).toEqual(["completed_100", "library_added", "play_started"]);
    await setEntry(user, game, { started_on: "2026-04-30" });
    expect(await one(user, game, "completed_100")).toMatchObject({ on: "2026-05-03" });
  });

  it("엔딩일을 기록해도 평가·리뷰 이벤트는 생기지 않는다(독립)", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await lib(user, game, { started_on: "2026-05-01", cleared_on: "2026-05-02", perfected_on: "2026-05-03" });
    expect((await typesOf(user, game)).filter((t) => t === "rated" || t === "reviewed")).toEqual([]);
  });

  it("라이브러리에서 지우면 라이브러리 유래 이벤트와 플레이 기록은 사라지고, 평가·리뷰 이벤트는 남는다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await lib(user, game, { started_on: "2026-05-01", cleared_on: "2026-05-02" });
    await session(user, game);
    await rate(user, game);
    await review(user, game);
    expect(await typesOf(user, game)).toEqual(["ending_reached", "library_added", "play_session", "play_started", "rated", "reviewed"]);
    await unlib(user, game);
    expect(await typesOf(user, game)).toEqual(["rated", "reviewed"]);
  });

  it("지운 뒤 다시 등록하면 이벤트가 새로 생긴다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await lib(user, game);
    const first = await one(user, game, "library_added");
    await unlib(user, game);
    await lib(user, game);
    const second = await one(user, game, "library_added");
    expect(second!.id).not.toBe(first!.id);
  });
});

describe("평가에서 파생", () => {
  it("처음 평가하면 rated가 생기고 취소하면 사라지며, 별점을 바꾸는 것은 이벤트가 아니다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await rate(user, game, 6);
    const created = await one(user, game, "rated");
    expect(created).toMatchObject({ on: await seoulToday(), source: "derived", is_public: true });
    await reRate(user, game, 10);
    expect(await events(user, game)).toEqual([created]); // 같은 행, 갱신 없음
    await unrate(user, game);
    expect(await typesOf(user, game)).toEqual([]);
    await rate(user, game, 4);
    expect((await one(user, game, "rated"))!.id).not.toBe(created!.id); // 다시 평가하면 새 이벤트
  });

  it("평가 날짜는 한국 시간 기준이다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await admin.query("insert into game_ratings (user_id, game_id, rating, created_at) values ($1, $2, 8, '2026-03-01T16:30:00Z')", [user.profileId, game]);
    expect(await one(user, game, "rated")).toMatchObject({ on: "2026-03-02" });
  });

  it("평가는 라이브러리 이벤트를 만들지 않고, 라이브러리에서 지워도 평가 이벤트는 남는다(독립)", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await rate(user, game);
    expect(await typesOf(user, game)).toEqual(["rated"]);
    await lib(user, game);
    await unlib(user, game);
    expect(await typesOf(user, game)).toEqual(["rated"]);
  });
});

describe("리뷰에서 파생", () => {
  it("공개 리뷰는 공개 이벤트, 비공개 리뷰는 비공개 이벤트다", async () => {
    const [user, game, other] = [await makeUser(), await makeGame(), await makeGame()];
    await review(user, game, "public");
    await review(user, other, "private");
    expect(await one(user, game, "reviewed")).toMatchObject({ is_public: true, source: "derived", on: await seoulToday() });
    expect(await one(user, other, "reviewed")).toMatchObject({ is_public: false });
  });

  it("공개 범위를 바꾸면 이벤트의 공개 여부가 따라 바뀌고, 본문을 고쳐도 이벤트는 그대로다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await review(user, game);
    const created = await one(user, game, "reviewed");
    await editReview(user, game, "고친 글");
    expect(await events(user, game)).toEqual([created]);
    await setVisibility(user, game, "private");
    expect(await one(user, game, "reviewed")).toMatchObject({ id: created!.id, is_public: false });
    await setVisibility(user, game, "public");
    expect(await one(user, game, "reviewed")).toMatchObject({ id: created!.id, is_public: true });
  });

  it("리뷰를 지우면 이벤트도 사라지고, 평가·라이브러리 이벤트는 그대로다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await lib(user, game);
    await rate(user, game);
    await review(user, game);
    await unreview(user, game);
    expect(await typesOf(user, game)).toEqual(["library_added", "rated"]);
  });

  it("좋아요가 달려 like_count가 바뀌어도 리뷰 이벤트는 건드리지 않는다", async () => {
    const [author, fan, game] = [await makeUser(), await makeUser(), await makeGame()];
    await review(author, game);
    const before = await events(author, game);
    await runAsUser(pool, fan, async (_t, c) => {
      const { rows } = await c.query("select id from game_reviews where user_id = $1 and game_id = $2", [author.profileId, game]);
      await c.query("insert into game_review_likes (review_id, user_id) values ($1, $2)", [rows[0].id, fan.profileId]);
    });
    expect(await events(author, game)).toEqual(before);
  });
});

describe("공개 범위와 RLS", () => {
  it("비공개 리뷰의 이벤트는 본인에게만 보이고, 다른 이벤트는 모두에게 보인다", async () => {
    const [alice, bob, game, other] = [await makeUser(), await makeUser(), await makeGame(), await makeGame()];
    await lib(alice, game, { started_on: "2026-05-01" });
    await review(alice, game, "private");
    await review(alice, other, "public");
    expect(await visibleTypes(alice, alice, game)).toEqual(["library_added", "play_started", "reviewed"]);
    expect(await visibleTypes(bob, alice, game)).toEqual(["library_added", "play_started"]);
    expect(await visibleTypes(null, alice, game)).toEqual(["library_added", "play_started"]);
    expect(await visibleTypes(bob, alice, other)).toEqual(["reviewed"]);
    // 공개로 바꾸면 보이고, 다시 비공개로 하면 사라진다.
    await setVisibility(alice, game, "public");
    expect(await visibleTypes(bob, alice, game)).toEqual(["library_added", "play_started", "reviewed"]);
    await setVisibility(alice, game, "private");
    expect(await visibleTypes(bob, alice, game)).toEqual(["library_added", "play_started"]);
  });

  it("자기 라이브러리에 있는 게임의 플레이 기록을 남길 수 있다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await lib(user, game);
    await session(user, game, { on: "2026-05-01", minutes: 120, note: "보스전" });
    expect(await one(user, game, "play_session")).toMatchObject({ on: "2026-05-01", minutes: 120, note: "보스전", source: "manual" });
  });

  it("플레이 기록(시간·메모)은 본인에게만 보인다", async () => {
    const [alice, bob, game] = [await makeUser(), await makeUser(), await makeGame()];
    await lib(alice, game);
    await session(alice, game, { note: "남에게 안 보일 메모" });
    expect(await visibleTypes(alice, alice, game)).toEqual(["library_added", "play_session"]);
    expect(await visibleTypes(bob, alice, game)).toEqual(["library_added"]);
    expect(await visibleTypes(null, alice, game)).toEqual(["library_added"]);
  });

  it("라이브러리에 없는 게임에는 플레이 기록을 남길 수 없다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await expect(session(user, game)).rejects.toMatchObject(RLS);
    // 다른 사용자의 라이브러리에 있는 것은 소용없다.
    const other = await makeUser();
    await lib(other, game);
    await expect(session(user, game)).rejects.toMatchObject(RLS);
  });

  it("다른 사용자의 이름으로 남기거나 파생 이벤트를 직접 만들 수 없다", async () => {
    const [alice, bob, game] = [await makeUser(), await makeUser(), await makeGame()];
    await lib(alice, game);
    await lib(bob, game);
    await expect(session(alice, game, { as: bob.profileId })).rejects.toMatchObject(RLS);
    const direct = (type: string, source: string, minutes: number | null) =>
      runAsUser(pool, alice, (_t, c) =>
        c.query("insert into game_play_events (user_id, game_id, event_type, occurred_on, source, minutes) values ($1, $2, $3, '2026-05-01', $4, $5)", [alice.profileId, game, type, source, minutes]),
      );
    for (const type of ["library_added", "play_started", "ending_reached", "completed_100", "rated", "reviewed"]) await expect(direct(type, "derived", null), type).rejects.toMatchObject(RLS);
    await expect(direct("play_session", "derived", 30)).rejects.toMatchObject(RLS); // 직접 넣을 수 있는 것은 manual 플레이 기록뿐이다
  });

  it("세션 없이는 쓸 수 없다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await lib(user, game);
    await expect(pool.query("insert into game_play_events (user_id, game_id, event_type, occurred_on, source, minutes) values ($1, $2, 'play_session', '2026-05-01', 'manual', 30)", [user.profileId, game])).rejects.toMatchObject(RLS);
  });

  it("지울 수 있는 것은 내 플레이 기록뿐이다(파생 이벤트와 남의 기록은 0행)", async () => {
    const [alice, bob, game] = [await makeUser(), await makeUser(), await makeGame()];
    await lib(alice, game, { started_on: "2026-05-01" });
    await lib(bob, game);
    const mine = (await session(alice, game)).rows[0].id;
    const derived = (await one(alice, game, "play_started"))!.id;
    const del = (user: User, id: string) => runAsUser(pool, user, (_t, c) => c.query("delete from game_play_events where id = $1", [id]));
    expect((await del(bob, mine)).rowCount).toBe(0); // 남의 기록
    expect((await del(alice, derived)).rowCount).toBe(0); // 파생 이벤트
    expect((await del(alice, mine)).rowCount).toBe(1);
    expect(await one(alice, game, "play_started")).toBeDefined();
  });

  it("이벤트는 고칠 수 없다(UPDATE 권한이 없다)", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await lib(user, game);
    const id = (await session(user, game)).rows[0].id;
    for (const set of ["minutes = 5", "occurred_on = '2026-06-01'", "is_public = false", "note = '고침'"]) {
      await expect(runAsUser(pool, user, (_t, c) => c.query(`update game_play_events set ${set} where id = $1`, [id])), set).rejects.toMatchObject(PRIVILEGE);
    }
  });

  it("플레이 기록은 같은 날 여러 번 남길 수 있고, 라이브러리에서 지우면 함께 사라진다", async () => {
    const [user, game] = [await makeUser(), await makeGame()];
    await lib(user, game);
    await session(user, game, { on: "2026-05-01", minutes: 30 });
    await session(user, game, { on: "2026-05-01", minutes: 45 });
    expect((await events(user, game)).filter((e) => e.event_type === "play_session")).toHaveLength(2);
    await unlib(user, game);
    expect(await typesOf(user, game)).toEqual([]);
  });
});

describe("연쇄 삭제", () => {
  it("게임이나 프로필을 지우면 이벤트도 오류 없이 함께 지워진다", async () => {
    const [alice, bob, game, other] = [await makeUser(), await makeUser(), await makeGame(), await makeGame()];
    for (const [user, g] of [[alice, game], [bob, other]] as const) {
      await lib(user, g, { started_on: "2026-05-01" });
      await session(user, g);
      await rate(user, g);
      await review(user, g);
    }
    await admin.query("delete from games where id = $1", [game]);
    expect(await events(alice)).toEqual([]);
    await admin.query("delete from profiles where id = $1", [bob.profileId]);
    expect(await events(bob)).toEqual([]);
  });
});

describe("마이그레이션의 채우기(backfill)", () => {
  // 마이그레이션 파일에서 채우기 문장만 골라 그대로 실행한다. 시험이 SQL을 따로 베끼지 않으므로 파일이 어긋나면 여기서 드러난다.
  const backfill = readFileSync("drizzle/0006_calendar_events.sql", "utf8")
    .split("--> statement-breakpoint")
    .filter((statement) => statement.includes("-- backfill:"))
    .map((statement) => statement.trim());

  it("채우기 문장이 4개(등록·마일스톤·평가·리뷰) 있다", () => {
    expect(backfill).toHaveLength(4);
  });

  it("트리거를 건 뒤에 채운다(채우는 동안 들어온 쓰기를 놓치지 않는다)", () => {
    const sql = readFileSync("drizzle/0006_calendar_events.sql", "utf8");
    expect(sql.lastIndexOf("CREATE TRIGGER")).toBeLessThan(sql.indexOf("-- backfill:"));
  });

  it("기존 기록에서 트리거가 만드는 것과 같은 이벤트를 만들고, 다시 실행해도 그대로다(롤백되는 트랜잭션 안에서 시험)", async () => {
    const [user, a, b] = [await makeUser(), await makeGame(), await makeGame()];
    await lib(user, a, { started_on: "2026-05-01", cleared_on: "2026-05-02", perfected_on: "2026-05-03" });
    await lib(user, b);
    await rate(user, a);
    await review(user, a, "private");
    await review(user, b, "public");
    const key = (e: Row) => `${e.event_type}|${e.on}|${e.is_public}`;
    const expected = (await events(user)).map(key).sort();
    expect(expected).toHaveLength(8);

    await admin.query("begin");
    try {
      // 이벤트가 없던 시절의 기록처럼 만든 뒤(트리거가 만든 이벤트를 지운다) 채우기를 실행한다.
      await admin.query("delete from game_play_events where user_id = $1", [user.profileId]);
      for (const statement of backfill) await admin.query(statement);
      expect((await events(user)).map(key).sort()).toEqual(expected);
      const first = (await events(user)).map((e) => e.id).sort();
      for (const statement of backfill) await admin.query(statement); // 멱등
      expect((await events(user)).map((e) => e.id).sort()).toEqual(first);
    } finally {
      await admin.query("rollback");
    }
    expect((await events(user)).map(key).sort()).toEqual(expected); // 롤백 뒤에는 원래대로다
  });
});

describe("권한이 좁게 유지된다", () => {
  it("동기화 함수는 앱 역할이 부를 수 없다", async () => {
    const user = await makeUser();
    for (const name of ["sync_user_game_events", "sync_rating_events", "sync_review_events"]) {
      await expect(runAsUser(pool, user, (_t, c) => c.query(`select ${name}()`)), name).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("동기화 함수는 trigger_owner가 소유한 SECURITY DEFINER이고 search_path가 고정돼 있다", async () => {
    const { rows } = await admin.query("select proname, pg_get_userbyid(proowner) as owner, prosecdef as secdef, proconfig as config from pg_proc where proname in ('sync_user_game_events', 'sync_rating_events', 'sync_review_events') order by proname");
    expect(rows).toEqual(["sync_rating_events", "sync_review_events", "sync_user_game_events"].map((proname) => ({ proname, owner: "trigger_owner", secdef: true, config: ["search_path=public, pg_temp"] })));
  });

  it("trigger_owner는 이벤트의 날짜·공개 여부만 바꿀 수 있고, 원본 테이블과 스키마는 건드릴 수 없다", async () => {
    const q = async (sql: string) => (await admin.query(sql)).rows[0].ok as boolean;
    for (const column of ["occurred_on", "occurred_at", "is_public"]) expect(await q(`select has_column_privilege('trigger_owner', 'game_play_events', '${column}', 'UPDATE') as ok`), column).toBe(true);
    for (const column of ["user_id", "game_id", "event_type", "source", "minutes", "note", "id"]) expect(await q(`select has_column_privilege('trigger_owner', 'game_play_events', '${column}', 'UPDATE') as ok`), column).toBe(false);
    for (const column of ["source", "minutes", "note"]) expect(await q(`select has_column_privilege('trigger_owner', 'game_play_events', '${column}', 'INSERT') as ok`), column).toBe(false);
    for (const column of ["minutes", "note"]) expect(await q(`select has_column_privilege('trigger_owner', 'game_play_events', '${column}', 'SELECT') as ok`), column).toBe(false);
    expect(await q("select has_table_privilege('trigger_owner', 'game_play_events', 'DELETE') as ok")).toBe(true);
    for (const table of ["user_games", "game_ratings", "game_reviews"]) {
      for (const privilege of ["INSERT", "UPDATE", "DELETE"]) expect(await q(`select has_table_privilege('trigger_owner', '${table}', '${privilege}') as ok`), `${table} ${privilege}`).toBe(false);
    }
    expect(await q("select has_schema_privilege('trigger_owner', 'public', 'CREATE') as ok")).toBe(false);
    // 마이그레이션을 실행한 역할도 그 역할로 전환(SET ROLE)할 수는 없다. 상속된 소유권만 가진다.
    await expect(admin.query("set role trigger_owner")).rejects.toMatchObject({ code: "42501" });
  });

  it("앱 역할은 파생 이벤트를 만들거나 고칠 컬럼 권한이 없다", async () => {
    const q = async (sql: string) => (await admin.query(sql)).rows[0].ok as boolean;
    for (const column of ["occurred_at", "is_public", "id"]) expect(await q(`select has_column_privilege('app_user', 'game_play_events', '${column}', 'INSERT') as ok`), column).toBe(false);
    expect(await q("select has_table_privilege('app_user', 'game_play_events', 'UPDATE') as ok")).toBe(false);
  });
});

describe("무작위 연산 뒤에도 이벤트가 원본과 맞는다", () => {
  it("라이브러리·날짜·평가·리뷰를 무작위로 바꿔도 이벤트는 항상 원본에서 계산한 기대값과 같다", { timeout: 240_000 }, async () => {
    const users = await Promise.all(Array.from({ length: 3 }, makeUser));
    const games = await Promise.all(Array.from({ length: 4 }, makeGame));
    const random = seeded(20261214);
    const pick = <T,>(values: readonly T[]) => values[Math.floor(random() * values.length)];

    // 시험 안에서 따로 계산하는 모델(원본의 상태). 이벤트는 여기서 파생해 DB와 맞대어 본다.
    type Entry = { started: string | null; cleared: string | null; perfected: string | null };
    const entries = new Map<string, Entry>();
    const rated = new Set<string>();
    const reviews = new Map<string, "public" | "private">();
    const done = { added: 0, removed: 0, dateSet: 0, dateCleared: 0, rated: 0, unrated: 0, reviewed: 0, toggled: 0, unreviewed: 0 };
    // 시작일 ≤ 엔딩일 제약(user_games_cleared_after_started)을 지키는 후보: 시작은 1월, 엔딩은 2월, 100%는 3월.
    const candidates = { started_on: ["2026-01-05", "2026-01-10"], cleared_on: ["2026-02-01", "2026-02-10"], perfected_on: ["2026-03-01", "2026-03-20"] } as const;
    const modelKey = { started_on: "started", cleared_on: "cleared", perfected_on: "perfected" } as const;

    for (let step = 0; step < 120; step += 1) {
      const user = pick(users);
      const game = pick(games);
      const key = `${user.profileId}|${game}`;
      const entry = entries.get(key);
      // 지금 상태에서 할 수 있는 연산 중에서 고른다(조건이 안 맞으면 건너뛰는 방식은 어떤 연산이 드물게 나온다).
      // 날짜 바꾸기는 두 번 넣어 더 자주 나오게 한다.
      const rateOp = rated.has(key) ? 5 : 4;
      const reviewOp = reviews.has(key) ? pick([7, 8]) : 6;
      const op = entry ? pick([1, 2, 2, 3, 3, rateOp, reviewOp]) : pick([0, 0, rateOp, reviewOp]);
      if (op === 0 && !entry) {
        const fields: Record<string, string | null> = {};
        const model: Entry = { started: null, cleared: null, perfected: null };
        for (const column of Object.keys(candidates) as (keyof typeof candidates)[]) {
          if (random() < 0.5) {
            const value = pick(candidates[column]);
            fields[column] = value;
            model[modelKey[column]] = value;
          }
        }
        await lib(user, game, fields);
        entries.set(key, model);
        done.added += 1;
      } else if (op === 1 && entry) {
        await unlib(user, game);
        entries.delete(key);
        done.removed += 1;
      } else if ((op === 2 || op === 3) && entry) {
        const column = pick(Object.keys(candidates) as (keyof typeof candidates)[]);
        const clear = entry[modelKey[column]] !== null && random() < 0.4;
        const value = clear ? null : pick(candidates[column]);
        await setEntry(user, game, { [column]: value, status: pick(["playing", "cleared", "paused"]) });
        entry[modelKey[column]] = value;
        if (clear) done.dateCleared += 1;
        else done.dateSet += 1;
      } else if (op === 4 && !rated.has(key)) {
        await rate(user, game, 1 + Math.floor(random() * 10));
        rated.add(key);
        done.rated += 1;
      } else if (op === 5 && rated.has(key)) {
        await unrate(user, game);
        rated.delete(key);
        done.unrated += 1;
      } else if (op === 6 && !reviews.has(key)) {
        const visibility = pick(["public", "private"] as const);
        await review(user, game, visibility);
        reviews.set(key, visibility);
        done.reviewed += 1;
      } else if (op === 7 && reviews.has(key)) {
        const visibility = reviews.get(key) === "public" ? "private" : "public";
        await setVisibility(user, game, visibility);
        reviews.set(key, visibility);
        done.toggled += 1;
      } else if (op === 8 && reviews.has(key)) {
        await unreview(user, game);
        reviews.delete(key);
        done.unreviewed += 1;
      }
    }

    // 한 가지 연산만 우연히 나오는 시험이 되지 않도록, 각 연산이 실제로 여러 번 일어났는지 확인한다.
    const minimum = { added: 6, removed: 2, dateSet: 10, dateCleared: 3, rated: 4, unrated: 2, reviewed: 4, toggled: 2, unreviewed: 2 };
    for (const [name, least] of Object.entries(minimum)) expect(done[name as keyof typeof done], `${name} 연산 횟수(${JSON.stringify(done)})`).toBeGreaterThanOrEqual(least);

    // 기대값. 등록·평가·리뷰의 날짜는 만든 날(한국)이라 날짜는 마일스톤만 맞대어 보고, 나머지는 있는지와 공개 여부를 본다.
    const expected: string[] = [];
    for (const [key, entry] of entries) {
      expected.push(`${key}|library_added|-|true`);
      if (entry.started) expected.push(`${key}|play_started|${entry.started}|true`);
      if (entry.cleared) expected.push(`${key}|ending_reached|${entry.cleared}|true`);
      if (entry.perfected) expected.push(`${key}|completed_100|${entry.perfected}|true`);
    }
    for (const key of rated) expected.push(`${key}|rated|-|true`);
    for (const [key, visibility] of reviews) expected.push(`${key}|reviewed|-|${visibility === "public"}`);

    const { rows } = await admin.query<{ k: string }>(
      `select user_id || '|' || game_id || '|' || event_type || '|' ||
              case when event_type in ('play_started', 'ending_reached', 'completed_100') then to_char(occurred_on, 'YYYY-MM-DD') else '-' end || '|' || is_public as k
       from game_play_events where user_id = any($1) order by 1`,
      [users.map((u) => u.profileId)],
    );
    expect(rows.map((r) => r.k)).toEqual(expected.toSorted());
  });
});
