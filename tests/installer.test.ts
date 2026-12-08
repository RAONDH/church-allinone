// 설치·배포 스크립트 점검 (실행하지 않고 문법과 내용만 본다 — 실제 묶음을 만들지 않음)
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const HUB = path.resolve(__dirname, '..');
// 맥에서만 도는 배포·설치 스크립트를 실제로 돌려 보는 점검은 맥(과 리눅스)에서만 한다.
// 윈도우의 bash 에는 ditto·plutil 같은 맥 도구가 없고 한글 출력이 깨져, 스크립트가 맞아도 실패로 나온다 (릴리스는 맥에서만 만든다).
const onlyUnix = it.skipIf(process.platform === 'win32');
const sh = (f: string) => fs.readFileSync(path.join(HUB, 'installer', f), 'utf8');

describe('배포 스크립트', () => {
  it('설치·배포 스크립트에 문법 오류가 없다 (bash -n)', () => {
    for (const f of ['install.sh', 'make-package.sh', 'make-windows.sh', 'make-update.sh', 'make-release.sh']) {
      const r = spawnSync('bash', ['-n', path.join(HUB, 'installer', f)], { encoding: 'utf8' });
      expect({ f, err: r.stderr }).toEqual({ f, err: '' });
    }
  });
  it('배포 파일을 만드는 스크립트는 모두 전체 점검을 먼저 돌리고, 실패하면 멈춘다', () => {
    for (const f of ['make-package.sh', 'make-windows.sh', 'make-update.sh', 'make-release.sh']) {
      const s = sh(f);
      const gate = s.indexOf('tests/run.js');
      expect({ f, gate: gate > 0 }).toEqual({ f, gate: true });
      expect({ f, stops: /tests\/run\.js[^\n]*\|\|[^\n]*exit 1/.test(s) }).toEqual({ f, stops: true });
    }
  });
  onlyUnix('맥 묶음: 예배송출은 공개 릴리스의 맥 파일을 받아 확인값을 맞춰 보고, 이 맥 앱은 새 이름(라온예배송출.app)·옛 이름 모두 찾으며 예배송출이 아닌 앱은 넣지 않는다', () => {
    const src = sh('make-package.sh');
    expect(src).toContain('WorshipCaster-mac.zip');
    expect(src).toMatch(/SHA256SUMS\.txt[\s\S]*shasum -a 256 "\$CMZ\.part"[\s\S]*exit 1/);
    const part = src.slice(src.indexOf('# 예배송출: 윈도우 묶음처럼'), src.indexOf('# 설교 쇼츠 제작 · HWP/PDF 변환기'));
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'allinone-caster-mac-'));
    const fakeApp = (dir: string, id: string) => {
      fs.mkdirSync(path.join(dir, 'Contents', 'Resources', 'app', 'data'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'Contents', 'Resources', 'app', 'data', '남은자료.json'), '{}');
      fs.writeFileSync(path.join(dir, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleShortVersionString</key><string>0.24.0</string></dict></plist>`);
    };
    const run = (app: string) => {
      const work = path.join(d, `work-${path.basename(app)}`); fs.mkdirSync(path.join(work, 'apps'), { recursive: true });
      const r = spawnSync('bash', ['-c', `set -eu\nWORK="${work}"\n${part}`], { encoding: 'utf8', env: { ...process.env, CASTER_APP: app, HOME: d } });
      return { r, apps: fs.readdirSync(path.join(work, 'apps')), work };
    };
    try {
      fakeApp(path.join(d, '라온예배송출.app'), 'kr.easypastor.worship-caster');
      const a = run(path.join(d, '라온예배송출.app'));
      expect({ status: a.r.status, apps: a.apps }).toEqual({ status: 0, apps: ['라온예배송출.app'] });
      expect(fs.existsSync(path.join(a.work, 'apps', '라온예배송출.app', 'Contents', 'Resources', 'app', 'data'))).toBe(false);   // 앱 안에 남은 자료는 빼기
      fakeApp(path.join(d, '다른앱.app'), 'com.example.other');
      const b = run(path.join(d, '다른앱.app'));
      expect({ status: b.r.status, apps: b.apps }).toEqual({ status: 0, apps: [] });
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
  onlyUnix('맥 설치: 예배송출을 새 이름(라온예배송출.app)으로 설치하고, 새 이름이든 옛 이름(예배송출.app)이든 이미 있으면 그대로 둔다', () => {
    const src = sh('install.sh');
    const part = src.slice(src.indexOf('# ── 3) 예배송출'), src.indexOf('# ── 4)'));
    const helpers = 'say(){ :; }; ok(){ echo "OK $1"; }; warn(){ echo "WARN $1"; }; fail(){ echo "FAIL $1"; exit 1; }';
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'allinone-caster-install-'));
    const run = (name: string, pkgApp: string | null, homeApp: string | null) => {
      const home = path.join(d, name, 'home'), pkg = path.join(d, name, 'pkg');
      fs.mkdirSync(path.join(pkg, 'apps'), { recursive: true }); fs.mkdirSync(home, { recursive: true });
      if (pkgApp) fs.mkdirSync(path.join(pkg, 'apps', pkgApp, 'Contents'), { recursive: true });
      if (homeApp) fs.mkdirSync(path.join(home, 'Applications', homeApp, 'Contents'), { recursive: true });
      const r = spawnSync('bash', ['-c', `set -u\n${helpers}\nPKG="${pkg}"\nLOG="${path.join(d, name, 'log')}"\n${part}`], { encoding: 'utf8', env: { ...process.env, HOME: home } });
      const apps = fs.existsSync(path.join(home, 'Applications')) ? fs.readdirSync(path.join(home, 'Applications')).sort() : [];
      return { out: r.stdout.trim(), status: r.status, apps };
    };
    try {
      const fresh = run('fresh', '라온예배송출.app', null);
      expect({ status: fresh.status, apps: fresh.apps }).toEqual({ status: 0, apps: ['라온예배송출.app'] });
      const old = run('old', '라온예배송출.app', '예배송출.app');
      expect({ apps: old.apps, kept: old.out.includes('이미 설치됨 (예배송출.app)') }).toEqual({ apps: ['예배송출.app'], kept: true });
      const oldPkg = run('oldpkg', '예배송출.app', null);
      expect(oldPkg.apps).toEqual(['예배송출.app']);
      const none = run('none', null, null);
      expect({ apps: none.apps, warn: none.out.startsWith('WARN') }).toEqual({ apps: [], warn: true });
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
  it('프로그램 열기: 맥의 예배송출은 새 이름(라온예배송출.app)을 먼저, 없으면 옛 이름을 연다', () => {
    const caster = JSON.parse(fs.readFileSync(path.join(HUB, 'apps.json'), 'utf8')).find((a: any) => a.id === 'caster');
    expect(caster.start).toBe('open "$HOME/Applications/라온예배송출.app" 2>/dev/null || open "$HOME/Applications/예배송출.app"');
  });
  it('맥 설치 안내는 요즘 맥(세쿼이아부터)에 맞게 "개인정보 보호 및 보안 → 그래도 열기"를 알려 준다 (묶음 안내문·설명서·README·소개 페이지)', () => {
    const files: Record<string, string> = {
      '읽어 주세요.txt(make-package.sh)': sh('make-package.sh'),
      '사용설명서(Guide.tsx)': fs.readFileSync(path.join(HUB, 'src', 'pages', 'Guide.tsx'), 'utf8'),
      'README.md': fs.readFileSync(path.join(HUB, 'README.md'), 'utf8'),
      '소개 페이지(docs/index.html)': fs.readFileSync(path.join(HUB, 'docs', 'index.html'), 'utf8'),
    };
    for (const [f, s] of Object.entries(files)) {
      expect({ f, 보안설정: s.includes('개인정보 보호 및 보안'), 그래도열기: s.includes('그래도 열기'), 옛안내만: s.includes('확인되지 않은 개발자') })
        .toEqual({ f, 보안설정: true, 그래도열기: true, 옛안내만: false });
    }
  });
  it('사용 허가(MIT LICENSE)가 있고, 맥·윈도우 설치 묶음에 함께 들어간다', () => {
    const lic = fs.readFileSync(path.join(HUB, 'LICENSE'), 'utf8');
    expect({ mit: lic.startsWith('MIT License'), asIs: lic.includes('AS IS') }).toEqual({ mit: true, asIs: true });
    expect(sh('make-windows.sh')).toContain('cp LICENSE "$ROOT/LICENSE.txt"');
    const rsync = sh('make-package.sh').split('\n').find((l) => l.includes('"$HUB/"')) || '';
    expect({ rsync: !!rsync, excludesLicense: /exclude[^\n]*LICENSE/.test(rsync) }).toEqual({ rsync: true, excludesLicense: false });
    expect(fs.readFileSync(path.join(HUB, 'README.md'), 'utf8')).toContain('## 사용 허가와 책임');
  });
  it('릴리스 스크립트는 확인값 목록에 서명하고, 올리기 전에 서명을 다시 확인한다', () => {
    const s = sh('make-release.sh');
    expect(s.indexOf('signing.mjs" sign')).toBeGreaterThan(s.indexOf('SHA256SUMS.txt'));
    expect(s.indexOf('signing.mjs" verify')).toBeGreaterThan(s.indexOf('signing.mjs" sign'));
    expect(s).toContain('SHA256SUMS.txt.sig');
  });
});

describe('배포 안전장치', () => {
  // 임시 저장소에 릴리스 스크립트만 두고 돌린다 (점검·묶음 만들기 앞에서 멈춰야 함)
  const fakeRepo = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'allinone-rel-'));
    fs.mkdirSync(path.join(d, 'installer'));
    fs.copyFileSync(path.join(HUB, 'installer', 'make-release.sh'), path.join(d, 'installer', 'make-release.sh'));
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ version: '1.2.3' }));
    const git = (...a: string[]) => spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { encoding: 'utf8' });
    git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'x');
    return { d, git, run: () => spawnSync('bash', [path.join(d, 'installer', 'make-release.sh'), path.join(d, 'out')], { encoding: 'utf8', env: { ...process.env, ALLOW_DIRTY: '' } }) };
  };
  onlyUnix('커밋하지 않은 변경이 있거나 같은 버전 태그가 이미 있으면 릴리스 파일을 만들지 않는다', () => {
    const r = fakeRepo();
    try {
      fs.writeFileSync(path.join(r.d, 'new.txt'), 'x');
      const a = r.run();
      expect([a.status, /커밋하지 않은 변경/.test(a.stdout)]).toEqual([1, true]);
      fs.rmSync(path.join(r.d, 'new.txt'));
      r.git('tag', 'v1.2.3');
      const b = r.run();
      expect([b.status, /v1\.2\.3 태그가 이미 있습니다/.test(b.stdout)]).toEqual([1, true]);
      expect(fs.existsSync(path.join(r.d, 'out'))).toBe(false);
    } finally { fs.rmSync(r.d, { recursive: true, force: true }); }
  });
  it('package-lock.json 의 버전이 package.json 과 같다 (버전을 올릴 때 함께)', () => {
    const v = JSON.parse(fs.readFileSync(path.join(HUB, 'package.json'), 'utf8')).version;
    const lock = JSON.parse(fs.readFileSync(path.join(HUB, 'package-lock.json'), 'utf8'));
    expect([lock.version, lock.packages[''].version]).toEqual([v, v]);
  });
  it('예배송출 윈도우 릴리스의 맨 위 폴더 이름이 바뀌어도(라온예배송출 등) 예배송출 폴더로 맞춰 묶는다', () => {
    // 실제 묶음 만드는 부분만 떼어 임시 폴더에서 돌려 본다
    const src = sh('make-windows.sh');
    const part = src.slice(src.indexOf('CASTER="$ROOT/apps/예배송출"'), src.indexOf('rm -rf "$CASTER/node"'));
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'allinone-caster-'));
    try {
      fs.mkdirSync(path.join(d, 'apps', '라온예배송출', 'app'), { recursive: true });
      fs.writeFileSync(path.join(d, 'apps', '라온예배송출', 'app', 'server.js'), '');
      fs.mkdirSync(path.join(d, 'apps', 'PraiseFlow'));
      const r = spawnSync('bash', ['-c', `ROOT="${d}"\n${part}\necho ok`], { encoding: 'utf8' });
      expect([r.status, r.stdout.trim()]).toEqual([0, 'ok']);
      expect(fs.existsSync(path.join(d, 'apps', '예배송출', 'app', 'server.js'))).toBe(true);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
  it('바깥 부품(HWP 변환기)은 고정한 커밋으로 받는다 (main 을 그대로 받지 않음)', () => {
    for (const f of ['make-package.sh', 'make-windows.sh']) {
      expect(sh(f)).not.toMatch(/refs\/heads\/main/);
      expect(sh(f)).toMatch(/pins\.sh/);
    }
    expect(sh('pins.sh')).toMatch(/HWP_COMMIT="[0-9a-f]{40}"/);
  });
  it('--if-needed 지문에 배포·실행 스크립트도 들어가고, 점검 중 코드가 바뀌면 통과로 기록하지 않는다', () => {
    const run = fs.readFileSync(path.join(HUB, 'tests', 'run.js'), 'utf8');
    for (const x of ["'installer'", "'start.sh'", "'.command'", "'package-lock.json'"]) expect(run).toContain(x);
    expect(run).toMatch(/fp1 === fp0/);
  });
});

describe('윈도우 점검·실행 파일', () => {
  it('전체 점검은 이 운영체제에서 일부러 건너뛴 점검(맥 전용 등)을 실패로 세지 않는다', () => {
    const run = fs.readFileSync(path.join(HUB, 'tests', 'run.js'), 'utf8');
    const loop = run.slice(run.indexOf('for (const t of f.assertionResults)'), run.indexOf("const okd = t.status === 'passed'"));
    expect({ skippedHandled: /t\.status === 'skipped'[^\n]*continue/.test(loop) }).toEqual({ skippedHandled: true });
  });
  it('GitHub Actions 가 윈도우·맥에서 전체 점검을 돌리고, 윈도우에서는 묶음 실행 시험도 돈다', () => {
    const y = fs.readFileSync(path.join(HUB, '.github', 'workflows', 'verify.yml'), 'utf8');
    for (const t of ['windows-latest', 'macos-latest', 'npm ci', 'npm run verify', 'node tests/win-smoke.mjs']) expect({ t, has: y.includes(t) }).toEqual({ t, has: true });
  });
  it('윈도우 묶음과 실행 시험이 같은 실행 파일(installer/windows)을 쓰고, 실행 파일은 영문만 (윈도우 명령 창 한글 깨짐 방지)', () => {
    const mw = sh('make-windows.sh'), smoke = fs.readFileSync(path.join(HUB, 'tests', 'win-smoke.mjs'), 'utf8');
    for (const f of ['allinone.cmd', 'caster.cmd', 'hwp-start-hub.cmd']) {
      expect({ f, inBundle: mw.includes(`installer/windows/${f}`) }).toEqual({ f, inBundle: true });
      expect({ f, ascii: /^[\x00-\x7f]*$/.test(fs.readFileSync(path.join(HUB, 'installer', 'windows', f), 'utf8')) }).toEqual({ f, ascii: true });
    }
    for (const f of ['allinone.cmd', 'hwp-start-hub.cmd']) expect({ f, inSmoke: smoke.includes(`'${f}'`) }).toEqual({ f, inSmoke: true });
  });
});

describe('서명 도구', () => {
  it('프로그램에 공개 열쇠가 없는 비밀 열쇠로는 서명하지 않는다 (실제 비밀 열쇠는 쓰지 않음)', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'allinone-sign-'));
    try {
      const k = crypto.generateKeyPairSync('ed25519').privateKey;
      fs.writeFileSync(path.join(d, 'test.key'), k.export({ type: 'pkcs8', format: 'pem' }));
      fs.writeFileSync(path.join(d, 'SHA256SUMS.txt'), `${'a'.repeat(64)}  x.zip\n`);
      const r = spawnSync(process.execPath, [path.join(HUB, 'installer', 'signing.mjs'), 'sign', d], { encoding: 'utf8', env: { ...process.env, ALLINONE_SIGNING_KEY: path.join(d, 'test.key') } });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('공개 열쇠가 프로그램');
      expect(fs.existsSync(path.join(d, 'SHA256SUMS.txt.sig'))).toBe(false);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
  it('비밀 열쇠는 저장소 안에 없다', () => {
    const r = spawnSync('git', ['ls-files'], { cwd: HUB, encoding: 'utf8' });
    const head = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');   // 이 점검 파일 자체가 걸리지 않게 나눠 씀
    const bad = r.stdout.split('\n').filter((f) => /\.key$|\.pem$/.test(f) || (f && fs.existsSync(path.join(HUB, f)) && fs.readFileSync(path.join(HUB, f), 'utf8').includes(head)));
    expect(bad).toEqual([]);
  });
});
