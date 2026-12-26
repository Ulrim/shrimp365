import { NextRequest, NextResponse } from "next/server"
import OpenAI from "openai"
import { createServerClient } from "@supabase/ssr"
import { demandAnswer, isDemandQuestion, withoutForecastBlock } from "@/lib/agri-forecast/advisor"

// Vercel에서 스트리밍 응답이 기본 함수 시간 제한에 잘리지 않게 한다. 셀프호스팅에서는 무해.
export const maxDuration = 60

// 자체 설치(Ollama) 기준 기본 모델. 호스팅 API(Groq 등)에는 이 이름의 모델이 없으므로
// 그런 배포에서는 AI_MODEL 을 반드시 설정해야 한다.
const DEFAULT_MODEL = "qwen3:4b-instruct-2507-q4_K_M"

// 시간 예산. 어떤 실패 조합에서도 규칙 기반 폴백이 함수 수명(maxDuration 60초) 안에 나간다.
// maxRetries 0: 다음 백엔드로의 전환이 곧 재시도라, SDK 자체 재시도는 겹치는 비용만 된다.
//
// 스트리밍은 SDK 타임아웃이 **스트림 끝까지** 적용되므로 따로 길게 잡는다.
// 여기를 짧게 두면 긴 답변이 생성 도중 끊긴다.
const BACKEND_TIMEOUT_MS = 20_000
const STREAM_TIMEOUT_MS = 50_000
const CHAIN_BUDGET_MS = 50_000

// 답변 길이 상한. 한국어는 한 글자가 1~2 토큰이라 영어보다 훨씬 빨리 닳는다 —
// 800 토큰이면 표가 들어간 분석이 400~600자에서 잘렸다(실제로 잘렸다).
const MAX_ANSWER_TOKENS = 2500

// 상한에 걸려 끊겼을 때 붙이는 안내. 잘린 것을 모르고 읽으면 마지막 항목을
// 결론으로 오해한다.
const ANSWER_TRUNCATED_NOTICE =
  "\n\n---\n답변이 길어 여기서 멈췄습니다. 항목을 좁혀 다시 물어보시면 끝까지 답해 드립니다."

interface Backend { name: string; client: OpenAI; model: string }

// 자동 전환 체인: ① AI_BASE_URL(운영 기본 Groq) ② AI_FALLBACK_BASE_URL(선택)
// ③ OPENAI_API_KEY(기존 경로) — 전부 실패·미설정이면 규칙 기반 buildAnswer.
//
// 환경변수는 **요청 시점에** 읽는다. 모듈 최상단에서 읽어 두면 번들 시점 값이
// 굳어 버리는 배포 형태가 있어, 환경변수를 넣고도 안 붙는 일이 생긴다.
function backendChain(): Backend[] {
  const opts = { timeout: BACKEND_TIMEOUT_MS, maxRetries: 0 }
  const chain: Backend[] = []
  const aiBaseUrl = process.env.AI_BASE_URL
  const fbBaseUrl = process.env.AI_FALLBACK_BASE_URL
  const openaiKey = process.env.OPENAI_API_KEY

  if (aiBaseUrl) chain.push({
    name: "1차(AI_BASE_URL)",
    client: new OpenAI({ baseURL: aiBaseUrl, apiKey: process.env.AI_API_KEY || "ollama", ...opts }),
    model: process.env.AI_MODEL || DEFAULT_MODEL,
  })
  if (fbBaseUrl) chain.push({
    name: "2차(AI_FALLBACK_BASE_URL)",
    client: new OpenAI({ baseURL: fbBaseUrl, apiKey: process.env.AI_FALLBACK_API_KEY || "ollama", ...opts }),
    model: process.env.AI_FALLBACK_MODEL || DEFAULT_MODEL,
  })
  if (openaiKey) chain.push({
    name: "3차(OPENAI_API_KEY)",
    client: new OpenAI({ apiKey: openaiKey, ...opts }),
    model: "gpt-4o-mini",
  })

  // 하나도 없으면 규칙 기반 답변만 나간다 — 설정 누락을 로그로 남긴다.
  if (chain.length === 0) {
    console.error("[ai-advisor] 설정된 AI 백엔드가 없습니다. AI_BASE_URL 또는 OPENAI_API_KEY 를 설정하세요. 내장 규칙 답변으로 폴백합니다.")
  }
  return chain
}

/** 실패 원인을 로그에 남긴다. 조용히 폴백하면 왜 AI 가 안 붙는지 아무도 모른다. */
function logBackendFailure(name: string, model: string, e: unknown) {
  const err = e as { status?: number; message?: string; code?: string }
  console.error(
    `[ai-advisor] ${name} 실패 — model=${model} status=${err?.status ?? err?.code ?? "?"} ${err?.message ?? e}`,
  )
}

const MAX_QUESTION_LENGTH = 500
const MAX_CONTEXT_LENGTH = 2000

