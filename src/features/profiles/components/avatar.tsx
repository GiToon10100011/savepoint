import Image from "next/image";
import { cn } from "@/lib/cn";

/**
 * 정사각 아바타(모서리를 둥글리지 않는다). 사진이 없으면 닉네임 첫 글자를 보여 준다. 옆에 닉네임이 함께 나오므로 장식으로 둔다.
 * 저장할 때 이미 256px WebP로 다시 인코딩했으므로 이미지 최적화를 거치지 않는다(저장소 주소는 브랜치마다 달라 허용 목록에 둘 수 없다).
 */
export function Avatar({ url, nickname, size, className }: { url: string | null; nickname: string; size: number; className?: string }) {
  if (url) return <Image src={url} alt="" width={size} height={size} unoptimized className={cn("shrink-0 border border-line object-cover", className)} style={{ width: size, height: size }} />;
  return (
    <span aria-hidden="true" className={cn("type-h2 flex shrink-0 items-center justify-center border border-line bg-line-subtle", className)} style={{ width: size, height: size }}>
      {[...nickname][0]}
    </span>
  );
}
