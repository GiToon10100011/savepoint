import "server-only";
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const BUCKET = "avatars";
/** 우리가 만드는 키만 지운다. */
const KEY_PATTERN = /^avatars\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/;

export type AvatarStorage = {
  /** 올리고 공개 URL을 돌려준다 */
  put(key: string, body: Buffer): Promise<string>;
  /** 우리 버킷의 객체 URL이 아니면 아무것도 하지 않는다 */
  remove(url: string): Promise<void>;
};

const baseUrl = (endpoint: string) => `${endpoint.replace(/\/+$/, "")}/${BUCKET}/`;

export function ownKeyFromUrl(url: string, endpoint: string): string | null {
  const base = baseUrl(endpoint);
  if (!url.startsWith(base)) return null;
  const key = url.slice(base.length);
  return KEY_PATTERN.test(key) ? key : null;
}

let client: S3Client | undefined;

export function avatarStorage(): AvatarStorage {
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  if (!endpoint) throw new Error("AWS_ENDPOINT_URL_S3 is not set");
  // 자격 증명·리전·엔드포인트는 표준 AWS_* 환경 변수에서 읽는다. Neon은 path-style 주소만 받는다.
  const s3 = (client ??= new S3Client({ forcePathStyle: true }));

  return {
    async put(key, body) {
      await s3.send(
        new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: "image/webp", CacheControl: "public, max-age=31536000, immutable" }),
      );
      return `${baseUrl(endpoint)}${key}`;
    },
    async remove(url) {
      const key = ownKeyFromUrl(url, endpoint);
      if (key) await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
    },
  };
}
