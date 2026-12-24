import sharp from "sharp";

export const AVATAR_MAX_BYTES = 1_048_576;
const SIZE = 256;
const MAX_PIXELS = 25_000_000;
const FORMATS = new Set(["jpeg", "png", "webp"]);

export class AvatarImageError extends Error {
  constructor(readonly reason: "too_large" | "unsupported") {
    super(`avatar ${reason}`);
    this.name = "AvatarImageError";
  }
}

/**
 * 올라온 사진을 256×256 WebP로 다시 인코딩한다. 원본 바이트를 저장하지 않으므로 위치 정보 같은 메타데이터가 남지 않는다.
 * EXIF 방향은 지우기 전에 적용한다. 형식은 파일 이름이나 MIME이 아니라 내용으로 판단한다.
 */
export async function processAvatar(input: Buffer): Promise<Buffer> {
  if (input.length > AVATAR_MAX_BYTES) throw new AvatarImageError("too_large");
  try {
    const image = sharp(input, { limitInputPixels: MAX_PIXELS });
    const { format } = await image.metadata();
    if (!format || !FORMATS.has(format)) throw new AvatarImageError("unsupported");
    return await image.rotate().resize(SIZE, SIZE, { fit: "cover" }).webp().toBuffer();
  } catch (error) {
    if (error instanceof AvatarImageError) throw error;
    throw new AvatarImageError("unsupported");
  }
}
