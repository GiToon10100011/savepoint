"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { NotInLibraryError } from "@/features/library/library";
import { GameNotFoundError } from "@/features/ratings/ratings";
import { isRealDate } from "@/lib/keyset";
import { seoulToday } from "@/lib/calendar-route";
import { appPool } from "@/server/db/client";
import { getViewer } from "@/server/viewer";
import { addPlaySession, deletePlaySession, startGameOn, type CalendarUser } from "./calendar";
import { parseSessionForm, type SessionFormErrors, type SessionFormValues } from "./session-form";

export type CalendarErrorCode = "invalid" | "unauthenticated" | "not_found" | "failed";

/** 플레이 기록 폼에 돌려주는 상태. 오류 뒤에도 입력이 남도록 값을 함께 돌려준다. */
export type SaveSessionState = {
  /** 저장에 성공했다 */
  saved?: boolean;
  /** 필드에 붙지 않는 오류(로그인 필요, 라이브러리에 없는 게임, 저장 실패) */
  error?: string;
  errors?: SessionFormErrors;
  values?: SessionFormValues;
} | null;

export type DeleteSessionResult = { ok: true } | { ok: false; code: CalendarErrorCode };
export type StartGameResult = { ok: true; added: boolean; startedOnSet: boolean; endedBefore?: true } | { ok: false; code: CalendarErrorCode | "future" };

// 클라이언트가 보낸 값은 믿지 않는다: ID는 형식까지 확인한다.
const deleteInput = z.object({ eventId: z.uuid() });
const startInput = z.object({ gameId: z.uuid(), date: z.string() });

const SAVE_FAILED = "저장하지 못했어요. 잠시 후 다시 시도해 주세요.";

/**
 * 쓰기는 항상 세션을 먼저 확인한다. 프로필은 첫 로그인에서 만들어진다. 인증 서버나 프로필 조회가 실패해도 액션이 거부되지
 * 않고 결과로 알린다(거부되면 화면이 오류 경계로 가 버린다).
 */
async function authorize(): Promise<{ user: CalendarUser } | { code: "unauthenticated" | "failed" }> {
  try {
    const viewer = await getViewer();
    if (!viewer) return { code: "unauthenticated" };
    return { user: { authUserId: viewer.user.id, profileId: viewer.profile.id } };
  } catch (error) {
    log(error);
    return { code: "failed" };
  }
}

/** 원인은 서버 로그에만 남기고(입력값은 남기지 않는다) 사용자에게는 일반 문구를 보여 준다. */
function log(error: unknown) {
  console.error("[calendar] 처리 실패:", error instanceof Error ? error.message : "알 수 없는 오류");
}

function failure(error: unknown): { ok: false; code: CalendarErrorCode } {
  if (error instanceof GameNotFoundError || error instanceof NotInLibraryError) return { ok: false, code: "not_found" };
  log(error);
  return { ok: false, code: "failed" };
}

/** 일별 기록에서 플레이 기록(게임·시간·메모)을 남긴다. 폼 값은 서버에서 다시 검증한다. 내 라이브러리에 있는 게임만 기록할 수 있다. */
export async function addPlaySessionAction(_prev: SaveSessionState, formData: FormData): Promise<SaveSessionState> {
  const session = await authorize();
  const parsed = parseSessionForm(formData, seoulToday());
  if ("code" in session) return { error: session.code === "unauthenticated" ? "로그인이 필요해요." : SAVE_FAILED, values: parsed.values };
  if (!parsed.ok) return { errors: parsed.errors, values: parsed.values };

  try {
    await addPlaySession(appPool(), session.user, parsed.data);
  } catch (error) {
    if (error instanceof NotInLibraryError) return { errors: { gameId: "내 라이브러리에 있는 게임만 기록할 수 있어요." }, values: parsed.values };
    log(error);
    return { error: SAVE_FAILED, values: parsed.values };
  }
  refresh(); // 같은 응답에 현재 화면의 새 렌더링이 실려 와서 목록과 달력의 건수가 바로 바뀐다
  // 성공하면 값을 돌려주지 않는다: 폼이 비어 있는 새 폼으로 돌아가 이어서 다른 기록을 남길 수 있다.
  return { saved: true };
}

/** 내가 남긴 플레이 기록을 지운다(파생 이벤트와 남의 기록은 지울 수 없다). */
export async function deletePlaySessionAction(input: unknown): Promise<DeleteSessionResult> {
  const session = await authorize();
  if ("code" in session) return { ok: false, code: session.code };
  const parsed = deleteInput.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid" };

  try {
    await deletePlaySession(appPool(), session.user, parsed.data.eventId);
    refresh();
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

/**
 * 일별 기록의 `게임 추가하기`: 게임을 라이브러리에 등록하고 시작일을 그 날짜로 채운다. 이미 라이브러리에 있으면 시작일이 비어 있을 때만
 * 채운다(결과의 `startedOnSet`). 앞으로의 날짜는 시작일로 기록할 수 없다.
 */
export async function startGameOnAction(input: unknown): Promise<StartGameResult> {
  const session = await authorize();
  if ("code" in session) return { ok: false, code: session.code };
  const parsed = startInput.safeParse(input);
  if (!parsed.success || !isRealDate(parsed.data.date)) return { ok: false, code: "invalid" };
  if (parsed.data.date > seoulToday()) return { ok: false, code: "future" };

  try {
    const result = await startGameOn(appPool(), session.user, parsed.data.gameId, parsed.data.date);
    refresh();
    return { ok: true, ...result };
  } catch (error) {
    return failure(error);
  }
}