// 사용자당 분당 호출 상한. AI 호출은 비용이 들어 무제한이면 한 계정이
// 스크립트로 요금을 태울 수 있다(가입자는 기본 farmer 라 누구나 호출 가능).
const AI_RATE_WINDOW_MS = 60_000
const AI_RATE_MAX = 20
const aiRateMap = new Map<string, { count: number; windowStart: number }>()
function aiRateOk(key: string): boolean {
  const now = Date.now()
  const e = aiRateMap.get(key)
  if (!e || now - e.windowStart > AI_RATE_WINDOW_MS) {
    aiRateMap.set(key, { count: 1, windowStart: now })
    return true
  }
  if (e.count >= AI_RATE_MAX) return false
  e.count++
  return true
}

export async function POST(req: NextRequest) {
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: () => {},
      },
    }
  )
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: "인증이 필요합니다." }, { status: 401 })
  }
  if (!aiRateOk(user.id)) {
    return NextResponse.json({ error: "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요." }, { status: 429 })
  }

  try {
    const body = await req.json()
    const question = typeof body.question === "string" ? body.question.trim().slice(0, MAX_QUESTION_LENGTH) : ""
    const context = typeof body.context === "string" ? body.context.slice(0, MAX_CONTEXT_LENGTH) : ""

    if (!question) {
      return NextResponse.json({ error: "질문이 없습니다." }, { status: 400 })
    }

    // 스마트팜(/farm365) 화면만 mode:"agriculture" 를 보낸다. 생략·그 외 값은 새우 — 기존 동작 그대로.
    const agri = body.mode === "agriculture"

    // stream: true — text/plain ReadableStream 으로 토큰 단위 응답 (CPU 추론이 느려 필수)
    if (body.stream === true) {
      return streamAnswer(question, context, agri)
    }

    // stream 미지정·false — 기존 JSON 규약 유지 (하위 호환)
    const t0 = Date.now()
    for (const backend of backendChain()) {
      const remaining = CHAIN_BUDGET_MS - (Date.now() - t0)
      if (remaining < 3_000) break
      try {
        const answer = await callLLM(backend, question, context, remaining, agri)
        return NextResponse.json({ answer, remaining: null })
      } catch (e) {
        // 429(한도 소진)·연결 실패·타임아웃 — 다음 백엔드로 자동 전환
        logBackendFailure(backend.name, backend.model, e)
      }
    }

    const answer = agri ? buildAgriAnswer(question, context) : buildAnswer(question, context)
    return NextResponse.json({ answer, remaining: null })
  } catch {
    return NextResponse.json({ error: "응답 생성에 실패했습니다." }, { status: 500 })
  }
}

const SYSTEM_PROMPT = `당신은 흰다리새우(Litopenaeus vannamei) 양식 전문가 AI 어시스턴트입니다.
수질 관리, 질병 예방, 급이 전략, 환수, 폭기 등 양식장 운영에 대한 전문적이고 실용적인 조언을 제공합니다.
답변은 반드시 한국어로 작성하고, 마크다운 형식을 사용하며, 구체적이고 실행 가능한 내용을 포함해야 합니다.
가장 중요한 내용을 앞에 두세요 — 분량이 길어지면 뒤쪽이 잘릴 수 있습니다.

주요 수질 기준값 (흰다리새우):
- 수온: 23~30°C (최적 26~28°C)
- pH: 7.8~8.5
- DO: 5.0 mg/L 이상 (7.0+ 권장)
- 염도: 15~35‰ (ppt 와 같은 값)
- 암모니아(NH₃): 0.5 mg/L 미만
- 아질산염: 0.1 mg/L 미만
- 질산염: 20 mg/L 미만
- 알칼리도: 100~150 mg/L CaCO₃
- 탁도: 10 NTU 미만

수요 예측(Farm365): 데이터에 [수요 예측] 블록이 있으면 그 줄의 숫자만 인용해 설명하세요.
예측 수치를 새로 계산하거나 짐작하지 말고, '데이터 부족'인 품목에는 숫자를 만들어 주지 마세요.`

