import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 바깥 경계(세션·DB 풀·새로고침)만 대체하고 액션 자체의 판단을 시험한다.
const mocks = vi.hoisted(() => ({
  getViewer: vi.fn(),
  addPlaySession: vi.fn(),
  deletePlaySession: vi.fn(),
  startGameOn: vi.fn(),
  refresh: vi.fn(),
  appPool: { name: "app-pool" },
}));

vi.mock("next/cache", () => ({ refresh: mocks.refresh }));
vi.mock("@/server/viewer", () => ({ getViewer: mocks.getViewer }));
vi.mock("@/server/db/client", () => ({ appPool: () => mocks.appPool }));
// 데이터 계층은 대체하되 오류 클래스는 진짜를 쓴다(액션이 `instanceof`로 구분한다).
vi.mock("@/features/calendar/calendar", async (original) => ({
  ...(await original<typeof import("@/features/calendar/calendar")>()),
  addPlaySession: mocks.addPlaySession,
  deletePlaySession: mocks.deletePlaySession,
  startGameOn: mocks.startGameOn,
}));

import { addPlaySessionAction, deletePlaySessionAction, startGameOnAction } from "@/features/calendar/actions";
import { NotInLibraryError } from "@/features/library/library";
import { GameNotFoundError } from "@/features/ratings/ratings";

