import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { AVATAR_MAX_BYTES, processAvatar } from "@/features/profiles/avatar-image";

const solid = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "black" } });

describe("processAvatar", () => {
  it("256×256 WebP로 바꾸고 메타데이터를 지운다", async () => {
    const jpeg = await solid(800, 400).withExif({ IFD0: { Copyright: "secret" } }).jpeg().toBuffer();
    const meta = await sharp(await processAvatar(jpeg)).metadata();
    expect([meta.format, meta.width, meta.height, meta.exif]).toEqual(["webp", 256, 256, undefined]);
  });

  it("EXIF 방향을 적용한다", async () => {
    // 왼쪽 빨강·오른쪽 파랑 + orientation 6(시계 방향 90도) → 위 빨강·아래 파랑
    const half = await sharp({ create: { width: 200, height: 400, channels: 3, background: "#0000ff" } }).png().toBuffer();
    const input = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#ff0000" } })
      .composite([{ input: half, left: 200, top: 0 }])
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const { data, info } = await sharp(await processAvatar(input)).raw().toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number) => {
      const at = (y * info.width + x) * info.channels;
      return data[at] > data[at + 2] ? "red" : "blue";
    };
    expect([pixel(20, 20), pixel(235, 20), pixel(20, 235), pixel(235, 235)]).toEqual(["red", "red", "blue", "blue"]);
  });

  it.each([
    ["이미지가 아닌 파일", async () => Buffer.from("not an image")],
    ["SVG", async () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')],
    ["GIF", async () => solid(10, 10).gif().toBuffer()],
    ["잘린 JPEG", async () => (await solid(800, 400).jpeg().toBuffer()).subarray(0, 100)],
    ["픽셀 수가 거대한 PNG", async () => solid(8000, 8000).png({ compressionLevel: 9 }).toBuffer()],
  ])("%s은 unsupported다", async (_name, make) => {
    const input = await make();
    expect(input.length).toBeLessThanOrEqual(AVATAR_MAX_BYTES);
    await expect(processAvatar(input)).rejects.toMatchObject({ reason: "unsupported" });
  });

  it("1MB를 넘으면 too_large다", async () => {
    await expect(processAvatar(Buffer.alloc(AVATAR_MAX_BYTES + 1))).rejects.toMatchObject({ reason: "too_large" });
  });
});