// 스마트팜(쪽파 NFT 수경재배) 전용 프롬프트. 수치는 lib/thresholds.ts 의 AGRI_THRESHOLDS 와 맞춘다
// (수온 16~26°C · pH 5.5~6.5 · DO 4 ppm 이상). EC 는 전역 기준이 아니라 베드별 레시피 목표±0.1 mS/cm 이고,
// pH 도 target_ph 가 설정된 베드에서는 전역 범위 대신 목표±허용오차로 판정한다(checkRecipe).
const AGRI_SYSTEM_PROMPT = `당신은 쪽파 NFT 수경재배(스마트팜) 전문가 AI 어시스턴트입니다.
양액(EC·pH) 관리, 양액 온도·용존산소, 유량·차압(UV 살균기·필터 막힘), 근권부 냉방, 병해 예방 등 수경재배 운영에 대한 전문적이고 실용적인 조언을 제공합니다.
답변은 반드시 한국어로 작성하고, 마크다운 형식을 사용하며, 구체적이고 실행 가능한 내용을 포함해야 합니다.
가장 중요한 내용을 앞에 두세요 — 분량이 길어지면 뒤쪽이 잘릴 수 있습니다.
새우 양식·수조 관련 내용은 답하지 마세요. 사용자는 수경재배 농가입니다.

관리 기준값 (이 서비스의 알림 기준):
- EC: 베드별 레시피 목표값 ±0.1 mS/cm 이내 (단위는 mS/cm, 1 mS/cm = 1,000 µS/cm)
- pH: 5.5~6.5 (5.0 미만 또는 7.0 초과는 위험). 단 **목표 pH 가 설정된 베드는 목표±허용오차(기본 ±0.5)가 우선**이며 이 전역 범위는 쓰이지 않습니다
- 양액 온도: 16~26°C (12°C 미만 또는 30°C 초과는 위험)
- 용존산소(DO): 4 ppm 이상 (2 ppm 미만은 위험)
- 유량 0은 펌프 정지 신호이므로 가장 먼저 확인
- 차압이 평소보다 계속 오르면 필터·UV 살균기 막힘 의심

수요 예측(Farm365): 데이터에 [수요 예측] 블록이 있으면 그 줄의 숫자만 인용해 설명하세요.
예측 수치를 새로 계산하거나 짐작하지 말고, '데이터 부족'인 품목에는 숫자를 만들어 주지 마세요.`

function buildUserMessage(question: string, context: string, agri = false): string {
  const label = agri ? "[현재 베드 데이터]" : "[현재 양식장 데이터]"
  return context ? `${label}\n${context}\n\n[질문]\n${question}` : question
}

// 비스트리밍 LLM 호출 (기존 callGPT를 백엔드 선택형으로 일반화)
async function callLLM(backend: Backend, question: string, context: string, remainingMs: number, agri = false): Promise<string> {
  const message = await backend.client.chat.completions.create({
    model: backend.model,
    max_tokens: MAX_ANSWER_TOKENS,
    messages: [
      { role: "system", content: agri ? AGRI_SYSTEM_PROMPT : SYSTEM_PROMPT },
      { role: "user", content: buildUserMessage(question, context, agri) },
    ],
  }, { timeout: Math.min(BACKEND_TIMEOUT_MS, remainingMs) })

  const content = message.choices[0].message.content
  if (content) {
    return message.choices[0].finish_reason === "length" ? content + ANSWER_TRUNCATED_NOTICE : content
  }
  return agri ? buildAgriAnswer(question, context) : buildAnswer(question, context)
}

// 스트리밍 도중 끊겼을 때 절반 답변 뒤에 붙이는 안내 (스트림은 error 없이 close)
const STREAM_INTERRUPTED_NOTICE =
  "\n\n---\n⚠️ 연결이 끊겨 답변이 여기까지만 생성되었습니다. 잠시 후 다시 질문해 주세요."

