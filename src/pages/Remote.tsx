// 교회 와이파이에서 휴대폰·다른 PC로 쓰기
// - 교회 PC: 설정의 '휴대폰으로 쓰기' 카드에서 켜고, 사람별 계정(이름·이메일·비밀번호·쓸 곳)을 만든다.
// - 다른 기기: 교회 PC 주소(예: http://192.168.0.10:5192)로 들어와 이메일·비밀번호로 로그인. 계정에 준 곳만 보인다.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';

export type RemoteArea = 'week' | 'people' | 'finance' | 'admin';
export interface RemoteAccount { id: string; name: string; email: string; areas: RemoteArea[]; createdAt: number; lastLoginAt: number }
export interface RemoteMe { remote: boolean; account?: RemoteAccount | null; areas?: Record<RemoteArea, string> }
export const AREA_LABEL: Record<RemoteArea, string> = { week: '예배 준비', people: '성도', finance: '재정', admin: '행정' };

/** 지금 이 화면이 교회 PC인지, 와이파이로 들어온 다른 기기인지 (와이파이면 로그인한 계정) */
export function useRemoteMe() {
  const [me, setMe] = useState<RemoteMe | null>(null);
  const load = useCallback(async () => {
    try { setMe(await api<RemoteMe>('/api/remote/me')); } catch { setMe({ remote: false }); }
  }, []);
  useEffect(() => { load(); }, [load]);
  // 로그인이 풀려 401 이 오면 로그인 화면으로
  useEffect(() => { const h = () => load(); window.addEventListener('allinone-login', h); return () => window.removeEventListener('allinone-login', h); }, [load]);
  return { me, setMe, reload: load };
}

/** 메뉴 주소 → 그 화면을 쓰는 데 필요한 권한 ('pc' 는 교회 PC에서만, '' 는 누구나) */
export function areaOfPath(to: string): RemoteArea | 'pc' | '' {
  if (to === '/' || to.startsWith('/week') || to.startsWith('/songs')) return 'week';
  if (to.startsWith('/people')) return 'people';
  if (to.startsWith('/finance')) return 'finance';
  if (to.startsWith('/admin')) return 'admin';
  if (to.startsWith('/apps') || to.startsWith('/settings')) return 'pc';
  return '';
}
export const canOpen = (account: RemoteAccount | null | undefined, to: string) => {
  if (!account) return true;   // 교회 PC
  const a = areaOfPath(to);
  return a === '' ? true : a === 'pc' ? false : account.areas.includes(a);
};

export function NoAccess({ pcOnly = false }: { pcOnly?: boolean }) {
  return (
    <section className="narrow">
      <div className="card">
        <h1>{pcOnly ? '교회 컴퓨터에서만 쓰는 화면입니다' : '이 화면을 쓸 권한이 없습니다'}</h1>
        <p className="muted">{pcOnly ? '설정·백업·업데이트·프로그램 켜기는 교회 컴퓨터에서 해 주세요.' : '목사님께 이 화면을 쓸 수 있게 권한을 요청해 주세요. 권한을 받으면 바로 열립니다.'}</p>
      </div>
    </section>
  );
}

/** 와이파이로 들어온 기기의 로그인 화면 */
export function RemoteLogin({ onDone }: { onDone: (m: RemoteMe) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { onDone(await api<RemoteMe>('/api/remote/login', { method: 'POST', body: { email, password } })); }
    catch (x: any) { setErr(x.message); setPassword(''); }
    setBusy(false);
  };
  return (
    <div className="remote-login">
      <form className="card" onSubmit={submit}>
        <div className="brand-mark big" aria-hidden="true">라</div>
        <h1>라온 교회 올인원</h1>
        <p className="muted small">교회 컴퓨터에 연결했습니다. 목사님께 받은 이메일과 비밀번호로 로그인해 주세요.</p>
        <label>이메일<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>비밀번호<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {err && <p className="alert err small">{err}</p>}
        <button className="primary" disabled={busy}>{busy ? '확인하는 중…' : '로그인'}</button>
        <p className="muted small">휴대폰 브라우저 메뉴의 <b>홈 화면에 추가</b>를 누르면 앱처럼 아이콘으로 열 수 있습니다.</p>
      </form>
    </div>
  );
}

