// 설정 → 바탕화면 아이콘 (윈도우에서만 보임): 바로 가기를 지웠거나 폴더를 옮겼을 때 다시 만들기
import { useEffect, useState } from 'react';
import { api } from '../lib/api';

export default function WinShortcutCard() {
  const [win, setWin] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<{ windows: boolean }>('/api/win-shortcut').then((x) => setWin(!!x.windows)).catch(() => {}); }, []);
  if (!win) return null;
  const make = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await api<{ made: string[] }>('/api/win-shortcut', { method: 'POST' });
      setMsg({ ok: true, text: r.made.length ? `바탕화면과 시작 메뉴에 '라온 교회 올인원' 아이콘을 만들었습니다.` : '만든 아이콘이 없습니다.' });
    } catch (e: any) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
  };
  return (
    <div className="card">
      <h2>바탕화면 아이콘</h2>
      <p className="muted small">처음 켤 때 바탕화면과 시작 메뉴에 <b>라온 교회 올인원</b> 아이콘을 한 번 만들어 둡니다. 아이콘을 지웠거나 프로그램 폴더를 옮겼다면 다시 만드세요.</p>
      <button disabled={busy} onClick={make}>{busy ? '만드는 중…' : '바탕화면 아이콘 다시 만들기'}</button>
      {msg && <p className={`alert small ${msg.ok ? 'info' : 'err'}`}>{msg.text}</p>}
    </div>
  );
}
