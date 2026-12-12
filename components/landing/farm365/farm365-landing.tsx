// Farm365 랜딩 — 설계서 docs/plans/farm365-domain.md 7장. 한국어만(1차).
//
// 서버 컴포넌트다. 클라이언트 JS 는 로그인 사용자 이동(LoggedInRedirect) 하나뿐이고,
// 자주 묻는 질문은 <details> 로 JS 없이 열고 닫는다.
//
// ★ 7-2 "쓰면 안 되는 것"
//   - 검증하지 않은 성능 수치(정확도·절감률·수확량 증가율)를 적지 않는다.
//   - 고객사·기관 로고와 이름을 적지 않는다(D4 동의 전). 도입 사례 구역은 case-studies.tsx 플래그로 꺼 둔다.
//   - 화면 캡처마다 출처를 적는다. 합성 자료로 찍은 캡처에는 "시험 환경" 표시를 붙인다.
//   문구를 고칠 때는 기능 코드(components/agri/*, openfield/README.md, docs/plans/agri-forecast.md)와
//   맞는지 먼저 확인한다.

import Image from "next/image"
import Link from "next/link"
import {
  Beaker, CloudSunRain, TrendingUp, HardHat, Cpu, Check, ChevronDown, Info,
  UserPlus, Sprout, BellRing, ArrowRight, Mail, FlaskConical,
} from "lucide-react"
import { BRANDS } from "@/lib/brand"
import { FARM_CSS } from "./farm-theme"
import { CaseStudies } from "./case-studies"
import { LoggedInRedirect } from "./logged-in-redirect"

