"use client"

import { createContext, useContext } from "react"

import { type Brand, type BrandInfo, brandInfo } from "@/lib/brand"

// 서버(루트 레이아웃)가 Host 로 정한 브랜드를 클라이언트 화면에 넘긴다.
// 브라우저에서 window.location 으로 다시 판정하면 첫 렌더가 서버와 달라져
// 하이드레이션 오류가 나므로, 화면 문구는 언제나 이 값을 쓴다.
const BrandContext = createContext<Brand>("shrimp365")

export function BrandProvider({ brand, children }: { brand: Brand; children: React.ReactNode }) {
  return <BrandContext.Provider value={brand}>{children}</BrandContext.Provider>
}

export function useBrand(): BrandInfo {
  return brandInfo(useContext(BrandContext))
}
