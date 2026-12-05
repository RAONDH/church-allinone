// 휴대폰 주보 '인포그래픽' 모양: 위쪽 큰 표제 카드 + 날짜·장소 카드 + 칸마다 둥근 카드.
// 칸(section[data-b])과 그 안의 글은 기본 휴대폰 주보와 같은 것을 쓴다 (편집 창의 칸 고치기가 그대로 된다).
// 바깥 글꼴·그림을 불러오지 않는다 (주보 파일은 혼자 열려야 하고, 보안 정책도 data: 그림만 허락).

export const MOBILE_LOOKS = { info: '인포그래픽', plain: '기본(단정한 글 모양)' };
export const cleanMobileLook = (v) => (v === 'plain' ? 'plain' : 'info');

// 칸 제목 옆 그림 (24×24 선 그림)
const P = {
  order: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  sermon: '<path d="M2 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H2zM22 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z"/>',
  summary: '<path d="M3 21c3 0 7-1 7-8V5H3v7h4c0 4-2 6-4 6zM14 21c3 0 7-1 7-8V5h-7v7h4c0 4-2 6-4 6z"/>',
  ann: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15 9a3 3 0 0 1 0 6M18 6a7 7 0 0 1 0 12"/>',
  photo: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 8"/>',
  serve: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
  events: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  births: '<path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8M4 16s1.5-2 4-2 4 2 4 2 1.5-2 4-2 4 2 4 2M2 21h20M7 8v3M12 8v3M17 8v3M7 4h.01M12 4h.01M17 4h.01"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
};
const icon = (k) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[k] || ''}</svg>`;

/** 칸 제목(h3) 앞에 그림을 넣는다 */
export const withIcons = (html) => html.replace(/<section data-b="([a-z]+)"([^>]*)><h3>/g, (m, id, rest) => (P[id] ? `<section data-b="${id}"${rest}><h3>${icon(id)}` : m));

/** 맨 위 표제 카드 + 날짜·장소 카드 */
export function infoHero({ esc, church, w, s, logo, bg, day }) {
  // 표어가 있으면 표어를 크게 (설교 제목은 아래 '오늘의 말씀' 카드에 있다). 없으면 설교 제목과 본문
  const title = s.motto || w.sermonTitle || w.name || '주일 예배';
  const sub = s.motto ? '' : [w.passage, w.sermonTitle && church.pastor ? church.pastor : ''].filter(Boolean).map(esc).join(' · ');
  const photo = bg && s.coverBanner;
  const hero = `<header class="ig-hero${photo ? ' pc' : ''}">${photo ? bg : ''}${logo}<p class="ig-badge church">${esc(church.name || '')}</p><p class="ig-title">${esc(title)}</p><span class="ig-bar"></span>${sub ? `<p class="ig-sub">${sub}</p>` : ''}${s.mottoVerse ? `<p class="small">${esc(s.mottoVerse)}</p>` : ''}</header>`;
  const card = (k, label, val) => `<div class="ig-card"><span class="ig-tile t-${k}">${icon(k)}</span><div><p class="ig-label">${label}</p><p class="ig-val">${val}</p></div></div>`;
  const cards = `<div class="ig-cards">${card('clock', '일시', `<span class="date">${day(w.date)}</span> · ${esc(w.name || '주일 예배')}`)}${s.address ? card('pin', '장소', esc(s.address)) : ''}</div>`;
  return hero + cards;
}

// 기본 휴대폰 CSS 뒤에 붙인다. 강조색은 주보 꾸미기의 --a 를 따른다.
export const INFO_CSS = `
body[data-mlook=info]{background:#eef0f5}
body[data-mlook=info] .m{word-break:keep-all;overflow-wrap:anywhere;max-width:560px;margin:0 auto;padding:14px 14px 34px;background:transparent;min-height:100vh;font-size:16px}
.ig-hero{position:relative;overflow:hidden;text-align:center;border:0;margin:0 0 14px;padding:28px 20px 26px;border-radius:24px;color:#fff;background:linear-gradient(150deg,#1d1b4b 0%,var(--a) 115%);box-shadow:0 10px 26px rgba(20,20,60,.22)}
.ig-hero::before{content:'';position:absolute;inset:0;background-image:radial-gradient(rgba(255,255,255,.09) 1px,transparent 1px);background-size:18px 18px;pointer-events:none}
.ig-hero>*{position:relative;z-index:1}
.ig-hero .logo{max-height:52px;margin:0 auto 10px;filter:drop-shadow(0 1px 2px #0006)}
.ig-hero .church.ig-badge{display:inline-block;font-size:.82rem;font-weight:700;color:#fff;margin:0 0 14px;padding:5px 14px;border:1px solid rgba(255,255,255,.35);border-radius:99px;background:rgba(255,255,255,.12)}
.ig-hero .motto{margin:0 0 6px;color:#fde68a;font-weight:700;font-size:.92rem}
.ig-title{margin:0;font-size:1.75rem;line-height:1.35;font-weight:900;letter-spacing:-.02em;color:#fff;word-break:keep-all}
.ig-bar{display:block;width:64px;height:5px;border-radius:9px;background:#fcd34d;margin:16px auto 14px}
.ig-sub{margin:0;color:rgba(255,255,255,.88);font-size:.95rem}
.ig-hero .small{color:rgba(255,255,255,.7);margin:6px 0 0}
.ig-hero.pc{background:#222}.ig-hero.pc::after{content:'';position:absolute;inset:0;background:linear-gradient(rgba(10,10,40,.35),rgba(10,10,40,.75));z-index:0}
.ig-cards{display:grid;gap:10px;margin:0 0 14px}
.ig-card{display:flex;align-items:center;gap:14px;background:#fff;border:1px solid #e3e6ee;border-radius:18px;padding:14px 16px;box-shadow:0 2px 8px rgba(20,20,60,.05)}
.ig-card p{margin:0}.ig-label{font-size:.78rem;color:#7a8296}.ig-val{font-weight:800;font-size:1.05rem;color:#1f2437;word-break:keep-all}.ig-val .date{color:inherit}
.ig-tile{flex:none;width:46px;height:46px;border-radius:14px;display:grid;place-items:center;color:#fff;background:var(--a);box-shadow:0 4px 10px rgba(20,20,60,.18)}
.ig-tile.t-pin{background:#3b6fe0}.ig-tile .ic{width:24px;height:24px}
body[data-mlook=info] section{background:#fff;border:1px solid #e3e6ee;border-radius:20px;padding:18px 16px;margin:0 0 14px;box-shadow:0 2px 10px rgba(20,20,60,.05)}
body[data-mlook=info] section h3{display:flex;align-items:center;justify-content:center;gap:8px;border:0;padding:0;margin:0 0 14px;font-size:1.15rem;font-weight:900;color:#1f2437}
body[data-mlook=info] section h3 .ic{width:22px;height:22px;color:var(--a);flex:none}
body[data-mlook=info] .order{counter-reset:o}
body[data-mlook=info] .order li{counter-increment:o;align-items:center;gap:10px;border:0;border-bottom:1px solid #eef0f5;padding:11px 4px}
body[data-mlook=info] .order li:last-child{border-bottom:0}
body[data-mlook=info] .order li::before{content:counter(o);flex:none;width:26px;height:26px;border-radius:8px;display:grid;place-items:center;font-size:.78rem;font-weight:800;color:var(--a);background:#eef0fb}
body[data-mlook=info] .order li span{flex:1;font-weight:700}
body[data-mlook=info] .order li:has(em){background:#fffbeb;border:1px solid #fde68a;border-radius:12px;margin:4px 0}
body[data-mlook=info] .order em{font-size:.75rem;font-weight:700;color:#b45309;background:#fef3c7;border-radius:99px;padding:2px 9px}
body[data-mlook=info] section[data-b=sermon]{background:linear-gradient(180deg,#fffbeb,#fff);border-color:#fde68a}
body[data-mlook=info] .sermon .passage{display:inline-block;margin:0 0 8px;padding:3px 12px;border-radius:99px;background:#eef0fb;color:var(--a);font-size:.92rem}
body[data-mlook=info] .sermon .title{font-size:1.45rem;line-height:1.4;font-weight:900;color:#1f2437;word-break:keep-all}
body[data-mlook=info] .sermon .by{margin-top:6px;font-weight:700}
body[data-mlook=info] blockquote{position:relative;margin:0 0 10px;padding:14px 16px;border-left:5px solid var(--a);border-radius:12px;background:#f5f6fb;font-size:1.05rem;line-height:1.6}
body[data-mlook=info] .ann{list-style:none;padding:0;counter-reset:a;display:grid;gap:10px}
body[data-mlook=info] .ann li{counter-increment:a;display:flex;gap:12px;align-items:flex-start;margin:0;padding:14px;border:1px solid #e3e6ee;border-radius:16px;background:#fff;line-height:1.55}
body[data-mlook=info] .ann li::before{content:counter(a);flex:none;width:30px;height:30px;border-radius:10px;display:grid;place-items:center;font-weight:900;font-size:.9rem;color:#3b6fe0;background:#eaf0fd}
body[data-mlook=info] .ann li:nth-child(4n+2)::before{color:#c2410c;background:#fff1e6}
body[data-mlook=info] .ann li:nth-child(4n+3)::before{color:#15803d;background:#e8f7ee}
body[data-mlook=info] .ann li:nth-child(4n)::before{color:#7e22ce;background:#f4ebfd}
body[data-mlook=info] .ev li{display:flex;gap:10px;align-items:baseline;padding:9px 0;border-bottom:1px solid #eef0f5}
body[data-mlook=info] .ev li:last-child{border-bottom:0}
body[data-mlook=info] .ev b{flex:none;font-size:.82rem;color:#fff;background:var(--a);border-radius:8px;padding:2px 8px}
body[data-mlook=info] table.serve{border-collapse:separate;border-spacing:0 6px;font-size:.95em}
body[data-mlook=info] .serve th{background:#f5f6fb;border-radius:10px 0 0 10px;padding:8px 10px;color:var(--a);font-weight:700}
body[data-mlook=info] .serve td{background:#f5f6fb;border:0;border-radius:0 10px 10px 0;padding:8px 10px;font-weight:600}
body[data-mlook=info] .b{text-align:center;color:#7a8296}
body[data-mlook=info] section.info{background:#1f2437;border:0;color:#cfd3e0;text-align:center;font-size:.9em}
body[data-mlook=info] section.info .times{color:#fff;font-weight:700}
body[data-mlook=info] section.photo{padding:10px}body[data-mlook=info] section.photo img{border-radius:14px}`;
