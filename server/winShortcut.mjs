// 윈도우: 바탕화면·시작 메뉴에 '라온 교회 올인원' 바로 가기(프로그램 아이콘)를 만든다.
// - 윈도우 묶음은 압축만 풀어 쓰므로, 처음 켤 때 한 번 만든다. 프로그램이 켤 때 만들기 때문에 자동 업데이트로 받은 교회에도 생긴다.
// - 한 번 만들면 자료 폴더에 적어 두고 다시 만들지 않는다 (사용자가 지운 바로 가기를 되살리지 않게).
//   묶음 폴더를 옮겨 실행 파일 위치가 바뀌었으면 새 위치로 다시 만든다. 설정의 '바탕화면 아이콘 다시 만들기'로 언제든 다시 만들 수 있다.
// - 아이콘 파일은 업데이트로 프로그램 폴더가 바뀌어도 남도록 자료 폴더(app.ico)에 복사해 쓴다.
// - 한글 이름·경로가 깨지지 않게 PowerShell 에 UTF-16 으로 인코딩해 넘긴다 (-EncodedCommand).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const SHORTCUT_NAME = '라온 교회 올인원';
export const LAUNCHER = '라온 교회 올인원 실행.cmd';
const MARK = 'win-shortcut.json';

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;   // PowerShell 작은따옴표 문자열

// 바로 가기는 윈도우의 유니코드 IShellLinkW 로 만든다. (예전 WScript.Shell 은 영문 윈도우에서 한글 경로·이름을 받지 못해
// "Value does not fall within the expected range" 로 실패한다. 한국어 윈도우에서도 경로에 다른 글자가 섞일 수 있어 유니코드 방식을 쓴다)
const LNK_CS = `
using System; using System.Text; using System.Runtime.InteropServices;
[ComImport, Guid("00021401-0000-0000-C000-000000000046")] public class RaonShellLink {}
[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
public interface IRaonShellLinkW {
  void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder f, int c, IntPtr p, int fl);
  void GetIDList(out IntPtr p); void SetIDList(IntPtr p);
  void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder n, int c);
  void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string n);
  void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder d, int c);
  void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string d);
  void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder a, int c);
  void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string a);
  void GetHotkey(out short k); void SetHotkey(short k);
  void GetShowCmd(out int s); void SetShowCmd(int s);
  void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder p, int c, out int i);
  void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string p, int i);
  void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string p, int r);
  void Resolve(IntPtr h, int f);
  void SetPath([MarshalAs(UnmanagedType.LPWStr)] string f);
}
public static class RaonLnk {
  public static void Make(string lnk, string target, string dir, string icon, string desc) {
    var l = (IRaonShellLinkW)new RaonShellLink();
    l.SetPath(target); l.SetWorkingDirectory(dir); l.SetIconLocation(icon, 0); l.SetDescription(desc); l.SetShowCmd(7);
    ((System.Runtime.InteropServices.ComTypes.IPersistFile)l).Save(lnk, true);
  }
  public static string Read(string lnk) {
    var l = (IRaonShellLinkW)new RaonShellLink();
    ((System.Runtime.InteropServices.ComTypes.IPersistFile)l).Load(lnk, 0);
    var t = new StringBuilder(1024); l.GetPath(t, t.Capacity, IntPtr.Zero, 0);
    var i = new StringBuilder(1024); int n; l.GetIconLocation(i, i.Capacity, out n);
    return t.ToString() + "|" + i.ToString();
  }
}`;
const PS_HEAD = [
  '$ErrorActionPreference = "Stop"',
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',   // 한글 경로를 깨뜨리지 않고 돌려주게
  `if (-not ('RaonLnk' -as [type])) { Add-Type -TypeDefinition @'${LNK_CS}\n'@ }`,
];

