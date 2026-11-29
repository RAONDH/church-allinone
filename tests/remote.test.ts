// 교회 와이파이로 쓰기: 로그인 쪽지와 권한 규칙 (서버를 띄우지 않고)
import { describe, expect, it } from 'vitest';
// @ts-ignore 서버 모듈은 JS
import { makeRemote, remoteAllowed } from '../server/remote.mjs';

const fakeRes = () => { const h: Record<string, string> = {}; return { setHeader: (k: string, v: string) => { h[k] = v; }, h }; };
const req = (cookie: string, ip: string) => ({ headers: { cookie }, socket: { remoteAddress: ip } });

describe('교회 와이파이로 쓰기', () => {
  it('로그인 쪽지는 로그인한 기기 주소에서만 쓸 수 있다 (쪽지를 훔쳐 다른 기기에서 쓰지 못하게)', () => {
    const store = { db: {} as any };
    const r = makeRemote({ store });
    r.add({ name: '집사', email: 'a@example.invalid', password: 'pass-word-1', areas: ['week'] });
    const res = fakeRes();
    r.login('a@example.invalid', 'pass-word-1', '192.168.0.31', res);
    const cookie = res.h['Set-Cookie'].split(';')[0];
    expect(r.who(req(cookie, '192.168.0.31'))?.name).toBe('집사');
    expect(r.who(req(cookie, '192.168.0.99'))).toBeNull();
    expect(store.db.accounts[Object.keys(store.db.accounts)[0]].hash).not.toContain('pass-word-1');
  });
  it('권한: 계정에 준 구역만, 설정·잠금·교회 정보·예제는 교회 PC에서만', () => {
    const acc = { areas: ['finance'] };
    expect(remoteAllowed(acc, 'GET', '/api/ws/real')).toBe('');
    expect(remoteAllowed(acc, 'GET', '/api/ws/real/finance')).toBe('');
    expect(remoteAllowed(acc, 'GET', '/api/ws/real/people')).toMatch(/권한/);
    expect(remoteAllowed(acc, 'GET', '/api/ws/real/weeks/abc')).toMatch(/권한/);
    for (const p of ['/api/ws/real/lock', '/api/ws/sample', '/api/update', '/api/backup/download']) expect(remoteAllowed(acc, 'GET', p)).toMatch(/교회 컴퓨터에서만/);
    expect(remoteAllowed(acc, 'PUT', '/api/ws/real/church')).toMatch(/교회 컴퓨터에서만/);
  });
});