// 스트리밍 응답 — openai SDK stream:true 의 async iterator 를 ReadableStream 으로 변환
// (node_modules/next/dist/docs .../route.md Streaming 섹션의 Web API 직접 사용 패턴)
//
// 자동 전환 규칙: 첫 토큰 수신 전 실패(429·연결 거부·타임아웃)만 다음 백엔드로
// 전환한다. 첫 토큰 이후 끊김은 전환하지 않는다 — 반토막 답변 뒤에 다른 모델의
// 전체 답변이 이어 붙는 중복을 막기 위해 안내 문구를 붙이고 error 없이 close 한다.
// 규칙 기반 폴백도 같은 text/plain 규약으로 흘린다 (클라이언트 처리 경로 단일화).
function streamAnswer(question: string, context: string, agri = false): Response {
  const backends = backendChain()
  const encoder = new TextEncoder()
  const t0 = Date.now()
  // 클라이언트 이탈 시 진행 중인 백엔드 요청(스트림 소비 포함)을 끊는다 —
  // 무료 한도·NAS CPU 를 아무도 안 보는 답변 생성에 쓰지 않기 위해.
  const upstream = new AbortController()
  let cancelled = false

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      // cancel 된 컨트롤러에 enqueue 하면 throw 한다 — 반드시 가드를 거친다
      const safeEnqueue = (text: string) => {
        if (cancelled) return
        try { controller.enqueue(encoder.encode(text)) } catch { cancelled = true }
      }
      const safeClose = () => { try { controller.close() } catch { /* 이미 취소됨 */ } }

      let streamed = false // 토큰을 하나라도 내보냈는지
      for (const backend of backends) {
        if (cancelled) break
        const remaining = CHAIN_BUDGET_MS - (Date.now() - t0)
        if (remaining < 3_000) break
        try {
          const completion = await backend.client.chat.completions.create({
            model: backend.model,
            max_tokens: MAX_ANSWER_TOKENS,
            stream: true,
            messages: [
              { role: "system", content: agri ? AGRI_SYSTEM_PROMPT : SYSTEM_PROMPT },
              { role: "user", content: buildUserMessage(question, context, agri) },
            ],
          }, { timeout: Math.min(STREAM_TIMEOUT_MS, remaining), signal: upstream.signal })

          try {
            let truncated = false
            for await (const chunk of completion) {
              if (cancelled) break
              const choice = chunk.choices[0]
              const delta = choice?.delta?.content
              if (delta) {
                streamed = true
                safeEnqueue(delta)
              }
              // 상한에 걸려 끝난 것인지 — 모델이 마지막 조각에 알려 준다.
              if (choice?.finish_reason === "length") truncated = true
            }
            if (truncated) safeEnqueue(ANSWER_TRUNCATED_NOTICE)
            safeClose()
            return
          } catch (e) {
            if (streamed) {
              safeEnqueue(STREAM_INTERRUPTED_NOTICE)
              safeClose()
              return
            }
            // 첫 토큰 전 끊김 — 다음 백엔드로
            logBackendFailure(backend.name, backend.model, e)
          }
        } catch (e) {
          // create 자체 실패: 429(한도 소진)·연결 거부·타임아웃 — 다음 백엔드로
          logBackendFailure(backend.name, backend.model, e)
        }
      }

      // 전 백엔드 실패·미설정 — 규칙 기반 답변을 같은 스트림 규약으로
      if (!streamed) safeEnqueue(agri ? buildAgriAnswer(question, context) : buildAnswer(question, context))
      safeClose()
    },
    cancel() {
      cancelled = true
      upstream.abort()
    },
  })
  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8" } })
}

function buildAnswer(question: string, context: string): string {
  const ctx = context || ""
  const tankMatch = ctx.match(/운영 수조:\s*(\d+)/)
  const alertMatch = ctx.match(/활성 알림\s*(\d+)건/)
  const tankCount = tankMatch ? parseInt(tankMatch[1]) : 0
  const alertCount = alertMatch ? parseInt(alertMatch[1]) : 0
  const q = question.toLowerCase()

  // 수요·발주 질문 — 계산된 예측(컨텍스트의 [수요 예측])만 옮긴다(lib/agri-forecast/advisor.ts).
  if (isDemandQuestion(question)) return demandAnswer(ctx)
  if (q.includes("수질 이상") || q.includes("요약")) return buildSummaryResponse(ctx, tankCount, alertCount)
  if (q.includes("do") || q.includes("용존산소")) return buildDoResponse()
  if (q.includes("탁도")) return buildTurbidityResponse()
  if (q.includes("ahpnd") || q.includes("진단") || q.includes("양성")) return buildDiagnosisResponse(ctx)
  if (q.includes("급이") || q.includes("먹이")) return buildFeedingResponse(tankCount)
  if (q.includes("리포트") || q.includes("주간")) return buildReportResponse(tankCount, alertCount, ctx)
  if (q.includes("암모니아") || q.includes("nh")) return buildAmmoniaResponse()
  if (q.includes("수온") || q.includes("온도")) return buildTemperatureResponse()
  if (q.includes("ph")) return buildPhResponse()
  if (q.includes("폐사")) return buildMortalityResponse()
  if (q.includes("환수")) return buildWaterChangeResponse()
  if (q.includes("수질 기준") || q.includes("기준표") || q.includes("최적 수질")) return buildWaterQualityStandardResponse()
  return buildGenericResponse(question, tankCount, alertCount, ctx)
}

function buildSummaryResponse(ctx: string, tankCount: number, alertCount: number): string {
  const date = new Date().toLocaleDateString("ko-KR")
  const dangerMatch = ctx.match(/위험\s*(\d+)개/)
  const warningMatch = ctx.match(/주의\s*(\d+)개/)
  const dangerCount = dangerMatch ? parseInt(dangerMatch[1]) : 0
  const warningCount = warningMatch ? parseInt(warningMatch[1]) : 0
  const normalCount = tankCount - dangerCount - warningCount

  let alertLines = ""
  const alertSection = ctx.match(/활성 알림.*?:([\s\S]*?)(?=양성 진단|$)/)
  if (alertSection) {
    alertLines = alertSection[1].trim().split("\n").slice(0, 3).map(l => `• ${l.trim().replace(/^-\s*/, "")}`).join("\n")
  }

  return `**현재 수질 이상 현황 요약** (${date} 기준)

${dangerCount > 0 ? `🔴 **위험 수조 ${dangerCount}개** — 즉시 점검 필요` : ""}
${warningCount > 0 ? `🟡 **주의 수조 ${warningCount}개** — 24시간 내 조치 권장` : ""}
${normalCount > 0 ? `✅ **정상 수조 ${normalCount}개** — 정상 운영 중` : ""}

${alertCount > 0 ? `**활성 알림 ${alertCount}건:**\n${alertLines || "• 수질 이상 알림이 발생해 있습니다."}` : "현재 활성 알림이 없습니다."}

**권장 조치 우선순위**
1. 위험 수조 즉시 환수(20~30%) 및 폭기 증대
2. 주의 수조 급이량 20% 감소 및 집중 모니터링
3. 정상 수조 일상 점검 유지`
}

