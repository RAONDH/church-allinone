// 재정 계산 (화면·시험에서 함께 씀)
import type { Fund, Member, Tx } from './types';

export const FUNDS: Fund[] = ['일반재정', '특별재정', '지정재정'];
export const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`;
export const isCarry = (cat: string) => /이월금$/.test(cat);
const sum = (xs: Tx[]) => xs.reduce((s, t) => s + t.amount, 0);

/** 기간 안 수입·지출·차액. 이월금은 그 기간의 수입이 아니므로 따로 센다 (보고서의 월별 수입과 같은 기준) */
export function totals(tx: Tx[], from: string, to: string) {
  const xs = tx.filter((t) => t.date >= from && t.date <= to);
  const income = sum(xs.filter((t) => t.type === 'income' && !isCarry(t.category))), expense = sum(xs.filter((t) => t.type === 'expense'));
  const carry = sum(xs.filter((t) => t.type === 'income' && isCarry(t.category)));
  return { income, expense, net: income - expense, carry, count: xs.length };
}

/** 그날까지 재정별 잔액 (가장 최근 이월금을 시작 잔액으로) */
export function balances(tx: Tx[], until: string) {
  // 이월금은 '그날의 시작 잔액'이다. 재정마다 그날(until)까지 가장 최근에 적은 이월금 날짜부터 새로 센다:
  // 그 날의 이월금 + 그 날부터의 수입·지출. 그 앞 기록은 이미 이월금에 들어 있으므로 다시 더하지 않는다 (새해 이월금을 넣으면 잔액이 두 번 잡히던 문제)
  const out = Object.fromEntries(FUNDS.map((f) => [f, 0])) as Record<Fund, number>;
  const upto = tx.filter((t) => t.date <= until);
  const start: Partial<Record<string, string>> = {};
  for (const t of upto) if (t.type === 'income' && isCarry(t.category) && (!start[t.fund] || t.date > start[t.fund]!)) start[t.fund] = t.date;
  for (const t of upto) {
    const s = start[t.fund];
    if (s && t.date < s) continue;   // 이월금 앞의 기록(앞선 해의 이월금 포함)은 이미 그 이월금에 들어 있음
    out[t.fund] = (out[t.fund] || 0) + (t.type === 'income' ? t.amount : -t.amount);
  }
  return out;
}

/** 한 해 항목별 합계: type → fund → category → 금액 */
export function byCategory(tx: Tx[], year: string) {
  const out: Record<string, Record<string, Record<string, number>>> = { income: {}, expense: {} };
  for (const t of tx) if (t.date.startsWith(year)) {
    const f = (out[t.type][t.fund] ||= {});
    f[t.category] = (f[t.category] || 0) + t.amount;
  }
  return out;
}

/** 한 해 월별 수입·지출 (이월금은 수입에서 뺌) */
export function monthly(tx: Tx[], year: string) {
  return Array.from({ length: 12 }, (_, i) => {
    const m = `${year}-${String(i + 1).padStart(2, '0')}`;
    const xs = tx.filter((t) => t.date.startsWith(m));
    return { month: i + 1, income: sum(xs.filter((t) => t.type === 'income' && !isCarry(t.category))), expense: sum(xs.filter((t) => t.type === 'expense')) };
  });
}

/**
 * 기부금 영수증에 넣는 수입 항목인지. 기본은 이름이 '헌금'으로 끝나거나 십일조·헌물·연보인 항목만
 * (차입금·이자·기타수입·이월금처럼 헌금이 아닌 수입은 빼고), 항목 탭에서 항목마다 바꿀 수 있다.
 */
export const receiptDefault = (cat: string) => !isCarry(cat) && /(헌금|십일조|헌물|연보)$/.test(cat.trim());
export function isReceiptCat(cat: string, override?: Record<string, boolean>) {
  if (isCarry(cat)) return false;
  return override && Object.prototype.hasOwnProperty.call(override, cat) ? !!override[cat] : receiptDefault(cat);
}

/** ambiguous: 이름만 적혔는데 명부에 같은 이름이 두 분 이상이라 누구 헌금인지 모르는 기록 묶음 (영수증을 만들지 않고 확인을 요청) */
export interface Donor { key: string; name: string; member: Member | null; total: number; count: number; tx: Tx[]; ambiguous?: boolean }
/** 기부금 영수증용 헌금자별 합계 (영수증 대상이 아닌 항목·이월금·이름 없는 기록·'무명' 제외). 명부와 연결된 기록은 성도 기준으로 모은다. */
export function donors(tx: Tx[], year: string, members: Member[], override?: Record<string, boolean>): Donor[] {
  const byId = new Map(members.map((m) => [m.id, m]));
  const counts = new Map<string, number>();
  for (const m of members) counts.set(m.name, (counts.get(m.name) || 0) + 1);
  const byName = new Map(members.filter((m) => counts.get(m.name) === 1).map((m) => [m.name, m]));
  const map = new Map<string, Donor>();
  for (const t of tx) {
    if (t.type !== 'income' || !t.date.startsWith(year) || !isReceiptCat(t.category, override)) continue;
    // 명부와 이어진 기록은 그 성도로, 이름만 적힌 기록도 명부에 같은 이름이 한 분뿐이면 그분으로 (주소가 영수증에 들어가게)
    const member = (t.memberId && byId.get(t.memberId)) || (!t.memberId && byName.get(t.name.trim())) || null;
    const name = member?.name || t.name.trim();
    if (!name || /^(무명|익명)$/.test(name)) continue;
    // 명부에 같은 이름이 두 분 이상인데 어느 분인지 이어 두지 않은 기록: 한 사람 것으로 합치지 않고 '확인 필요'로 따로
    const ambiguous = !member && (counts.get(name) || 0) > 1;
    const key = member ? `m:${member.id}` : ambiguous ? `dup:${name}` : `n:${name}`;
    const d = map.get(key) || { key, name, member, total: 0, count: 0, tx: [], ...(ambiguous ? { ambiguous: true } : {}) };
    d.total += t.amount; d.count++; d.tx.push(t);
    map.set(key, d);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
}

/** 영수증에 적는 월별 합계 */
export function donorMonths(d: Donor) {
  const m: Record<string, number> = {};
  for (const t of d.tx) m[t.date.slice(0, 7)] = (m[t.date.slice(0, 7)] || 0) + t.amount;
  return Object.entries(m).sort(([a], [b]) => a.localeCompare(b));
}

/** 금액 입력: 1,000 / 1만 / 3만5천 / 150000원 */
export function parseWon(s: string): number {
  // '3만원정'·'₩30,000' 처럼 적어도, '3.5만'처럼 소수점을 써도 알아듣는다
  const x = String(s).replace(/[,\s원₩]/g, '').replace(/정$/, '');
  if (!x) return 0;
  if (/^\d+$/.test(x)) return +x;
  const N = '(\\d+(?:\\.\\d+)?)';
  const m = x.match(new RegExp(`^(?:${N}억)?(?:${N}천만)?(?:${N}만)?(?:${N}천)?(?:(\\d+))?$`));
  if (!m || !m[0]) return 0;
  const [, eok, cheonman, man, cheon, rest] = m.map((v) => (v ? +v : 0));
  return Math.round(eok * 1e8 + cheonman * 1e7 + man * 1e4 + cheon * 1e3 + rest);
}

/**
 * 예산 칸 이름: 수입/지출·재정·항목을 함께 쓴다 (예: 'expense/일반재정/기타').
 * 예전에는 항목 이름만 써서, 수입 '기타'와 지출 '기타'처럼 이름이 같은 항목의 예산이 섞였다.
 * 예전 방식(이름만)으로 저장된 예산은 새 칸이 없을 때만 읽는다.
 */
export const budgetKey = (type: 'income' | 'expense', fund: string, c: string) => `${type}/${fund}/${c}`;
export function budgetOf(budget: Record<string, number>, type: 'income' | 'expense', fund: string, c: string) {
  const k = budgetKey(type, fund, c);
  return Object.prototype.hasOwnProperty.call(budget, k) ? budget[k] : budget[c] || 0;
}

/** 오늘까지 최근 n달 수입(이월금 빼고) — 교회 현황 그래프용. [{month:'YYYY-MM', income}] 오래된 달부터 */
export function recentMonthsIncome(tx: Tx[], today: string, n = 6) {
  const out: { month: string; income: number }[] = [];
  const [y, m] = [+today.slice(0, 4), +today.slice(5, 7)];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1), key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    out.push({ month: key, income: sum(tx.filter((t) => t.type === 'income' && !isCarry(t.category) && t.date.startsWith(key))) });
  }
  return out;
}

