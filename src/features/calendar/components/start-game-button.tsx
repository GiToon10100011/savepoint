"use client";

import { useId, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { DateKey } from "@/lib/calendar";
import { startGameOnAction, type StartGameResult } from "../actions";

const FAILURES = {
  invalid: "이 게임은 추가할 수 없어요.",
  unauthenticated: "로그인이 필요해요.",
  not_found: "게임을 찾지 못했어요.",
  failed: "추가하지 못했어요. 잠시 후 다시 시도해 주세요.",
  future: "앞으로의 날짜에는 시작일을 남길 수 없어요.",
} as const;

/** 결과 문구. 이미 시작일이 있는 게임은 덮어쓰지 않아서(서비스가 비어 있을 때만 채운다) 그 사실을 알려 준다. */
function message(result: StartGameResult): { text: string; failed: boolean } {
  if (!result.ok) return { text: FAILURES[result.code], failed: true };
  if (result.added) return { text: "라이브러리에 담고 이 날을 시작일로 남겼어요.", failed: false };
  if (result.startedOnSet) return { text: "이 날을 시작일로 남겼어요.", failed: false };
  if (result.endedBefore) return { text: "엔딩 달성일보다 늦은 날이라 시작일로 남기지 않았어요.", failed: false };
  return { text: "이미 시작일이 있어서 그대로 뒀어요.", failed: false };
}

/** 한 게임의 `이 날 시작` 버튼. 결과는 버튼 아래에 알린다(성공해도 서버가 화면을 다시 그리지만 이 줄은 남는다). */
export function StartGameButton({ gameId, gameTitle, date }: { gameId: string; gameTitle: string; date: DateKey }) {
  const noteId = useId();
  const [pending, startPending] = useTransition();
  const [result, setResult] = useState<{ text: string; failed: boolean } | null>(null);

  function start() {
    setResult(null);
    startPending(async () => {
      try {
        setResult(message(await startGameOnAction({ gameId, date })));
      } catch {
        setResult({ text: FAILURES.failed, failed: true });
      }
    });
  }

  return (
    <div className="shrink-0 text-right">
      <Button variant="secondary" size="sm" onClick={start} disabled={pending} aria-busy={pending} aria-describedby={result ? noteId : undefined}>
        <span aria-hidden="true">{pending ? "추가하는 중…" : "이 날 시작"}</span>
        <span className="sr-only">{`${gameTitle}을(를) 이 날 시작한 게임으로 추가`}</span>
      </Button>
      {result ? (
        <p id={noteId} role={result.failed ? "alert" : "status"} className="type-body-sm mt-1 max-w-48 text-right">
          {result.text}
        </p>
      ) : null}
    </div>
  );
}
