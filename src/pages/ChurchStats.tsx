// 이번 주 준비함의 '교회 현황': 재적 성도·세대, 지난 주일 출석, 이번 달 헌금, 결석 단계와 최근 출석·헌금 흐름을 한눈에.
// 잠긴 자료(성도·재정)는 보여 주지 않는다. 숫자를 누르면 그 화면으로 간다.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../App';
import { api, ApiError, peopleOrLocked } from '../lib/api';
import type { Finance, People } from '../lib/types';
import { absenceSteps, householdCount, weeklyAttendance } from '../lib/people';
import { recentMonthsIncome, won } from '../lib/finance';
import { ymd } from '../lib/week';
import { clickable } from '../lib/a11y';

const short = (n: number) => (n >= 1e8 ? `${(n / 1e8).toFixed(1).replace(/\.0$/, '')}억` : n >= 1e4 ? `${Math.round(n / 1e4).toLocaleString('ko-KR')}만` : n.toLocaleString('ko-KR'));

/** 막대 그래프 (부품 없이). 값이 0이어도 칸은 남긴다 */
function Bars({ items, label, unit }: { items: { key: string; value: number; tip: string }[]; label: string; unit: (n: number) => string }) {
  const max = Math.max(1, ...items.map((x) => x.value));
  return (
    <div className="stat-bars" role="img" aria-label={`${label}: ${items.map((x) => `${x.key} ${unit(x.value)}`).join(', ')}`}>
      {items.map((x) => (
        <div key={x.key} className="stat-bar" title={x.tip}>
          <span className="stat-bar-val">{x.value ? unit(x.value) : ''}</span>
          <span className="stat-bar-fill" style={{ height: `${Math.round((x.value / max) * 100)}%` }} />
          <span className="stat-bar-key">{x.key}</span>
        </div>
      ))}
    </div>
  );
}

export default function ChurchStats() {
  const { base } = useApp();
  const nav = useNavigate();
  const [p, setP] = useState<(People & { peopleLocked?: boolean }) | null>(null);
  const [f, setF] = useState<Finance | null | 'locked'>(null);
  useEffect(() => {
    peopleOrLocked<People>(base, { members: [], visits: [], attendance: {} } as any).then(setP).catch(() => setP(null));
    api<Finance>(`${base}/finance`).then(setF).catch((e) => setF(e instanceof ApiError && e.status === 423 ? 'locked' : null));
  }, [base]);
  if (!p) return null;
  const today = ymd(new Date());
  const members = p.members.filter((m) => m.status === 'active');
  if (!p.peopleLocked && !p.members.length && !(f && f !== 'locked' && f.tx.length)) return null;   // 아직 아무 자료도 없으면 숨김
  const weeks = weeklyAttendance(p, today, 10);
  const last = weeks[weeks.length - 1];
  const steps = absenceSteps(p, today).filter((a) => !a.contacted);
  const months = f && f !== 'locked' ? recentMonthsIncome(f.tx, today, 6) : [];
  const thisMonth = months[months.length - 1];
  const md = (d: string) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
  return (
    <div className="card church-stats">
      <h3>교회 현황</h3>
      <div className="stat-tiles">
        {p.peopleLocked ? <div className="stat-tile muted">🔒 성도 정보가 잠겨 있습니다</div> : (
          <>
            <div className="stat-tile" {...clickable(() => nav('/people'))}><span className="muted small">재적 성도</span><b>{members.length}<small>명</small></b><span className="muted small">{householdCount(p.members)}세대</span></div>
            <div className="stat-tile" {...clickable(() => nav('/people/attendance'))}><span className="muted small">지난 출석</span><b>{last ? last.count : '–'}<small>{last ? '명' : ''}</small></b><span className="muted small">{last ? `${md(last.date)} · 출석률 ${members.length ? Math.round((last.count / members.length) * 100) : 0}%` : '출석 기록 없음'}</span></div>
            <div className={`stat-tile ${steps.some((a) => a.level === 'visit') ? 'warn' : ''}`} {...clickable(() => nav('/people/attendance'))}><span className="muted small">연속 결석</span><b>{steps.length}<small>명</small></b><span className="muted small">심방 {steps.filter((a) => a.level === 'visit').length} · 연락 {steps.filter((a) => a.level === 'call').length} · 주의 {steps.filter((a) => a.level === 'watch').length}</span></div>
          </>
        )}
        {f === 'locked' ? <div className="stat-tile muted">🔒 재정이 잠겨 있습니다</div> : thisMonth && (
          <div className="stat-tile" {...clickable(() => nav('/finance'))}><span className="muted small">{+thisMonth.month.slice(5)}월 헌금·수입</span><b>{short(thisMonth.income)}<small>원</small></b><span className="muted small">이월금 뺌</span></div>
        )}
      </div>
      <div className="stat-charts">
        {!p.peopleLocked && weeks.length > 1 && (
          <div><div className="muted small">최근 {weeks.length}주 출석</div><Bars label="최근 출석" items={weeks.map((w) => ({ key: md(w.date), value: w.count, tip: `${w.date} 주 ${w.count}명` }))} unit={(n) => String(n)} /></div>
        )}
        {months.some((m) => m.income) && (
          <div><div className="muted small">최근 6개월 헌금·수입</div><Bars label="최근 6개월 헌금" items={months.map((m) => ({ key: `${+m.month.slice(5)}월`, value: m.income, tip: `${m.month} ${won(m.income)}` }))} unit={short} /></div>
        )}
      </div>
    </div>
  );
}
