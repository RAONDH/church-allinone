import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError } from './lib/api';
import { installDialogA11y } from './lib/a11y';
import { NOTICE_DATA, NOTICE_DUTY } from './lib/notice';
import { SideMenu, TopLine } from './pages/SideMenu';
import Recovery from './pages/Recovery';
import type { AppInfo, Overview, Ws } from './lib/types';
import Home from './pages/Home';
import WeekPage from './pages/WeekPage';
import Songs from './pages/Songs';
import Guide from './pages/Guide';
import People from './pages/People';
import Finance from './pages/Finance';
import Admin from './pages/Admin';
import { UpdateBell, UpdateDialog, useUpdate, type UpdateView } from './pages/Update';
import BackupCard from './pages/BackupCard';
import AiCard from './pages/AiCard';
import WinShortcutCard from './pages/WinShortcut';
import { LockButton, LockGate, LockProvider, LockSettings } from './pages/Lock';
import { NoAccess, RemoteCard, RemoteLogin, remoteLogout, useRemoteMe, type RemoteAccount } from './pages/Remote';

interface Ctx { remote: RemoteAccount | null; ws: Ws; setWs: (w: Ws) => void; ov: Overview | null; reload: () => Promise<void>; base: string; loadError: string; upd: UpdateView | null; setUpd: (v: UpdateView) => void; reloadUpd: (force?: boolean) => Promise<UpdateView | null> }
const C = createContext<Ctx>(null as any);
export const useApp = () => useContext(C);

// 주소에 ?ws=sample 을 붙이면 예제로 바로 열기 (설명서·소개 사진용 링크)
const readWs = (): Ws => {
  const q = new URLSearchParams(window.location.search).get('ws');
  if (q === 'sample' || q === 'real') { try { localStorage.setItem('ws', q); } catch { /* 저장 안 돼도 동작 */ } return q; }
  try { return localStorage.getItem('ws') === 'sample' ? 'sample' : 'real'; } catch { return 'real'; }
};

export default function App() {
  // 교회 와이파이로 들어온 기기면 먼저 로그인 (교회 PC는 그대로)
  const { me, setMe } = useRemoteMe();
  if (!me) return <p className="muted" style={{ padding: 24 }}>불러오는 중…</p>;
  if (me.remote && !me.account) return <RemoteLogin onDone={setMe} />;
  return <AppMain remote={me.remote ? me.account || null : null} />;
}

