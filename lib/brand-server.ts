import "server-only"
import { headers } from "next/headers"

import { type Brand, brandFromHost } from "@/lib/brand"

/**
 * 지금 요청의 브랜드. 서버 컴포넌트·generateMetadata·메타데이터 라우트에서 쓴다.
 * headers() 를 읽으므로 이 함수를 부르는 경로는 요청마다 렌더된다(정적 캐시 없음) —
 * 같은 주소라도 도메인마다 결과가 달라야 하기 때문이다.
 */
export async function currentBrand(): Promise<Brand> {
  const h = await headers()
  return brandFromHost(h.get("host"))
}