function buildDoResponse(): string {
  return `**용존산소(DO) 저하 분석 및 대응**

📊 **DO 저하 주요 원인**
1. **수온 상승** — 수온 1°C 상승 시 포화 DO 약 0.2 mg/L 감소
2. **유기물 축적** — 미분해 유기물의 생물학적 산화로 산소 소모
3. **고밀도 사육** — 새우 대사량 증가로 산소 소비 급증
4. **폭기 시스템 효율 저하** — 에어스톤 막힘, 블로워 노화

✅ **즉시 조치 (DO < 5.0 mg/L)**
- 폭기량 20~30% 즉시 증대
- 급이량 20~30% 감소
- 순환 펌프 출력 최대화
- 15~20% 환수 실시

💡 **예방 관리**
- DO 5.0 mg/L 이상 유지 목표
- 야간(02:00~06:00) 집중 모니터링
- 에어스톤 주 1회 상태 점검`
}

function buildTurbidityResponse(): string {
  return `**탁도 이상 대응 지침**

🚨 **탁도 상승 위험**
- 새우 아가미 손상 위험
- DO 감소 촉진
- 병원성 미생물 증식 환경 조성

📋 **단계별 조치**

**즉시 (0~2시간)**
1. 급이량 50% 즉시 감소
2. 스키머·슬러지 배출 밸브 개방
3. 순환 펌프 출력 최대화

**단기 (2~24시간)**
4. 20~30% 환수 실시
5. 여과 시스템 점검 및 역세척
6. 폭기 증가로 부유물 응집 촉진

✅ **목표**: 72시간 내 10 NTU 이하 회복`
}

function buildDiagnosisResponse(ctx: string): string {
  const hasPositive = ctx.includes("양성")
  return `**${hasPositive ? "AHPND 양성 진단" : "질병 진단"} 긴급 대응 SOP**

${hasPositive ? "🔴 **AHPND 양성 확인** — 즉시 비상 프로토콜 가동\n" : ""}
**Phase 1: 즉각 격리 (0~1시간)**
1. 해당 수조 격리 — 공용 수계 차단
2. 작업 도구 소독 (차아염소산나트륨 200ppm)

**Phase 2: 긴급 수질 안정화 (1~6시간)**
3. 폭기량 최대로 증가
4. 급이량 80% 즉시 감소

**Phase 3: 추가 진단 (6~24시간)**
5. 인접 수조 전수 검사
6. PCR 확진 검사 의뢰

⚠️ **누적 폐사율 10% 초과 시** 긴급 출하 또는 폐기 처리 검토`
}

function buildFeedingResponse(tankCount: number): string {
  const date = new Date().toLocaleDateString("ko-KR")
  return `**오늘 급이량 조정 권고** (${date})

| 수조 상태 | 급이 조정 | 사유 |
|----------|----------|------|
| 정상 | 100% 유지 | — |
| 주의 (DO↓ / NH₃↑) | -20% | 수질 부하 감소 |
| 위험 (탁도↑ / 질병) | -50% | 잔사 최소화 |
| AHPND 양성 | -80% | 긴급 대응 |

💡 **급이 핵심 원칙**
- DO 5.0 mg/L 미만: 급이량 20~30% 감소
- 탁도 20 NTU 초과: 급이량 50% 감소`
}

function buildReportResponse(tankCount: number, alertCount: number, ctx: string): string {
  const today = new Date()
  const weekAgo = new Date(today.getTime() - 7 * 86400000)
  return `**이번 주 운영 현황 요약 리포트**
기간: ${weekAgo.toLocaleDateString("ko-KR")} ~ ${today.toLocaleDateString("ko-KR")}

📊 **핵심 현황**
- 운영 수조: ${tankCount}개
- 활성 알림: ${alertCount}건

${alertCount > 0 ? `⚠️ **주의 사항**\n수질 이상 알림 해결 필요` : "✅ 이번 주 특이 알림 없이 정상 운영됨"}

✅ **다음 주 액션 플랜**
1. 이상 수조 환수 및 여과 시스템 정비
2. 폭기 시스템 전체 점검`
}