export async function remoteLogout() {
  try { await api('/api/remote/logout', { method: 'POST' }); } catch { /* 이미 풀림 */ }
  window.location.href = '/';
}

// ── 교회 PC 설정: 휴대폰으로 쓰기 ──────────────────────
interface RemoteView { enabled: boolean; port: number; listening: boolean; addresses: { name: string; address: string; url: string; tailscale: boolean }[]; accounts: RemoteAccount[]; areas: Record<RemoteArea, string> }
const blank = () => ({ name: '', email: '', password: '', areas: ['week'] as RemoteArea[] });

export function RemoteCard() {
  const [v, setV] = useState<RemoteView | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [f, setF] = useState(blank());
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<RemoteView>('/api/remote/settings').then(setV).catch((e) => setMsg({ ok: false, text: e.message })), []);
  useEffect(() => { load(); }, [load]);
  const run = async (fn: () => Promise<string>) => { setBusy(true); setMsg(null); try { setMsg({ ok: true, text: await fn() }); } catch (e: any) { setMsg({ ok: false, text: e.message }); } setBusy(false); load(); };
  const toggle = (on: boolean) => run(async () => { const r = await api<RemoteView>('/api/remote/settings', { method: 'PUT', body: { enabled: on } }); setV(r); return on ? (r.listening ? '휴대폰 연결을 켰습니다.' : '켰지만 문을 열지 못했습니다. 프로그램 기록을 확인해 주세요.') : '휴대폰 연결을 껐습니다. 다른 기기에서는 더 열리지 않습니다.'; });
  const add = (e: React.FormEvent) => { e.preventDefault(); run(async () => { await api('/api/remote/accounts', { method: 'POST', body: f }); const n = f.name; setF(blank()); return `${n} 님 계정을 만들었습니다. 이메일과 비밀번호를 직접 알려 주세요.`; }); };
  const setAreas = (a: RemoteAccount, areas: RemoteArea[]) => run(async () => { await api(`/api/remote/accounts/${a.id}`, { method: 'PUT', body: { areas } }); return `${a.name} 님 권한을 바꿨습니다.`; });
  const resetPw = (a: RemoteAccount) => { const pw = prompt(`${a.name} 님의 새 비밀번호 (8자 이상)`); if (pw) run(async () => { await api(`/api/remote/accounts/${a.id}`, { method: 'PUT', body: { password: pw } }); return `${a.name} 님 비밀번호를 바꿨습니다. 그 계정으로 로그인해 있던 기기는 다시 로그인해야 합니다.`; }); };
  const remove = (a: RemoteAccount) => { if (confirm(`${a.name} 님 계정을 지울까요? 그 계정으로는 더 들어올 수 없습니다.`)) run(async () => { await api(`/api/remote/accounts/${a.id}`, { method: 'DELETE' }); return `${a.name} 님 계정을 지웠습니다.`; }); };
  const areaKeys = Object.keys(AREA_LABEL) as RemoteArea[];
  const AreaChecks = ({ value, onChange }: { value: RemoteArea[]; onChange: (x: RemoteArea[]) => void }) => (
    <span className="chips">{areaKeys.map((k) => <label key={k} className="check chip-check"><input type="checkbox" checked={value.includes(k)} onChange={(e) => onChange(e.target.checked ? [...value, k] : value.filter((x) => x !== k))} />{AREA_LABEL[k]}</label>)}</span>
  );
  if (!v) return null;
  const lan = v.addresses.filter((a) => !a.tailscale), ts = v.addresses.filter((a) => a.tailscale);
  return (
    <div className="card remote-card" id="remote">
      <h2>휴대폰으로 쓰기 (교회 와이파이)</h2>
      <p className="muted small">교회 와이파이에 연결한 휴대폰·다른 PC에서 브라우저로 열어 쓸 수 있게 합니다. 자료는 계속 <b>이 컴퓨터에만</b> 있고, 이 컴퓨터가 켜져 있어야 합니다. 들어오는 사람은 아래에서 만든 계정으로 로그인해야 하며, 계정마다 쓸 곳을 정합니다. 설정·백업·업데이트는 이 컴퓨터에서만 됩니다.</p>
      <label className="check"><input type="checkbox" checked={v.enabled} disabled={busy} onChange={(e) => toggle(e.target.checked)} />휴대폰·다른 PC에서 쓸 수 있게 하기</label>
      {v.enabled && (
        <div className="remote-addr">
          {v.listening ? (
            <>
              <p className="small">휴대폰 브라우저에 이 주소를 넣으세요:</p>
              {lan.length ? lan.map((a) => <p key={a.url} className="remote-url"><code>{a.url}</code></p>) : <p className="warn-text small">와이파이·랜 주소를 찾지 못했습니다. 이 컴퓨터가 교회 와이파이에 연결되어 있는지 확인해 주세요.</p>}
              {ts.length > 0 && <p className="small muted">교회 밖(Tailscale): {ts.map((a) => <code key={a.url}>{a.url}</code>)}</p>}
              <p className="muted small">처음 켤 때 컴퓨터가 ‘들어오는 연결을 허용할까요?’라고 물으면 허용해 주세요(윈도우는 ‘개인 네트워크’만 체크).</p>
              <p className="alert warn small">⚠️ 교회 와이파이 안의 연결은 암호화되지 않습니다. <b>비밀번호가 걸린 교회 와이파이</b>에서만 켜고, 비밀번호 없는 와이파이·카페 같은 공용 와이파이에서는 켜지 마세요. 교회 밖에서는 연결이 암호화되는 Tailscale 주소로만 들어오세요.</p>
            </>
          ) : <p className="warn-text small">{v.port}번 문을 열지 못했습니다. 다른 프로그램이 쓰고 있을 수 있습니다.</p>}
        </div>
      )}
      <h3>사람별 계정</h3>
      {v.accounts.length ? (
        <table className="people-table remote-accounts">
          <thead><tr><th>이름</th><th>이메일</th><th>쓸 수 있는 곳</th><th>마지막 로그인</th><th /></tr></thead>
          <tbody>{v.accounts.map((a) => (
            <tr key={a.id}>
              <td><b>{a.name}</b></td><td className="small">{a.email}</td>
              <td><AreaChecks value={a.areas} onChange={(x) => setAreas(a, x)} /></td>
              <td className="small muted">{a.lastLoginAt ? new Date(a.lastLoginAt).toLocaleString('ko-KR') : '아직 없음'}</td>
              <td className="row"><button className="small" disabled={busy} onClick={() => resetPw(a)}>비밀번호 바꾸기</button><button className="danger-link small" disabled={busy} onClick={() => remove(a)}>지우기</button></td>
            </tr>
          ))}</tbody>
        </table>
      ) : <p className="muted small">아직 계정이 없습니다. 휴대폰으로 쓸 분의 계정을 만들어 주세요.</p>}
      <form className="remote-add" onSubmit={add}>
        <div className="form-grid">
          <label>이름<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="예: 김장로" /></label>
          <label>이메일 (로그인할 때 씀)<input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label>비밀번호 (8자 이상)<input type="password" autoComplete="new-password" required minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
          <div><span className="small">쓸 수 있는 곳</span><AreaChecks value={f.areas} onChange={(x) => setF({ ...f, areas: x })} /></div>
        </div>
        <div className="row end"><button className="primary" disabled={busy}>계정 만들기</button></div>
      </form>
      <p className="muted small">성도·재정 권한은 꼭 필요한 분에게만 주세요. 휴대폰에서는 잠금 암호 대신 계정 권한으로 열립니다. 이메일은 로그인 이름으로만 쓰고 메일을 보내지 않습니다.</p>
      {msg && <p className={msg.ok ? 'alert info small' : 'alert err small'}>{msg.text}</p>}
    </div>
  );
}
