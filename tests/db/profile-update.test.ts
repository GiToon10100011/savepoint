import { randomUUID } from "node:crypto";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { currentAvatarUrl, HandleTakenError, replaceAvatarUrl, updateProfile } from "@/features/profiles/update-profile";
import { withVerifyFull } from "@/server/db/connection";

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
const admin = new Client({ connectionString: withVerifyFull(process.env.DATABASE_URL_ADMIN as string) });

const RUN = randomUUID().slice(0, 8);
const PREFIX = `pu-${RUN}-`;
let seq = 0;

async function makeUser() {
  const n = (seq++).toString(36);
  const authUserId = `${PREFIX}${n}`;
  const handle = `u${RUN}${n}`;
  const { rows } = await admin.query("insert into profiles (auth_user_id, handle, nickname) values ($1, $2, '처음') returning id", [authUserId, handle]);
  return { authUserId, profileId: rows[0].id as string, handle };
}

const stored = async (id: string) => (await admin.query("select handle::text, nickname, bio, avatar_url from profiles where id = $1", [id])).rows[0];

beforeAll(async () => {
  await admin.connect();
});

afterAll(async () => {
  await admin.query("delete from profiles where auth_user_id like $1", [`${PREFIX}%`]);
  await admin.end();
  await pool.end();
});

describe("프로필 저장", () => {
  it("핸들·닉네임·자기소개를 바꾼다", async () => {
    const user = await makeUser();
    await updateProfile(pool, user, { handle: `n${RUN}`, nickname: "새 이름", bio: "첫 줄\n둘째 줄" });
    expect(await stored(user.profileId)).toEqual({ handle: `n${RUN}`, nickname: "새 이름", bio: "첫 줄\n둘째 줄", avatar_url: null });
  });

  it("남이 쓰는 핸들이면 HandleTakenError이고 아무것도 바뀌지 않는다(대문자 변형 포함)", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    for (const handle of [a.handle, a.handle.toUpperCase()]) {
      await expect(updateProfile(pool, b, { handle, nickname: "뺏기", bio: null })).rejects.toBeInstanceOf(HandleTakenError);
    }
    expect(await stored(b.profileId)).toMatchObject({ handle: b.handle, nickname: "처음" });
  });

  it("세션과 다른 프로필 ID로는 바뀌지 않는다", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    // 다른 사람의 profileId를 끼워 넣어도 RLS의 app_me()는 그 값이 되므로, 여기서 막는 것은 "내 ID가 곧 대상"이라는 코드 구조다.
    await updateProfile(pool, b, { handle: `m${RUN}`, nickname: "비", bio: null });
    expect(await stored(a.profileId)).toMatchObject({ handle: a.handle, nickname: "처음" });
  });

  it("아바타를 바꾸면 이전 URL을 돌려준다. 동시에 8번 불러도 각 URL이 한 번씩만 나온다", async () => {
    const user = await makeUser();
    const urls = Array.from({ length: 8 }, (_, i) => `https://example.com/${RUN}/${i}.webp`);
    const previous = await Promise.all(urls.map((url) => replaceAvatarUrl(pool, user, url)));
    const final = (await stored(user.profileId)).avatar_url as string;
    expect([...previous, final].map(String).toSorted()).toEqual([null, ...urls].map(String).toSorted());
    expect(await replaceAvatarUrl(pool, user, null)).toBe(final);
    expect((await stored(user.profileId)).avatar_url).toBeNull();
  });

  it("지금 행이 가리키는 아바타 URL을 읽는다", async () => {
    const user = await makeUser();
    expect(await currentAvatarUrl(pool, user)).toBeNull();
    await replaceAvatarUrl(pool, user, `https://example.com/${RUN}/now.webp`);
    expect(await currentAvatarUrl(pool, user)).toBe(`https://example.com/${RUN}/now.webp`);
  });
});
