// 설정 → AI 연결: Claude·ChatGPT 구독 로그인 상태와 [연결하기] 단추, 제미나이 API 키
// 제미나이 키는 PraiseFlow 와 함께 씁니다(한 번 넣으면 찬양 추천·설교 후 자료·회의록 정리 모두). 키 값은 화면에 다시 보여 주지 않습니다.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';

interface Sub { installed: boolean; loggedIn: boolean }
export interface AiStatus { provider: string | null; label: string; claude: Sub; codex: Sub; gemini: Sub }

interface Connect { provider: 'claude' | 'codex' | null; phase: 'idle' | 'installing' | 'waiting' | 'done' | 'error' | 'cancelled'; url: string; error: string }
const NAME = { claude: 'Claude', codex: 'ChatGPT' } as const;
const busyPhase = (c: Connect | null) => c?.phase === 'installing' || c?.phase === 'waiting';

/** readOnly: 예제 화면. AI 연결은 예제와 실제 교회가 함께 쓰는 프로그램 전체 설정이라 예제에서는 보기만 한다 */
export default function AiCard({ readOnly = false }: { readOnly?: boolean }) {
  const [st, setSt] = useState<AiStatus | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback((refresh = false) => api<AiStatus>(`/api/ai${refresh ? '?refresh' : ''}`).then(setSt).catch((e) => setMsg({ ok: false, text: e.message })), []);
  useEffect(() => { load(); }, [load]);
  const [con, setCon] = useState<Connect | null>(null);
  const [code, setCode] = useState('');
  const call = async (path: string, method?: string, body?: unknown) => {
    setMsg(null);
    try { setCon(await api<Connect>(path, { method, body })); } catch (e: any) { setMsg({ ok: false, text: e.message }); }
  };
  // 설정을 다시 열어도 하던 연결을 이어서 보여 준다
  useEffect(() => { if (!readOnly) api<Connect>('/api/ai/connect').then((c) => { if (busyPhase(c)) setCon(c); }).catch(() => {}); }, [readOnly]);
  useEffect(() => {
    if (!busyPhase(con)) return;
    const t = setInterval(() => api<Connect>('/api/ai/connect').then((c) => { setCon(c); if (c.phase === 'done') load(true); }).catch(() => {}), 1000);
    return () => clearInterval(t);
  }, [con?.phase, load]);
  const connectButton = (p: 'claude' | 'codex', s: Sub | undefined) => {
    if (readOnly || !s || s.loggedIn) return null;
    if (p === 'codex' && !s.installed) return <a className="small" href="https://developers.openai.com/codex/cli" target="_blank" rel="noopener">Codex 설치 안내</a>;
    return <button className="primary" disabled={busyPhase(con)} onClick={() => {
      if (!s.installed && !window.confirm('이 컴퓨터에 Claude Code(Anthropic 공식 프로그램)를 내려받아 설치한 뒤 로그인합니다. 몇 분 걸릴 수 있습니다. 계속할까요?')) return;
      setCode(''); call('/api/ai/connect', 'POST', { provider: p });
    }}>{NAME[p]} {s.installed ? '연결하기' : '설치하고 연결하기'}</button>;
  };
  const saveKey = async (k: string) => {
    setBusy(true); setMsg(null);
    try { setSt(await api<AiStatus>('/api/ai/gemini-key', { method: 'PUT', body: { key: k } })); setKey(''); setMsg({ ok: true, text: k ? '제미나이 API 키를 저장했습니다.' : '제미나이 API 키를 지웠습니다.' }); }
    catch (e: any) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
  };
  const row = (name: string, s: Sub | undefined, how: React.ReactNode) => (
    <li>{s?.loggedIn ? <span className="pill done">연결됨</span> : <span className="pill">연결 안 됨</span>} <b>{name}</b> <span className="muted small">{how}</span></li>
  );
  return (
    <div className="card ai-card" id="ai-connect">
      <h2>AI 연결</h2>
      <p className="muted small">설교 후 자료와 회의록 정리에 씁니다. 셋 중 하나만 있으면 됩니다. 여러 개가 연결되어 있으면 설교 후 자료 탭에서 고를 수 있습니다.</p>
      {!st ? <p className="muted">확인하는 중…</p> : (
        <>
          <ul className="ai-list">
            {row('Claude 구독', st.claude, connectButton('claude', st.claude))}
            {row('ChatGPT 구독', st.codex, connectButton('codex', st.codex))}
            {row('제미나이 API 키', st.gemini, '아래에 키를 넣기 (PraiseFlow와 함께 씀)')}
          </ul>
          {con && con.phase !== 'idle' && con.phase !== 'cancelled' && con.provider && (
            <div className={`alert small ${con.phase === 'error' ? 'err' : 'info'}`} role="status">
              {con.phase === 'installing' && <p>Claude Code를 설치하는 중입니다… 몇 분 걸릴 수 있습니다.</p>}
              {con.phase === 'waiting' && <>
                <p>인터넷 창이 열리면 <b>{NAME[con.provider]} 구독 계정</b>으로 로그인하고 허용을 누르세요. 끝나면 여기가 저절로 바뀝니다.</p>
                {con.url && <p>인터넷 창이 열리지 않으면: <a href={con.url} target="_blank" rel="noopener noreferrer">로그인 화면 열기</a></p>}
                {con.provider === 'claude' && <div className="row wrap">
                  <input className="grow" value={code} onChange={(e) => setCode(e.target.value)} placeholder="인터넷 창에 코드가 나오면 여기에 붙여 넣기" aria-label="로그인 코드" autoComplete="off" />
                  <button disabled={code.trim().length < 4} onClick={() => { call('/api/ai/connect/code', 'POST', { code }); setCode(''); }}>코드 넣기</button>
                </div>}
              </>}
              {con.phase === 'done' && <p>{NAME[con.provider]} 구독이 연결되었습니다.</p>}
              {con.phase === 'error' && <p>{con.error} <a href="/guide#ai">직접 연결하는 방법(사용설명서 9번)</a></p>}
              {busyPhase(con) && <button className="link small" onClick={() => call('/api/ai/connect', 'DELETE')}>취소</button>}
            </div>
          )}
          <p className="small">지금 쓰는 AI: <b>{st.label || '없음'}</b> <button className="link" onClick={() => load(true)}>다시 확인</button></p>
          {readOnly ? <p className="alert info small">AI 연결은 예제와 실제 교회가 함께 쓰는 <b>프로그램 전체 설정</b>입니다. 예제 화면에서는 바꿀 수 없고, 실제 교회 화면의 설정에서 바꿉니다.</p> : <div className="row wrap">
            <input className="grow" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={st.gemini?.loggedIn ? '제미나이 API 키 (저장됨 · 바꾸려면 새 키 넣기)' : '제미나이 API 키 붙여 넣기'} aria-label="제미나이 API 키" />
            <button className="primary" disabled={busy || key.trim().length < 20} onClick={() => saveKey(key)}>키 저장</button>
            {st.gemini?.loggedIn && <button className="link small" disabled={busy} onClick={() => { if (window.confirm('제미나이 API 키를 지울까요? PraiseFlow에서도 지워집니다.')) saveKey(''); }}>키 지우기</button>}
          </div>}
          <p className="muted small">키는 <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>에서 무료로 받을 수 있습니다(무료 사용량 안에서는 요금 없음). 무료 사용량으로 보낸 글은 구글이 서비스 개선에 쓸 수 있으니, 성도 개인 이야기가 많은 회의록은 구독 방식을 권합니다. 성도 명부·재정 자료는 어느 AI로도 보내지 않습니다.</p>
        </>
      )}
      {msg && <p className={`alert small ${msg.ok ? 'info' : 'err'}`}>{msg.text}</p>}
    </div>
  );
}