const CONTACT_EMAIL = "contact@culiver.ai"
const CONTACT_HREF = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("Farm365 도입 상담")}`

/** Shrimp365 와 같은 물방울 마크(로그인·사이드바·새우 랜딩과 같은 경로). */
function DropMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2.5c4 4.5 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 2-6.5 6-11Z" />
    </svg>
  )
}

function Logo() {
  return (
    <>
      <span className="f365-mark"><DropMark /></span>
      <span>
        <span className="nm">Farm365</span>
        <span className="tg">SMART FARMING</span>
      </span>
    </>
  )
}

const NAV = [
  { href: "#features", label: "기능" },
  { href: "#screens", label: "현장 화면" },
  { href: "#how-it-works", label: "도입 절차" },
  { href: "#faq", label: "자주 묻는 질문" },
]

// ─── 3. 기능 — 지금 있는 기능만 ────────────────────────────────────────────────
const ICON = "w-5 h-5"
const FEATURES: {
  icon: React.ReactNode
  title: string
  desc: string
  points: string[]
  note?: string
  wide?: boolean
}[] = [
  {
    icon: <Beaker className={ICON} aria-hidden="true" />,
    title: "양액 관리",
    desc: "베드마다 양액 상태를 한 화면에서 봅니다.",
    points: [
      "EC·pH·양액 온도·DO·순환 유량",
      "베드별 레시피(목표 범위)를 정하면 그 범위로 판정",
      "범위를 벗어나면 알림",
    ],
    note: "센서가 없으면 측정값을 직접 입력해 같은 화면으로 봅니다.",
    wide: true,
  },
  {
    icon: <CloudSunRain className={ICON} aria-hidden="true" />,
    title: "노지 재해위험 AI",
    desc: "노지 베드의 기상 관측으로 1시간·3시간 뒤 위험을 판단하고, 근거와 할 일을 함께 보여 줍니다.",
    points: [
      "고온·건조, 강우·과습, 병해 유리환경, 저온·서리",
      "판단마다 근거(어떤 값이 얼마나 기여했는지)",
      "피복·관수 금지 같은 조치 권고",
    ],
    note: "판단은 밭에 두는 현장 제어기가 합니다. 현장 제어기 설치가 필요합니다.",
    wide: true,
  },
  {
    icon: <TrendingUp className={ICON} aria-hidden="true" />,
    title: "수요 예측",
    desc: "주 단위 발주 기록으로 앞으로 4주 수요를 내다보고, 수확 예정과 맞대 과부족을 보여 줍니다.",
    points: ["주별 예상 수요와 예측 범위", "연결한 베드의 수확 예정과 비교한 과부족"],
    note: "발주 기록이 8주 이상 쌓이면 예측 수치가 나옵니다. 그 전에는 참고 지표만 보여 줍니다.",
  },
  {
    icon: <HardHat className={ICON} aria-hidden="true" />,
    title: "현장관리",
    desc: "작업 일보를 쓰고, 업무를 배정하고, 진행을 함께 봅니다.",
    points: ["작업 일보(사진 첨부)", "업무 배정과 진행 확인"],
    note: "사업장에 초대받은 계정에서 씁니다.",
  },
  {
    icon: <Cpu className={ICON} aria-hidden="true" />,
    title: "장비 연결",
    desc: "장비 화면에 뜬 6자리 코드를 입력하면 베드에 연결됩니다.",
    points: ["수질·양액 센서와 현장 제어기를 같은 방식으로 연결", "통신이 끊겨도 현장 제어기는 혼자 판단·기록"],
  },
]

// ─── 4. 현장 화면 ─────────────────────────────────────────────────────────────
const REAL_SOURCE = "실제 관측 자료(나주, 2021-11-25)로 본 현장 화면"

// ─── 6. 도입 절차 ─────────────────────────────────────────────────────────────
const STEPS = [
  { icon: <UserPlus className="w-4 h-4" aria-hidden="true" />, title: "가입", desc: "이메일로 가입합니다. 카드 등록은 없습니다." },
  { icon: <Sprout className="w-4 h-4" aria-hidden="true" />, title: "농장·베드 등록", desc: "농장을 만들고 베드(양액 베드·노지 포장)를 등록합니다. 베드마다 레시피를 정할 수 있습니다." },
  { icon: <Cpu className="w-4 h-4" aria-hidden="true" />, title: "장비 연결", desc: "장비 화면의 6자리 코드를 베드에 입력합니다. 장비가 없으면 건너뛰고 직접 입력해도 됩니다." },
  { icon: <BellRing className="w-4 h-4" aria-hidden="true" />, title: "알림 받기", desc: "목표 범위를 벗어나거나 위험이 판단되면 알림으로 받습니다." },
]

// ─── 7. 자주 묻는 질문 ────────────────────────────────────────────────────────
// 요금: lib/plans.ts — 모든 플랜이 같은 무제한(UNLIMITED)이고 가격 표기는 모두 "Free".
// 저장: farm_viewers·RLS 는 있지만 열람 연결은 운영자가 SQL 로만 한다(사용자 초대 기능 아님) — 그래서
//       "초대한 열람자" 라고 쓰지 않고 일반적으로 적는다.
// 통신 두절: openfield/README.md §0·§4.5·§7 — 5분 주기 판단·기록은 서버와 상관없이 돌고,
//       업로드 큐가 다시 연결되면 시간순으로 올린다.
const FAQS: { q: string; a: string[] }[] = [
  {
    q: "장비 없이도 쓸 수 있나요?",
    a: [
      "네. 측정 기록(EC·pH·양액 온도·DO·유량)과 영농 일지를 직접 입력해 쓸 수 있고, 발주 입력과 수요 예측도 장비 없이 됩니다.",
      "노지 재해위험 판단은 현장 제어기가 있어야 합니다.",
    ],
  },
  {
    q: "요금은 얼마인가요?",
    a: ["지금은 모든 기능을 무료로, 농장·베드 수 제한 없이 씁니다."],
  },
  {
    q: "자료는 어디에 저장되나요?",
    a: [
      "농장 자료는 클라우드 데이터베이스(Supabase)에 저장됩니다. 계정마다 접근 권한이 걸려 있어 다른 사용자는 내 농장 자료를 볼 수 없습니다.",
      "노지 현장 제어기는 판단 기록을 제어기 안에도 남깁니다.",
    ],
  },
  {
    q: "통신이 끊기면 어떻게 되나요?",
    a: [
      "현장 제어기는 서버 없이 혼자 돕니다. 통신이 끊겨도 정해진 주기마다 판단하고 기록하며, 현장 화면도 계속 보여 줍니다.",
      "보내지 못한 판단은 제어기에 쌓아 두었다가 다시 연결되면 시간순으로 올립니다.",
    ],
  },
]

export function Farm365Landing() {
  const year = new Date().getFullYear()
  return (
    <div className="f365" id="top">
      <style>{FARM_CSS}</style>
      <LoggedInRedirect />
      <a href="#main" className="f365-skip">본문으로 건너뛰기</a>

      {/* 1. 상단바 */}
      <header className="f365-header">
        <div className="f365-wrap">
          <div className="f365-nav">
            <a href="#top" className="f365-brand" aria-label="Farm365 처음으로"><Logo /></a>
            <nav className="f365-links" aria-label="페이지 안 이동">
              {NAV.map((n) => <a key={n.href} href={n.href}>{n.label}</a>)}
            </nav>
            <div className="f365-navright">
              <Link href="/login" className="f365-btn ghost">로그인</Link>
              <Link href="/signup" className="f365-btn primary">무료로 시작</Link>
            </div>
          </div>
          {/* 좁은 화면: 같은 앵커를 둘째 줄에 펼쳐 둔다(햄버거 메뉴를 쓰면 JS 가 필요하다) */}
          <nav className="f365-subnav" aria-label="페이지 안 이동(모바일)">
            <ul className="f365-sublinks">
              {NAV.map((n) => <li key={n.href}><a href={n.href}>{n.label}</a></li>)}
            </ul>
          </nav>
        </div>
      </header>

      <main id="main">
        {/* 2. 첫 화면 */}
        <div className="f365-wrap">
          <div className="f365-hero">
            <div>
              <span className="f365-eyebrow mono">Farm365 · Smart farming</span>
              <h1 className="f365-h1">
                양액부터 노지 재해까지,<br />
                <b>농장의 오늘과 다음 4주</b>를<br />
                한 화면에서
              </h1>
              <p className="f365-lede">
                베드별 양액 상태, 노지의 1·3시간 뒤 재해위험과 할 일, 발주 기록으로 본 앞으로 4주 수요를
                한곳에서 확인하세요.
              </p>
              <div className="f365-cta-row">
                <Link href="/signup" className="f365-btn primary lg">무료로 시작 <ArrowRight className="w-4 h-4" aria-hidden="true" /></Link>
                <a href={CONTACT_HREF} className="f365-btn ghost lg"><Mail className="w-4 h-4" aria-hidden="true" /> 도입 상담</a>
              </div>
              <ul className="f365-trust">
                <li><Check className="w-4 h-4" aria-hidden="true" /> 지금은 모든 기능 무료</li>
                <li><Check className="w-4 h-4" aria-hidden="true" /> 장비 없이 직접 입력 가능</li>
                <li><Check className="w-4 h-4" aria-hidden="true" /> 휴대폰·PC에서 사용</li>
              </ul>
            </div>
            <figure className="f365-fig">
              {/* 수요 예측 화면의 두 카드(그래프·과부족 표)를 잘라 겹쳐 보인다. 같은 화면에 있던
                  정확도 칸은 합성 자료로 낸 값이라 싣지 않는다(7-2). 위 '시험 환경' 띠도 잘라 냈으므로
                  아래 캡션을 반드시 둔다. */}
              <div className="f365-frame f365-herostack">
                <Image
                  src="/landing/farm365/forecast-chart.webp"
                  width={1400}
                  height={485}
                  sizes="(max-width: 900px) 100vw, 528px"
                  loading="eager"
                  fetchPriority="high"
                  alt="Farm365 수요 예측 화면 — 주별 발주 실적 선 그래프와 앞으로 4주 예측선·예측 범위"
                />
                <Image
                  src="/landing/farm365/forecast-shortage.webp"
                  width={1400}
                  height={463}
                  sizes="(max-width: 900px) 100vw, 528px"
                  loading="eager"
                  alt="주별 수요·수확 과부족 표 — 주마다 예상 수요, 수확 예정, 부족량과 '다음 작기 정식 물량 늘리기' 권고"
                />
              </div>
              <figcaption className="f365-figcap">
                <span className="f365-tag test"><FlaskConical className="w-3 h-3" aria-hidden="true" /> 시험 환경</span>
                <span>시험 환경 화면(합성 발주 자료). 실제 주문이 아닙니다.</span>
              </figcaption>
            </figure>
          </div>
        </div>

        {/* 3. 기능 */}
        <section className="f365-blk f365-panelbg" id="features" aria-labelledby="f365-features-h">
          <div className="f365-wrap">
            <div className="f365-sec-head">
              <span className="f365-eyebrow mono">Features</span>
              <h2 className="f365-h2" id="f365-features-h">Farm365가 하는 일</h2>
              <p>지금 쓸 수 있는 기능만 적었습니다.</p>
            </div>
            <ul className="f365-feat">
              {FEATURES.map((f) => (
                <li key={f.title} className={`f365-card${f.wide ? " wide" : ""}`}>
                  <div className="f365-cic">{f.icon}</div>
                  <h3>{f.title}</h3>
                  <p>{f.desc}</p>
                  <ul className="f365-points">
                    {f.points.map((p) => (
                      <li key={p}><Check className="w-4 h-4" aria-hidden="true" /> {p}</li>
                    ))}
                  </ul>
                  {f.note && <p className="f365-note"><Info className="w-3.5 h-3.5" aria-hidden="true" /> {f.note}</p>}
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* 4. 현장 화면 */}
        <section className="f365-blk" id="screens" aria-labelledby="f365-screens-h">
          <div className="f365-wrap">
            <div className="f365-sec-head">
              <span className="f365-eyebrow mono">Field screens</span>
              <h2 className="f365-h2" id="f365-screens-h">밭에서, 하우스에서, 사무실에서</h2>
              <p>노지 현장 제어기가 낸 같은 판단을 농가는 휴대폰과 터치패널로, 운영자는 관제 화면으로 봅니다.</p>
            </div>
            <div className="f365-shots">
              <figure className="f365-fig f365-shot">
                <h3>농가 화면 · 휴대폰</h3>
                <p className="d">지금 위험과 할 일을 쉬운 말로 알려 줍니다.</p>
                <div className="f365-phone">
                  <div className="f365-frame">
                    <Image
                      src="/landing/farm365/field-phone.webp"
                      width={780}
                      height={1688}
                      sizes="300px"
                      alt="휴대폰 농가 화면 — '오늘 밤 서리가 내릴 수 있습니다' 경고와 비닐·부직포 덮기, 밤·새벽에 물 주지 않기, 내일 아침 잎 끝 살펴보기 세 가지 할 일, 아래에 기온·잎 높이 온도·습도·바람"
                    />
                  </div>
                </div>
                <figcaption className="f365-figcap">
                  <span className="f365-tag real">실제 관측</span>
                  <span>{REAL_SOURCE}</span>
                </figcaption>
              </figure>
              <div className="f365-shots-side">
                <figure className="f365-fig f365-shot">
                  <h3>현장 터치패널 · 7인치</h3>
                  <p className="d">하우스·창고 벽에 두고 멀리서도 읽히게 크게 보여 줍니다.</p>
                  <div className="f365-frame dark">
                    <Image
                      src="/landing/farm365/field-panel.webp"
                      width={1200}
                      height={720}
                      sizes="(max-width: 900px) 100vw, 700px"
                      alt="7인치 터치패널 화면 — 서리 주의 경고, 기온 4℃·잎 높이 온도 3.2℃·흙 수분 43·바람 0.7m/s, 할 일 두 가지"
                    />
                  </div>
                  <figcaption className="f365-figcap">
                    <span className="f365-tag real">실제 관측</span>
                    <span>{REAL_SOURCE}</span>
                  </figcaption>
                </figure>
                <figure className="f365-fig f365-shot">
                  <h3>운영자 관제 화면</h3>
                  <p className="d">위험 유형별 1·3시간 판단과 신뢰도, 판단 근거, 실행한 조치를 한 화면에서 봅니다.</p>
                  <div className="f365-frame">
                    <Image
                      src="/landing/farm365/field-operator.webp"
                      width={1600}
                      height={1211}
                      sizes="(max-width: 900px) 100vw, 700px"
                      alt="운영자 관제 화면 — 고온·건조, 강우·과습, 병해 유리환경, 저온·서리, 복합위험 카드별 1시간·3시간 등급, 현장 환경 값, 저온·서리 판단근거와 야간 피복·관수 금지·서리 경보 조치"
                    />
                  </div>
                  <figcaption className="f365-figcap">
                    <span className="f365-tag real">실제 관측</span>
                    <span>{REAL_SOURCE}</span>
                  </figcaption>
                </figure>
              </div>
            </div>
            <p className="f365-srcnote">
              <Info className="w-4 h-4" aria-hidden="true" />
              세 화면은 과거 실제 기상 관측값을 현장 제어기에 넣어 돌린 결과입니다. 화면의 값은 그날 관측값이며, 다른 날·다른 밭의 결과를 보장하지 않습니다.
            </p>
          </div>
        </section>

        {/* 5. 도입 사례·실증 — SHOW_CASE_STUDIES 가 false 면 아무것도 그리지 않는다 */}
        <CaseStudies />

        {/* 6. 도입 절차 */}
        <section className="f365-blk f365-panelbg" id="how-it-works" aria-labelledby="f365-how-h">
          <div className="f365-wrap">
            <div className="f365-sec-head">
              <span className="f365-eyebrow mono">How it works</span>
              <h2 className="f365-h2" id="f365-how-h">도입 절차</h2>
              <p>네 단계면 됩니다. 장비 연결은 나중에 해도 됩니다.</p>
            </div>
            <ol className="f365-steps">
              {STEPS.map((s, i) => (
                <li key={s.title} className="f365-step">
                  <div className="f365-stepnum mono">
                    <span aria-hidden="true">{String(i + 1).padStart(2, "0")}</span> {s.icon}
                  </div>
                  <h3>{s.title}</h3>
                  <p>{s.desc}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* 7. 자주 묻는 질문 */}
        <section className="f365-blk" id="faq" aria-labelledby="f365-faq-h">
          <div className="f365-wrap f365-faqwrap">
            <div className="f365-sec-head">
              <span className="f365-eyebrow mono">FAQ</span>
              <h2 className="f365-h2" id="f365-faq-h">자주 묻는 질문</h2>
            </div>
            <div className="f365-faqs">
              {FAQS.map((f) => (
                <details key={f.q} className="f365-faq">
                  <summary>
                    <h3 style={{ fontSize: "inherit", fontWeight: "inherit" }}>{f.q}</h3>
                    <ChevronDown className="w-4 h-4" aria-hidden="true" />
                  </summary>
                  <div className="f365-faqa">
                    {f.a.map((p) => <p key={p}>{p}</p>)}
                  </div>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* 마지막 권유 */}
        <section className="f365-blk" style={{ paddingTop: 0 }} aria-labelledby="f365-cta-h">
          <div className="f365-wrap">
            <div className="f365-finalcta">
              <h2 className="f365-h2" id="f365-cta-h">농장 하나부터 시작해 보세요</h2>
              <p className="f365-ctasub">가입하고 베드를 등록하면 바로 기록을 시작할 수 있습니다. 장비 도입은 상담으로 안내합니다.</p>
              <div className="f365-cta-row">
                <Link href="/signup" className="f365-btn oncolor lg">무료로 시작 <ArrowRight className="w-4 h-4" aria-hidden="true" /></Link>
                <a href={CONTACT_HREF} className="f365-btn oncolor-ghost lg"><Mail className="w-4 h-4" aria-hidden="true" /> 도입 상담</a>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* 8. 바닥글 */}
      <footer className="f365-footer">
        <div className="f365-wrap f365-foot">
          <div>
            <div className="f365-brand"><Logo /></div>
            <address className="f365-company">
              CULIVER INC.(컬리버)<br />
              문의 <a href={CONTACT_HREF}>{CONTACT_EMAIL}</a>
            </address>
          </div>
          <nav aria-label="바닥글">
            <ul className="f365-footlinks">
              {/* 지금은 Shrimp365 문서 — 다른 도메인이라 Link(미리 불러오기) 대신 a */}
              <li><a href={`${BRANDS.shrimp365.origin}/terms`}>이용약관</a></li>
              <li><a href={`${BRANDS.shrimp365.origin}/privacy`}>개인정보처리방침</a></li>
              <li><Link href="/login">로그인</Link></li>
              <li>
                <a href={BRANDS.shrimp365.origin} className="sister">
                  양식장 관리는 Shrimp365 <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </a>
              </li>
            </ul>
          </nav>
          <div className="mono f365-copy">© {year} CULIVER INC. · Farm365</div>
        </div>
      </footer>
    </div>
  )
}
