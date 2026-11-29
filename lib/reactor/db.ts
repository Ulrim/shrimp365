/**
 * 공침반응기 구역의 테이블 이름. 접속은 MRV 와 같은 service-role 클라이언트를 쓴다
 * (lib/mrv/db.ts) — ⚠ RLS 를 우회하므로 모든 질의를 authorizeReactor() 가 확정한
 * org_id 로 직접 좁혀야 한다. 서버(라우트 핸들러) 밖에서 import 하지 말 것.
 */
export { mrvDb as reactorDb, fetchAll, newId, type MrvDb as ReactorDb } from "@/lib/mrv/db"

export const RX = {
  reactors: "rx_reactors",
  recipes: "rx_recipes",
  recipeVersions: "rx_recipe_versions",
  batches: "rx_batches",
  readings: "rx_readings",
  alarms: "rx_alarms",
  apiKeys: "rx_api_keys",
  devicePairings: "rx_device_pairings",
  settings: "rx_settings",
} as const
