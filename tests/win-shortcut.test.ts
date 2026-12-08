// 윈도우 바탕화면·시작 메뉴 바로 가기와 아이콘 (실제 바로 가기 만들기는 윈도우 실행 시험 tests/win-smoke.mjs 에서)
import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore 서버 모듈은 JS
import { shortcutScript, encodePs, ensureWinShortcut, needShortcut, LAUNCHER } from '../server/winShortcut.mjs';

const HUB = path.resolve(__dirname, '..');
const dirs: string[] = [];
const T = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'allinone-lnk-')); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

describe('윈도우 아이콘', () => {
  it('public/app.ico 는 16~256px 을 담은 올바른 ICO 이고, 화면 빌드에 들어가 업데이트로도 전해진다', () => {
    const b = fs.readFileSync(path.join(HUB, 'public', 'app.ico'));
    expect([b.readUInt16LE(0), b.readUInt16LE(2)]).toEqual([0, 1]);   // ICO 머리
    const n = b.readUInt16LE(4);
    const sizes = Array.from({ length: n }, (_, i) => b.readUInt8(6 + i * 16) || 256);
    expect(sizes).toEqual(expect.arrayContaining([16, 32, 48, 256]));
    for (let i = 0; i < n; i++) {   // 그림마다 PNG 가 파일 안에 제대로 있음
      const len = b.readUInt32LE(6 + i * 16 + 8), off = b.readUInt32LE(6 + i * 16 + 12);
      expect(off + len).toBeLessThanOrEqual(b.length);
      expect(b.subarray(off, off + 8).toString('hex')).toBe('89504e470d0a1a0a');
    }
  });
});

describe('윈도우 바로 가기', () => {
  it('바탕화면·시작 메뉴에 만들고, 한글 이름·경로와 작은따옴표가 깨지지 않게 넘긴다', () => {
    const s = shortcutScript({ target: "C:\\Users\\목사's PC\\라온 교회 올인원\\" + LAUNCHER, workDir: 'C:\\x', icon: 'C:\\data\\app.ico' });
    expect(s).toContain("GetFolderPath('Desktop')");
    expect(s).toContain("GetFolderPath('Programs')");
    expect(s).toContain("'라온 교회 올인원.lnk'");
    expect(s).toContain("[RaonLnk]::Make($lnk, 'C:\\Users\\목사''s PC\\라온 교회 올인원\\라온 교회 올인원 실행.cmd', 'C:\\x', 'C:\\data\\app.ico'");
    expect(s).toContain('IRaonShellLinkW');   // 유니코드 방식 (WScript.Shell 은 영문 윈도우에서 한글 경로를 못 받음)
    expect(s).toContain('[Console]::OutputEncoding = [Text.Encoding]::UTF8');
    expect(Buffer.from(encodePs(s), 'base64').toString('utf16le')).toBe(s);   // -EncodedCommand 는 UTF-16
    expect(s).toContain('Test-Path -LiteralPath $dir');   // 바탕화면 폴더가 없는 컴퓨터에서도 시작 메뉴에는 만든다
    expect(s).toMatch(/try \{[\s\S]*\[RaonLnk\]::Make[\s\S]*\} catch/);   // 한 곳에서 실패해도 다른 곳은 만든다
  });
  it('어디에도 만들지 못했으면 표시를 남기지 않아 다음에 켤 때 다시 해 본다', async () => {
    const data = T(), bundle = T();
    fs.writeFileSync(path.join(bundle, LAUNCHER), '@echo off');
    const off = process.env.ALLINONE_NO_SHORTCUT; delete process.env.ALLINONE_NO_SHORTCUT;
    try {
      await expect(ensureWinShortcut({ dataDir: data, bundleDir: bundle, platform: 'win32', run: async () => '' })).rejects.toThrow(/만들지 못했습니다/);
      expect(needShortcut(data, path.join(bundle, LAUNCHER))).toBe(true);
    } finally { if (off !== undefined) process.env.ALLINONE_NO_SHORTCUT = off; }
  });
  it('윈도우 묶음에서만, 처음 한 번 만들고, 실행 파일 위치가 바뀌면 다시 만든다 (지운 아이콘을 되살리지 않음)', async () => {
    const data = T(), bundle = T();
    const calls: string[] = [];
    const run = async (script: string) => { calls.push(script); return 'C:\\Desktop\\라온 교회 올인원.lnk\r\nC:\\Start\\라온 교회 올인원.lnk\r\n'; };
    const off = process.env.ALLINONE_NO_SHORTCUT; delete process.env.ALLINONE_NO_SHORTCUT;
    try {
      expect((await ensureWinShortcut({ dataDir: data, bundleDir: bundle, platform: 'darwin', run })).skipped).toBe('not-windows');
      expect((await ensureWinShortcut({ dataDir: data, bundleDir: bundle, platform: 'win32', run })).skipped).toBe('no-launcher');   // 개발·시험 폴더
      fs.writeFileSync(path.join(bundle, LAUNCHER), '@echo off');
      const ico = path.join(T(), 'app.ico'); fs.writeFileSync(ico, 'ICO');
      const r = await ensureWinShortcut({ dataDir: data, bundleDir: bundle, iconSrc: ico, platform: 'win32', run });
      expect(r.made).toEqual(['C:\\Desktop\\라온 교회 올인원.lnk', 'C:\\Start\\라온 교회 올인원.lnk']);
      expect(fs.readFileSync(path.join(data, 'app.ico'), 'utf8')).toBe('ICO');   // 업데이트로 프로그램 폴더가 바뀌어도 남는 자리
      expect(calls[0]).toContain(path.join(data, 'app.ico'));
      expect((await ensureWinShortcut({ dataDir: data, bundleDir: bundle, iconSrc: ico, platform: 'win32', run })).skipped).toBe('done');   // 다시 켜도 또 만들지 않음
      expect(calls.length).toBe(1);
      expect((await ensureWinShortcut({ dataDir: data, bundleDir: bundle, iconSrc: ico, platform: 'win32', run, force: true })).made.length).toBe(2);   // 설정의 '다시 만들기'
      expect(needShortcut(data, path.join(T(), LAUNCHER))).toBe(true);   // 폴더를 옮기면 다시
      process.env.ALLINONE_NO_SHORTCUT = '1';
      expect((await ensureWinShortcut({ dataDir: T(), bundleDir: bundle, platform: 'win32', run })).skipped).toBe('off');   // 점검 중에는 만들지 않음
    } finally { if (off === undefined) delete process.env.ALLINONE_NO_SHORTCUT; else process.env.ALLINONE_NO_SHORTCUT = off; }
  });
  it('서버가 켜질 때 바로 가기를 확인하고, 휴대폰(와이파이 문)에서는 다시 만들기를 부를 수 없다', () => {
    const main = fs.readFileSync(path.join(HUB, 'server', 'main.mjs'), 'utf8');
    expect(main).toMatch(/ensureWinShortcut\(\{ dataDir: DATA_DIR, bundleDir: BUNDLE_DIR, iconSrc: path\.join\(ROOT, 'dist', 'app\.ico'\) \}\)/);
    const remote = fs.readFileSync(path.join(HUB, 'server', 'remote.mjs'), 'utf8');
    expect(remote).toMatch(/const m = pathname\.match\(\/\^\\\/api\\\/ws\\\/real/);   // 와이파이 문은 /api/ws/real/… 만
  });
});