function AppMain({ remote }: { remote: RemoteAccount | null }) {
  const [wsState, setWsState] = useState<Ws>(readWs);
  const ws: Ws = remote ? 'real' : wsState;   // 휴대폰에서는 실제 교회 자료만
  const { pathname } = useLocation();
  const [ovState, setOv] = useState<(Overview & { ws: Ws }) | null>(null);
  const ov = ovState?.ws === ws ? ovState : null;   // 작업 공간을 바꾸는 순간 이전 자료가 잠깐 보이지 않게
  const [loadError, setLoadError] = useState('');
  useEffect(() => installDialogA11y(), []);   // 창: Escape 로 닫기·초점 옮기기·제목 잇기
  // 실제 교회 자료 파일이 깨졌으면(서버가 503·broken 으로 알림) 복구 화면을 띄운다
  const [broken, setBroken] = useState(false);
  const base = `/api/ws/${ws}`;
  const reload = useCallback(async () => {
    try { setOv({ ...(await api<Overview>(base)), ws: base.endsWith('sample') ? 'sample' : 'real' }); setLoadError(''); setBroken(false); }
    catch (e: any) { if (e instanceof ApiError && e.status === 503 && e.data?.broken) { setBroken(true); setLoadError(''); } else setLoadError(e.message); }
  }, [base]);
  const recovered = useCallback(() => { setBroken(false); reload(); }, [reload]);
  useEffect(() => { reload(); }, [reload]);
  const setWs = (w: Ws) => { if (remote) return; try { localStorage.setItem('ws', w); } catch { /* 저장 안 돼도 동작 */ } setWsState(w); };
  const update = useUpdate(!remote);   // 업데이트는 교회 PC에서만
  // 휴대폰 계정: 권한이 없는 화면은 막는다
  const can = (area: 'week' | 'people' | 'finance' | 'admin') => !remote || remote.areas.includes(area);
  const W = (el: JSX.Element) => (can('week') ? el : <NoAccess />);

  return (
    <C.Provider value={{ remote, ws, setWs, ov, reload, base, loadError, upd: update.u, setUpd: update.setU, reloadUpd: update.load }}>
     <LockProvider>
      {ws === 'sample' && (
        <div className="sample-banner">
          <b>예제 자료를 보고 있습니다.</b> 여기서 바꾼 내용은 실제 교회 자료·실제 예배송출에 영향을 주지 않습니다.
          <button className="link" onClick={() => setWs('real')}>우리 교회 자료로 돌아가기</button>
        </div>
      )}
      <SaveWarn base={base} />
      {/* 왼쪽 묶음 메뉴 + 오른쪽 화면 (좁은 화면에서는 메뉴가 위로 접힘) */}
      <div className="shell">
      <SideMenu church={ov?.church?.name || ''} ws={ws} setWs={setWs} remote={remote} />
      <div className="shell-main">
      <TopLine church={ov?.church?.name || ''} ws={ws}>
        {remote ? (
          <span className="remote-who small">👤 {remote.name} <button className="link small" onClick={remoteLogout}>로그아웃</button></span>
        ) : (
          <>
            <LockButton />
            <UpdateBell u={update.u} onOpen={() => update.setOpen(true)} />
          </>
        )}
      </TopLine>
      <main>
        {broken && ws === 'real' ? <Recovery onDone={recovered} />
          : loadError ? <div className="alert err">{loadError} <button onClick={reload}>다시 시도</button></div>
          : !ov ? <p className="muted">불러오는 중…</p>
          : !ov.church ? (pathname === '/guide' ? <Guide /> : <Setup />)
          : (
            <Routes>
              <Route path="/" element={can('week') ? <Home /> : <Navigate to={can('people') ? '/people' : can('finance') ? '/finance' : can('admin') ? '/admin' : '/guide'} replace />} />
              <Route path="/week/:id" element={W(<WeekPage />)} />
              <Route path="/week/:id/:tab" element={W(<WeekPage />)} />
              <Route path="/people" element={<LockGate area="people"><People /></LockGate>} />
              <Route path="/people/:tab" element={<LockGate area="people"><People /></LockGate>} />
              <Route path="/finance" element={<LockGate area="finance"><Finance /></LockGate>} />
              <Route path="/finance/:tab" element={<LockGate area="finance"><Finance /></LockGate>} />
              <Route path="/admin" element={<LockGate area="admin"><Admin /></LockGate>} />
              <Route path="/admin/:tab" element={<LockGate area="admin"><Admin /></LockGate>} />
              <Route path="/songs" element={W(<Songs />)} />
              <Route path="/apps" element={remote ? <NoAccess pcOnly /> : <Apps />} />
              <Route path="/settings" element={remote ? <NoAccess pcOnly /> : <Settings />} />
              <Route path="/guide" element={<Guide />} />
              <Route path="*" element={W(<Home />)} />
            </Routes>
          )}
      </main>
      <footer className="site-foot">
        라온 교회 올인원은 무료로 쓰실 수 있습니다. <NavLink to="/settings#support">후원 안내</NavLink> · <a href="https://open.kakao.com/o/gSkET2Wi" target="_blank" rel="noopener">카카오 오픈채팅 문의</a>
      </footer>
      </div>
      </div>
      {update.open && update.u?.available && <UpdateDialog u={update.u} setU={update.setU} onClose={() => update.setOpen(false)} />}
     </LockProvider>
    </C.Provider>
  );
}

