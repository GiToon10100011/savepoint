import { HANDLE_PATTERN, NICKNAME_MAX, charLength } from "./handle";

export const BIO_MAX = 200;
export const SAVE_FAILED = "저장하지 못했어요. 잠시 후 다시 시도해 주세요.";

// 공백·제어·서식 문자, 기본으로 그리지 않는 문자(U+200B, U+3164 등), 빈 점자(U+2800).
const INVISIBLE = /[\p{White_Space}\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** 서버가 저장하는 값. */
export type ProfileInput = { handle: string; nickname: string; bio: string | null };
/** 오류가 났을 때 폼을 다시 채우는 값. */
export type ProfileFormValues = { handle: string; nickname: string; bio: string };
export type ProfileFormErrors = Partial<Record<keyof ProfileFormValues, string>>;

const field = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

/** 프로필 폼 값을 서버에서 다시 검증한다(DB 제약과 같은 한도). 줄바꿈은 `\n`으로 통일해 DB의 글자 수와 같게 센다. */
export function parseProfileForm(
  form: FormData,
): { ok: true; data: ProfileInput; values: ProfileFormValues } | { ok: false; errors: ProfileFormErrors; values: ProfileFormValues } {
  const values: ProfileFormValues = {
    handle: field(form, "handle").trim().toLowerCase(),
    nickname: field(form, "nickname").trim(),
    bio: field(form, "bio").replace(/\r\n?/g, "\n").trim(),
  };

  const errors: ProfileFormErrors = {};
  if (!HANDLE_PATTERN.test(values.handle)) errors.handle = "핸들은 영문 소문자·숫자·밑줄 3–20자예요.";
  // 보이는 글자가 하나라도 있어야 한다(작성자 링크가 닉네임만 그린다). 이모지를 잇는 문자는 값에 그대로 둔다.
  if (!values.nickname.replace(INVISIBLE, "")) errors.nickname = "닉네임을 입력해 주세요.";
  else if (charLength(values.nickname) > NICKNAME_MAX) errors.nickname = `닉네임은 ${NICKNAME_MAX}자까지 쓸 수 있어요.`;
  if (charLength(values.bio) > BIO_MAX) errors.bio = `자기소개는 ${BIO_MAX}자까지 쓸 수 있어요.`;

  if (Object.keys(errors).length > 0) return { ok: false, errors, values };
  return { ok: true, data: { handle: values.handle, nickname: values.nickname, bio: values.bio || null }, values };
}
