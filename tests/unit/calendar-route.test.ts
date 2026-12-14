import { describe, expect, it } from "vitest";
import { CALENDAR_EVENT_TYPES } from "@/lib/calendar-events";
import { dayHref, monthHref, parseDayParams, parseEventTypes, parseMonthParams, parseYearParam, seoulToday, toggleEventType, yearHref } from "@/lib/calendar-route";

describe("seoulToday", () => {
  it("한국 날짜를 YYYY-MM-DD로 준다", () => {
    expect(seoulToday(new Date("2026-11-15T03:00:00Z"))).toBe("2026-11-15");
  });

  it("기준은 Asia/Seoul이다: UTC로는 전날인 한국 오전 시간이 한국 날짜로 나온다", () => {
    expect(seoulToday(new Date("2026-11-14T15:00:00Z"))).toBe("2026-11-15"); // 한국 00:00
    expect(seoulToday(new Date("2026-11-14T14:59:59.999Z"))).toBe("2026-11-14");
    expect(seoulToday(new Date("2026-12-31T15:00:00Z"))).toBe("2027-01-01");
  });
});

describe("parseYearParam", () => {
  it.each(["1970", "2026", "2100"])("받는다: %s", (value) => {
    expect(parseYearParam(value)).toBe(Number(value));
  });

  it.each([["", ""], ["1969", "1969"], ["2101", "2101"], ["2자리", "26"], ["5자리", "02026"], ["부호", "+2026"], ["소수", "2026.5"], ["글자", "abcd"], ["공백", " 2026"]])("거절한다: %s", (_name, value) => {
    expect(parseYearParam(value)).toBeNull();
  });
});

describe("parseMonthParams", () => {
  it("연도와 2자리 월을 받는다", () => {
    expect(parseMonthParams("2026", "11")).toEqual({ year: 2026, month: 11 });
    expect(parseMonthParams("2026", "01")).toEqual({ year: 2026, month: 1 });
    expect(parseMonthParams("2026", "12")).toEqual({ year: 2026, month: 12 });
  });

  it.each([["0월", "2026", "00"], ["13월", "2026", "13"], ["한 자리 월(같은 화면의 다른 주소)", "2026", "1"], ["세 자리 월", "2026", "011"], ["글자", "2026", "ab"], ["범위 밖 연도", "1969", "05"]])("거절한다: %s", (_name, year, month) => {
    expect(parseMonthParams(year, month)).toBeNull();
  });
});

describe("parseDayParams", () => {
  it("실제로 있는 날짜를 DateKey로 준다(윤년 포함)", () => {
    expect(parseDayParams("2026", "11", "08")).toBe("2026-11-08");
    expect(parseDayParams("2024", "02", "29")).toBe("2024-02-29");
    expect(parseDayParams("2026", "12", "31")).toBe("2026-12-31");
  });

  it.each([["없는 날(2월 30일)", "2026", "02", "30"], ["윤년이 아닌 해의 2월 29일", "2023", "02", "29"], ["30일까지인 달의 31일", "2026", "04", "31"], ["0일", "2026", "05", "00"], ["한 자리 일", "2026", "05", "5"], ["없는 달", "2026", "13", "01"]])("거절한다: %s", (_name, year, month, day) => {
    expect(parseDayParams(year, month, day)).toBeNull();
  });
});

describe("parseEventTypes", () => {
  it("쉼표로 나눈 알려진 종류를 항상 같은 순서로 준다", () => {
    expect(parseEventTypes("rated,ending_reached")).toEqual(["ending_reached", "rated"]);
    expect(parseEventTypes("play_session,play_started,reviewed")).toEqual(["play_started", "reviewed", "play_session"]);
  });

  it("쉼표 앞뒤의 공백은 무시한다(손으로 쓴 주소: `rated, ending_reached`)", () => {
    expect(parseEventTypes("rated, ending_reached")).toEqual(["ending_reached", "rated"]);
    expect(parseEventTypes(" reviewed ,  play_session ")).toEqual(["reviewed", "play_session"]);
  });

  it("중복·알 수 없는 값·공백은 버린다", () => {
    expect(parseEventTypes("rated,rated, rated ,nope,library_added,,")).toEqual(["rated"]); // library_added는 달력의 종류가 아니다
    expect(parseEventTypes("RATED")).toEqual([]);
  });

  it("값이 없거나 비어 있으면 필터 없음(빈 목록)이다. 배열이면 첫 값만 본다", () => {
    expect(parseEventTypes(undefined)).toEqual([]);
    expect(parseEventTypes("")).toEqual([]);
    expect(parseEventTypes(["rated", "reviewed"])).toEqual(["rated"]);
    expect(parseEventTypes([])).toEqual([]);
  });

  it("모든 종류를 줘도 그대로 돌려준다", () => {
    expect(parseEventTypes(CALENDAR_EVENT_TYPES.join(","))).toEqual([...CALENDAR_EVENT_TYPES]);
  });
});

describe("toggleEventType", () => {
  it("없으면 더하고 있으면 빼며 순서는 고정이다", () => {
    expect(toggleEventType([], "rated")).toEqual(["rated"]);
    expect(toggleEventType(["rated"], "ending_reached")).toEqual(["ending_reached", "rated"]);
    expect(toggleEventType(["ending_reached", "rated"], "rated")).toEqual(["ending_reached"]);
    expect(toggleEventType(["rated"], "rated")).toEqual([]);
  });
});

describe("주소 만들기", () => {
  it("월·일은 2자리로, 필터가 없으면 쿼리를 붙이지 않는다", () => {
    expect(yearHref(2026)).toBe("/calendar/2026");
    expect(monthHref(2026, 1)).toBe("/calendar/2026/01");
    expect(monthHref(2026, 11)).toBe("/calendar/2026/11");
    expect(dayHref("2026-11-08")).toBe("/calendar/2026/11/08");
  });

  it("필터가 있으면 정해진 순서로 쿼리에 싣는다", () => {
    expect(monthHref(2026, 11, ["ending_reached", "rated"])).toBe("/calendar/2026/11?types=ending_reached,rated");
    expect(dayHref("2026-11-08", ["reviewed"])).toBe("/calendar/2026/11/08?types=reviewed");
  });

  it("만든 주소는 다시 읽으면 같은 값이다", () => {
    const types = ["play_started", "rated"] as const;
    const url = new URL(monthHref(2026, 7, [...types]), "http://x");
    expect(parseEventTypes(url.searchParams.get("types") ?? undefined)).toEqual([...types]);
    const [, , year, month] = url.pathname.split("/");
    expect(parseMonthParams(year, month)).toEqual({ year: 2026, month: 7 });
    const day = new URL(dayHref("2026-07-04"), "http://x").pathname.split("/");
    expect(parseDayParams(day[2], day[3], day[4])).toBe("2026-07-04");
  });
});