function Setup() {
  const { base, reload, setWs } = useApp();
  const [f, setF] = useState({ name: '', pastor: '', defaultServiceName: '주일 예배' });
  const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api(`${base}/church`, { method: 'PUT', body: f }); await reload(); } catch (x: any) { setErr(x.message); }
  };
  return (
    <div className="setup">
      <h1>혼자 목회해도, 매주 준비를 혼자 다 하지 않도록.</h1>
      <p className="lead">라온 교회 올인원은 이미 쓰고 계신 예배송출(자막·콘티), 찬양곡 선정, 설교 쇼츠를 한 화면에 이어 줍니다.<br />
        예배 정보를 한 번 입력하면 예배송출 자막에도 그대로 들어갑니다.</p>
      <div className="setup-grid">
        <form className="card" onSubmit={submit}>
          <h2>우리 교회로 시작하기</h2>
          <label>교회 이름<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="예: 라온동행교회" /></label>
          <label>목회자 이름<input value={f.pastor} onChange={(e) => setF({ ...f, pastor: e.target.value })} /></label>
          <label>주로 준비하는 예배 이름<input value={f.defaultServiceName} onChange={(e) => setF({ ...f, defaultServiceName: e.target.value })} /></label>
          {err && <p className="alert err">{err}</p>}
          <button className="primary">시작하기</button>
          <p className="muted small">자료는 이 컴퓨터에만 저장됩니다. 회원 가입이나 인터넷 계정이 필요 없습니다.</p>
        </form>
        <div className="card sample-card">
          <h2>먼저 예제로 둘러보기</h2>
          <p>지난주 예배가 미리 들어 있는 예제 교회로 사용법을 살펴볼 수 있습니다. 예제는 실제 자료와 완전히 분리되어 있고, 실제 예배송출에도 들어가지 않습니다.</p>
          <button onClick={() => setWs('sample')}>예제 열기</button>
        </div>
      </div>
      <p className="muted small setup-notice">{NOTICE_DATA} {NOTICE_DUTY} <a href="/guide#terms">자료와 책임</a></p>
    </div>
  );
}

