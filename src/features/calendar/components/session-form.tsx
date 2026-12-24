"use client";

import { useActionState, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import type { DateKey } from "@/lib/calendar";
import { addPlaySessionAction, type SaveSessionState } from "../actions";
import { MAX_SESSION_NOTE } from "../session-form";

const FIELD =
  "h-10 w-full border border-line-input bg-card px-3 text-sm font-normal text-fg focus:border-ink aria-[invalid=true]:border-error disabled:cursor-not-allowed disabled:bg-disabled disabled:text-muted";
const TEXTAREA =
  "w-full border border-line-input bg-card px-3 py-2 text-sm font-normal text-fg focus:border-ink aria-[invalid=true]:border-error disabled:cursor-not-allowed disabled:bg-disabled disabled:text-muted";

type SessionFormProps = {
  /** 기록할 날짜(화면의 주소가 정한다). 숨은 입력으로 보내고 서버가 다시 검증한다. */
  date: DateKey;
  /** 기록할 수 있는 게임: 내 라이브러리의 게임. */
  games: { id: string; title: string }[];
};

/**
 * 그날의 플레이 기록(게임·시간·메모)을 남기는 폼. 내 라이브러리에 있는 게임만 고를 수 있다.
 * 입력은 모두 비제어(defaultValue)다: 저장이 끝나 React가 폼을 비우면 새 기록을 이어서 쓸 수 있고, 오류일 때는 서버가 돌려준 값으로 다시 채워진다.
 */
export function SessionForm({ date, games }: SessionFormProps) {
  const [state, formAction, pending] = useActionState<SaveSessionState, FormData>(addPlaySessionAction, null);
  // 입력칸의 id는 폼마다 달라야 한다: Next(cacheComponents)는 다른 날로 이동해도 이전 화면을 숨긴 채 DOM에 남겨 두므로 고정 id면 라벨이 엉뚱한 칸을 가리킨다.
  const id = useId();
  const values = state?.values;
  const errors = state?.errors;
  // React는 액션이 끝나면 폼을 비우는데, `select`는 `defaultValue`가 바뀌어도 처음 값으로 돌아간다. 결과가 올 때마다 새로 그려 돌려받은 게임을 남긴다.
  const [result, setResult] = useState({ state, count: 0 });
  if (result.state !== state) setResult({ state, count: result.count + 1 });

  if (games.length === 0) {
    return (
      <p className="type-body-sm text-muted">
        플레이 기록은 라이브러리에 있는 게임에만 남길 수 있어요. 아래 <strong className="font-semibold text-fg">게임 추가하기</strong>로 이 날 시작한 게임을 먼저 담아 보세요.
      </p>
    );
  }

  return (
    // noValidate: 브라우저 기본 검증 말풍선 대신 서버가 돌려주는 한국어 안내를 쓴다.
    <form action={formAction} noValidate className="grid gap-4">
      <input type="hidden" name="date" value={date} />

      <div>
        <label htmlFor={`${id}-game`} className="mb-1 block text-sm font-semibold">
          게임
        </label>
        <select
          key={result.count}
          id={`${id}-game`}
          name="gameId"
          defaultValue={values?.gameId ?? ""}
          disabled={pending}
          aria-invalid={errors?.gameId ? true : undefined}
          aria-describedby={errors?.gameId ? `${id}-game-error` : undefined}
          className={FIELD}
        >
          <option value="">게임을 골라 주세요</option>
          {games.map((game) => (
            <option key={game.id} value={game.id}>
              {game.title}
            </option>
          ))}
        </select>
        {errors?.gameId ? (
          <p id={`${id}-game-error`} aria-live="polite" className="mt-2 text-xs text-error">
            {errors.gameId}
          </p>
        ) : null}
      </div>

      <fieldset className="m-0 border-0 p-0" disabled={pending}>
        <legend className="mb-1 p-0 text-sm font-semibold">플레이 시간</legend>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              name="playtimeHours"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={values?.playtimeHours ?? ""}
              aria-invalid={errors?.playtime ? true : undefined}
              aria-describedby={errors?.playtime ? `${id}-time-error` : undefined}
              className={`${FIELD} w-20`}
            />
            시간
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              name="playtimeMinutes"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={values?.playtimeMinutes ?? ""}
              aria-invalid={errors?.playtime ? true : undefined}
              aria-describedby={errors?.playtime ? `${id}-time-error` : undefined}
              className={`${FIELD} w-20`}
            />
            분
          </label>
        </div>
        {errors?.playtime ? (
          <p id={`${id}-time-error`} aria-live="polite" className="mt-2 text-xs text-error">
            {errors.playtime}
          </p>
        ) : (
          <p className="mt-2 text-xs text-muted">한 번에 1분부터 24시간까지 기록할 수 있어요.</p>
        )}
      </fieldset>

      <div>
        <label htmlFor={`${id}-note`} className="mb-1 block text-sm font-semibold">
          메모 <span className="font-normal text-muted">(선택)</span>
        </label>
        <textarea
          id={`${id}-note`}
          name="note"
          rows={3}
          defaultValue={values?.note ?? ""}
          disabled={pending}
          aria-invalid={errors?.note ? true : undefined}
          aria-describedby={[`${id}-note-hint`, errors?.note ? `${id}-note-error` : null].filter(Boolean).join(" ")}
          className={TEXTAREA}
        />
        <p id={`${id}-note-hint`} className="mt-2 text-xs text-muted">
          {MAX_SESSION_NOTE}자까지 쓸 수 있어요.
        </p>
        {errors?.note ? (
          <p id={`${id}-note-error`} aria-live="polite" className="mt-2 text-xs text-error">
            {errors.note}
          </p>
        ) : null}
      </div>

      {errors?.date ? (
        <p role="alert" className="type-body-sm text-error">
          {errors.date}
        </p>
      ) : null}
      {state?.error ? (
        <p role="alert" className="type-body-sm">
          {state.error}
        </p>
      ) : null}
      {state?.saved ? (
        <p role="status" className="type-body-sm">
          플레이 기록을 남겼어요.
        </p>
      ) : null}

      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "저장하는 중…" : "기록 남기기"}
        </Button>
      </div>
    </form>
  );
}