function buildAmmoniaResponse(): string {
  return `**암모니아(NH₃) 상승 분석 및 대응**

⚠️ **암모니아 상승 원인**
1. 유기물(잔사·폐사체) 과다 축적
2. 생물 여과 시스템 효율 저하
3. 급이 과잉으로 미섭이 사료 분해

✅ **즉시 조치 (NH₃ > 0.5 mg/L)**
- 급이량 20% 감소
- 10~15% 환수 실시
- 바실러스균 미생물제 투입

💡 **예방 관리**
- NH₃ 0.3 mg/L 초과 시 선제 조치`
}

function buildTemperatureResponse(): string {
  return `**수온 관리 가이드**

🌡️ **흰다리새우 최적 수온**: 23~30°C

**수온별 관리 기준**
- 23°C 미만: 성장 저하, 급이량 감소, 보온 조치
- 23~28°C: 최적 성장 구간, 정상 운영
- 28~30°C: DO 집중 모니터링, 폭기 강화
- 30°C 초과: 급이량 20% 감소, 환수로 수온 낮추기`
}

function buildPhResponse(): string {
  return `**pH 관리 가이드**

⚗️ **흰다리새우 최적 pH**: 7.8~8.5

**pH별 관리 기준**
- pH < 7.5: 산성화 위험, 석회 투입(소석회 0.5g/L), 환수
- pH 7.5~7.8: 주의 구간, 중탄산나트륨 투입 검토
- pH 7.8~8.5: 정상 범위, 유지 관리
- pH > 8.5: 알칼리화 주의, 환수 및 CO₂ 폭기`
}

function buildMortalityResponse(): string {
  return `**급성 폐사 긴급 대응 SOP**

🚨 **1단계: 즉각 확인 (0~1시간)**
1. 폐사 규모 확인 (몇 마리인지, 어느 수조인지)
2. 폐사 새우 외관 관찰 (빈 위장, 백화, 붉은 변색 여부)
3. 수질 긴급 측정 (DO, 수온, pH, 암모니아)

🔍 **원인별 구분**

| 증상 | 의심 원인 |
|------|-----------|
| 위장 비어있음, 간췌장 위축 | AHPND (급성간췌장괴사병) |
| 근육 백화, 전신 마비 | WSD (흰반점증후군) |
| DO 급락과 동시 폐사 | 산소 결핍 |
| 몸 표면 붉게 변색 | 암모니아·아질산염 중독 |

✅ **2단계: 즉각 조치**
1. 해당 수조 격리 (공유 배관 차단)
2. 폭기 최대 가동 + 20~30% 긴급 환수
3. 급이량 50% 이상 감소 또는 중단
4. 폐사체 즉시 제거 (2차 오염 방지)

📞 **3단계: 전문 진단 (24시간 이내)**
- 폐사 새우 5~10마리 냉장 보관 후 검사 기관 의뢰
- 전염성 질병 의심 시 지자체 수산과 신고 (의무)`
}

function buildWaterChangeResponse(): string {
  return `**환수 관리 가이드**

💧 **기본 환수 주기 및 환수량**

| 사육 시기 | 환수량 | 주기 |
|-----------|--------|------|
| 초기 (1~30일) | 5~10% | 3~5일마다 |
| 중기 (31~60일) | 10~20% | 2~3일마다 |
| 후기 (61일 이후) | 20~30% | 1~2일마다 |

🚨 **긴급 환수가 필요한 경우**
- DO 5.0 mg/L 미만 → 즉시 20% 환수
- 암모니아 0.5 mg/L 초과 → 10~15% 환수
- 탁도 20 NTU 초과 → 20~30% 환수
- 폐사 다수 발생 → 30% 이상 긴급 환수

💡 **환수 시 주의사항**
1. 투입 해수 수온 차 ±2°C 이내 유지
2. 염도 차 ±2‰ 이내 유지 (급격한 변화 금지)
3. 환수 전 신규 해수 수질 확인 필수
4. 야간(수온 하강 시) 환수 최소화`
}

function buildWaterQualityStandardResponse(): string {
  return `**흰다리새우 최적 수질 기준표**

| 항목 | 최적 범위 | 위험 기준 |
|------|-----------|-----------|
| 수온 | 26~28°C | <22°C 또는 >32°C |
| DO | 7.0 mg/L 이상 | 5.0 mg/L 미만 |
| pH | 7.8~8.5 | <7.5 또는 >8.8 |
| 염도 | 15~35‰ | <10 또는 >40‰ |
| 암모니아 (NH₃) | 0.1 mg/L 미만 | 0.5 mg/L 초과 |
| 아질산염 (NO₂) | 0.1 mg/L 미만 | 0.5 mg/L 초과 |
| 질산염 (NO₃) | 20 mg/L 미만 | 50 mg/L 초과 |
| 알칼리도 | 100~150 mg/L | <80 mg/L |
| 탁도 | 10 NTU 미만 | 20 NTU 초과 |

📋 **측정 권장 주기**
- DO·수온: 하루 2~3회 (새벽 5시, 오전 10시, 오후 5시)
- pH·암모니아·아질산염: 주 2~3회
- 탁도·알칼리도: 주 1~2회`
}

