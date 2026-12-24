"use server";

import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { appPool } from "@/server/db/client";
import { avatarStorage, type AvatarStorage } from "@/server/storage";
import { getViewer } from "@/server/viewer";
import { AVATAR_MAX_BYTES, AvatarImageError, processAvatar } from "./avatar-image";
import { parseProfileForm, SAVE_FAILED, type ProfileFormErrors, type ProfileFormValues } from "./profile-form";
import { currentAvatarUrl, HandleTakenError, replaceAvatarUrl, updateProfile, type ProfileOwner } from "./update-profile";

/** 프로필 폼에 돌려주는 상태. 오류 뒤에도 입력이 남도록 값을 함께 돌려준다. */
export type ProfileState = { saved?: boolean; error?: string; errors?: ProfileFormErrors; values?: ProfileFormValues } | null;
export type AvatarState = { saved?: boolean; error?: string } | null;

const LOGIN_REQUIRED = "로그인이 필요해요.";
const TOO_LARGE = "이미지는 1MB까지 올릴 수 있어요.";
const UNSUPPORTED = "JPEG·PNG·WebP 이미지만 올릴 수 있어요.";

/** 원인은 서버 로그에만 남긴다(입력값은 남기지 않는다). */
function log(error: unknown) {
  console.error("[profiles] 처리 실패:", error instanceof Error ? error.message : "알 수 없는 오류");
}

/** 쓰기는 항상 세션을 먼저 확인한다. 조회가 실패해도 액션이 거부되지 않고 결과로 알린다. */
async function authorize(): Promise<{ user: ProfileOwner } | { error: string }> {
  try {
    const viewer = await getViewer();
    if (!viewer) return { error: LOGIN_REQUIRED };
    return { user: { authUserId: viewer.user.id, profileId: viewer.profile.id } };
  } catch (error) {
    log(error);
    return { error: SAVE_FAILED };
  }
}

export async function saveProfileAction(_prev: ProfileState, form: FormData): Promise<ProfileState> {
  const session = await authorize();
  const parsed = parseProfileForm(form);
  if ("error" in session) return { error: session.error, values: parsed.values };
  if (!parsed.ok) return { errors: parsed.errors, values: parsed.values };

  try {
    await updateProfile(appPool(), session.user, parsed.data);
  } catch (error) {
    if (error instanceof HandleTakenError) return { errors: { handle: "이미 사용 중인 핸들이에요." }, values: parsed.values };
    log(error);
    return { error: SAVE_FAILED, values: parsed.values };
  }
  refresh();
  return { saved: true, values: parsed.values };
}

/** 못 지운 객체는 남을 뿐이라 저장 결과를 바꾸지 않는다. */
async function discard(storage: () => AvatarStorage, url: string | null) {
  if (!url) return;
  try {
    await storage().remove(url);
  } catch (error) {
    log(error);
  }
}

/** DB 오류는 커밋 뒤에 났을 수도 있다. 행이 가리키지 않는 것을 확인했을 때만 방금 올린 객체를 지운다. */
async function discardUnreferenced(storage: AvatarStorage, user: ProfileOwner, url: string) {
  try {
    if ((await currentAvatarUrl(appPool(), user)) !== url) await storage.remove(url);
  } catch (error) {
    log(error);
  }
}

/** 올린 사진은 원본을 저장하지 않고 다시 인코딩해 새 키에 둔다. 필드 이름은 `avatar`. */
export async function uploadAvatarAction(_prev: AvatarState, form: FormData): Promise<AvatarState> {
  const session = await authorize();
  if ("error" in session) return { error: session.error };

  const file = form.get("avatar");
  if (!(file instanceof File) || file.size === 0) return { error: "사진을 골라 주세요." };
  if (file.size > AVATAR_MAX_BYTES) return { error: TOO_LARGE };

  try {
    const image = await processAvatar(Buffer.from(await file.arrayBuffer()));
    const storage = avatarStorage();
    const url = await storage.put(`avatars/${session.user.profileId}/${randomUUID()}.webp`, image);
    let previous: string | null;
    try {
      previous = await replaceAvatarUrl(appPool(), session.user, url);
    } catch (error) {
      await discardUnreferenced(storage, session.user, url);
      throw error;
    }
    await discard(() => storage, previous);
  } catch (error) {
    if (error instanceof AvatarImageError) return { error: error.reason === "too_large" ? TOO_LARGE : UNSUPPORTED };
    log(error);
    return { error: SAVE_FAILED };
  }
  refresh();
  return { saved: true };
}

export async function removeAvatarAction(): Promise<AvatarState> {
  const session = await authorize();
  if ("error" in session) return { error: session.error };

  try {
    const previous = await replaceAvatarUrl(appPool(), session.user, null);
    // 저장소 설정이 없어도 URL은 비워진 상태이므로 성공이다.
    await discard(avatarStorage, previous);
  } catch (error) {
    log(error);
    return { error: SAVE_FAILED };
  }
  refresh();
  return { saved: true };
}