const GAME_ID = "123e4567-e89b-42d3-a456-426614174000";
const EVENT_ID = "523e4567-e89b-42d3-a456-426614174000";
const VIEWER = { user: { id: "auth-user-1", name: "기록자", email: "recorder@example.com" }, profile: { id: "223e4567-e89b-42d3-a456-426614174000" } };
const USER = { authUserId: "auth-user-1", profileId: "223e4567-e89b-42d3-a456-426614174000" };
const GENERIC = "저장하지 못했어요. 잠시 후 다시 시도해 주세요.";
const NOW = new Date("2026-11-15T03:00:00Z"); // 한국 2026-11-15
const TODAY = "2026-11-15";

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}
const valid = { gameId: GAME_ID, date: "2026-11-08", playtimeHours: "1", playtimeMinutes: "30", note: "보스전" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.getViewer.mockResolvedValue(VIEWER);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("addPlaySessionAction", () => {
  it("로그인하지 않았으면 아무것도 저장하지 않고 알린다(입력은 돌려준다)", async () => {
    mocks.getViewer.mockResolvedValue(null);
    await expect(addPlaySessionAction(null, form(valid))).resolves.toEqual({ error: "로그인이 필요해요.", values: { gameId: GAME_ID, playtimeHours: "1", playtimeMinutes: "30", note: "보스전" } });
    expect(mocks.addPlaySession).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("세션 확인이 실패해도 액션이 거부되지 않고 일반 문구로 알린다", async () => {
    mocks.getViewer.mockRejectedValue(new Error("auth server unreachable"));
    await expect(addPlaySessionAction(null, form(valid))).resolves.toMatchObject({ error: GENERIC });
    expect(mocks.addPlaySession).not.toHaveBeenCalled();
  });

  it("세션의 사용자로 저장하고 화면을 새로 고친다. 클라이언트가 보낸 사용자 ID는 무시하고, 성공하면 비어 있는 새 폼으로 돌아간다", async () => {
    mocks.addPlaySession.mockResolvedValue(EVENT_ID);
    const result = await addPlaySessionAction(null, form({ ...valid, userId: "someone-else", profileId: "323e4567-e89b-42d3-a456-426614174000" }));
    expect(result).toEqual({ saved: true }); // 값이 없어 폼이 비워진다
    expect(mocks.addPlaySession).toHaveBeenCalledWith(mocks.appPool, USER, { gameId: GAME_ID, date: "2026-11-08", minutes: 90, note: "보스전" });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("폼 값이 올바르지 않으면 저장하지 않고 필드별 오류와 입력을 돌려준다", async () => {
    const result = await addPlaySessionAction(null, form({ ...valid, playtimeHours: "0", playtimeMinutes: "0", gameId: "nope" }));
    expect(result).toMatchObject({
      errors: { gameId: "기록할 게임을 골라 주세요.", playtime: "플레이 시간은 1분 이상이어야 해요." },
      values: { gameId: "nope", playtimeHours: "0", playtimeMinutes: "0", note: "보스전" },
    });
    expect(mocks.addPlaySession).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("앞으로의 날짜는 기록하지 않는다(오늘은 기록한다): 기준은 한국 날짜다", async () => {
    await expect(addPlaySessionAction(null, form({ ...valid, date: "2026-11-16" }))).resolves.toMatchObject({ errors: { date: expect.stringContaining("앞으로 할 플레이") } });
    expect(mocks.addPlaySession).not.toHaveBeenCalled();
    mocks.addPlaySession.mockResolvedValue(EVENT_ID);
    await expect(addPlaySessionAction(null, form({ ...valid, date: TODAY }))).resolves.toEqual({ saved: true });
    // UTC 15:00은 한국으로 이미 다음 날 00:00이라 16일이 오늘이다(서버 시간대가 아니라 한국 날짜가 기준).
    vi.setSystemTime(new Date("2026-11-15T15:00:00Z"));
    await expect(addPlaySessionAction(null, form({ ...valid, date: "2026-11-16" }))).resolves.toEqual({ saved: true });
  });

  it("내 라이브러리에 없는 게임(없는 게임 포함)이면 게임 칸에 알린다", async () => {
    mocks.addPlaySession.mockRejectedValueOnce(new NotInLibraryError());
    await expect(addPlaySessionAction(null, form(valid))).resolves.toMatchObject({ errors: { gameId: "내 라이브러리에 있는 게임만 기록할 수 있어요." }, values: { gameId: GAME_ID } });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("그 밖의 저장 오류는 일반 문구로 알리고, 로그에는 메모가 남지 않는다", async () => {
    mocks.addPlaySession.mockRejectedValueOnce(new Error("connection terminated"));
    await expect(addPlaySessionAction(null, form(valid))).resolves.toMatchObject({ error: GENERIC, values: { note: "보스전" } });
    expect(mocks.refresh).not.toHaveBeenCalled();
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain("connection terminated");
    expect(logged).not.toContain("보스전");
  });
});

describe("deletePlaySessionAction", () => {
  it("로그인하지 않았으면 아무것도 하지 않는다", async () => {
    mocks.getViewer.mockResolvedValue(null);
    await expect(deletePlaySessionAction({ eventId: EVENT_ID })).resolves.toEqual({ ok: false, code: "unauthenticated" });
    expect(mocks.deletePlaySession).not.toHaveBeenCalled();
  });

  it("세션 확인이 실패해도 거부되지 않고 failed로 알린다", async () => {
    mocks.getViewer.mockRejectedValue(new Error("auth server unreachable"));
    await expect(deletePlaySessionAction({ eventId: EVENT_ID })).resolves.toEqual({ ok: false, code: "failed" });
  });

  it.each([["uuid가 아닌 ID", { eventId: "not-a-uuid" }], ["ID 없음", {}], ["숫자 ID", { eventId: 5 }], ["객체가 아닌 입력", "x"], ["null", null]])("올바르지 않은 입력은 거절한다: %s", async (_name, input) => {
    await expect(deletePlaySessionAction(input)).resolves.toEqual({ ok: false, code: "invalid" });
    expect(mocks.deletePlaySession).not.toHaveBeenCalled();
  });

  it("세션의 사용자로 지우고 화면을 새로 고친다(이미 없어도 성공이다)", async () => {
    mocks.deletePlaySession.mockResolvedValue(false);
    await expect(deletePlaySessionAction({ eventId: EVENT_ID, userId: "someone-else" })).resolves.toEqual({ ok: true });
    expect(mocks.deletePlaySession).toHaveBeenCalledWith(mocks.appPool, USER, EVENT_ID);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("삭제가 실패하면 failed로 알리고 화면을 새로 고치지 않는다", async () => {
    mocks.deletePlaySession.mockRejectedValue(new Error("db down"));
    await expect(deletePlaySessionAction({ eventId: EVENT_ID })).resolves.toEqual({ ok: false, code: "failed" });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

describe("startGameOnAction", () => {
  it("로그인하지 않았으면 아무것도 하지 않는다", async () => {
    mocks.getViewer.mockResolvedValue(null);
    await expect(startGameOnAction({ gameId: GAME_ID, date: "2026-11-08" })).resolves.toEqual({ ok: false, code: "unauthenticated" });
    expect(mocks.startGameOn).not.toHaveBeenCalled();
  });

  it.each([
    ["uuid가 아닌 게임 ID", { gameId: "x", date: "2026-11-08" }],
    ["게임 ID 없음", { date: "2026-11-08" }],
    ["날짜 없음", { gameId: GAME_ID }],
    ["없는 날짜", { gameId: GAME_ID, date: "2026-02-30" }],
    ["형식이 다른 날짜", { gameId: GAME_ID, date: "2026/11/08" }],
    ["범위 밖 날짜", { gameId: GAME_ID, date: "2101-01-01" }],
    ["숫자 날짜", { gameId: GAME_ID, date: 20261108 }],
    ["객체가 아닌 입력", "x"],
    ["null", null],
  ])("올바르지 않은 입력은 거절한다: %s", async (_name, input) => {
    await expect(startGameOnAction(input)).resolves.toEqual({ ok: false, code: "invalid" });
    expect(mocks.startGameOn).not.toHaveBeenCalled();
  });

  it("앞으로의 날짜는 시작일로 기록하지 않는다(오늘은 된다)", async () => {
    await expect(startGameOnAction({ gameId: GAME_ID, date: "2026-11-16" })).resolves.toEqual({ ok: false, code: "future" });
    expect(mocks.startGameOn).not.toHaveBeenCalled();
    mocks.startGameOn.mockResolvedValue({ added: true, startedOnSet: true });
    await expect(startGameOnAction({ gameId: GAME_ID, date: TODAY })).resolves.toEqual({ ok: true, added: true, startedOnSet: true });
  });

  it("세션의 사용자로 등록·시작일을 채우고 결과를 그대로 알리며 화면을 새로 고친다", async () => {
    mocks.startGameOn.mockResolvedValueOnce({ added: false, startedOnSet: false }).mockResolvedValueOnce({ added: true, startedOnSet: true });
    await expect(startGameOnAction({ gameId: GAME_ID, date: "2026-11-08", userId: "someone-else" })).resolves.toEqual({ ok: true, added: false, startedOnSet: false });
    await expect(startGameOnAction({ gameId: GAME_ID, date: "2026-11-08" })).resolves.toEqual({ ok: true, added: true, startedOnSet: true });
    expect(mocks.startGameOn).toHaveBeenCalledWith(mocks.appPool, USER, GAME_ID, "2026-11-08");
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
  });

  it("없는 게임은 not_found, 그 밖의 오류는 failed다", async () => {
    mocks.startGameOn.mockRejectedValueOnce(new GameNotFoundError());
    await expect(startGameOnAction({ gameId: GAME_ID, date: "2026-11-08" })).resolves.toEqual({ ok: false, code: "not_found" });
    mocks.startGameOn.mockRejectedValueOnce(new Error("db down"));
    await expect(startGameOnAction({ gameId: GAME_ID, date: "2026-11-08" })).resolves.toEqual({ ok: false, code: "failed" });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
