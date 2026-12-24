import { randomUUID } from "node:crypto";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  findProfileByHandle,
  getPlayMonth,
  getProfileStats,
  getRecentPlayEvents,
  getRecentRatings,
  getRecentReviews,
  listPublicReviewsByUser,
} from "@/features/profiles/profile";
import { withVerifyFull } from "@/server/db/connection";
import { runAsUser } from "@/server/db/with-user";

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 6 });
const admin = new Client({ connectionString: withVerifyFull(process.env.DATABASE_URL_ADMIN as string) });

const RUN = randomUUID().slice(0, 8);
const PREFIX = `pf-${RUN}-`;
let seq = 0;
const next = () => (seq++).toString(36);

type User = { authUserId: string; profileId: string; handle: string };

async function makeUser(): Promise<User> {
  const authUserId = `${PREFIX}${next()}`;
  const handle = `p${RUN}${next()}`;
  const { rows } = await admin.query("insert into profiles (auth_user_id, handle, nickname, bio) values ($1, $2, '프로필', '소개') returning id", [authUserId, handle]);
  return { authUserId, profileId: rows[0].id, handle };
}

async function makeGame(): Promise<string> {
  const { rows } = await admin.query("insert into games (source, slug, title) values ('manual', $1, $2) returning id", [`${PREFIX}g${next()}`, `Profiled ${RUN} ${next()}`]);
  return rows[0].id;
}

const as = (user: User, sql: string, params: unknown[]) => runAsUser(pool, user, (_t, c) => c.query(sql, params));

/** 2026-12-10에 플레이 기록만 남긴 날이 있다. 다른 이벤트의 날짜는 기록한 오늘이거나 2026-11월이다. */
const SESSION_DAY = "2026-12-10";
let a: User;
let b: User;
let publicReview: string;

beforeAll(async () => {
  await admin.connect();
  a = await makeUser();
  b = await makeUser();
  const [cleared, perfected, secret] = [await makeGame(), await makeGame(), await makeGame()];
  await as(a, "insert into user_games (user_id, game_id, cleared_on) values ($1, $2, '2026-11-02')", [a.profileId, cleared]);
  await as(a, "insert into user_games (user_id, game_id, status, perfected_on) values ($1, $2, 'perfected', '2026-11-03')", [a.profileId, perfected]);
  await as(a, "insert into game_ratings (user_id, game_id, rating) values ($1, $2, 7)", [a.profileId, cleared]);
  await as(a, "insert into game_ratings (user_id, game_id, rating) values ($1, $2, 10)", [a.profileId, perfected]);
  const review = await as(a, "insert into game_reviews (user_id, game_id, body, visibility) values ($1, $2, '공개 글', 'public') returning id", [a.profileId, cleared]);
  publicReview = review.rows[0].id;
  await as(a, "insert into game_reviews (user_id, game_id, body, visibility) values ($1, $2, '비밀 글', 'private')", [a.profileId, secret]);
  await as(a, "insert into game_play_events (user_id, game_id, event_type, occurred_on, source, minutes, note) values ($1, $2, 'play_session', $3, 'manual', 90, '비밀 메모')", [a.profileId, cleared, SESSION_DAY]);
});

afterAll(async () => {
  await admin.query("delete from games where slug like $1", [`${PREFIX}%`]);
  await admin.query("delete from profiles where auth_user_id like $1", [`${PREFIX}%`]);
  await admin.end();
  await pool.end();
});

describe("핸들로 찾기", () => {
  it("대소문자를 가리지 않고 찾는다", async () => {
    expect(await findProfileByHandle(pool, a.handle.toUpperCase())).toEqual({ id: a.profileId, handle: a.handle, nickname: "프로필", bio: "소개", avatarUrl: null });
  });

  it("핸들 형식이 아닌 값과 없는 핸들은 오류 없이 null이다", async () => {
    for (const bad of ["x".repeat(500), "한글", "a'b", "", `no_${RUN}`]) expect(await findProfileByHandle(pool, bad), bad).toBeNull();
  });
});

describe("보는 사람에 따른 공개 범위", () => {
  it("본인은 비공개 리뷰까지 세고, 100%는 클리어에도 든다", async () => {
    expect(await getProfileStats(pool, a, a.profileId)).toEqual({ rated: 2, reviews: 2, cleared: 2, perfected: 1 });
    expect((await getRecentReviews(pool, a, a.profileId)).map((r) => r.visibility).toSorted()).toEqual(["private", "public"]);
  });

  it("타인과 방문자에게는 비공개 리뷰·플레이 기록이 내용도 수도 보이지 않는다", async () => {
    for (const viewer of [b, null]) {
      expect(await getProfileStats(pool, viewer, a.profileId)).toEqual({ rated: 2, reviews: 1, cleared: 2, perfected: 1 });
      expect((await getRecentReviews(pool, viewer, a.profileId)).map((r) => r.visibility)).toEqual(["public"]);
      const events = await getRecentPlayEvents(pool, viewer, a.profileId, 50);
      expect(events.length).toBeGreaterThan(0);
      expect(events.some((e) => e.type === "play_session" || e.note !== null || e.minutes !== null)).toBe(false);
      expect(events.filter((e) => e.type === "reviewed")).toHaveLength(1);
      expect((await getPlayMonth(pool, viewer, a.profileId, 2026, 12))[SESSION_DAY]).toBeUndefined();
    }
  });

  it("본인은 플레이 기록을 시간·메모와 함께 본다. 라이브러리 등록 이벤트는 나오지 않는다", async () => {
    const events = await getRecentPlayEvents(pool, a, a.profileId, 50);
    expect(events.find((e) => e.type === "play_session")).toMatchObject({ date: SESSION_DAY, minutes: 90, note: "비밀 메모" });
    expect(events.map((e) => e.type as string)).not.toContain("library_added");
    expect((await getPlayMonth(pool, a, a.profileId, 2026, 12))[SESSION_DAY]).toEqual({ play_session: 1 });
    expect((await getPlayMonth(pool, a, a.profileId, 2026, 11))["2026-11-02"]).toEqual({ ending_reached: 1 });
  });
});

describe("최근 평가와 공개 리뷰 목록", () => {
  it("최근에 평가한 순서로 별점과 게임을 돌려준다", async () => {
    expect((await getRecentRatings(pool, a.profileId)).map((r) => r.stars)).toEqual([5, 3.5]);
    expect(await getRecentRatings(pool, a.profileId, 1)).toHaveLength(1);
  });

  it("한 건씩 넘겨도 겹치거나 빠지지 않고 비공개는 나오지 않는다. 깨진 커서는 첫 쪽이다", async () => {
    const second = await as(a, "insert into game_reviews (user_id, game_id, body) values ($1, $2, '두 번째') returning id", [a.profileId, await makeGame()]);
    const first = await listPublicReviewsByUser(pool, a.profileId, null, 1);
    const rest = await listPublicReviewsByUser(pool, a.profileId, first.nextCursor, 1);
    expect([...first.items, ...rest.items].map((r) => r.id)).toEqual([second.rows[0].id, publicReview]);
    expect(rest.nextCursor).toBeNull();
    expect((await listPublicReviewsByUser(pool, a.profileId, "깨진 커서", 1)).items[0].id).toBe(second.rows[0].id);
  });
});