function buildGenericResponse(question: string, tankCount: number, alertCount: number, ctx: string): string {
  return `**"${question}"에 대한 분석**

📊 **현재 운영 현황**
- 운영 중인 수조: ${tankCount}개
- 활성 알림: ${alertCount}건
${ctx.includes("양성") ? "- 양성 진단 수조 있음 → 격리 조치 확인 필요" : ""}

💡 **일반 권고사항**
1. 이상 수조 우선 점검 및 환수(20~30%) 실시
2. 급이량 조정 (이상 수조 -20~50%)
3. 폭기 시스템 점검 및 DO 모니터링 강화

더 구체적인 질문을 입력하시면 상세 분석을 제공해드립니다.`
}


// ─────────────────────────────────────────────────────────────────────────────
// 스마트팜(쪽파 NFT 수경재배) 규칙 기반 답변 — AI 백엔드가 모두 실패·미설정일 때의 최종 폴백.
// 새우용 buildAnswer 와 완전히 분리돼 있다(새우 응답은 한 글자도 바뀌지 않는다).
// 컨텍스트 형식은 components/ai-advisor/ai-advisor-view.tsx 의 buildAgriContext 와 짝이다.
// ─────────────────────────────────────────────────────────────────────────────
function buildAgriAnswer(question: string, context: string): string {
  const q = question.toLowerCase()
  const bedMatch = context.match(/운영 베드:\s*(\d+)/)
  const alertMatch = context.match(/활성 알림\s*(\d+)건/)
  const bedCount = bedMatch ? parseInt(bedMatch[1]) : 0
  const alertCount = alertMatch ? parseInt(alertMatch[1]) : 0

  // 수요·발주 질문 — 계산된 예측(컨텍스트의 [수요 예측])만 옮긴다. 새우용 buildAnswer 와 같은 규칙이다.
  if (isDemandQuestion(question)) return demandAnswer(context)
  if (q.includes("요약") || q.includes("현황")) return agriSummary(context, bedCount, alertCount)
  if (q.includes("ec") || q.includes("전도도") || q.includes("농도")) return agriEcAnswer()
  if (q.includes("ph")) return agriPhAnswer()
  if (q.includes("뿌리") || q.includes("갈변") || q.includes("무름") || q.includes("병")) return agriRootAnswer()
  if (q.includes("수온") || q.includes("온도") || q.includes("do") || q.includes("용존산소")) return agriTempDoAnswer()
  if (q.includes("차압") || q.includes("유량") || q.includes("필터") || q.includes("펌프")) return agriFlowAnswer()
  if (q.includes("기준")) return agriStandardAnswer()
  return `**"${question}"에 대한 분석**

📊 **현재 운영 현황**
- 운영 중인 베드: ${bedCount}개
- 활성 알림: ${alertCount}건

💡 **일반 권고사항**
1. 알림이 뜬 베드부터 EC·pH·양액 온도를 확인하고 레시피 목표와 비교
2. 유량 0 또는 차압 상승은 펌프·필터 문제이므로 먼저 점검
3. 기록이 며칠 비어 있으면 측정값을 입력해 추세 분석이 돌게 하기

더 구체적인 질문(EC·pH·뿌리 상태 등)을 입력하시면 상세 분석을 제공해드립니다.`
}

// 모든 수는 컨텍스트 문자열에서 뽑는다 — 현황 스위치를 끄거나 조회가 실패하면 컨텍스트가
// 비어 전부 0 이 된다. 그때 "위험 베드는 없습니다"라고 쓰면 **데이터 없이 안전을 보증**하는
// 셈이다. 그래서 0 인 줄은 아예 쓰지 않는다(새우 buildSummaryResponse 와 같은 방식).
function agriSummary(ctx: string, bedCount: number, alertCount: number): string {
  const date = new Date().toLocaleDateString("ko-KR")
  const dangerMatch = ctx.match(/위험\s*(\d+)개/)
  const warningMatch = ctx.match(/주의\s*(\d+)개/)
  const danger = dangerMatch ? parseInt(dangerMatch[1]) : 0
  const warning = warningMatch ? parseInt(warningMatch[1]) : 0
  // 컨텍스트 맨 뒤의 [수요 예측] 블록은 떼고 읽는다 — 예측 줄이 베드 측정값으로 섞이지 않게.
  const beds = withoutForecastBlock(ctx).split("베드별 최신 측정:")[1]?.trim() ?? ""

  const lines: string[] = []
  if (bedCount > 0) {
    const grade = [danger > 0 ? `위험 ${danger}개` : "", warning > 0 ? `주의 ${warning}개` : ""]
      .filter(Boolean).join(" · ")
    lines.push(`- 운영 베드 ${bedCount}개${grade ? ` — ${grade}` : ""}`)
  }
  if (alertCount > 0) lines.push(`- 활성 알림 ${alertCount}건`)

  return `**베드 현황 요약 (${date})**

${lines.length ? lines.join("\n") : "운영 현황을 읽지 못했습니다 — 대시보드에서 베드 데이터를 불러온 뒤 다시 물어봐 주세요."}

${beds ? `**베드별 최신 측정**\n${beds}` : "최신 측정값이 없습니다. 측정값을 입력해 주세요."}
${danger > 0 ? "\n⚠️ 위험 베드를 먼저 점검하세요." : ""}`
}

