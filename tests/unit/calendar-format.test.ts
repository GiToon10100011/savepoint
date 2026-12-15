import { describe, expect, it } from "vitest";
import { formatDayTitle, formatMinutes } from "@/lib/calendar-format";

describe("formatMinutes", () => {
  it.each([
    [0, "0분"],
    [1, "1분"],
    [45, "45분"],
    [59, "59분"],
    [60, "1시간"],
    [61, "1시간 1분"],
    [90, "1시간 30분"],
    [120, "2시간"],
    [1440, "24시간"],
    [6000, "100시간"],
    [60_000, "1,000시간"],
    [60_030, "1,000시간 30분"],
  ])("%i분은 %s", (minutes, text) => {
    expect(formatMinutes(minutes)).toBe(text);
  });

  it("음수·소수는 0 이상의 정수 분으로 맞춘다", () => {
    expect(formatMinutes(-5)).toBe("0분");
    expect(formatMinutes(89.9)).toBe("1시간 29분");
  });
});

describe("formatDayTitle", () => {
  it.each([
    ["2026-11-08", "2026년 11월 8일 일요일"],
    ["2026-11-09", "2026년 11월 9일 월요일"],
    ["2026-11-10", "2026년 11월 10일 화요일"],
    ["2026-11-11", "2026년 11월 11일 수요일"],
    ["2026-11-12", "2026년 11월 12일 목요일"],
    ["2026-11-13", "2026년 11월 13일 금요일"],
    ["2026-11-14", "2026년 11월 14일 토요일"],
    ["2028-02-29", "2028년 2월 29일 화요일"],
    ["1970-01-01", "1970년 1월 1일 목요일"],
  ])("%s는 %s", (key, text) => {
    expect(formatDayTitle(key)).toBe(text);
  });

  it("월·일에 0을 붙이지 않는다", () => {
    expect(formatDayTitle("2026-01-05")).toBe("2026년 1월 5일 월요일");
  });
});
