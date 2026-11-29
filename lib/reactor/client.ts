"use client"

/**
 * 공침반응기 화면의 브라우저 측 API 접근. 조회·쓰기 훅은 MRV 것을 그대로 쓰고
 * (lib/mrv/client.ts), 주소 앞머리만 /api/reactor 로 바꾼 fetch 를 둔다.
 * ★ 판정·집계는 화면에서 하지 않는다. 서버가 준 값을 그대로 보여 준다.
 */
import { ApiError, type ApiRequestOptions } from "@/lib/mrv/client"

export { ApiError, useApiQuery, useApiMutation, errorMessage, type QueryState } from "@/lib/mrv/client"

const API_BASE = "/api/reactor"

export async function rxFetch<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { query, json, headers, ...init } = options
  let url = `${API_BASE}${path.startsWith("/") ? path : `/${path}`}`
  if (query) {
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) params.set(k, String(v))
    const qs = params.toString()
    if (qs) url += `?${qs}`
  }
  const h = new Headers(headers)
  h.set("Accept", "application/json")
  if (json !== undefined) h.set("Content-Type", "application/json")
  const res = await fetch(url, { ...init, headers: h, body: json !== undefined ? JSON.stringify(json) : undefined })
  if (!res.ok) {
    let body: unknown
    try { body = await res.json() } catch { /* 본문 없음 */ }
    throw new ApiError(res.status, (body as { detail?: string } | undefined)?.detail ?? `요청 실패 (HTTP ${res.status})`, body)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}