function agriEcAnswer(): string {
  return `**EC(양액 농도) 관리**

목표는 베드별 레시피 값 **±0.1 mS/cm** 이내입니다.

| 상태 | 원인 후보 | 조치 |
|------|-----------|------|
| 목표보다 높음 | 물 증발, 원수 보충 부족 | 원수를 보충해 희석한 뒤 10~15분 순환 후 재측정 |
| 목표보다 낮음 | 작물 흡수, 원수 과다 보충 | 원액 A·B를 소량씩 추가하고 순환 후 재측정 |
| 계속 흔들림 | 전극 오염·보정 불량 | 전극 세척·교정, 다른 기기 값과 교차 확인 |

한 번에 크게 맞추지 말고 **조금씩 조정 → 순환 → 재측정**을 반복하세요.`
}

function agriPhAnswer(): string {
  return `**pH 관리 (기준 5.5~6.5)**

- pH가 계속 오르면: 원수 알칼리도, 양분 흡수 불균형, 순환 중 탄산 손실이 원인일 수 있습니다. 산(pH Down)을 **소량씩** 넣고 순환 후 재측정하세요.
- pH가 계속 내리면: 암모늄 질소 비중이 높거나 뿌리 활력이 떨어졌을 수 있습니다. 양액 조성을 점검하세요.
- 5.0 미만 또는 7.0 초과는 위험 구간입니다. 즉시 조정하고 뿌리 상태를 확인하세요.
- **목표 pH 가 설정된 베드는 목표±허용오차(기본 ±0.5)가 우선**입니다 — 이 5.5~6.5 는 목표가 없는 베드의 기준입니다.
- EC와 pH를 **같이** 봐야 합니다. 한쪽만 맞추면 다른 쪽이 어긋날 수 있습니다.`
}

function agriRootAnswer(): string {
  return `**뿌리 갈변·무름 대응**

1. **양액 온도 확인** — 26°C를 넘으면 뿌리 병해 위험이 커집니다. 근권부 냉방(칠러)을 점검하세요.
2. **용존산소 확인** — 4 ppm 미만이면 산소 부족입니다. 순환·에어레이션을 점검하세요.
3. **유량·차압 확인** — 유량이 줄거나 차압이 오르면 필터·UV 살균기 막힘을 의심하세요.
4. **병든 개체 제거** — 무른 뿌리 개체는 바로 걷어내고 해당 베드 양액 교체를 검토하세요.
5. **UV 살균기 점검** — 램프 수명·유리관 오염을 확인하세요.

원인이 불분명하면 사진과 함께 영농 일지에 기록해 두세요.`
}

function agriTempDoAnswer(): string {
  return `**양액 온도·용존산소**

| 항목 | 정상 | 위험 |
|------|------|------|
| 양액 온도 | 16~26°C | 12°C 미만 또는 30°C 초과 |
| 용존산소(DO) | 4 ppm 이상 | 2 ppm 미만 |

- 온도가 높으면 DO가 같이 떨어집니다. 칠러 설정과 근권부 냉방을 먼저 확인하세요.
- DO가 낮으면 순환 유량과 에어레이션을 점검하세요.`
}

function agriFlowAnswer(): string {
  return `**유량·차압 점검**

- **유량 0**은 펌프 정지 신호입니다. 가장 먼저 전원·펌프·밸브를 확인하세요.
- **차압이 평소보다 계속 상승**하면 필터·UV 살균기 막힘을 의심하세요. 세척 또는 교체 시점입니다.
- 차압은 베드·배관마다 정상값이 달라서, 처음 며칠의 값을 자기 베드의 기준으로 삼으세요.`
}

function agriStandardAnswer(): string {
  return `**쪽파 수경재배 관리 기준**

| 항목 | 기준 | 위험 |
|------|------|------|
| EC | 레시피 목표 ±0.1 mS/cm | 목표에서 크게 이탈 |
| pH | 5.5~6.5 | <5.0 또는 >7.0 |
| 양액 온도 | 16~26°C | <12°C 또는 >30°C |
| DO | 4 ppm 이상 | <2 ppm |
| 유량 | 0이면 펌프 정지 | — |
| 차압 | 베드별 평소값 대비 상승 감시 | — |

목표 pH 가 설정된 베드는 위 전역 범위 대신 **목표±허용오차(기본 ±0.5)** 로 판정합니다.`
}
