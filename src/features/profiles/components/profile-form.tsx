"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/input";
import { saveProfileAction, type ProfileState } from "../actions";
import { NICKNAME_MAX } from "../handle";
import { BIO_MAX, parseProfileForm, SAVE_FAILED, type ProfileFormValues } from "../profile-form";

const TEXTAREA =
  "w-full border border-line-input bg-card px-3 py-2 text-sm font-normal text-fg focus:border-ink aria-[invalid=true]:border-error disabled:cursor-not-allowed disabled:bg-disabled disabled:text-muted";

/** 요청이 끊기면 액션 호출이 거부된다. 오류 화면 대신 입력을 남기고 알린다. */
async function save(prev: ProfileState, form: FormData): Promise<ProfileState> {
  try {
    return await saveProfileAction(prev, form);
  } catch (error) {
    unstable_rethrow(error);
    return { error: SAVE_FAILED, values: parseProfileForm(form).values };
  }
}

export function ProfileForm({ current }: { current: ProfileFormValues }) {
  const [state, formAction, pending] = useActionState<ProfileState, FormData>(save, null);
  // 다시 고치기 시작하면 `저장했어요` 안내를 거둔다.
  const [editedAfter, setEditedAfter] = useState<ProfileState>(null);
  // Next(cacheComponents)는 이전 화면을 숨긴 채 남겨 두므로 id는 고정하지 않는다.
  const id = useId();
  // 비제어 입력이라 저장 뒤 폼이 초기화되면 돌려받은 값(오류면 입력한 값)으로 남는다.
  const values = state?.values ?? current;
  const errors = state?.errors;
  const bioId = `${id}-bio`;

  return (
    <form action={formAction} noValidate onChange={() => setEditedAfter(state)} className="mt-8 grid gap-5 border-t border-line pt-8">
      <TextField
        id={`${id}-nickname`}
        name="nickname"
        label="닉네임"
        hint={`${NICKNAME_MAX}자까지 쓸 수 있어요.`}
        defaultValue={values.nickname}
        error={errors?.nickname}
        autoComplete="nickname"
        readOnly={pending}
      />
      <TextField
        id={`${id}-handle`}
        name="handle"
        label="핸들"
        hint="영문 소문자·숫자·밑줄 3–20자. 바꾸면 프로필 주소도 바뀌어요."
        defaultValue={values.handle}
        error={errors?.handle}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        readOnly={pending}
      />
      <div>
        <label htmlFor={bioId} className="mb-2 block text-sm font-semibold">
          자기소개
        </label>
        <textarea
          id={bioId}
          name="bio"
          rows={4}
          defaultValue={values.bio}
          readOnly={pending}
          aria-invalid={errors?.bio ? true : undefined}
          aria-describedby={[`${bioId}-hint`, errors?.bio ? `${bioId}-error` : null].filter(Boolean).join(" ")}
          className={TEXTAREA}
        />
        <p id={`${bioId}-hint`} className="mt-2 text-xs text-muted">
          {BIO_MAX}자까지 쓸 수 있어요.
        </p>
        {errors?.bio ? (
          <p id={`${bioId}-error`} aria-live="polite" className="mt-2 text-xs text-error">
            {errors.bio}
          </p>
        ) : null}
      </div>

      {state?.error ? (
        <p role="alert" className="type-body-sm">
          {state.error}
        </p>
      ) : null}
      {state?.saved && editedAfter !== state ? (
        <p role="status" className="type-body-sm">
          저장했어요.
        </p>
      ) : null}

      <div>
        <Button type="submit" disabled={pending} aria-busy={pending}>
          저장
        </Button>
      </div>
    </form>
  );
}
