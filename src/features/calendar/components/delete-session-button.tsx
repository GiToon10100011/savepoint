"use client";

import { useId, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { deletePlaySessionAction, type CalendarErrorCode } from "../actions";

const MESSAGES: Record<CalendarErrorCode, string> = {
  invalid: "지울 수 없는 기록이에요.",
  unauthenticated: "로그인이 필요해요.",
  not_found: "이미 지워졌거나 지울 수 없는 기록이에요.",
  failed: "지우지 못했어요. 잠시 후 다시 시도해 주세요.",
};

/**
 * 내가 남긴 플레이 기록 하나를 지운다. 되돌릴 수 없어서 한 번 더 묻는다.
 * 성공하면 서버가 화면을 다시 그려 목록에서 이 행이 사라진다(그래서 성공 안내는 따로 없다).
 */
export function DeleteSessionButton({ eventId, gameTitle }: { eventId: string; gameTitle: string }) {
  const errorId = useId();
  const [removing, startRemoving] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function remove() {
    if (!window.confirm(`${gameTitle}의 플레이 기록을 지울까요?`)) return;
    setError(null);
    startRemoving(async () => {
      try {
        const result = await deletePlaySessionAction({ eventId });
        if (!result.ok) setError(MESSAGES[result.code]);
      } catch {
        setError(MESSAGES.failed);
      }
    });
  }

  return (
    <div className="shrink-0 text-right">
      <Button variant="ghost" size="sm" onClick={remove} disabled={removing} aria-busy={removing} aria-describedby={error ? errorId : undefined}>
        {/* 같은 화면에 지우기 버튼이 여럿이라 어느 기록인지 이름에 담는다. */}
        <span aria-hidden="true">{removing ? "지우는 중…" : "지우기"}</span>
        <span className="sr-only">{`${gameTitle} 플레이 기록 지우기`}</span>
      </Button>
      {error ? (
        <p id={errorId} role="alert" className="type-body-sm mt-1">
          {error}
        </p>
      ) : null}
    </div>
  );
}
