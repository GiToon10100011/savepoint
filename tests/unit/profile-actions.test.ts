import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

// 바깥 경계(세션·DB·저장소·새로고침)만 대체한다. 이미지 처리와 입력 검증은 진짜를 쓴다.
const mocks = vi.hoisted(() => ({
  getViewer: vi.fn(),
  updateProfile: vi.fn(),
  replaceAvatarUrl: vi.fn(),
  put: vi.fn(),
  remove: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ refresh: mocks.refresh }));
vi.mock("@/server/viewer", () => ({ getViewer: mocks.getViewer }));
vi.mock("@/server/db/client", () => ({ appPool: () => ({}) }));
vi.mock("@/server/storage", () => ({ avatarStorage: () => ({ put: mocks.put, remove: mocks.remove }) }));
vi.mock("@/features/profiles/update-profile", async (original) => ({
  ...(await original<typeof import("@/features/profiles/update-profile")>()),
  updateProfile: mocks.updateProfile,
  replaceAvatarUrl: mocks.replaceAvatarUrl,
}));

import { removeAvatarAction, saveProfileAction, uploadAvatarAction } from "@/features/profiles/actions";
import { HandleTakenError } from "@/features/profiles/update-profile";

const PROFILE_ID = "223e4567-e89b-42d3-a456-426614174000";
const VIEWER = { user: { id: "auth-1", name: "나", email: "me@example.com" }, profile: { id: PROFILE_ID } };
const USER = { authUserId: "auth-1", profileId: PROFILE_ID };
const NEW_URL = "https://store.example.com/avatars/new.webp";
const OLD_URL = "https://store.example.com/avatars/old.webp";
const LOGIN = "로그인이 필요해요.";

function form(fields: Record<string, string | Blob>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

const fields = { handle: "my_handle", nickname: "이름", bio: "" };

async function photo() {
  const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toBuffer();
  return form({ avatar: new File([new Uint8Array(png)], "me.png", { type: "image/png" }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.getViewer.mockResolvedValue(VIEWER);
  mocks.put.mockResolvedValue(NEW_URL);
  mocks.replaceAvatarUrl.mockResolvedValue(OLD_URL);
});

describe("saveProfileAction", () => {
  it("세션의 사용자로 저장하고 화면을 새로 고친다", async () => {
    expect(await saveProfileAction(null, form(fields))).toEqual({ saved: true, values: fields });
    expect(mocks.updateProfile).toHaveBeenCalledWith(expect.anything(), USER, { handle: "my_handle", nickname: "이름", bio: null });
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("비로그인이면 저장하지 않고 입력을 돌려준다", async () => {
    mocks.getViewer.mockResolvedValue(null);
    expect(await saveProfileAction(null, form(fields))).toEqual({ error: LOGIN, values: fields });
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });

  it("검증 오류는 필드에 붙이고 저장하지 않는다", async () => {
    const state = await saveProfileAction(null, form({ ...fields, nickname: "  " }));
    expect(state?.errors?.nickname).toBe("닉네임을 입력해 주세요.");
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });

  it("이미 쓰는 핸들은 핸들 칸의 오류다", async () => {
    mocks.updateProfile.mockRejectedValue(new HandleTakenError());
    expect(await saveProfileAction(null, form(fields))).toEqual({ errors: { handle: "이미 사용 중인 핸들이에요." }, values: fields });
  });

  it("그 밖의 실패는 일반 문구다", async () => {
    mocks.updateProfile.mockRejectedValue(new Error("boom"));
    expect(await saveProfileAction(null, form(fields))).toEqual({ error: "저장하지 못했어요. 잠시 후 다시 시도해 주세요.", values: fields });
  });
});

describe("uploadAvatarAction", () => {
  it("비로그인이면 올리지 않는다", async () => {
    mocks.getViewer.mockResolvedValue(null);
    expect(await uploadAvatarAction(null, await photo())).toEqual({ error: LOGIN });
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it.each([
    ["파일 없음", () => form({}), "사진을 골라 주세요."],
    ["이미지가 아님", () => form({ avatar: new File(["not an image"], "me.png", { type: "image/png" }) }), "JPEG·PNG·WebP 이미지만 올릴 수 있어요."],
    ["너무 큼", () => form({ avatar: new File([new Uint8Array(1_048_577)], "me.png") }), "이미지는 1MB까지 올릴 수 있어요."],
  ])("%s은 오류이고 올리지 않는다", async (_name, data, error) => {
    expect(await uploadAvatarAction(null, data())).toEqual({ error });
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it("내 프로필 아래 새 키로 올리고 이전 객체를 지운다", async () => {
    expect(await uploadAvatarAction(null, await photo())).toEqual({ saved: true });
    expect(mocks.put.mock.calls[0][0]).toMatch(new RegExp(`^avatars/${PROFILE_ID}/[0-9a-f-]{36}\\.webp$`));
    expect(mocks.replaceAvatarUrl).toHaveBeenCalledWith(expect.anything(), USER, NEW_URL);
    expect(mocks.remove.mock.calls).toEqual([[OLD_URL]]);
  });

  it("DB 저장이 실패하면 방금 올린 객체를 지운다", async () => {
    mocks.replaceAvatarUrl.mockRejectedValue(new Error("db down"));
    expect((await uploadAvatarAction(null, await photo()))?.error).toBeTruthy();
    expect(mocks.remove.mock.calls).toEqual([[NEW_URL]]);
  });

  it("이전 객체를 못 지워도 저장은 성공이다", async () => {
    mocks.remove.mockRejectedValue(new Error("storage down"));
    expect(await uploadAvatarAction(null, await photo())).toEqual({ saved: true });
  });
});

describe("removeAvatarAction", () => {
  it("URL을 비우고 객체를 지운다", async () => {
    expect(await removeAvatarAction()).toEqual({ saved: true });
    expect(mocks.replaceAvatarUrl).toHaveBeenCalledWith(expect.anything(), USER, null);
    expect(mocks.remove.mock.calls).toEqual([[OLD_URL]]);
  });

  it("비로그인이면 아무것도 하지 않는다", async () => {
    mocks.getViewer.mockResolvedValue(null);
    expect(await removeAvatarAction()).toEqual({ error: LOGIN });
    expect(mocks.replaceAvatarUrl).not.toHaveBeenCalled();
  });
});
