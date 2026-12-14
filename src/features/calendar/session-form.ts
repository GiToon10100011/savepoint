import { charLength } from "@/features/profiles/handle";
import type { DateKey } from "@/lib/calendar";
import { isRealDate } from "@/lib/keyset";
import type { PlaySessionInput } from "./calendar";

export const MAX_SESSION_MINUTES = 1440;
export const MAX_SESSION_NOTE = 200;

export type SessionField = "gameId" | "date" | "playtime" | "note";
export type SessionFormErrors = Partial<Record<SessionField, string>>;

/** 오류가 났을 때 폼을 다시 채우는 값(전부 문자열). 날짜는 화면(주소)이 정하므로 다시 채우지 않는다. */
export type SessionFormValues = { gameId: string; playtimeHours: string; playtimeMinutes: string; note: string };

export type SessionFormResult =
  | { ok: true; data: PlaySessionInput; values: SessionFormValues }
  | { ok: false; errors: SessionFormErrors; values: SessionFormValues };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const field = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

/**
 * 플레이 기록 폼 값을 검증한다. 클라이언트가 보낸 값은 믿지 않으므로 서버가 다시 본다(DB 제약과 같은 한도이고 DB가 마지막 방어선이다).
 * 날짜는 숨은 입력(화면의 주소에서 온 값)이라 실제 있는 날짜인지와, **오늘(한국)을 넘지 않는지**를 본다: 앞으로 할 플레이는 기록이 아니다.
 * 시간은 시간·분 두 칸이다(소수 시간 한 칸으로 받으면 저장할 때마다 분 단위 값이 반올림돼 바뀐다).
 */
export function parseSessionForm(form: FormData, today: DateKey): SessionFormResult {
  const values: SessionFormValues = {
    gameId: field(form, "gameId").trim(),
    playtimeHours: field(form, "playtimeHours").trim(),
    playtimeMinutes: field(form, "playtimeMinutes").trim(),
    note: field(form, "note").replace(/\r\n?/g, "\n").trim(),
  };
  const date = field(form, "date").trim();
  const errors: SessionFormErrors = {};

  if (!UUID.test(values.gameId)) errors.gameId = "기록할 게임을 골라 주세요.";

  if (!isRealDate(date)) errors.date = "올바른 날짜가 아니에요.";
  else if (date > today) errors.date = "앞으로 할 플레이는 기록할 수 없어요. 오늘까지의 날짜만 고를 수 있어요.";

  let minutes = 0;
  const { playtimeHours: hours, playtimeMinutes: mins } = values;
  // 자릿수는 숫자가 터무니없이 커지는 것만 막는다(9자리면 분으로 환산해도 안전한 정수다). 크기는 아래에서 본다.
  if ((hours !== "" && !/^\d{1,9}$/.test(hours)) || (mins !== "" && !/^\d{1,9}$/.test(mins))) {
    errors.playtime = "플레이 시간은 시간과 분을 0 이상의 정수로 적어 주세요.";
  } else if (mins !== "" && Number(mins) > 59) {
    errors.playtime = "분은 0에서 59 사이여야 해요.";
  } else {
    minutes = Number(hours || "0") * 60 + Number(mins || "0");
    if (minutes < 1) errors.playtime = "플레이 시간은 1분 이상이어야 해요.";
    else if (minutes > MAX_SESSION_MINUTES) errors.playtime = "한 번에 24시간(1,440분)까지만 기록할 수 있어요.";
  }

  if (charLength(values.note) > MAX_SESSION_NOTE) errors.note = `메모는 ${MAX_SESSION_NOTE}자 이하여야 해요.`;

  if (Object.keys(errors).length > 0) return { ok: false, errors, values };
  return { ok: true, values, data: { gameId: values.gameId, date, minutes, note: values.note === "" ? null : values.note } };
}
