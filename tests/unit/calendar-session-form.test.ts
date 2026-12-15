import { describe, expect, it } from "vitest";
import { MAX_SESSION_MINUTES, MAX_SESSION_NOTE, parseSessionForm } from "@/features/calendar/session-form";

const GAME = "123e4567-e89b-42d3-a456-426614174000";
const TODAY = "2026-11-15";

const form = (fields: Record<string, string | File>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const valid = { gameId: GAME, date: "2026-11-08", playtimeHours: "1", playtimeMinutes: "30", note: "보스전" };

describe("parseSessionForm", () => {
  it("올바른 값은 그대로 받고 시간은 분으로 합친다", () => {
    expect(parseSessionForm(form(valid), TODAY)).toEqual({
      ok: true,
      data: { gameId: GAME, date: "2026-11-08", minutes: 90, note: "보스전" },
      values: { gameId: GAME, playtimeHours: "1", playtimeMinutes: "30", note: "보스전" },
    });
  });

  it("메모가 비어 있으면 null이고, 앞뒤 공백을 자르고 줄바꿈을 통일한다", () => {
    expect(parseSessionForm(form({ ...valid, note: "   " }), TODAY)).toMatchObject({ ok: true, data: { note: null } });
    expect(parseSessionForm(form({ ...valid, note: "  첫 줄\r\n둘째 줄  " }), TODAY)).toMatchObject({ ok: true, data: { note: "첫 줄\n둘째 줄" } });
  });

  it("시간과 분 중 하나만 적어도 된다", () => {
    expect(parseSessionForm(form({ ...valid, playtimeHours: "2", playtimeMinutes: "" }), TODAY)).toMatchObject({ ok: true, data: { minutes: 120 } });
    expect(parseSessionForm(form({ ...valid, playtimeHours: "", playtimeMinutes: "45" }), TODAY)).toMatchObject({ ok: true, data: { minutes: 45 } });
  });

  it("오늘까지의 날짜는 받고 내일부터는 거절한다(오늘은 기록할 수 있다)", () => {
    expect(parseSessionForm(form({ ...valid, date: TODAY }), TODAY).ok).toBe(true);
    expect(parseSessionForm(form({ ...valid, date: "2026-11-16" }), TODAY)).toMatchObject({ ok: false, errors: { date: expect.stringContaining("앞으로 할 플레이") } });
  });

  it.each([["없는 날짜", "2026-02-30"], ["형식이 다름", "2026/11/08"], ["빈 값", ""], ["범위 밖(1969년)", "1969-12-31"], ["범위 밖(2101년)", "2101-01-01"]])("올바르지 않은 날짜는 거절한다: %s", (_name, date) => {
    expect(parseSessionForm(form({ ...valid, date }), TODAY)).toMatchObject({ ok: false, errors: { date: expect.any(String) } });
  });

  it.each([["빈 값", ""], ["uuid가 아님", "not-a-uuid"], ["SQL을 흉내 낸 값", `${GAME}'; drop table game_play_events;--`]])("게임 ID가 올바르지 않으면 거절한다: %s", (_name, gameId) => {
    expect(parseSessionForm(form({ ...valid, gameId }), TODAY)).toMatchObject({ ok: false, errors: { gameId: "기록할 게임을 골라 주세요." } });
  });

  it("시간이 0분이거나 비어 있으면 거절한다(1분 이상)", () => {
    for (const [h, m] of [["", ""], ["0", "0"], ["0", ""], ["", "0"]]) {
      expect(parseSessionForm(form({ ...valid, playtimeHours: h, playtimeMinutes: m }), TODAY), `${h}:${m}`).toMatchObject({ ok: false, errors: { playtime: "플레이 시간은 1분 이상이어야 해요." } });
    }
  });

  it("24시간(1,440분)까지만 받는다: 경계 1,440분은 받고 1,441분은 거절", () => {
    expect(MAX_SESSION_MINUTES).toBe(1440);
    expect(parseSessionForm(form({ ...valid, playtimeHours: "24", playtimeMinutes: "0" }), TODAY)).toMatchObject({ ok: true, data: { minutes: 1440 } });
    expect(parseSessionForm(form({ ...valid, playtimeHours: "24", playtimeMinutes: "1" }), TODAY)).toMatchObject({ ok: false, errors: { playtime: expect.stringContaining("24시간") } });
    expect(parseSessionForm(form({ ...valid, playtimeHours: "999", playtimeMinutes: "59" }), TODAY)).toMatchObject({ ok: false });
  });

  it.each([["소수", "1.5", "0"], ["음수", "-1", "0"], ["글자", "a", "0"], ["분이 소수", "1", "30.5"], ["열 자리 시간", "1234567890", "0"]])("시간·분이 정수가 아니거나 터무니없이 길면 거절한다: %s", (_name, hours, mins) => {
    expect(parseSessionForm(form({ ...valid, playtimeHours: hours, playtimeMinutes: mins }), TODAY)).toMatchObject({ ok: false, errors: { playtime: "플레이 시간은 시간과 분을 0 이상의 정수로 적어 주세요." } });
  });

  it.each([["60분", "60"], ["100분", "100"], ["999분", "999"]])("분이 59를 넘으면 그 이유를 알린다: %s", (_name, mins) => {
    expect(parseSessionForm(form({ ...valid, playtimeHours: "0", playtimeMinutes: mins }), TODAY)).toMatchObject({ ok: false, errors: { playtime: "분은 0에서 59 사이여야 해요." } });
  });

  it("터무니없이 긴 시간은 24시간 한도로 알린다(정수가 아니라는 엉뚱한 안내가 아니다)", () => {
    expect(parseSessionForm(form({ ...valid, playtimeHours: "1234", playtimeMinutes: "0" }), TODAY)).toMatchObject({ ok: false, errors: { playtime: "한 번에 24시간(1,440분)까지만 기록할 수 있어요." } });
  });

  it("메모는 200자까지다(경계: 200자는 받고 201자는 거절, 이모지도 글자 단위)", () => {
    expect(MAX_SESSION_NOTE).toBe(200);
    expect(parseSessionForm(form({ ...valid, note: "가".repeat(200) }), TODAY).ok).toBe(true);
    expect(parseSessionForm(form({ ...valid, note: "가".repeat(201) }), TODAY)).toMatchObject({ ok: false, errors: { note: "메모는 200자 이하여야 해요." } });
    expect(parseSessionForm(form({ ...valid, note: "🎮".repeat(200) }), TODAY).ok).toBe(true);
    expect(parseSessionForm(form({ ...valid, note: "🎮".repeat(201) }), TODAY).ok).toBe(false);
  });

  it("여러 칸이 틀리면 각각 오류를 내고, 입력한 값을 돌려줘 폼을 다시 채울 수 있다", () => {
    const result = parseSessionForm(form({ gameId: "x", date: "2026-11-16", playtimeHours: "a", playtimeMinutes: "", note: "메모" }), TODAY);
    expect(result).toMatchObject({
      ok: false,
      errors: { gameId: expect.any(String), date: expect.any(String), playtime: expect.any(String) },
      values: { gameId: "x", playtimeHours: "a", playtimeMinutes: "", note: "메모" },
    });
  });

  it("폼에 없는 칸이나 파일은 빈 값으로 본다", () => {
    expect(parseSessionForm(new FormData(), TODAY)).toMatchObject({ ok: false, errors: { gameId: expect.any(String), date: expect.any(String), playtime: expect.any(String) } });
    expect(parseSessionForm(form({ ...valid, note: new File(["x"], "x.txt") }), TODAY)).toMatchObject({ ok: true, data: { note: null } });
  });
});
