import { randomUUID } from "node:crypto";
import { getTableColumns } from "drizzle-orm";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withVerifyFull } from "@/server/db/connection";
import { userFollows } from "@/server/db/schema";
import { runAsUser } from "@/server/db/with-user";

// 앱과 같은 방식(app_user, RLS)으로 쓰고, 준비·정리·확인은 소유자 연결로 한다.
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
const admin = new Client({ connectionString: withVerifyFull(process.env.DATABASE_URL_ADMIN as string) });

const RUN = randomUUID().slice(0, 8);
const PREFIX = `fw-${RUN}-`;
let seq = 0;

type User = { authUserId: string; profileId: string };

async function makeUser(): Promise<User> {
  const n = (seq++).toString(36);
  const authUserId = `${PREFIX}${n}`;
  const { rows } = await admin.query("insert into profiles (auth_user_id, handle, nickname) values ($1, $2, '팔로워') returning id", [authUserId, `f${RUN}${n}`]);
  return { authUserId, profileId: rows[0].id };
}

const as = <T>(user: User, sql: string, params: unknown[]) => runAsUser(pool, user, (_t, c) => c.query(sql, params) as Promise<T>);
const follow = (me: User, target: User) =>
  as(me, "insert into user_follows (follower_id, followee_id) values ($1, $2)", [me.profileId, target.profileId]);
const count = async (follower: User, followee: User) =>
  (await admin.query("select 1 from user_follows where follower_id = $1 and followee_id = $2", [follower.profileId, followee.profileId])).rowCount;

const RLS = { code: "42501", message: expect.stringMatching(/row-level security/) };
const COLUMN_PRIVILEGE = { code: "42501", message: expect.stringMatching(/^permission denied/) };

beforeAll(async () => {
  await admin.connect();
});

afterAll(async () => {
  await admin.query("delete from profiles where auth_user_id like $1", [`${PREFIX}%`]);
  await admin.end();
  await pool.end();
});

describe("user_follows", () => {
  it("Drizzle 정의의 컬럼이 실제 테이블과 같다(어긋남 감지)", async () => {
    const { rows } = await admin.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'user_follows'");
    expect(Object.values(getTableColumns(userFollows)).map((c) => c.name).sort()).toEqual(rows.map((r) => r.column_name).sort());
  });

  it("같은 팔로우는 두 번 생기지 않는다", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    await follow(a, b);
    await expect(follow(a, b)).rejects.toMatchObject({ code: "23505" });
  });

  it("자기 자신은 팔로우할 수 없다", async () => {
    const a = await makeUser();
    await expect(follow(a, a)).rejects.toMatchObject({ code: "23514" });
  });

  it("남의 이름으로 만들 수 없다", async () => {
    const [a, b, c] = [await makeUser(), await makeUser(), await makeUser()];
    await expect(as(a, "insert into user_follows (follower_id, followee_id) values ($1, $2)", [b.profileId, c.profileId])).rejects.toMatchObject(RLS);
    expect(await count(b, c)).toBe(0);
  });

  it("남의 팔로우는 지워지지 않는다", async () => {
    const [a, b, c] = [await makeUser(), await makeUser(), await makeUser()];
    await follow(b, c);
    const res = await as<{ rowCount: number }>(a, "delete from user_follows where follower_id = $1", [b.profileId]);
    expect(res.rowCount).toBe(0);
    expect(await count(b, c)).toBe(1);
  });

  it("UPDATE와 created_at 지정은 거절된다", async () => {
    const [a, b, c] = [await makeUser(), await makeUser(), await makeUser()];
    await follow(a, b);
    await expect(as(a, "update user_follows set followee_id = $1 where follower_id = $2", [c.profileId, a.profileId])).rejects.toMatchObject(COLUMN_PRIVILEGE);
    await expect(
      as(a, "insert into user_follows (follower_id, followee_id, created_at) values ($1, $2, now())", [a.profileId, c.profileId]),
    ).rejects.toMatchObject(COLUMN_PRIVILEGE);
  });

  it("세션 없이도 읽힌다", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    await follow(a, b);
    expect((await pool.query("select 1 from user_follows where follower_id = $1", [a.profileId])).rowCount).toBe(1);
  });

  it("프로필을 지우면 양쪽 팔로우가 함께 지워진다", async () => {
    const [a, b, c] = [await makeUser(), await makeUser(), await makeUser()];
    await follow(a, b);
    await follow(b, c);
    await admin.query("delete from profiles where id = $1", [b.profileId]);
    expect((await admin.query("select 1 from user_follows where follower_id = $1 or followee_id = $2", [a.profileId, c.profileId])).rowCount).toBe(0);
  });
});
