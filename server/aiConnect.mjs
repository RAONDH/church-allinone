// 설정 → AI 연결의 [연결하기] 단추: Claude Code 설치(없을 때) → 구독 로그인. 터미널을 열지 않고 뒤에서 실행한다.
// - 실행하는 명령은 여기 적힌 것뿐이다 (화면에서는 claude / codex 중 무엇인지만 받는다)
// - 비밀번호는 올인원이 받지 않는다. 로그인은 사용자가 인터넷 창(claude.ai · openai.com)에서 직접 한다
// - 성공인지는 명령이 끝난 코드가 아니라 로그인 상태를 다시 물어 판단한다
import { spawn } from 'node:child_process';
import { spawnCli } from './cli.mjs';
import { aiStatus } from './ai.mjs';

const WIN = process.platform === 'win32';
const NAMES = { claude: 'Claude', codex: 'ChatGPT' };
const LOGIN = { claude: ['auth', 'login', '--claudeai'], codex: ['login'] };
const LOGIN_HOSTS = ['claude.ai', 'claude.com', 'platform.claude.com', 'auth.openai.com'];
const TIMEOUT = 10 * 60_000;

// Claude Code 공식 설치 명령 (점검에서는 ALLINONE_CLAUDE_INSTALLER 의 가짜 설치 파일로 대신)
const installer = () => process.env.ALLINONE_CLAUDE_INSTALLER
  ? [process.execPath, [process.env.ALLINONE_CLAUDE_INSTALLER]]
  : WIN
    ? ['powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', "$ErrorActionPreference='Stop'; irm https://claude.ai/install.ps1 | iex"]]
    : ['bash', ['-c', 'set -o pipefail; curl -fsSL https://claude.ai/install.sh | bash']];

export class ConnectError extends Error { constructor(message, code = 409) { super(message); this.code = code; } }

let job = null;   // { provider, phase: installing|waiting|done|error|cancelled, url, error, child }
export const connectView = () => job
  ? { provider: job.provider, phase: job.phase, url: job.url, error: job.error }
  : { provider: null, phase: 'idle', url: '', error: '' };
const running = () => !!job && (job.phase === 'installing' || job.phase === 'waiting');

/** 자식 프로그램이 또 띄운 것까지 함께 끈다 */
function kill(child) {
  if (!child?.pid || child.exitCode !== null) return;
  try {
    if (WIN) spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }).on('error', () => child.kill());
    else process.kill(-child.pid, 'SIGTERM');
  } catch { try { child.kill(); } catch { /* 이미 끝남 */ } }
}
process.once('exit', () => kill(job?.child));

const loginUrl = (text) => (text.match(/https:\/\/[^\s"'<>]+(?=\s)/g) || []).find((u) => {
  try { return LOGIN_HOSTS.includes(new URL(u).hostname); } catch { return false; }
}) || '';

/** 명령 하나를 끝까지 돌리고 출력을 돌려준다. 실행할 수 없으면 던진다 */
function run(mine, cmd, args) {
  return new Promise((ok, fail) => {
    const child = spawnCli(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], detached: !WIN });
    mine.child = child;
    let out = '';
    const take = (c) => { out = (out + c).slice(-8000); if (mine.phase === 'waiting' && !mine.url) mine.url = loginUrl(out); };
    child.stdout.on('data', take); child.stderr.on('data', take);
    child.stdin.on('error', () => {});
    const timer = setTimeout(() => { mine.timedOut = true; kill(child); }, TIMEOUT);
    timer.unref();
    child.on('error', (e) => { clearTimeout(timer); fail(e); });
    child.on('close', (code) => { clearTimeout(timer); ok({ code, out }); });
  });
}
// 출력의 마지막 줄 (주소는 빼고) — 왜 안 됐는지 알려 줄 때
const lastLine = (out) => (out.split('\n').map((x) => x.trim()).filter((x) => x && !x.includes('https://')).pop() || '').slice(0, 200);

async function work(mine) {
  const name = NAMES[mine.provider];
  const live = () => job === mine && mine.phase !== 'cancelled';
  let out = '';
  if (mine.phase === 'installing') {
    const r = await run(mine, ...installer());
    if (!live()) return;
    const st = await aiStatus(true);
    if (!st.claude.installed) throw new ConnectError(`Claude Code를 설치하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.${lastLine(r.out) ? ` (${lastLine(r.out)})` : ''}`);
    if (st.claude.loggedIn) { mine.phase = 'done'; return; }
    mine.phase = 'waiting';
  }
  if (!live()) return;
  out = (await run(mine, mine.provider, LOGIN[mine.provider])).out;
  if (!live()) return;
  const st = await aiStatus(true);
  if (st[mine.provider].loggedIn) { mine.phase = 'done'; return; }
  if (mine.timedOut) throw new ConnectError('10분 동안 로그인이 끝나지 않아 멈췄습니다. 다시 눌러 주세요.');
  throw new ConnectError(`${name} 구독 계정으로 로그인되지 않았습니다. 다시 눌러 주세요.${lastLine(out) ? ` (${lastLine(out)})` : ''}`);
}

export async function connectStart(provider) {
  if (!Object.hasOwn(LOGIN, provider)) throw new ConnectError('연결할 수 없는 종류입니다.', 400);
  if (process.env.ALLINONE_SUB_AI_OFF) throw new ConnectError('이 서버에서는 구독 연결을 쓰지 않습니다.');
  if (running()) throw new ConnectError('이미 연결하는 중입니다. 끝내거나 취소한 뒤에 다시 눌러 주세요.');
  const mine = job = { provider, phase: 'waiting', url: '', error: '', child: null };
  const st = await aiStatus(true);
  if (mine.phase === 'cancelled') return connectView();
  if (st[provider].loggedIn) { mine.phase = 'done'; return connectView(); }
  if (!st[provider].installed) {
    if (provider !== 'claude') { job = null; throw new ConnectError('ChatGPT(Codex)가 설치되어 있지 않습니다. 사용설명서 9번의 설치 안내대로 설치한 뒤 눌러 주세요.'); }
    mine.phase = 'installing';
  }
  work(mine).catch((e) => {
    if (job !== mine || mine.phase === 'cancelled') return;
    mine.phase = 'error';
    mine.error = e instanceof ConnectError ? e.message : `${NAMES[provider]} 연결 프로그램을 실행하지 못했습니다. (${String(e.message).slice(0, 200)})`;
  });
  return connectView();
}

/** 로그인 화면에 코드가 나오는 경우: 그 코드를 기다리는 명령에 넘긴다 */
export function connectCode(code) {
  const c = String(code || '').trim();
  if (!/^[A-Za-z0-9_#.=\-]{4,600}$/.test(c)) throw new ConnectError('코드를 다시 확인해 주세요. 인터넷 창에 나온 코드를 그대로 붙여 넣습니다.', 400);
  if (job?.phase !== 'waiting' || !job.child) throw new ConnectError('코드를 기다리고 있지 않습니다. [연결하기]를 다시 눌러 주세요.');
  job.child.stdin.write(`${c}\n`);
  return connectView();
}

export function connectCancel() {
  if (running()) { job.phase = 'cancelled'; job.url = ''; kill(job.child); }
  return connectView();
}
