// 교회 와이파이에서 휴대폰·다른 PC로 쓰기 (같은 와이파이 안에서만, 기본은 꺼짐)
// - 교회 PC(이 컴퓨터, localhost)는 지금처럼 모든 기능을 쓴다.
// - 다른 기기는 따로 연 문(기본 5192번)으로만 들어오고, 목사님이 PC에서 만든 '사람별 계정'으로 로그인해야 한다.
// - 계정마다 쓸 수 있는 곳(예배 준비·성도·재정·행정)을 정한다. 설정·백업·업데이트·AI 키·프로그램 켜기·잠금은 교회 PC에서만.
// - 비밀번호는 원문을 저장하지 않고 섞은 값(scrypt)만, 로그인 쪽지는 메모리에만 두고 로그인한 기기 주소에 묶는다(프로그램을 다시 켜면 다시 로그인).
// - 와이파이 안의 연결은 암호화(https)하지 않는다: 휴대폰마다 '안전하지 않음' 경고가 떠 쓰기 어려워서. 그래서 비밀번호가 걸린 교회 와이파이에서만 켜게 안내하고,
//   교회 밖은 연결 자체가 암호화되는 Tailscale 로만 들어오게 한다.
import crypto from 'node:crypto';
import os from 'node:os';
import { areaOf } from './lock.mjs';

export const REMOTE_AREAS = { week: '예배 준비', people: '성도', finance: '재정', admin: '행정' };
export const REMOTE_COOKIE = 'allinone_remote';
const IDLE_MS = Number(process.env.REMOTE_IDLE_MS) || 12 * 3600e3;   // 12시간 손대지 않으면 다시 로그인
const bad = (msg, code = 400) => Object.assign(new Error(msg), { code });
const str = (v, n) => String(v ?? '').slice(0, n);
const hashPw = (pw, salt) => crypto.scryptSync(String(pw), Buffer.from(salt, 'hex'), 32).toString('hex');

/** 이 컴퓨터의 와이파이·랜 주소 (휴대폰에서 칠 주소) */
export function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push({ name, address: a.address, tailscale: a.address.startsWith('100.') });
  }
  return out;
}

/**
 * 다른 기기에서 온 요청이 이 계정으로 쓸 수 있는 주소인지. 괜찮으면 '' , 아니면 까닭.
 * 실제 교회 자료(/api/ws/real/…)만, 그 안에서도 계정에 준 구역만. 설정·잠금·백업·업데이트 등은 교회 PC에서만.
 */
export function remoteAllowed(account, method, pathname) {
  const m = pathname.match(/^\/api\/ws\/real(\/.*)?$/);
  if (!m) return '이 기능은 교회 컴퓨터에서만 쓸 수 있습니다.';
  const sub = m[1] || '/';
  if ((sub === '/' || sub === '/save-status') && method === 'GET') return '';   // 교회 이름·예배 목록(첫 화면), 저장 상태
  if (/^\/(lock|church|save-status\/retry)(\/|$)/.test(sub)) return '이 기능은 교회 컴퓨터에서만 쓸 수 있습니다.';
  const area = areaOf(sub) || 'week';
  return account.areas.includes(area) ? '' : `${REMOTE_AREAS[area]} 화면을 쓸 권한이 없습니다. 목사님께 권한을 요청해 주세요.`;
}