export function Apps() {
  const [apps, setApps] = useState<AppInfo[] | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const load = () => api<AppInfo[]>('/api/apps').then(setApps).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const open = async (a: AppInfo) => {
    setBusy(a.id); setErr(''); setMsg('');
    const w = window.open('about:blank', '_blank');
    try {
      const r = await api<{ url: string; message?: string }>(`/api/apps/${a.id}/start`, { method: 'POST' });
      if (!r.url) { w?.close(); setMsg(r.message || ''); }
      else if (w) w.location.href = r.url; else window.location.href = r.url;
      load();
    } catch (e: any) { w?.close(); setErr(`${a.name}: ${e.message}`); }
    setBusy('');
  };
  return (
    <section>
      <h1>프로그램</h1>
      <p className="muted">이미 쓰고 계신 프로그램을 여기서 켜고 엽니다. 필요할 때 자동으로 켜집니다.</p>
      {err && <p className="alert err">{err}</p>}
      {msg && <p className="alert info">{msg}</p>}
      <div className="apps">
        {apps?.map((a) => (
          <div key={a.id} className="card app" style={{ borderTopColor: a.color }}>
            <div className="app-head"><span className="app-icon">{a.icon}</span><b>{a.name}</b></div>
            <p className="muted small">{a.desc}</p>
            <div className="row">
              <span className={`pill ${a.running ? 'done' : 'info'}`}>{!a.installed ? '설치되어 있지 않음' : a.needsInstall ? '설치 파일 있음' : a.desktop ? '데스크톱 앱' : a.running ? '켜져 있음' : '꺼져 있음'}</span>
              <button disabled={!a.installed || busy === a.id} onClick={() => open(a)}>{busy === a.id ? '켜는 중…' : a.needsInstall ? '설치하기' : '열기'}</button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Settings() {
  const { ov, base, reload, ws } = useApp();
  const nav = useNavigate();
  const [f, setF] = useState({ name: ov?.church?.name || '', pastor: ov?.church?.pastor || '', defaultServiceName: ov?.church?.defaultServiceName || '주일 예배', theology: ov?.church?.theology || '' });
  const [msg, setMsg] = useState('');
  const save = async () => {
    try { await api(`${base}/church`, { method: 'PUT', body: f }); await reload(); setMsg('저장했습니다.'); } catch (e: any) { setMsg(e.message); }
  };
  const resetSample = async () => {
    if (!confirm('예제 자료를 처음 상태로 되돌릴까요? (실제 교회 자료는 그대로입니다)')) return;
    await api(`${base}/reset`, { method: 'POST' }); await reload(); nav('/');
  };
  return (
    <section className="narrow">
      <h1>설정</h1>
      <div className="card">
        <h2>교회 정보</h2>
        <label>교회 이름<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>목회자 이름<input value={f.pastor} onChange={(e) => setF({ ...f, pastor: e.target.value })} /></label>
        <label>기본 예배 이름<input value={f.defaultServiceName} onChange={(e) => setF({ ...f, defaultServiceName: e.target.value })} /></label>
        <label>신학 관점·말투 <span className="muted small">(선택 · 설교 후 자료를 만들 때 AI에게 알려 줍니다)</span><input value={f.theology} onChange={(e) => setF({ ...f, theology: e.target.value })} placeholder="예: 웨슬리안 성결 신학, 사중복음(중생·성결·신유·재림). 따뜻하고 단정한 말투" /></label>
        <div className="row"><button className="primary" onClick={save}>저장</button>{msg && <span className="muted">{msg}</span>}</div>
      </div>
      <div className="card">
        <h2>연결과 저장 위치</h2>
        <ul className="plain">
          <li>예배송출 연결 주소: <code>{ov?.settings.wcUrl}</code> {ov?.wc.ok ? <span className="pill done">연결됨</span> : <span className="pill warn">연결 안 됨</span>}</li>
          <li>라온 교회 올인원 자료(성도 명부·재정 포함): 이 컴퓨터의 <code>교회 올인원/data</code> 폴더 (윈도우는 <code>%APPDATA%\ChurchAllInOne</code>) · 매일 자동 백업, 14일 보관</li>
          <li>🔒 성도 명부·심방·출석·재정·행정 자료는 AI나 인터넷으로 보내지 않습니다. 이 컴퓨터를 다른 사람과 함께 쓰신다면 컴퓨터 로그인 암호를 걸어 두세요.</li>
          <li>찬양 가사·곡 구성·자막은 예배송출에 저장됩니다. 예배송출의 백업(zip)도 함께 챙겨 주세요.</li>
        </ul>
      </div>
      <div className="card">
        <h2>인터넷 없이 쓸 수 있는 범위</h2>
        <ul className="plain">
          <li>✅ 이번 주 준비함, 예배 정보, 콘티, 확정본: 이 컴퓨터 안에서만 동작 (외부 주소를 부르지 않음)</li>
          <li>✅ 자막 송출: 예배송출이 담당 (예배송출 안내 기준 인터넷 없이 예배 진행 가능)</li>
          <li>⚠️ 찬양곡 추천(PraiseFlow), 가사 인터넷 검색, 쇼츠 제작은 인터넷이 필요합니다</li>
        </ul>
      </div>
      {ws === 'real' && <BackupCard />}
      {ws === 'real' && <WinShortcutCard />}
      {ws === 'real' && <LockSettings />}
      {ws === 'real' && <RemoteCard />}
      <AiCard readOnly={ws === 'sample'} />
      <UpdateSettings readOnly={ws === 'sample'} />
      <Support />
      {ws === 'sample' && (
        <div className="card"><h2>예제 자료</h2><button onClick={resetSample}>예제 자료 처음 상태로</button></div>
      )}
    </section>
  );
}

function UpdateSettings({ readOnly = false }: { readOnly?: boolean }) {
  const { upd, setUpd, reloadUpd } = useApp();
  const [msg, setMsg] = useState('');
  const toggle = async (on: boolean) => {
    try { setUpd(await api<UpdateView>('/api/update/settings', { method: 'PUT', body: { notify: on } })); } catch (e: any) { setMsg(e.message); }
  };
  const checkNow = async () => {
    setMsg('확인하는 중…');
    const v = await reloadUpd(true);
    setMsg(!v ? '확인하지 못했습니다.' : v.checkError ? `확인하지 못했습니다: ${v.checkError}` : v.available ? `새 버전 v${v.latest?.version}이 있습니다. 위쪽 🔔 새 버전을 눌러 주세요.` : '지금 버전이 최신입니다.');
  };
  return (
    <div className="card">
      <h2>업데이트</h2>
      <p>지금 버전: <b>v{upd?.current || '…'}</b></p>
      <label className="check"><input type="checkbox" disabled={readOnly} checked={upd?.notify !== false} onChange={(e) => toggle(e.target.checked)} />새 버전이 나오면 알려 주기</label>
      {readOnly && <p className="muted small">업데이트 알림은 프로그램 전체 설정이라 예제 화면에서는 바꿀 수 없습니다. 실제 교회 화면의 설정에서 바꿔 주세요.</p>}
      <p className="muted small">6시간에 한 번 GitHub에서 새 버전을 확인합니다. 끄면 안내 창이 저절로 뜨지 않고, 위쪽 🔔 새 버전 단추로만 보입니다.</p>
      <div className="row"><button onClick={checkNow}>지금 확인</button>{msg && <span className="muted small">{msg}</span>}</div>
    </div>
  );
}

const ACCOUNT = { bank: '카카오뱅크', number: '3333-01-9034483', holder: '이광복' };

function Support() {
  const [copied, setCopied] = useState('');
  const { hash } = useLocation();
  useEffect(() => { if (hash === '#support') document.getElementById('support')?.scrollIntoView({ behavior: 'smooth' }); }, [hash]);
  const copy = async () => {
    const text = `${ACCOUNT.bank} ${ACCOUNT.number}`;
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch { /* 아래 방식으로 다시 시도 */ }
    if (!ok) {
      const t = document.createElement('textarea');
      t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      t.remove();
    }
    setCopied(ok ? '계좌번호를 복사했습니다.' : `복사하지 못했습니다. 직접 적어 주세요: ${text}`);
  };
  return (
    <div className="card support" id="support">
      <h2>후원 안내</h2>
      <p>라온 교회 올인원은 자율 후원으로 운영됩니다. 후원은 부담을 갖지 않으셔도 됩니다. 무료로 사용하셔도 괜찮습니다.</p>
      <div className="account">
        <span>{ACCOUNT.bank}</span> <b>{ACCOUNT.number}</b> <span>{ACCOUNT.holder}</span>
        <button onClick={copy}>계좌번호 복사</button>
      </div>
      {copied && <p className="muted small">{copied}</p>}
    </div>
  );
}

// 자료 저장이 실패했을 때만 화면 위에 알림 (30초마다 확인, [다시 저장]으로 바로 다시 시도)
interface SaveStatus { lastSavedAt: number; lastError: string; lastErrorAt: number }
function SaveWarn({ base }: { base: string }) {
  const [s, setS] = useState<SaveStatus | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => api<SaveStatus>(`${base}/save-status`).then((x) => alive && setS(x)).catch(() => {});
    load();
    const t = setInterval(load, 30000);
    return () => { alive = false; clearInterval(t); };
  }, [base]);
  if (!s?.lastError) return null;
  const at = (n: number) => new Date(n).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const retry = async () => { try { setS(await api<SaveStatus>(`${base}/save-status/retry`, { method: 'POST' })); } catch { /* 다음 확인 때 다시 */ } };
  return (
    <div className="alert err save-warn" role="alert">
      <b>자료를 저장하지 못했습니다.</b> ({s.lastError}) {s.lastSavedAt ? `마지막으로 저장된 때: ${at(s.lastSavedAt)}.` : ''} 디스크 공간·USB·권한을 확인한 뒤 다시 저장해 주세요.
      <button onClick={retry}>다시 저장</button>
    </div>
  );
}