/** 바로 가기를 만드는 PowerShell 스크립트 (바탕화면·시작 메뉴 프로그램 폴더) */
export function shortcutScript({ target, workDir, icon, name = SHORTCUT_NAME }) {
  return [
    ...PS_HEAD,
    '$made = @()',
    // 폴더가 없으면(예: 바탕화면 폴더가 없는 서버) 건너뛰고, 한 곳에서 실패해도 다른 곳은 만든다
    "foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {",
    '  if (-not $dir -or -not (Test-Path -LiteralPath $dir)) { continue }',
    '  try {',
    `    $lnk = Join-Path $dir ${q(`${name}.lnk`)}`,
    `    [RaonLnk]::Make($lnk, ${q(target)}, ${q(workDir)}, ${q(icon)}, ${q('라온 교회 올인원 열기')})`,
    '    $made += $lnk',
    '  } catch { [Console]::Error.WriteLine("$dir : $_") }',
    '}',
    '$made -join "`n"',
  ].join('\n');
}
/** 바로 가기가 가리키는 실행 파일과 아이콘 (윈도우 실행 시험에서 확인용) "대상|아이콘" */
export const readShortcutScript = (lnk) => [...PS_HEAD, `[RaonLnk]::Read(${q(lnk)})`].join('\n');
export const encodePs = (script) => Buffer.from(script, 'utf16le').toString('base64');

/** 만들어야 하는지: 표시가 없거나, 실행 파일 위치가 바뀌었을 때 (force 면 늘) */
export function needShortcut(dataDir, target, force = false) {
  if (force) return true;
  try { return JSON.parse(fs.readFileSync(path.join(dataDir, MARK), 'utf8')).target !== target; } catch { return true; }
}

/**
 * 윈도우 묶음에서 켜졌을 때 바로 가기를 만든다. 윈도우가 아니거나, 묶음 실행 파일이 없거나(개발·시험), 꺼 두었으면 아무것도 안 한다.
 * 돌려주는 값: { made: [만든 .lnk 경로], skipped: 이유 }
 */
export async function ensureWinShortcut({ dataDir, bundleDir, iconSrc, force = false, platform = process.platform, run = runPowerShell }) {
  if (platform !== 'win32') return { made: [], skipped: 'not-windows' };
  if (process.env.ALLINONE_NO_SHORTCUT && !force) return { made: [], skipped: 'off' };
  const target = path.join(bundleDir, LAUNCHER);
  if (!fs.existsSync(target)) return { made: [], skipped: 'no-launcher' };
  if (!needShortcut(dataDir, target, force)) return { made: [], skipped: 'done' };
  const icon = path.join(dataDir, 'app.ico');
  try { if (iconSrc && fs.existsSync(iconSrc)) fs.copyFileSync(iconSrc, icon); } catch { /* 아이콘을 못 옮겨도 바로 가기는 만든다 */ }
  const out = await run(shortcutScript({ target, workDir: bundleDir, icon: fs.existsSync(icon) ? icon : target }));
  const made = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (!made.length) throw new Error('바탕화면·시작 메뉴 어디에도 바로 가기를 만들지 못했습니다');   // 표시를 남기지 않아 다음에 켤 때 다시 해 본다
  fs.writeFileSync(path.join(dataDir, MARK), JSON.stringify({ target, made, at: Date.now() }));
  return { made, skipped: '' };
}

function runPowerShell(script) {
  return new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePs(script)], { windowsHide: true });
    const o = [], e = [];
    p.stdout.on('data', (c) => o.push(c)); p.stderr.on('data', (c) => e.push(c));
    p.on('error', reject);
    const t = setTimeout(() => { try { p.kill(); } catch { /* 이미 끝남 */ } reject(new Error('바로 가기를 만드는 데 시간이 너무 걸립니다')); }, 30000);
    p.on('close', (code) => { clearTimeout(t); const out = Buffer.concat(o).toString('utf8'), err = Buffer.concat(e).toString('utf8'); code === 0 && out.trim() ? resolve(out) : reject(new Error((err || out || `PowerShell 끝 코드 ${code}`).trim().slice(0, 300))); });
  });
}
