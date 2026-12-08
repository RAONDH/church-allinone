#!/usr/bin/env node
// 윈도우 묶음 실행 시험 (GitHub Actions 의 윈도우 컴퓨터에서 돈다 · 윈도우가 아니면 건너뜀)
// 실제 묶음과 같은 실행 파일(installer/windows/*.cmd)로 켜 보고, 올인원이 짐작하는 설치 위치가 맞는지 확인한다.
// 하나라도 실패하면 끝 코드 1.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { runChecks, ok, eq, HUB, sleep } from './harness/lib.mjs';

if (process.platform !== 'win32') { console.log('윈도우가 아니어서 윈도우 실행 시험을 건너뜁니다.'); process.exit(0); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'allinone-win-'));
const crlf = (src, dst) => fs.writeFileSync(dst, fs.readFileSync(src, 'utf8').replace(/\r?\n/g, '\r\n'));
// 이 컴퓨터 안 요청은 요청마다 연결을 닫는다 (켜 둔 서버를 끌 때 열린 연결이 남아 Node 가 멈추는 일을 막음)
function req(url, { method = 'GET', body } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const r = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, agent: false, timeout: 2000, headers: { Connection: 'close', ...(body ? { 'Content-Type': 'application/json' } : {}) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => resolve({ status: res.statusCode, text: t }));
    });
    r.on('timeout', () => r.destroy(new Error('timeout'))); r.on('error', reject);
    r.end(body ? JSON.stringify(body) : undefined);
  });
}
const health = async (port) => { try { return JSON.parse((await req(`http://127.0.0.1:${port}/api/health`)).text); } catch { return null; } };
const waitPort = async (url, ms) => { const end = Date.now() + ms; while (Date.now() < end) { try { if ((await req(url)).status === 200) return true; } catch { /* 아직 */ } await sleep(1000); } return false; };
const expand = (v) => String(v).replace(/%(\w+)%/g, (m, k) => process.env[k] ?? m);
const kill = (pid) => { try { spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']); } catch { /* 이미 끝남 */ } };

const results = await runChecks('윈도우 묶음 실행 시험', [
  ['윈도우 실행 파일: "라온 교회 올인원 실행.cmd"로 켜면 열리고, 자료는 %APPDATA%\\ChurchAllInOne 에 생긴다', async () => {
    const root = path.join(tmp, '라온 교회 올인원');
    for (const d of ['server', 'dist']) fs.cpSync(path.join(HUB, d), path.join(root, 'hub', d), { recursive: true });
    for (const f of ['apps.json', 'package.json']) fs.copyFileSync(path.join(HUB, f), path.join(root, 'hub', f));
    fs.mkdirSync(path.join(root, 'node'), { recursive: true });
    fs.copyFileSync(process.execPath, path.join(root, 'node', 'node.exe'));
    crlf(path.join(HUB, 'installer', 'windows', 'allinone.cmd'), path.join(root, '라온 교회 올인원 실행.cmd'));
    const appdata = path.join(tmp, 'appdata');   // 시험용 %APPDATA%
    fs.mkdirSync(appdata, { recursive: true });
    spawn('cmd', ['/c', path.join(root, '라온 교회 올인원 실행.cmd')], { env: { ...process.env, APPDATA: appdata }, stdio: 'ignore', detached: true }).unref();
    let h = null; for (let i = 0; i < 60 && !h; i++) { h = await health(5191); if (!h) await sleep(1000); }
    ok(h?.ok, '5191 에서 올인원이 답해야 함', h);
    eq(h.version, JSON.parse(fs.readFileSync(path.join(HUB, 'package.json'), 'utf8')).version, '켜진 버전');
    ok(fs.existsSync(path.join(appdata, 'ChurchAllInOne', 'backups')), '%APPDATA%\\ChurchAllInOne 자료 폴더', fs.readdirSync(appdata));
    const r = await req('http://127.0.0.1:5191/api/ws/real/church', { method: 'PUT', body: { name: '윈도우시험교회' } });
    eq(r.status, 200, '교회 정보 저장');
    ok(fs.readFileSync(path.join(appdata, 'ChurchAllInOne', 'real.json'), 'utf8').includes('윈도우시험교회'), '자료 파일에 저장됨');
    // 처음 켜면 바탕화면·시작 메뉴에 '라온 교회 올인원' 바로 가기(프로그램 아이콘)를 만든다
    const mark = path.join(appdata, 'ChurchAllInOne', 'win-shortcut.json');
    let made = [];
    try {
      for (let i = 0; i < 30 && !fs.existsSync(mark); i++) await sleep(1000);
      if (!fs.existsSync(mark)) {   // 못 만들었으면 '다시 만들기'를 불러 까닭을 보여 준다
        const why = await req('http://127.0.0.1:5191/api/win-shortcut', { method: 'POST' }).catch((e) => ({ status: 0, text: e.message }));
        ok(false, '바로 가기를 만든 표시(win-shortcut.json)', { files: fs.readdirSync(path.join(appdata, 'ChurchAllInOne')), retry: why });
      }
      made = JSON.parse(fs.readFileSync(mark, 'utf8')).made || [];
      const programs = spawnSync('powershell.exe', ['-NoProfile', '-Command', "[Environment]::GetFolderPath('Programs')"], { encoding: 'utf8' }).stdout.trim();
      ok(made.length >= 1 && made.every((f) => fs.existsSync(f)), '만든 바로 가기 파일', made);
      ok(made.some((f) => path.dirname(f) === programs), '시작 메뉴 바로 가기', { made, programs });
      const { readShortcutScript } = await import('../server/winShortcut.mjs');
      const info = spawnSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(readShortcutScript(made[0]), 'utf16le').toString('base64')], { encoding: 'utf8' }).stdout.trim();
      const [target, icon] = info.split('|');
      // 같은 폴더도 짧은 이름(RUNNER~1)과 긴 이름으로 다르게 적힐 수 있어 실제 경로로 견준다
      const real = (p) => fs.realpathSync.native(p);
      eq(real(target), real(path.join(root, '라온 교회 올인원 실행.cmd')), '바로 가기가 여는 실행 파일');
      eq(real(icon), real(path.join(appdata, 'ChurchAllInOne', 'app.ico')), '바로 가기 아이콘');
      ok(fs.statSync(path.join(appdata, 'ChurchAllInOne', 'app.ico')).size > 1000, '자료 폴더에 복사한 아이콘 파일');
    } finally {
      for (const f of made) fs.rmSync(f, { force: true });   // 시험 컴퓨터에 남기지 않음
      kill(h.pid);   // 실패해도 서버를 꺼서 임시 폴더를 지울 수 있게
    }
  }],
  ['윈도우 실행 파일: 옛 버전 서버가 켜져 있으면 끄고 새 버전으로 켠다 (새 폴더로 바꿨는데 옛 서버가 계속 돌던 문제)', async () => {
    const root = path.join(tmp, '라온 교회 올인원');
    // 버전을 알려 주지 않는 옛 서버를 5191 에 띄운다
    const old = spawn(process.execPath, ['-e', "require('http').createServer((q,s)=>s.end(JSON.stringify({ok:true}))).listen(5191,'127.0.0.1')"], { stdio: 'ignore', detached: true });
    old.unref();
    ok(await waitPort('http://127.0.0.1:5191/api/health', 15000), '옛 서버가 켜져야 함');
    spawn('cmd', ['/c', path.join(root, '라온 교회 올인원 실행.cmd')], { env: { ...process.env, APPDATA: path.join(tmp, 'appdata') }, stdio: 'ignore', detached: true }).unref();
    let h = null; for (let i = 0; i < 60; i++) { h = await health(5191); if (h?.version) break; await sleep(1000); }
    eq(h?.version, JSON.parse(fs.readFileSync(path.join(HUB, 'package.json'), 'utf8')).version, '새 버전으로 바뀌어야 함');
    kill(h.pid); kill(old.pid);
  }],
  ['HWP 변환기: start-hub.cmd 가 파이썬 부품을 받고 5050 에서 켜진다', async () => {
    const dir = path.join(tmp, 'hwp');
    fs.mkdirSync(dir, { recursive: true });
    const tgz = path.join(tmp, 'hwp.tgz');
    const dl = spawnSync('curl', ['-sfL', '--retry', '3', '-o', tgz, 'https://codeload.github.com/raon-easypaster/hwp-pdf-to-markdown/tar.gz/refs/heads/main'], { encoding: 'utf8', timeout: 300000 });
    eq(dl.status, 0, `HWP 변환기 원본 받기 ${dl.stderr || ''}`);
    const t = spawnSync('tar', ['-xzf', tgz, '-C', dir, '--strip-components', '1'], { encoding: 'utf8' });
    eq(t.status, 0, `압축 풀기 ${t.stderr}`);
    crlf(path.join(HUB, 'installer', 'windows', 'hwp-start-hub.cmd'), path.join(dir, 'start-hub.cmd'));
    const log = path.join(tmp, 'hwp.log');
    const c = spawn('cmd', ['/c', 'start-hub.cmd'], { cwd: dir, stdio: ['ignore', fs.openSync(log, 'a'), fs.openSync(log, 'a')], detached: true });
    const up = await waitPort('http://127.0.0.1:5050/', 300000);
    const tail = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').slice(-600) : '';
    ok(up, `5050 에서 변환기가 답해야 함\n      기록: ${tail}`);
    kill(c.pid);
  }],
  ['설교 쇼츠 메이커: 공식 설치 파일(확인값 대조)을 조용히 설치하면, 올인원이 찾는 위치에 실행 파일이 생긴다', async () => {
    const rel = await (await fetch('https://api.github.com/repos/raon-easypaster/sermon-shorts-maker/releases/latest', { headers: { 'User-Agent': 'allinone-ci', ...(process.env.GH_TOKEN ? { Authorization: `Bearer ${process.env.GH_TOKEN}` } : {}) } })).json();
    const exe = rel.assets.find((a) => /Setup-.*\.exe$/.test(a.name)), sums = rel.assets.find((a) => a.name === 'SHA256SUMS.txt');
    ok(exe && sums, '릴리스에 설치 파일과 확인값', rel.assets?.map((a) => a.name));
    // 큰 파일은 curl 로 받는다 (Node 의 fetch 가 큰 내려받기 끝에서 멈추는 일이 있어서)
    const setup = path.join(tmp, exe.name), sumsFile = path.join(tmp, 'shorts-sums.txt');
    for (const [url, out] of [[exe.browser_download_url, setup], [sums.browser_download_url, sumsFile]]) {
      const c = spawnSync('curl', ['-sfL', '--retry', '3', '-o', out, url], { encoding: 'utf8', timeout: 600000 });
      eq(c.status, 0, `내려받기 ${path.basename(out)} ${c.stderr || ''}`);
    }
    const want = fs.readFileSync(sumsFile, 'utf8').replace(/\r/g, '').split('\n').find((l) => l.endsWith(exe.name))?.split(/\s+/)[0];
    eq(crypto.createHash('sha256').update(fs.readFileSync(setup)).digest('hex'), want, '설치 파일 확인값');
    const s = spawnSync(setup, ['/S'], { timeout: 300000 });
    eq(s.status, 0, '조용히 설치 (/S)');
    const app = JSON.parse(fs.readFileSync(path.join(HUB, 'apps.json'), 'utf8')).find((a) => a.id === 'shorts');
    const cands = [].concat(app.win.exe).map(expand);
    const found = cands.find((p) => fs.existsSync(p));
    let actual = [];
    try { const progs = path.join(process.env.LOCALAPPDATA, 'Programs'); actual = fs.readdirSync(progs).flatMap((d) => { try { return fs.readdirSync(path.join(progs, d)).filter((f) => f.endsWith('.exe')).map((f) => path.join(progs, d, f)); } catch { return []; } }); } catch { /* 없음 */ }
    ok(found, `apps.json 의 위치 가운데 하나에 실행 파일이 있어야 함\n      찾은 위치: ${cands.join(' | ')}\n      실제 설치된 exe: ${actual.join(' | ')}`);
  }],
]);

fs.rmSync(tmp, { recursive: true, force: true });
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${failed ? '✗' : '✓'} 윈도우 실행 시험 ${results.length - failed}/${results.length} 통과`);
process.exit(failed ? 1 : 0);