export function makeRemote({ store }) {
  const sessions = new Map();   // 쪽지 → { id, at }
  const fails = new Map();      // 주소(IP) → { n, until }
  const db = () => store.db;
  const accounts = () => (db().accounts ??= {});
  const pub = (a) => ({ id: a.id, name: a.name, email: a.email, areas: a.areas, createdAt: a.createdAt, lastLoginAt: a.lastLoginAt || 0 });
  const cleanAreas = (v) => [...new Set((Array.isArray(v) ? v : []).filter((x) => Object.prototype.hasOwnProperty.call(REMOTE_AREAS, x)))];
  const cleanEmail = (v) => {
    const e = str(v, 120).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw bad('이메일 주소를 확인해 주세요.');
    return e;
  };
  const checkPw = (pw) => { if (String(pw ?? '').length < 8) throw bad('비밀번호는 8자 이상으로 정해 주세요.'); return String(pw).slice(0, 200); };
  const tokenOf = (req) => (String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${REMOTE_COOKIE}=([a-f0-9]{48})`)) || [])[1] || '';

  return {
    settings() { return { enabled: !!db().remote?.enabled }; },
    setEnabled(on) { db().remote = { ...(db().remote || {}), enabled: !!on }; if (!on) sessions.clear(); },
    list() { return Object.values(accounts()).map(pub).sort((a, b) => a.name.localeCompare(b.name, 'ko')); },
    add(b) {
      const name = str(b.name, 40).trim();
      if (!name) throw bad('이름을 넣어 주세요.');
      const email = cleanEmail(b.email);
      if (Object.values(accounts()).some((a) => a.email === email)) throw bad('같은 이메일의 계정이 이미 있습니다.');
      const salt = crypto.randomBytes(16).toString('hex');
      const id = crypto.randomBytes(6).toString('hex');
      accounts()[id] = { id, name, email, areas: cleanAreas(b.areas), salt, hash: hashPw(checkPw(b.password), salt), createdAt: Date.now() };
      return pub(accounts()[id]);
    },
    update(id, b) {
      const a = Object.prototype.hasOwnProperty.call(accounts(), id) ? accounts()[id] : null;
      if (!a) throw bad('계정을 찾을 수 없습니다.', 404);
      if (b.name !== undefined) { const n = str(b.name, 40).trim(); if (!n) throw bad('이름을 넣어 주세요.'); a.name = n; }
      if (b.email !== undefined) { const e = cleanEmail(b.email); if (Object.values(accounts()).some((x) => x.id !== id && x.email === e)) throw bad('같은 이메일의 계정이 이미 있습니다.'); a.email = e; }
      if (b.areas !== undefined) a.areas = cleanAreas(b.areas);
      if (b.password) { a.salt = crypto.randomBytes(16).toString('hex'); a.hash = hashPw(checkPw(b.password), a.salt); for (const [t, s] of sessions) if (s.id === id) sessions.delete(t); }   // 비밀번호를 바꾸면 그 계정의 로그인은 모두 풀림
      return pub(a);
    },
    remove(id) {
      if (!Object.prototype.hasOwnProperty.call(accounts(), id)) throw bad('계정을 찾을 수 없습니다.', 404);
      delete accounts()[id];
      for (const [t, s] of sessions) if (s.id === id) sessions.delete(t);
    },
    /** 로그인: 틀릴수록 기다리는 시간이 늘어난다 (주소마다) */
    login(email, password, ip, res) {
      const f = fails.get(ip) || { n: 0, until: 0 };
      if (f.until > Date.now()) throw bad(`여러 번 틀려 ${Math.ceil((f.until - Date.now()) / 1000)}초 뒤에 다시 해 주세요.`, 429);
      const e = String(email ?? '').trim().toLowerCase();
      const a = Object.values(accounts()).find((x) => x.email === e);
      // 계정이 없어도 같은 시간이 걸리게 한 번 섞는다 (이메일이 있는지 알아내지 못하게)
      const got = Buffer.from(hashPw(password, a?.salt || '00'.repeat(16)), 'hex');
      const ok = !!a && crypto.timingSafeEqual(got, Buffer.from(a.hash, 'hex'));
      if (!ok) {
        f.n++; if (f.n >= 5) f.until = Date.now() + Math.min(15 * 60e3, 30e3 * 2 ** (f.n - 5));
        fails.set(ip, f);
        throw bad('이메일이나 비밀번호가 맞지 않습니다.', 401);
      }
      fails.delete(ip);
      const t = crypto.randomBytes(24).toString('hex');
      sessions.set(t, { id: a.id, at: Date.now(), ip });   // 로그인한 기기 주소에 묶는다 (쪽지를 훔쳐 다른 기기에서 쓰지 못하게)
      a.lastLoginAt = Date.now();
      res.setHeader('Set-Cookie', `${REMOTE_COOKIE}=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.round(IDLE_MS / 1000)}`);
      return pub(a);
    },
    logout(req, res) { sessions.delete(tokenOf(req)); res.setHeader('Set-Cookie', `${REMOTE_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`); },
    /** 로그인한 계정 (없으면 null). 쓸 때마다 시간을 늘린다 */
    who(req) {
      const t = tokenOf(req), s = t && sessions.get(t);
      if (!s) return null;
      if (Date.now() - s.at > IDLE_MS || !Object.prototype.hasOwnProperty.call(accounts(), s.id)) { sessions.delete(t); return null; }
      if (s.ip !== (req.socket?.remoteAddress || '')) return null;   // 다른 기기(주소)에서 온 같은 쪽지는 받지 않음
      s.at = Date.now();
      return accounts()[s.id];
    },
    pub,
  };
}
