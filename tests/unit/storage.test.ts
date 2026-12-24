import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { ownKeyFromUrl } from "@/server/storage";

const ENDPOINT = "https://br-test.storage.example.com";
const KEY = "avatars/123e4567-e89b-42d3-a456-426614174000/223e4567-e89b-42d3-a456-426614174000.webp";

describe("ownKeyFromUrl", () => {
  it("우리 버킷의 객체 URL에서 키를 돌려준다(엔드포인트 끝의 /는 무시)", () => {
    expect(ownKeyFromUrl(`${ENDPOINT}/avatars/${KEY}`, ENDPOINT)).toBe(KEY);
    expect(ownKeyFromUrl(`${ENDPOINT}/avatars/${KEY}`, `${ENDPOINT}/`)).toBe(KEY);
  });

  it.each([
    ["다른 호스트", `https://evil.example.com/avatars/${KEY}`],
    ["호스트 접두사만 같음", `${ENDPOINT}.evil.com/avatars/${KEY}`],
    ["다른 버킷", `${ENDPOINT}/other/${KEY}`],
    ["상위 경로", `${ENDPOINT}/avatars/avatars/../secret.webp`],
    ["인코딩한 상위 경로", `${ENDPOINT}/avatars/avatars/%2e%2e/secret.webp`],
    ["쿼리", `${ENDPOINT}/avatars/${KEY}?x=1`],
    ["형식이 다른 키", `${ENDPOINT}/avatars/avatars/a.webp`],
  ])("%s는 null", (_name, url) => {
    expect(ownKeyFromUrl(url, ENDPOINT)).toBeNull();
  });
});
