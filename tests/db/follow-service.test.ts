import { randomUUID } from "node:crypto";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  FOLLOW_PAGE_SIZE,
  FollowTargetNotFoundError,
  SelfFollowError,
  getFollowCounts,
  isFollowing,
  listFollows,
  searchPeople,
  setFollow,
  type Follower,
} from "@/features/follows/follows";
import { withVerifyFull } from "@/server/db/connection";

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
const admin = new Client({ connectionString: withVerifyFull(process.env.DATABASE_URL_ADMIN as string) });

const RUN = randomUUID().slice(0, 8);
const PREFIX = `fs-${RUN}-`;
let seq = 0;

type User = Follower & { handle: string; nickname: string };

async function makeUser(nickname = "친구", handle?: string): Promise<User> {
  const n = (seq++).toString(36);
  const authUserId = `${PREFIX}${n}`;
  const h = handle ?? `v${RUN}${n}`;
  const { rows } = await admin.query("insert into profiles (auth_user_id, handle, nickname) values ($1, $2, $3) returning id", [authUserId, h, nickname]);
  return { authUserId, profileId: rows[0].id, handle: h, nickname };
}

/** 팔로우 시각을 정해야 하는 시험은 소유자 연결로 만든다. */
const seed = (follower: User, followee: User, at: string) =>
  admin.query("insert into user_follows (follower_id, followee_id, created_at) values ($1, $2, $3)", [follower.profileId, followee.profileId, at]);

const ids = (page: { items: { id: string }[] }) => page.items.map((p) => p.id);

beforeAll(async () => {
  await admin.connect();
});

afterAll(async () => {
  await admin.query("delete from profiles where auth_user_id like $1", [`${PREFIX}%`]);
  await admin.end();
  await pool.end();
});

describe("setFollow", () => {
  it("팔로우·언팔로우를 되풀이해도 오류가 아니다", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    expect(await setFollow(pool, a, b.profileId, true)).toEqual({ following: true });
    expect(await setFollow(pool, a, b.profileId, true)).toEqual({ following: true });
    expect(await isFollowing(pool, a.profileId, b.profileId)).toBe(true);
    expect((await getFollowCounts(pool, b.profileId)).followers).toBe(1);
    expect(await setFollow(pool, a, b.profileId, false)).toEqual({ following: false });
    expect(await setFollow(pool, a, b.profileId, false)).toEqual({ following: false });
    expect(await isFollowing(pool, a.profileId, b.profileId)).toBe(false);
  });

  it("자기 자신은 SelfFollowError", async () => {
    const a = await makeUser();
    await expect(setFollow(pool, a, a.profileId, true)).rejects.toBeInstanceOf(SelfFollowError);
    await expect(setFollow(pool, a, a.profileId.toUpperCase(), true)).rejects.toBeInstanceOf(SelfFollowError);
  });

  it("없는 상대를 팔로우하면 FollowTargetNotFoundError", async () => {
    const a = await makeUser();
    await expect(setFollow(pool, a, randomUUID(), true)).rejects.toBeInstanceOf(FollowTargetNotFoundError);
  });

  it("수는 양쪽을 따로 센다", async () => {
    const [me, x, y] = [await makeUser(), await makeUser(), await makeUser()];
    await setFollow(pool, x, me.profileId, true);
    await setFollow(pool, y, me.profileId, true);
    await setFollow(pool, me, x.profileId, true);
    expect(await getFollowCounts(pool, me.profileId)).toEqual({ followers: 2, following: 1 });
  });
});

