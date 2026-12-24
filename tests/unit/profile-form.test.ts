import { describe, expect, it } from "vitest";
import { parseProfileForm, type ProfileFormValues } from "@/features/profiles/profile-form";

const form = (over: Partial<ProfileFormValues> = {}) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({ handle: "tester", nickname: "닉", bio: "", ...over })) data.set(key, value);
  return data;
};

describe("parseProfileForm", () => {
  it("핸들은 다듬어 소문자로 바꾸고 빈 자기소개는 null이다", () => {
    expect(parseProfileForm(form({ handle: " Foo_1 " }))).toMatchObject({ ok: true, data: { handle: "foo_1", bio: null } });
  });

  it("형식에 맞지 않는 핸들을 거부한다", () => {
    expect(parseProfileForm(form({ handle: "ab" }))).toMatchObject({ ok: false, errors: { handle: expect.any(String) } });
    expect(parseProfileForm(form({ handle: "한글핸들" })).ok).toBe(false);
    expect(parseProfileForm(form({ handle: "a".repeat(21) })).ok).toBe(false);
  });

  it("닉네임은 글자 수로 1–20자다", () => {
    expect(parseProfileForm(form({ nickname: "   " })).ok).toBe(false);
    expect(parseProfileForm(form({ nickname: "😀".repeat(20) })).ok).toBe(true);
    expect(parseProfileForm(form({ nickname: "a".repeat(21) })).ok).toBe(false);
  });

  it("자기소개는 줄바꿈을 한 글자로 세어 200자까지다", () => {
    expect(parseProfileForm(form({ bio: "a\r\n".repeat(100) })).ok).toBe(true);
    expect(parseProfileForm(form({ bio: "a".repeat(201) })).ok).toBe(false);
  });

  it("오류가 나도 입력한 값을 돌려준다", () => {
    expect(parseProfileForm(form({ handle: "x", nickname: "이름", bio: "소개" })).values).toEqual({ handle: "x", nickname: "이름", bio: "소개" });
  });
});

describe("보이는 글자가 없는 닉네임", () => {
  const nickname = (value: string) => {
    const data = new FormData();
    data.set("handle", "my_handle");
    data.set("nickname", value);
    return parseProfileForm(data);
  };

  it.each(["\u200B", "\u200B\u200D\u2060", "\u3164", "\u2800 \u2800", "\uFFA0\u115F", "\u0001"])("%j은 거절한다", (value) => {
    expect(nickname(value)).toMatchObject({ ok: false, errors: { nickname: "닉네임을 입력해 주세요." } });
  });

  it.each(["👨\u200D👩\u200D👧", "❤\uFE0F", "가\u200B나", "_", "é"])("%j은 그대로 저장한다", (value) => {
    expect(nickname(value)).toMatchObject({ ok: true, data: { nickname: value } });
  });
});
