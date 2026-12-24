"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState, useId } from "react";
import { Button } from "@/components/ui/button";
import { removeAvatarAction, uploadAvatarAction, type AvatarState } from "../actions";
import { SAVE_FAILED } from "../profile-form";
import { Avatar } from "./avatar";

const MAX_SIDE = 512;
const UNREADABLE = "이 사진은 읽을 수 없어요. JPEG·PNG·WebP를 골라 주세요.";

/** 큰 사진이 업로드 한도에 걸리지 않게 보내기 전에 브라우저에서 긴 변 512px JPEG로 줄인다. 서버는 다시 검증하고 인코딩한다. */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas unavailable");
  // JPEG에는 투명도가 없어 투명한 곳이 검게 남는다. 흰 바탕을 먼저 깐다.
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("encode failed"))), "image/jpeg", 0.9);
  });
}

async function send(prev: AvatarState, form: FormData): Promise<AvatarState> {
  if (form.get("intent") === "remove") return removeAvatarAction();

  const file = form.get("avatar");
  if (!(file instanceof File) || file.size === 0) return { error: "사진을 골라 주세요." };
  let image: Blob;
  try {
    image = await shrink(file);
  } catch {
    return { error: UNREADABLE };
  }
  const data = new FormData();
  data.set("avatar", image, "avatar.jpg");
  return uploadAvatarAction(prev, data);
}

/** 요청이 끊기면 액션 호출이 거부된다. 오류 화면 대신 폼 안에서 알린다. */
async function submit(prev: AvatarState, form: FormData): Promise<AvatarState> {
  try {
    return await send(prev, form);
  } catch (error) {
    unstable_rethrow(error);
    return { error: SAVE_FAILED };
  }
}

export function AvatarForm({ avatarUrl, nickname }: { avatarUrl: string | null; nickname: string }) {
  const [state, formAction, pending] = useActionState<AvatarState, FormData>(submit, null);
  const id = useId();

  return (
    <form action={formAction} className="mt-6 flex items-start gap-4">
      <Avatar url={avatarUrl} nickname={nickname} size={80} />
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="mb-2 block text-sm font-semibold">
          프로필 사진
        </label>
        <input id={id} type="file" name="avatar" accept="image/jpeg,image/png,image/webp" disabled={pending} className="block min-h-11 w-full text-sm" />
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="submit" variant="secondary" size="sm" disabled={pending} aria-busy={pending}>
            사진 올리기
          </Button>
          {avatarUrl ? (
            <Button type="submit" name="intent" value="remove" variant="destructive" size="sm" disabled={pending}>
              아바타 지우기
            </Button>
          ) : null}
        </div>
        {state?.error ? (
          <p role="alert" className="mt-2 text-xs text-error">
            {state.error}
          </p>
        ) : null}
      </div>
    </form>
  );
}