describe("listFollows", () => {
  it("최근 팔로우 순이고 내가 팔로우한 사람·나를 표시한다", async () => {
    const [owner, me, other] = [await makeUser(), await makeUser(), await makeUser("다른이")];
    await seed(me, owner, "2026-01-01 00:00:00+00");
    await seed(other, owner, "2026-01-02 00:00:00+00");
    await seed(me, other, "2026-01-03 00:00:00+00");
    const page = await listFollows(pool, me.profileId, owner.profileId, "followers");
    expect(page.items).toEqual([
      { id: other.profileId, handle: other.handle, nickname: "다른이", avatarUrl: null, followedByMe: true, mine: false },
      { id: me.profileId, handle: me.handle, nickname: me.nickname, avatarUrl: null, followedByMe: false, mine: true },
    ]);
    expect(ids(await listFollows(pool, me.profileId, me.profileId, "following"))).toEqual([other.profileId, owner.profileId]);
  });

  it("방문자는 followedByMe·mine이 모두 false", async () => {
    const [owner, fan] = [await makeUser(), await makeUser()];
    await seed(fan, owner, "2026-01-01 00:00:00+00");
    const page = await listFollows(pool, null, owner.profileId, "followers");
    expect(page.items[0]).toMatchObject({ followedByMe: false, mine: false });
  });

  it("같은 created_at 25명도 페이지 경계에서 빠지거나 겹치지 않는다", async () => {
    const owner = await makeUser();
    const fans: User[] = [];
    for (let i = 0; i < 25; i++) fans.push(await makeUser());
    for (const fan of fans) await seed(fan, owner, "2026-01-01 00:00:00.123456+00");
    const first = await listFollows(pool, null, owner.profileId, "followers");
    expect(first.items).toHaveLength(FOLLOW_PAGE_SIZE);
    expect(first.nextCursor).toBeTruthy();
    const second = await listFollows(pool, null, owner.profileId, "followers", first.nextCursor);
    expect(second.items).toHaveLength(5);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...ids(first), ...ids(second)]).size).toBe(25);
  });

  it("망가진 커서는 첫 페이지", async () => {
    const [owner, fan] = [await makeUser(), await makeUser()];
    await seed(fan, owner, "2026-01-01 00:00:00+00");
    const bad = Buffer.from(JSON.stringify(["2026-02-30 00:00:00+00", "x"])).toString("base64url");
    for (const cursor of ["zzz", bad, "a".repeat(500)]) {
      expect(ids(await listFollows(pool, null, owner.profileId, "followers", cursor))).toEqual([fan.profileId]);
    }
  });
});

describe("searchPeople", () => {
  it("닉네임·핸들 부분 일치를 대소문자 없이 찾고, 팔로우 여부를 표시한다", async () => {
    const me = await makeUser();
    const target = await makeUser(`Zelda${RUN}`, `q${RUN}_link`);
    await setFollow(pool, me, target.profileId, true);
    for (const query of [`zelda${RUN}`, `ELDA${RUN.toUpperCase()}`, `${RUN}_LINK`, `@q${RUN}_link`, `  q${RUN}_link  `]) {
      const page = await searchPeople(pool, me.profileId, query);
      expect(ids(page), query).toEqual([target.profileId]);
      expect(page.items[0]).toMatchObject({ followedByMe: true, mine: false });
    }
  });

  it("% 와 _ 와 \\ 는 글자 그대로 찾고, NUL이 섞여도 오류가 없다", async () => {
    const percent = await makeUser(`${RUN}100%`);
    await makeUser(`${RUN}100점`);
    const slash = await makeUser(`${RUN}\\n`);
    expect(ids(await searchPeople(pool, null, `${RUN}100%`))).toEqual([percent.profileId]);
    expect(ids(await searchPeople(pool, null, `${RUN}100_`))).toEqual([]);
    expect(ids(await searchPeople(pool, null, `${RUN}\\`))).toEqual([slash.profileId]);
    expect(ids(await searchPeople(pool, null, `${RUN}100\u0000%`))).toEqual([percent.profileId]);
  });

  it("빈 검색어는 아무도 나열하지 않는다", async () => {
    await makeUser();
    for (const query of ["", "   ", "@", " @ ", "\u0000"]) {
      expect(await searchPeople(pool, null, query), JSON.stringify(query)).toEqual({ items: [], nextCursor: null });
    }
  });

  it("핸들 순으로 20명씩 넘어간다", async () => {
    const users: User[] = [];
    for (let i = 0; i < 21; i++) users.push(await makeUser(`page${RUN}`, `p${RUN}${String(i).padStart(2, "0")}`));
    const first = await searchPeople(pool, null, `page${RUN}`);
    expect(first.items.map((p) => p.handle)).toEqual(users.slice(0, 20).map((u) => u.handle));
    const second = await searchPeople(pool, null, `page${RUN}`, first.nextCursor);
    expect(second.items.map((p) => p.handle)).toEqual([users[20].handle]);
    expect(second.nextCursor).toBeNull();
    expect((await searchPeople(pool, null, `page${RUN}`, "zzz")).items).toHaveLength(20);
  });
});
