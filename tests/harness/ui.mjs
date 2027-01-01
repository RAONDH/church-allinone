// 화면 점검: 헤드리스 크롬으로 시험 서버 화면을 열어 단추를 누르고, 나와야 할 것이 나오는지와 화면 오류(콘솔 에러)가 없는지 본다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import puppeteer from 'puppeteer-core';
import { PRINT_ROOM_MM, PAD, GAP, FONT } from '../../server/bulletin.mjs';
import { startHub, fakeCli, runChecks, eq, ok, has, expectStatus, fakeServer, fakeMusicSheet, json, tmpDir, sleep, HUB } from './lib.mjs';

export function findChrome() {
  const c = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);
  return c.find((p) => fs.existsSync(p)) || '';
}

// 시험용 워드 파일 (zip 안의 word/document.xml)
function docx(text) {
  const files = { '[Content_Types].xml': '<Types/>', 'word/document.xml': `<w:document><w:body>${text.split('\n').map((l) => `<w:p><w:r><w:t>${l}</w:t></w:r></w:p>`).join('')}</w:body></w:document>` };
  const parts = [], central = []; let off = 0, n = 0;
  for (const [name, t] of Object.entries(files)) {
    const nm = Buffer.from(name), raw = Buffer.from(t), data = deflateRawSync(raw);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(8, 8); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nm, data); central.push(c, nm); off += 30 + nm.length + data.length; n++;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(n, 8); e.writeUInt16LE(n, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}

export async function runUi() {
  const chrome = findChrome();
  if (!chrome) return [{ name: '화면 점검: 크롬을 찾지 못함 (CHROME_PATH 로 알려 주세요)', ok: false, error: '크롬이 없어 화면 점검을 하지 못했습니다' }];
  if (!fs.existsSync(path.join(HUB, 'dist', 'index.html'))) return [{ name: '화면 점검: 빌드된 화면(dist)이 없음', ok: false, error: 'npm run build 를 먼저 하세요' }];
  const gh = await fakeServer({ '/latest': json({ tag_name: 'v9.9.9', name: 'v9.9.9', html_url: 'https://example.invalid/r', body: '## 시험 버전\n- 화면 점검용', assets: [] }) });
  const ms = await fakeMusicSheet();
  const hub = await startHub({ name: 'ui', env: { UPDATE_LATEST_URL: `${gh.base}/latest`, MUSICSHEET_ORIGIN: ms.base } });
  const files = tmpDir('ui-files');
  const profile = tmpDir('ui-profile');   // 사용자의 크롬 프로필과 섞이지 않게
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`,
      '--autoplay-policy=no-user-gesture-required',
      // 이 컴퓨터의 소리 장치 상태와 관계없이 소리 처리가 돌게 (시험용 가짜 오디오 출력)
      '--disable-audio-output'] });
  } catch (e) {
    // 크롬이 켜지지 않아도 시험 서버·임시 폴더는 치운다
    await hub.stop(); await gh.close(); await ms.close();
    fs.rmSync(files, { recursive: true, force: true }); fs.rmSync(profile, { recursive: true, force: true });
    return [{ name: '화면 점검: 크롬을 켜지 못함', ok: false, error: String(e?.message || e) }];
  }
  const page = await browser.newPage();
  // 마이크 대신 크롬 안에서 만든 소리(발진음)를 넣는다. 맥의 실제 마이크·권한 창은 점검으로 확인할 수 없어 건너뜀
  await page.evaluateOnNewDocument(() => {
    if (!navigator.mediaDevices) return;
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext(); const osc = ctx.createOscillator(); const dst = ctx.createMediaStreamDestination();
      osc.frequency.value = 440; osc.connect(dst); osc.start(); await ctx.resume();
      return dst.stream;
    };
  });
  await page.setViewport({ width: 1280, height: 900 });
  let errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e.message || e)));
  // 확인 창: 보통은 [확인]. 점검에서 dialogPlan 에 false 를 넣으면 그다음 확인 창은 [취소]를 누른다
  const dialogPlan = [], dialogsSeen = [];
  page.on('dialog', (d) => { dialogsSeen.push(d.message()); (dialogPlan.length ? dialogPlan.shift() : true) ? d.accept(d.type() === 'prompt' ? d.defaultValue() : undefined) : d.dismiss(); });   // 입력 창은 처음 값 그대로 [확인]
  const U = (p) => `${hub.base}${p}`;
  const go = async (p) => { await page.goto(U(p), { waitUntil: 'networkidle0' }); };
  // 종이 주보(2단·4면) 화면을 보는 점검: 종이 주보는 고정 정보에서 켠 교회에만 보인다
  const paperOn = async () => hub.put('/api/ws/sample/bulletin', { ...(await hub.get('/api/ws/sample/bulletin')).data, paper: true });
  const waitText = (t, timeout = 10000) => page.waitForFunction((x) => document.body.innerText.includes(x), { timeout }, t).catch(() => { throw new Error(`화면에 "${t}" 이(가) 나오지 않았습니다`); });
  const clickText = async (t, sel = 'button, a, label') => {
    const okd = await page.evaluate((text, s) => {
      const els = [...document.querySelectorAll(s)].filter((e) => e.offsetParent !== null);
      const el = els.find((e) => e.innerText.trim() === text) || els.find((e) => e.innerText.trim().includes(text));
      if (el) { el.click(); return true; } return false;
    }, t, sel);
    if (!okd) throw new Error(`"${t}" 단추를 찾지 못했습니다`);
    await sleep(150);
  };
  const typeLabel = async (labelText, value) => {
    const h = await page.evaluateHandle((t) => [...document.querySelectorAll('label')].find((l) => l.innerText.trim().startsWith(t))?.querySelector('input, textarea'), labelText);
    const el = h.asElement(); if (!el) throw new Error(`"${labelText}" 칸을 찾지 못했습니다`);
    await el.click({ clickCount: 3 }); await el.type(value);
  };
  const noErrors = (what) => { const e = errors; errors = []; if (e.length) throw new Error(`${what}: 화면 오류 ${e.length}건\n      ${e.slice(0, 3).join('\n      ')}`); };
  const sampleWeek = async () => (await hub.get('/api/ws/sample')).data.weeks.find((w) => w.wc?.serviceId).id;

  try {
    return await runChecks('화면 점검 (헤드리스 크롬)', [
      ['업데이트 안내 창: 새 버전이 있으면 저절로 뜨고, [나중에] 뒤에는 🔔 새 버전 단추만 남는다', async () => {
        await go('/');
        await waitText('새 버전이 있습니다');
        await waitText('v9.9.9'); await waitText('화면 점검용');
        await clickText('나중에');
        await page.waitForFunction(() => !document.body.innerText.includes('새 버전이 있습니다'));
        await waitText('🔔 새 버전');
        await go('/'); await sleep(800);
        ok(!(await page.evaluate(() => document.body.innerText.includes('새 버전이 있습니다'))), '미룬 뒤 다시 열어도 창이 뜨지 않아야 함');
        await clickText('🔔 새 버전'); await waitText('새 버전이 있습니다'); await clickText('나중에');
        noErrors('업데이트 창');
      }],
      ['처음 화면: 교회 이름을 넣고 시작하기를 누르면 이번 주 준비함이 열린다', async () => {
        await go('/');
        await waitText('시작하기');
        await typeLabel('교회 이름', '화면시험교회');
        await clickText('시작하기');
        await waitText('이번 주 예배 만들기');
        eq((await hub.get('/api/ws/real')).data.church.name, '화면시험교회', '저장된 교회 이름');
        noErrors('처음 화면');
      }],
      ['이번 주 준비함: 예배 만들기 창으로 만들면 예배 화면과 탭 5개가 열린다', async () => {
        await clickText('이번 주 예배 만들기');
        await waitText('무엇을 가져올까요?').catch(() => {});
        await page.evaluate(() => [...document.querySelectorAll('.dialog button.primary')].find((b) => b.innerText.includes('만들기'))?.click());
        for (const t of ['예배 정보', '찬양 콘티', '자막', '결과물', '설교 후 자료']) await waitText(t);
        ok(/\/week\//.test(page.url()), '예배 화면 주소', page.url());
        errors = errors.filter((e) => !/Failed to load resource/.test(e));   // 예배송출이 꺼져 있어 생기는 연결 실패 안내는 정상
        noErrors('예배 만들기');
      }],
      ['예배 정보: 설교 제목을 쓰면 잠시 뒤 "저장됨"이 되고 서버에 남는다', async () => {
        await typeLabel('설교 제목', '화면 점검 설교');
        await page.waitForFunction(() => /저장됨/.test(document.body.innerText), { timeout: 8000 });
        const id = page.url().split('/week/')[1].split('/')[0];
        eq((await hub.get(`/api/ws/real/weeks/${id}`)).data.week.sermonTitle, '화면 점검 설교', '서버에 저장된 제목');
        errors = errors.filter((e) => !/Failed to load resource/.test(e));
        noErrors('예배 정보');
      }],
      ['두 창 충돌: 두 창에서 다른 칸을 고치면 둘 다 남고, 같은 칸을 고치면 덮어쓰지 않고 알려 준 뒤 [다른 창 내용 받기]로 맞춘다', async () => {
        const id = page.url().split('/week/')[1].split('/')[0];
        const typeIn = async (pg, label, value) => {
          const h = await pg.evaluateHandle((t) => [...document.querySelectorAll('label')].find((l) => l.innerText.trim().startsWith(t))?.querySelector('input, textarea'), label);
          const el = h.asElement(); if (!el) throw new Error(`"${label}" 칸을 찾지 못했습니다`);
          await el.click({ clickCount: 3 }); await el.type(value);
        };
        const saved = (pg, who) => pg.waitForFunction(() => /✓ 저장됨/.test(document.body.innerText), { timeout: 15000, polling: 200 })
          .catch(async () => { throw new Error(`${who}: "저장됨"이 되지 않았습니다 — ${await pg.evaluate(() => (document.querySelector('.save')?.innerText || '') + ' | ' + [...document.querySelectorAll('.alert')].map((x) => x.innerText).join(' / ')).catch((e) => e.message)}`); });
        const b = await browser.newPage();
        try {
          await b.setViewport({ width: 1280, height: 900 });
          await b.goto(U(`/week/${id}/info`), { waitUntil: 'networkidle0' });
          // 1) 첫 창이 본문을 바꾼 것을 모르는 둘째 창이 기도자를 고쳐도, 본문은 되돌아가지 않는다
          await page.bringToFront(); await typeIn(page, '성경 본문', '첫 창 본문'); await sleep(200); await saved(page, '첫 창(본문)');
          await b.bringToFront(); await typeIn(b, '대표 기도', '둘째 창 기도자'); await sleep(200); await saved(b, '둘째 창(기도자)');
          const w = (await hub.get(`/api/ws/real/weeks/${id}`)).data.week;
          eq([w.passage, w.prayerLeader], ['첫 창 본문', '둘째 창 기도자'], '두 창에서 고친 칸이 모두 남음');
          // 2) 둘째 창이 모르는 사이 첫 창이 제목을 바꾸고, 둘째 창도 제목을 고치면 덮어쓰지 않고 알려 준다
          await page.bringToFront(); await typeIn(page, '설교 제목', '첫 창 제목'); await sleep(200); await saved(page, '첫 창(제목)');
          await b.bringToFront(); await typeIn(b, '설교 제목', '둘째 창 제목');
          await b.waitForFunction(() => /다른 창에서 ‘설교 제목’을\(를\) 먼저 바꿨습니다/.test(document.body.innerText), { timeout: 15000, polling: 200 }).catch(() => { throw new Error('충돌 안내가 나오지 않았습니다'); });
          eq((await hub.get(`/api/ws/real/weeks/${id}`)).data.week.sermonTitle, '첫 창 제목', '충돌하면 덮어쓰지 않음');
          await b.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === '다른 창 내용 받기')?.click());
          await saved(b, '둘째 창(받은 뒤)');
          eq(await b.evaluate(() => [...document.querySelectorAll('label')].find((l) => l.innerText.trim().startsWith('설교 제목'))?.querySelector('input')?.value), '첫 창 제목', '받은 뒤 둘째 창의 설교 제목');
        } finally { await b.close(); await page.bringToFront(); }
        errors = errors.filter((e) => !/Failed to load resource/.test(e));
        noErrors('두 창 충돌');
      }],
      ['원고 파일 가져오기: 워드(.docx)를 넣으면 원고 칸에 글이 들어간다', async () => {
        const f = path.join(files, '원고.docx');
        fs.writeFileSync(f, docx('첫 문단 원고입니다\n둘째 문단 원고입니다'));
        const input = await page.$('input[type=file][accept*=".docx"]');
        ok(input, '원고 파일 넣는 칸');
        await input.uploadFile(f);
        await waitText('원고.docx');
        const v = await page.evaluate(() => [...document.querySelectorAll('textarea')].map((t) => t.value).find((x) => x.includes('첫 문단')) || '');
        eq(v, '첫 문단 원고입니다\n둘째 문단 원고입니다', '원고 칸의 글');
        errors = errors.filter((e) => !/Failed to load resource/.test(e));
        noErrors('원고 파일');
      }],
      ['예제 보기: 예제를 누르면 예제 배너와 예제 교회가 보인다', async () => {
        await go('/');
        await clickText('예제', '.ws-toggle button');
        await waitText('예제 자료를 보고 있습니다');
        await waitText('예제교회');
        noErrors('예제 보기');
      }],
      ['설교 후 자료(예제): 남은 자료 한꺼번에 만들기 → 설교 점검을 뺀 8가지가 모두 만들어진다', async () => {
        await go(`/week/${await sampleWeek()}/after?ws=sample`);
        await waitText('성도와 나누기');
        await clickText('한꺼번에 만들기');
        await page.waitForFunction(() => /8\/9 만듦|9\/9 만듦/.test(document.body.innerText), { timeout: 40000 }).catch(() => { throw new Error('8가지(설교 점검 빼고)가 만들어지지 않았습니다'); });
        await waitText('카드 보기');
        noErrors('설교 후 자료');
      }],
      ['카드뉴스(예제): 카드 보기에서 카드 그림이 6장 이상 그려지고 그림으로 저장할 수 있다', async () => {
        const p2 = await browser.newPage();
        const errs = []; p2.on('pageerror', (e) => errs.push(String(e.message)));
        await p2.goto(U(`/api/ws/sample/weeks/${await sampleWeek()}/after/cards/view`), { waitUntil: 'load' });
        await p2.waitForFunction(() => document.querySelectorAll('canvas').length >= 6, { timeout: 8000 }).catch(() => {});
        const r = await p2.evaluate(() => ({ n: document.querySelectorAll('canvas').length, png: document.querySelector('canvas')?.toDataURL('image/png').length || 0, btn: [...document.querySelectorAll('button')].filter((b) => b.innerText.includes('그림으로 저장')).length }));
        await p2.close();
        ok(r.n >= 6 && r.png > 5000 && r.btn === r.n, '카드 수·그림·저장 단추', r);
        eq(errs, [], '카드 화면 오류');
      }],
      ['성도(예제): 성도 추가 창으로 넣으면 명부에 보이고, 이름을 누르면 기록 모아보기가 나온다', async () => {
        await go('/people?ws=sample');
        await clickText('성도 추가');
        await typeLabel('이름', '화면시험성도');
        await page.evaluate(() => [...document.querySelectorAll('.dialog button.primary')].find((b) => b.innerText.includes('저장'))?.click());
        await waitText('화면시험성도');
        await clickText('화면시험성도', 'td, b, span, a, button, div');
        await waitText('기록 모아보기');
        noErrors('성도');
      }],
      ['성도 추가 고르기(예제): 직분 도움말에 목사·부목사·전도사, 상태에 비출석·기타, 가족 관계는 세대주·배우자·자녀·부모·기타 중에서 고르고, 비출석으로 거르면 보인다', async () => {
        await go('/people?ws=sample');
        await clickText('성도 추가');
        await typeLabel('이름', '고르기시험성도');
        const opts = await page.evaluate(() => {
          const sel = (t) => [...document.querySelectorAll('.dialog label')].find((l) => l.innerText.trim().startsWith(t))?.querySelector('select');
          return { roles: [...document.querySelectorAll('#roles option')].map((o) => o.value), status: [...sel('상태').options].map((o) => o.text), rel: [...sel('가족 관계').options].map((o) => o.text) };
        });
        ok(['목사', '부목사', '전도사'].every((r) => opts.roles.includes(r)), '직분 도움말에 목사·부목사·전도사', opts.roles);
        ok(opts.status.includes('비출석') && opts.status.includes('기타'), '상태에 비출석·기타', opts.status);
        eq(opts.rel, ['-', '세대주', '배우자', '자녀', '부모', '기타'], '가족 관계 고르기');
        await page.evaluate(() => {
          const sel = (t) => [...document.querySelectorAll('.dialog label')].find((l) => l.innerText.trim().startsWith(t)).querySelector('select');
          const pick = (el, v) => { const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(el, v); el.dispatchEvent(new Event('change', { bubbles: true })); };
          pick(sel('상태'), 'absent'); pick(sel('가족 관계'), '자녀');
        });
        await page.evaluate(() => [...document.querySelectorAll('.dialog button.primary')].find((b) => b.innerText.includes('저장'))?.click());
        await waitText('고르기시험성도');
        const m = (await hub.get('/api/ws/sample/people')).data.members.find((x) => x.name === '고르기시험성도');
        eq([m?.status, m?.relation], ['absent', '자녀'], '저장된 상태·관계');
        await page.evaluate(() => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.value === 'current')); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'absent'); s.dispatchEvent(new Event('change', { bubbles: true })); });
        await sleep(200);
        has(await page.evaluate(() => document.querySelector('table')?.innerText || ''), '고르기시험성도', '비출석으로 거르면 보임');
        await hub.del(`/api/ws/sample/members/${m.id}`);
        noErrors('성도 추가 고르기');
      }],
      ['재정(예제): 수입을 입력해 장부에 넣으면 목록에 보인다', async () => {
        await go('/finance?ws=sample');
        await clickText('수입·지출 입력');
        const name = await page.$('input.entry-name'), amt = await page.$('.entry-table input.num');
        ok(name && amt, '입력 칸');
        await name.type('화면시험헌금자'); await amt.type('12345');
        await clickText('장부에 넣기');
        await waitText('넣었습니다');
        await waitText('화면시험헌금자');
        noErrors('재정');
      }],
      ['자료와 책임: 처음 설정 화면과 사용설명서에 "자료는 교회 컴퓨터에만, 만든 사람은 보관하지 않음·책임지지 않음" 안내가 보인다', async () => {
        const h2 = await startHub({ name: 'ui-terms' });   // 교회를 아직 만들지 않은 새 서버
        const p2 = await browser.newPage();
        const errs = [];
        p2.on('pageerror', (e) => errs.push(String(e.message)));
        try {
          await p2.goto(`${h2.base}/?ws=real`, { waitUntil: 'networkidle0' });
          await p2.waitForFunction(() => document.body.innerText.includes('우리 교회로 시작하기'), { timeout: 10000 }).catch(() => { throw new Error('처음 설정 화면이 나오지 않았습니다'); });
          const setup = await p2.evaluate(() => document.body.innerText);
          for (const w of ['만든 사람은 어떤 교회 자료도 받거나 보관하지 않습니다', '책임지지 않습니다']) has(setup, w, '처음 설정 화면 안내');
          await p2.evaluate(() => [...document.querySelectorAll('a')].find((a) => a.innerText.includes('자료와 책임'))?.click());
          await p2.waitForFunction(() => document.querySelector('#terms'), { timeout: 10000 }).catch(() => { throw new Error('[자료와 책임]을 눌러도 사용설명서의 그 부분이 나오지 않았습니다'); });
          const terms = await p2.evaluate(() => document.querySelector('#terms').innerText);
          for (const w of ['만든 사람은 어떤 교회 자료도 받거나 보관하지 않습니다', '책임지지 않습니다', 'MIT']) has(terms, w, '사용설명서 자료와 책임');
          has(await p2.evaluate(() => document.querySelector('.toc').innerText), '자료와 책임', '사용설명서 차례');
          eq(errs, [], '화면 오류');
        } finally { await p2.close(); await h2.stop(); }
      }],
      ['사용설명서: AI 구독 연결에 Claude Code 설치(맥·윈도우)·구독 계정 로그인·다시 확인까지 단계별 안내가 보인다', async () => {
        await go('/guide?ws=sample');
        await page.waitForSelector('#ai');
        const ai = await page.evaluate(() => document.querySelector('#ai').innerText);
        for (const w of ['Claude 설치하고 연결하기', '단추로 안 될 때', 'curl -fsSL https://claude.ai/install.sh | bash', 'irm https://claude.ai/install.ps1 | iex', 'Claude account with subscription', '다시 확인', '$env:USERPROFILE\\.local\\bin']) has(ai, w, '사용설명서 Claude 연결');
        noErrors('사용설명서 Claude 연결');
      }],
      ['설정 AI 연결: [Claude 설치하고 연결하기]를 누르면 설치 → 로그인 주소·코드 칸 → 연결됨이 나오고, 예제 화면에는 연결 단추가 없다', async () => {
        const cli = fakeCli();
        const h2 = await startHub({ name: 'ui-connect', env: cli.env });
        const p2 = await browser.newPage();
        const errs = [];
        p2.on('pageerror', (e) => errs.push(String(e.message)));
        p2.on('dialog', (d) => d.accept());
        const wait = (text) => p2.waitForFunction((t) => document.querySelector('#ai-connect')?.innerText.includes(t), { timeout: 15000 }, text).catch(() => { throw new Error(`AI 연결 칸에 "${text}" 이(가) 나오지 않았습니다`); });
        const press = (text) => p2.evaluate((t) => [...document.querySelectorAll('#ai-connect button')].find((b) => b.innerText.includes(t))?.click(), text);
        try {
          await p2.goto(`${h2.base}/settings?ws=sample`, { waitUntil: 'networkidle0' });
          await wait('연결 안 됨');
          eq(await p2.evaluate(() => [...document.querySelectorAll('#ai-connect button')].filter((b) => b.innerText.includes('연결하기')).length), 0, '예제 화면의 연결 단추 수');
          await h2.put('/api/ws/real/church', { name: '연결시험교회' });
          await p2.goto(`${h2.base}/settings?ws=real`, { waitUntil: 'networkidle0' });
          await wait('Claude 설치하고 연결하기');
          await press('Claude 설치하고 연결하기');
          await wait('로그인 화면 열기');
          await p2.type('#ai-connect input[aria-label="로그인 코드"]', 'good-code');
          await press('코드 넣기');
          await wait('Claude 구독이 연결되었습니다');
          await wait('지금 쓰는 AI: Claude 구독');
          eq(errs, [], '화면 오류');
        } finally { await p2.close(); await h2.stop(); cli.cleanup(); }
      }],
      ['재정 영수증 연도: 1월에는 작년을 먼저 보여 주고, 다른 달에는 올해, 직접 고른 연도는 그대로 둔다 (보고서는 1월에도 올해)', async () => {
        for (const [today, receipts] of [['2027-01-15', '2026'], ['2027-03-15', '2027']]) {
          const p2 = await browser.newPage();
          const errs = [];
          p2.on('pageerror', (e) => errs.push(String(e.message)));
          await p2.evaluateOnNewDocument((d) => { const R = Date, t = new R(`${d}T12:00:00`).getTime(); window.Date = class extends R { constructor(...a) { if (a.length) super(...a); else super(t); } static now() { return t; } }; }, today);
          const year = () => p2.evaluate(() => [...document.querySelectorAll('label.inline')].find((l) => l.innerText.includes('연도'))?.querySelector('select')?.value);
          const open = async (tab) => { await p2.goto(`${hub.base}/finance/${tab}?ws=sample`, { waitUntil: 'networkidle0' }); await p2.waitForSelector('label.inline select'); };
          try {
            await open('receipts');
            eq(await year(), receipts, `${today} 영수증 연도`);
            await open('report');
            eq(await year(), '2027', `${today} 보고서 연도`);
            await p2.select('label.inline select', '2026');
            await p2.evaluate(() => [...document.querySelectorAll('.tabs button')].find((b) => b.innerText.includes('영수증')).click());
            eq(await year(), '2026', `${today} 직접 고른 연도`);
            eq(errs, [], '화면 오류');
          } finally { await p2.close(); }
        }
      }],
      ['화면 폭: 내용이 적은 화면(기록 없는 달 장부)도 본문이 오른쪽 화면 폭을 다 쓴다 (가운데 좁게 줄지 않음)', async () => {
        await go('/finance/ledger?ws=sample');
        for (let i = 0; i < 24 && !(await page.evaluate(() => document.body.innerText.includes('이 달에는 기록이 없습니다'))); i++) {
          await page.click('button[aria-label="다음 달"]'); await sleep(80);
        }
        await waitText('이 달에는 기록이 없습니다');
        const w = await page.evaluate(() => ({ main: Math.round(document.querySelector('main').getBoundingClientRect().width), area: Math.round(document.querySelector('.shell-main').getBoundingClientRect().width) }));
        eq(w.main, Math.min(1180, w.area), `본문 폭 (오른쪽 화면 ${w.area}px)`);
        noErrors('화면 폭');
      }],
      ['재정(예제): 다른 달 날짜(월초의 지난 주일 등)로 넣어도 장부가 그 달로 옮겨 가 방금 넣은 기록이 보인다', async () => {
        await go('/finance?ws=sample');
        await clickText('수입·지출 입력');
        await page.evaluate(() => { const i = document.querySelector('.entry-table input[type="date"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '2025-03-02'); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); });
        const name = await page.$('input.entry-name'), amt = await page.$('.entry-table input.num');
        await name.type('지난달시험헌금자'); await amt.type('5000');
        await clickText('장부에 넣기');
        await waitText('넣었습니다');
        await waitText('2025년 3월');
        await waitText('지난달시험헌금자');
        const t = (await hub.get('/api/ws/sample/finance')).data.tx.find((x) => x.name === '지난달시험헌금자');
        if (t) await hub.del(`/api/ws/sample/finance/tx/${t.id}`);
        noErrors('다른 달 날짜로 넣기');
      }],
      ['재정(예제): 금액을 읽지 못한 줄은 넣지 않고 남겨 두고, 입력 창을 닫았다 열어도 적던 줄이 남는다', async () => {
        await go('/finance?ws=sample');
        await clickText('수입·지출 입력');
        const name1 = await page.$('input.entry-name'), amt1 = await page.$('.entry-table input.num');
        await name1.type('읽는금액성도'); await amt1.type('3.5만');
        await amt1.press('Enter'); await sleep(100);   // 새 줄
        const names = await page.$$('input.entry-name'), amts = await page.$$('.entry-table input.num');
        await names[1].type('못읽는금액성도'); await amts[1].type('삼만원');
        await waitText('금액을 읽지 못함');
        await clickText('장부에 넣기');
        await waitText('금액을 읽지 못한 1줄은 넣지 않고 남겨 두었습니다');
        const left = await page.$$eval('input.entry-name', (xs) => xs.map((x) => x.value));
        eq(left, ['못읽는금액성도'], '입력 칸에 남은 줄');
        const tx = (await hub.get('/api/ws/sample/finance')).data.tx;
        eq([tx.find((t) => t.name === '읽는금액성도')?.amount, tx.some((t) => t.name === '못읽는금액성도')], [35000, false], '장부에 들어간 것');
        await clickText('입력 닫기'); await sleep(100);
        await clickText('수입·지출 입력');
        await waitText('지난번에 적던 줄을 다시 불러왔습니다');
        eq(await page.$$eval('input.entry-name', (xs) => xs.map((x) => x.value)), ['못읽는금액성도'], '다시 연 입력 칸');
        // 뒷정리: 보관한 줄과 넣은 기록
        await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('fin-entry-draft:')) localStorage.setItem(k, '[]'); });
        const t = (await hub.get('/api/ws/sample/finance')).data.tx.find((x) => x.name === '읽는금액성도');
        if (t) await hub.del(`/api/ws/sample/finance/tx/${t.id}`);
        noErrors('재정 입력 보관');
      }],
      ['재정(예제): 같은 이름 성도가 두 분이면 수입 입력에서 어느 분인지 고르게 하고, 고른 분과 이어 저장하며, 영수증 탭에 발급 번호 칸이 있다', async () => {
        const a = (await hub.post('/api/ws/sample/members', { name: '동명시험성도', group: '1구역' })).data.member;
        const b = (await hub.post('/api/ws/sample/members', { name: '동명시험성도', group: '2구역' })).data.member;
        try {
          await go('/finance?ws=sample');
          await clickText('수입·지출 입력');
          const name = await page.$('input.entry-name'), amt = await page.$('.entry-table input.num');
          await name.type('동명시험성도');
          const sel = await page.waitForSelector('select.which-member');
          await sel.select(b.id);
          await amt.type('7000');
          await clickText('장부에 넣기');
          await waitText('넣었습니다');
          const t = (await hub.get('/api/ws/sample/finance')).data.tx.find((x) => x.name === '동명시험성도');
          eq(t?.memberId, b.id, '고른 분(2구역)과 이어진 기록');
          await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('fin-entry-draft:')) localStorage.setItem(k, '[]'); });
          // 영수증 표는 그해 헌금 기록이 있어야 나온다 → 지우기 전에, 방금 넣은 기록의 연도를 골라서 본다
          // (입력 날짜 기본값은 지난 주일이라 1월 초에는 작년이고, 영수증 화면은 올해를 먼저 보여 준다)
          await go('/finance/receipts?ws=sample');
          await waitText('헌금자');
          await page.evaluate((y) => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.value === y)); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, y); s.dispatchEvent(new Event('change', { bubbles: true })); }, t.date.slice(0, 4));
          await waitText('발급 번호');
          await waitText('동명시험성도');
          if (t) await hub.del(`/api/ws/sample/finance/tx/${t.id}`);
        } finally { await hub.del(`/api/ws/sample/members/${a.id}`); await hub.del(`/api/ws/sample/members/${b.id}`); }
        noErrors('동명이인 고르기');
      }],
      ['교회 현황·연속 결석(예제): 준비함에 재적·출석·결석 단계·헌금 현황과 그래프가 보이고, 출석 화면에서 오래 결석한 분을 심방 단계로 알려 [연락했어요]로 기록한다', async () => {
        const m = (await hub.post('/api/ws/sample/members', { name: '결석시험성도' })).data.member;
        try {
          await go('/?ws=sample');
          await waitText('교회 현황');
          const t = await page.evaluate(() => document.querySelector('.church-stats')?.innerText || '');
          for (const w of ['재적 성도', '지난 출석', '연속 결석', '헌금']) has(t, w, `교회 현황에 ${w}`);
          ok(await page.$('.church-stats .stat-bar'), '출석·헌금 그래프 막대');
          await go('/people/attendance?ws=sample');
          await waitText('연속 결석 · 단계별 조치');
          const row = await page.waitForFunction(() => [...document.querySelectorAll('.abs-list li')].find((li) => li.innerText.includes('결석시험성도')), { timeout: 8000 }).catch(() => null);
          ok(row, '출석 기록이 한 번도 없는 새 성도가 연속 결석 목록에 나와야 함');
          has(await page.evaluate(() => [...document.querySelectorAll('.abs-list li')].find((li) => li.innerText.includes('결석시험성도'))?.innerText || ''), '심방', '4주 넘으면 심방 단계');
          await page.evaluate(() => [...document.querySelectorAll('.abs-list li')].find((li) => li.innerText.includes('결석시험성도'))?.querySelector('button')?.click());
          await waitText('결석시험성도 님께 연락한 것을 기록했습니다');
          const v = (await hub.get('/api/ws/sample/people')).data.visits.find((x) => x.memberIds.includes(m.id));
          eq([v?.kind, v?.planned], ['전화', false], '연락 기록(전화)');
          has(await page.evaluate(() => [...document.querySelectorAll('.abs-list li')].find((li) => li.innerText.includes('결석시험성도'))?.innerText || ''), '연락함', '연락한 뒤 표시');
        } finally { await hub.del(`/api/ws/sample/members/${m.id}`); }
        noErrors('교회 현황·연속 결석');
      }],
      ['휴대폰으로 쓰기: 교회 PC 설정에서 켜고 계정을 만들면, 다른 기기는 로그인 화면부터 나오고 로그인하면 계정에 준 메뉴만 보이며 설정·재정은 막힌다', async () => {
        if (!(await hub.get('/api/ws/real')).data.church) await hub.put('/api/ws/real/church', { name: '시험교회', pastor: '시험 목사' });   // 이 점검만 따로 돌릴 때
        await go('/settings?ws=real');
        await waitText('휴대폰으로 쓰기 (교회 와이파이)');
        await clickText('휴대폰·다른 PC에서 쓸 수 있게 하기', 'label');
        await waitText('휴대폰 연결을 켰습니다');
        await typeLabel('이름', '시험 집사');
        await page.evaluate(() => {
          const card = document.querySelector('.remote-card');
          const set = (sel, v) => { const i = card.querySelector(sel); const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; d.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); };
          set('.remote-add input[type="email"]', 'deacon@example.invalid'); set('.remote-add input[type="password"]', 'deacon-pass-1');
        });
        await page.evaluate(() => [...document.querySelectorAll('.remote-add button')].find((b) => b.innerText.includes('계정 만들기'))?.click());
        await waitText('시험 집사 님 계정을 만들었습니다');
        const p2 = await browser.newPage();
        await p2.setViewport({ width: 390, height: 800 });   // 휴대폰 크기
        const errs = []; p2.on('pageerror', (e) => errs.push(String(e.message)));
        try {
          await p2.goto(`${hub.remoteBase}/`, { waitUntil: 'networkidle0' });
          await p2.waitForFunction(() => document.body.innerText.includes('목사님께 받은 이메일과 비밀번호로 로그인'), { timeout: 8000 }).catch(() => { throw new Error('다른 기기에서 로그인 화면이 나오지 않았습니다'); });
          await p2.type('input[type="email"]', 'deacon@example.invalid'); await p2.type('input[type="password"]', 'deacon-pass-1');
          await p2.evaluate(() => document.querySelector('.remote-login button.primary')?.click());
          await p2.waitForFunction(() => document.body.innerText.includes('시험 집사') && document.body.innerText.includes('로그아웃'), { timeout: 8000 });
          const menu = await p2.evaluate(() => [...document.querySelectorAll('.side-nav a')].map((a) => a.textContent.trim()));
          ok(menu.includes('이번 주 준비함'), '예배 준비 메뉴는 보임', menu);
          for (const w of ['장부', '설정', '성도 명부', '프로그램']) ok(!menu.includes(w), `권한 없는 메뉴(${w})는 숨김`, menu);
          ok(!(await p2.$('.ws-toggle')), '휴대폰에서는 예제 바꾸기가 없음');
          await p2.goto(`${hub.remoteBase}/finance`, { waitUntil: 'networkidle0' });
          await p2.waitForFunction(() => document.body.innerText.includes('이 화면을 쓸 권한이 없습니다'), { timeout: 8000 });
          await p2.goto(`${hub.remoteBase}/settings`, { waitUntil: 'networkidle0' });
          await p2.waitForFunction(() => document.body.innerText.includes('교회 컴퓨터에서만 쓰는 화면입니다'), { timeout: 8000 });
          await p2.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === '로그아웃')?.click());
          await p2.waitForFunction(() => document.body.innerText.includes('목사님께 받은 이메일과 비밀번호로 로그인'), { timeout: 8000 });
          eq(errs, [], '휴대폰 화면 오류');
        } finally {
          await p2.close();
          const v = (await hub.get('/api/remote/settings')).data;
          for (const a of v.accounts) await hub.del(`/api/remote/accounts/${a.id}`);
          await hub.put('/api/remote/settings', { enabled: false });
        }
        noErrors('휴대폰으로 쓰기');
      }],
      ['행정(예제): 일정 추가 창으로 넣으면 달력에 보인다', async () => {
        await go('/admin?ws=sample');
        await clickText('일정 추가');
        await typeLabel('일정 이름', '화면시험일정');
        await page.evaluate(() => [...document.querySelectorAll('.dialog button.primary')].find((b) => b.innerText.includes('저장'))?.click());
        await waitText('화면시험일정');
        noErrors('행정 일정');
      }],
      ['봉사 배정표(예제): 다음 달 빈 칸 돌아가며 채우기 → 표가 채워진다', async () => {
        await go('/admin/serve?ws=sample');
        await page.click('button[aria-label="다음달"]'); await sleep(200);
        await page.click('button[aria-label="다음달"]'); await sleep(200);
        await clickText('빈 칸 돌아가며 채우기');
        await waitText('주의 빈 칸을 돌아가며 채웠습니다');
        const filled = await page.evaluate(() => [...document.querySelectorAll('.serve-cell')].filter((c) => c.innerText.trim() && c.innerText.trim() !== '＋').length);
        ok(filled >= 4, '채워진 칸 수', filled);
        noErrors('봉사 배정표');
      }],
      ['설정: 새 버전 알림 끄기를 누르면 저장된다', async () => {
        await go('/settings?ws=real');   // 프로그램 전체 설정은 실제 교회 화면에서만 바꾼다
        await waitText('새 버전이 나오면 알려 주기');
        await clickText('새 버전이 나오면 알려 주기', 'label');
        await sleep(500);
        eq((await hub.get('/api/update')).data.notify, false, '서버에 저장된 알림 설정');
        noErrors('설정');
      }],
      ['설정 → 백업: 바깥 백업 폴더를 적어 정하면 바로 백업하고 날짜 백업 목록이 보인다', async () => {
        const ext = tmpDir('ui-ext');
        try {
          await go('/settings?ws=real');
          await waitText('바깥 백업 폴더');
          const input = await page.$('input[aria-label="바깥 백업 폴더"]');
          await input.click({ clickCount: 3 }); await input.type(ext);
          await clickText('폴더 정하기');
          await waitText('바깥 백업 폴더를 정하고 지금 한 번 백업했습니다');
          ok(fs.existsSync(path.join(ext, '라온교회올인원-백업')), '바깥 폴더에 백업 폴더가 생겨야 함');
          await waitText('이 컴퓨터 안의 백업');
          ok(await page.$('a[href="/api/backup/download"]'), '백업 파일 받기 단추');
          // 복원 확인: 방금 만든 바깥 백업을 실제로 열어 지금 자료와 견준다
          await clickText('가장 최근 백업 확인하기');
          await waitText('지금 자료를 그대로 되살릴 수 있습니다');
          has(await page.evaluate(() => document.querySelector('.backup-verify')?.innerText || ''), '바깥 백업', '바깥 백업을 확인했다고 표시');
          await clickText('끄기'); await waitText('바깥 백업을 껐습니다');
          noErrors('백업 설정');
        } finally { fs.rmSync(ext, { recursive: true, force: true }); }
      }],
      ['회의록 녹음(마이크 대신 시험 소리): 녹음하는 동안 30초마다 저장되고, 녹음 끝내기를 누르면 녹음 파일이 생긴다', async () => {
        // 앞 점검이 연 탭 뒤에 숨어 있으면 크롬이 소리 처리를 멈추므로, 녹음할 탭을 앞으로
        await page.bringToFront();
        await go('/admin/minutes?ws=real');
        await clickText('녹음으로 회의록 만들기');
        // 실제 사람처럼 마우스로 누른다 (스크립트로 누르면 크롬이 오디오를 멈춘 채로 둘 수 있음)
        const recBtn = await page.waitForSelector('button.rec-choice');
        await recBtn.click();
        await waitText('녹음 중입니다');
        // 녹음하면서 메모 (녹음 끝내면 회의록에 저장되고 AI 정리 때 함께 참고)
        const memo = await page.waitForSelector('.rec-notes textarea');
        await memo.type('화면시험 메모: 성탄 순서지 확인');
        const findRec = async () => (await hub.get('/api/ws/real/admin')).data.minutes.find((m) => m.recording);
        ok(await findRec(), '녹음을 시작하면 회의록이 먼저 생겨야 함');
        await page.waitForFunction(() => /저장됨\)/.test(document.body.innerText), { timeout: 45000 }).catch(async () => {
          const dlg = await page.evaluate(() => (document.querySelector('.dialog')?.innerText || '').replace(/\s+/g, ' ').slice(0, 300));
          const srv = (await hub.get('/api/ws/real/admin')).data.minutes.find((m) => m.recording)?.recording;
          throw new Error(`30초가 지나도 "저장됨"이 나오지 않았습니다\n      창: ${dlg}\n      서버 녹음 상태: ${JSON.stringify(srv)}\n      화면 오류: ${errors.slice(0, 3).join(' | ')}`);
        });
        const mid = await findRec();
        ok(mid.recording.seconds >= 20, '녹음 중 서버에 저장된 길이(초)', mid.recording);
        await clickText('녹음 끝내기');
        await waitText('녹음 파일을 회의록에 저장했습니다', 20000);
        const done = (await hub.get('/api/ws/real/admin')).data.minutes.find((m) => m.id === mid.id);
        ok(done.audio && done.audio.size > mid.recording.bytes && !done.recording, '녹음 파일 (끝낸 뒤 조각까지 합쳐짐)', { audio: done.audio, rec: done.recording });
        eq(done.notes, '화면시험 메모: 성탄 순서지 확인', '녹음 중 적은 메모가 회의록에 저장됨');
        noErrors('회의록 녹음');
      }],
      ['회의록 직접 쓰기(예제): 결정 사항·진행 사항·업무 분장·다음에 결정할 것·회의 중 메모 칸이 있고, 회의 종류에 교역자회의·사무총회가 있다', async () => {
        await go('/admin/minutes?ws=sample');
        await clickText('직접 쓰기');
        await page.waitForSelector('.dialog');
        const labels = await page.evaluate(() => [...document.querySelectorAll('.dialog label')].map((l) => l.innerText.split('\n')[0].trim()));
        for (const w of ['결정 사항', '진행 사항', '업무 분장 (누가 무엇을)', '다음에 결정할 것', '회의 중 메모']) ok(labels.some((l) => l.startsWith(w)), `칸: ${w}`, labels);
        const opts = await page.evaluate(() => [...document.querySelectorAll('datalist#meetings option')].map((o) => o.value));
        for (const w of ['교역자회의', '사무총회', '전체회의']) ok(opts.includes(w), `회의 종류: ${w}`, opts);
        await clickText('취소', '.dialog button');
        // 회의록 창이 닫혔는지 (따로 돌릴 때 함께 뜨는 새 버전 안내 창은 보지 않음)
        await page.waitForFunction(() => ![...document.querySelectorAll('.dialog')].some((d) => d.innerText.includes('다음에 결정할 것')), { timeout: 3000 });
        noErrors('회의록 직접 쓰기');
      }],
      ['주보(예제): 기본은 휴대폰 주보가 앞에 있고 종이 주보 단추는 숨으며, 고정 정보에서 [종이 주보도 쓰기]를 켜면 인쇄용·접는 4면이 나타난다', async () => {
        const wk = await sampleWeek();
        const before = (await hub.get('/api/ws/sample/bulletin')).data;
        try {
          await hub.put('/api/ws/sample/bulletin', { ...before, paper: false });
          await go(`/week/${wk}/outputs?ws=sample`);
          await waitText('휴대폰 주보 미리 보기');
          const links = () => page.evaluate(() => [...document.querySelectorAll('.card')].find((c) => c.querySelector('h2')?.innerText === '주보')?.querySelector('.row')?.innerText || '');
          const l1 = await links();
          ok(l1.indexOf('휴대폰 주보 미리 보기') === 0, '휴대폰 주보 미리 보기가 맨 앞', l1);
          for (const w of ['인쇄용 주보 열기', '접는 4면 주보 열기']) ok(!l1.includes(w), `종이 주보 단추(${w})는 숨김`, l1);
          has(await page.evaluate(() => document.body.innerText), '종이 주보도 쓰기', '종이 주보를 켜는 방법 안내');
          await clickText('주보 고정 정보');
          await page.evaluate(() => { const l = [...document.querySelectorAll('.dialog label.check')].find((x) => x.innerText.includes('종이 주보도 쓰기')); l?.querySelector('input')?.click(); });
          await page.evaluate(() => [...document.querySelectorAll('.dialog button.primary')].find((b) => b.innerText.includes('저장'))?.click());
          await page.waitForFunction(() => !document.querySelector('.dialog'));
          await waitText('인쇄용 주보 열기');
          has(await links(), '접는 4면 주보 열기', '켜면 접는 4면도 보임');
          eq((await hub.get('/api/ws/sample/bulletin')).data.paper, true, '저장된 종이 주보 설정');
          noErrors('종이 주보 켜기');
        } finally { await hub.put('/api/ws/sample/bulletin', before); }
      }],
      ['주보 고정 정보(예제): [휴대폰 주보 모양]은 처음에 인포그래픽이고, 기본(글 모양)으로 바꿔 저장하면 그대로 남는다', async () => {
        const wk = await sampleWeek();
        const before = (await hub.get('/api/ws/sample/bulletin')).data;
        try {
          await go(`/week/${wk}/outputs?ws=sample`);
          await waitText('휴대폰 주보 미리 보기');
          await clickText('주보 고정 정보');
          await page.waitForSelector('select[aria-label="휴대폰 주보 모양"]');
          eq(await page.$eval('select[aria-label="휴대폰 주보 모양"]', (x) => x.value), 'info', '처음 고른 모양은 인포그래픽');
          await page.select('select[aria-label="휴대폰 주보 모양"]', 'plain');
          await page.evaluate(() => [...document.querySelectorAll('.dialog button.primary')].find((b) => b.innerText.includes('저장'))?.click());
          await page.waitForFunction(() => !document.querySelector('.dialog'));
          eq((await hub.get('/api/ws/sample/bulletin')).data.mobileLook, 'plain', '저장된 휴대폰 주보 모양');
          noErrors('휴대폰 주보 모양 바꾸기');
        } finally { await hub.put('/api/ws/sample/bulletin', before); }
      }],
      ['주보 편집(예제): 종이 주보를 켜지 않으면 편집 창이 휴대폰 미리보기로 열리고(분량 막대 없음), 미리보기의 칸을 누르면 그 자리에서 글을 고칠 수 있다', async () => {
        const wk = await sampleWeek();
        const before = (await hub.get('/api/ws/sample/bulletin')).data;
        try {
          await hub.put('/api/ws/sample/bulletin', { ...before, paper: false });
          await go(`/week/${wk}/outputs?ws=sample`);
          await clickText('주보 편집 (배치·글 고치기)');
          await waitText('주보 편집 ·');
          const fmts = await page.evaluate(() => document.querySelector('.dialog [aria-label="주보 모양"]')?.innerText || '');
          has(fmts, '휴대폰', '모양 고르기에 휴대폰');
          for (const w of ['2단 인쇄용', '접는 4면']) ok(!fmts.includes(w), `종이 주보를 켜지 않으면 ${w} 고르기는 숨김`, fmts);
          const fr = await (await page.waitForSelector('.bul-preview.bul-mobile iframe')).contentFrame();
          await fr.waitForSelector('main.m section[data-b]', { timeout: 10000 });
          has(await page.$eval('.bul-preview.bul-mobile iframe', (x) => x.getAttribute('src')), 'format=mobile', '휴대폰 주보 미리보기');
          ok(!(await page.$('.bul-fit')), '휴대폰 미리보기에는 종이 분량 막대가 없음');
          const sec = await fr.$('section[data-b="ann"]') || await fr.$('section[data-b]');
          await sec.click();
          await page.waitForSelector('.bul-inline', { timeout: 5000 }).catch(() => { throw new Error('휴대폰 미리보기에서 칸을 눌러도 글 고치기 상자가 열리지 않았습니다'); });
          ok(await page.$('.bul-inline textarea'), '그 자리에 글 상자');
          noErrors('주보 편집 휴대폰 미리보기');
        } finally { await hub.put('/api/ws/sample/bulletin', before); }
      }],
      ['휴대폰 주보(예제): 가+ 단추로 글자가 커지고, 다시 열어도 그 크기를 기억한다. 가- 로 되돌린다', async () => {
        const wk = await sampleWeek();
        const p2 = await browser.newPage();
        const errs = []; p2.on('pageerror', (e) => errs.push(String(e.message)));
        try {
          await p2.setViewport({ width: 390, height: 844 });
          await p2.goto(U(`/api/ws/sample/weeks/${wk}/bulletin?format=mobile`), { waitUntil: 'load' });
          const size = () => p2.evaluate(() => [parseFloat(getComputedStyle(document.documentElement).fontSize), parseFloat(getComputedStyle(document.querySelector('main.m section[data-b]')).fontSize)]);
          const [root0, sec0] = await size();
          await p2.click('.fs button[data-fs="1"]'); await p2.click('.fs button[data-fs="1"]');
          const [root1, sec1] = await size();
          ok(root1 > root0 && sec1 > sec0, `가+ 두 번에 글자가 커짐 (처음 ${root0}/${sec0}px → ${root1}/${sec1}px)`);
          await p2.reload({ waitUntil: 'load' });
          eq((await size())[0], root1, '다시 열어도 고른 글자 크기');
          for (let i = 0; i < 2; i++) await p2.click('.fs button[data-fs="-1"]');
          eq((await size())[0], root0, '가- 두 번에 처음 크기');
          eq(errs, [], '휴대폰 주보 화면 오류');
        } finally { await p2.evaluate(() => { try { localStorage.removeItem('allinone-bulletin-fs'); } catch { /* 없음 */ } }).catch(() => {}); await p2.close(); }
      }],
      ['주보(예제): 결과물 탭에서 인쇄용 주보를 열 수 있고, A4 가로 한 장으로 인쇄된다', async () => {
        const wk = await sampleWeek();
        await hub.put('/api/ws/sample/bulletin', { ...(await hub.get('/api/ws/sample/bulletin')).data, paper: true });   // 종이 주보 단추는 켠 교회에만 보임
        await go(`/week/${wk}/outputs?ws=sample`);
        await waitText('인쇄용 주보 열기');
        await clickText('주보 고정 정보');
        await typeLabel('교회 주소', '화면시험 주소 1');
        await page.evaluate(() => [...document.querySelectorAll('.dialog button.primary')].find((b) => b.innerText.includes('저장'))?.click());
        await page.waitForFunction(() => !document.querySelector('.dialog'));
        const href = await page.evaluate(() => [...document.querySelectorAll('a')].find((a) => a.innerText.includes('인쇄용 주보 열기'))?.getAttribute('href'));
        const p2 = await browser.newPage();
        const errs = []; p2.on('pageerror', (e) => errs.push(String(e.message)));
        await p2.goto(U(href), { waitUntil: 'load' });
        has(await p2.evaluate(() => document.body.innerText), '화면시험 주소 1', '저장한 고정 정보');
        const pdf = Buffer.from(await p2.pdf({ format: 'A4', landscape: true, preferCSSPageSize: true, printBackground: true }));
        await p2.close();
        const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
        eq(pages, 1, 'A4 가로 인쇄 쪽수');
        eq(errs, [], '주보 화면 오류');
        noErrors('주보');
      }],
      ['접는 4면 주보(예제): 결과물 탭 단추로 열면 A4 가로 앞뒤 2쪽으로 인쇄되고, 넘치는 면이 없다', async () => {
        await hub.put('/api/ws/sample/bulletin', { ...(await hub.get('/api/ws/sample/bulletin')).data, paper: true });   // 종이 주보 단추는 켠 교회에만 보임
        await go(`/week/${await sampleWeek()}/outputs?ws=sample`);
        const href = await page.evaluate(() => [...document.querySelectorAll('a')].find((a) => a.innerText.includes('접는 4면 주보 열기'))?.getAttribute('href'));
        ok(href, '접는 4면 주보 단추');
        const p2 = await browser.newPage();
        const errs = []; p2.on('pageerror', (e) => errs.push(String(e.message)));
        await p2.goto(U(href), { waitUntil: 'load' });
        ok(!(await p2.evaluate(() => document.body.innerText.includes('잘립니다'))), '넘쳐 잘리는 면이 없어야 함');
        const pdf = Buffer.from(await p2.pdf({ format: 'A4', landscape: true, preferCSSPageSize: true, printBackground: true }));
        await p2.close();
        eq((pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length, 2, 'A4 가로 인쇄 쪽수 (앞·뒤)');
        eq(errs, [], '주보 화면 오류');
        noErrors('접는 4면 주보');
      }],
      ['주보 편집(예제): 교회 소식 글을 고쳐 저장하면 미리보기에 나오고, 4면에서 자리를 바꾸면 그 면으로 옮겨지며, 되돌리면 처음대로', async () => {
        await paperOn();
        const wk = await sampleWeek();
        await go(`/week/${wk}/outputs?ws=sample`);
        await clickText('주보 편집 (배치·글 고치기)');
        await waitText('주보 편집 ·');
        const frameText = async (fmt, want, timeout = 8000) => {
          const end = Date.now() + timeout; let t = '';
          while (Date.now() < end) {
            const f = page.frames().find((x) => x.url().includes(`bulletin?format=${fmt}`));
            t = f ? await f.evaluate(() => document.body?.innerText || '').catch(() => '') : '';
            if (want(t)) return t;
            await sleep(200);
          }
          throw new Error(`미리보기(${fmt})가 기대대로 바뀌지 않았습니다: ${t.slice(0, 200)}`);
        };
        await frameText('print', (t) => t.includes('교회 소식'));
        // 교회 소식 칸의 [글 고치기]
        await page.evaluate(() => [...document.querySelectorAll('.bul-blocks li')].find((li) => li.innerText.includes('교회 소식'))?.querySelector('button:last-of-type')?.click());
        const ta = await page.waitForSelector('textarea[aria-label="교회 소식 이번 주 글"]');
        await ta.click({ clickCount: 3 }); await page.keyboard.press('Backspace'); await ta.type('화면시험 고친 광고');
        await clickText('이번 주에 저장');
        await waitText('이 예배 주보에 저장했습니다');
        await waitText('이번 주 고침');
        await frameText('print', (t) => t.includes('화면시험 고친 광고'));
        // 접는 4면: 교회 소식을 4면(뒷면)으로
        await clickText('접는 4면', '.dialog button');
        await frameText('fold4', (t) => t.includes('화면시험 고친 광고'));
        await page.select('select[aria-label="교회 소식 면"]', '4');
        await waitText('배치를 저장했습니다');
        const layout = (await hub.get('/api/ws/sample/bulletin')).data.layout;
        eq(layout.find((x) => x.id === 'ann').face, 4, '저장된 교회 소식 면');
        const html = (await hub.get(`/api/ws/sample/weeks/${wk}/bulletin?format=fold4`)).data;
        ok(html.indexOf('<p class="fno">4</p>') < html.indexOf('화면시험 고친 광고') && html.indexOf('화면시험 고친 광고') < html.indexOf('<p class="fno">2</p>'), '고친 광고가 4면에 있어야 함');
        // 되돌리기
        await page.evaluate(() => [...document.querySelectorAll('.bul-blocks li')].find((li) => li.innerText.includes('교회 소식'))?.querySelector('button:last-of-type')?.click());
        await clickText('자동 내용으로 되돌리기');
        await waitText('자동 내용으로 되돌렸습니다');
        await frameText('fold4', (t) => !t.includes('화면시험 고친 광고'));
        await page.select('select[aria-label="교회 소식 면"]', '3');
        await waitText('배치를 저장했습니다');
        await clickText('닫기', '.dialog button');
        noErrors('주보 편집');
      }],
      ['주보 넘침(예제): 광고가 많아 2단 주보가 A4 한 장을 넘으면 어느 단이 넘치는지 경고하고, 줄이면 경고가 사라진다', async () => {
        const wk = await sampleWeek();
        const B = `/api/ws/sample/weeks/${wk}/bulletin`;
        const warnOf = async (fmt) => {
          const p2 = await browser.newPage();
          await p2.goto(U(`${B}?format=${fmt}`), { waitUntil: 'load' }); await sleep(300);
          const t = await p2.evaluate(() => [...document.querySelectorAll('.how.warn')].map((x) => x.innerText).join(' '));
          await p2.close(); return t;
        };
        await hub.put(`${B}/blocks`, { id: 'ann', text: Array.from({ length: 70 }, (_, i) => `넘침 시험 광고 ${i + 1}번째 줄입니다`).join('\n') });
        try {
          const pw = await warnOf('print');
          has(pw, '오른쪽 단이 약', '2단: 넘치는 단과 대략 몇 줄인지 알려 줌');
          has(pw, '‘교회 소식’', '2단: 어느 칸이 잘리는지 알려 줌');
          has(await warnOf('fold4'), '3면이 약', '4면: 넘치는 면을 알려 줌');
        } finally { await hub.put(`${B}/blocks`, { id: 'ann', text: null }); }
        eq(await warnOf('print'), '', '줄이면 2단 경고 없음');
        noErrors('주보 넘침');
      }],
      ['주보 자동 채우기(예제): 내용이 적은 단은 줄간격을 넓혀 종이 아래까지 채우고(넘치지 않음), 고정 정보에서 끄면 원래 간격 그대로', async () => {
        const wk = await sampleWeek();
        const B = `/api/ws/sample/weeks/${wk}/bulletin`;
        const settings = (await hub.get('/api/ws/sample/bulletin')).data;
        eq(settings.autoFill, true, '처음에는 자동 채우기 켜짐');
        const look = async () => {
          const p2 = await browser.newPage();
          await p2.goto(U(`${B}?format=print`), { waitUntil: 'load' }); await sleep(300);
          const r = await p2.evaluate((roomMm) => {
            const m = document.createElement('div'); m.style.height = `${roomMm}mm`; document.body.appendChild(m); const room = m.getBoundingClientRect().height; m.remove();
            return [...document.querySelectorAll('.sheet>div')].map((c) => { const top = c.getBoundingClientRect().top; const used = Math.max(...[...c.children].map((x) => x.getBoundingClientRect().bottom - top)); return { fill: c.dataset.fill ?? null, lh: getComputedStyle(c).lineHeight, used: Math.round(used), room: Math.round(room) }; });
          }, PRINT_ROOM_MM);
          const warn = await p2.evaluate(() => document.querySelector('.how.warn')?.innerText || '');
          await p2.close(); return { cols: r, warn };
        };
        try {
          const a = await look();
          const left = a.cols[0];
          ok(+left.fill > 0, '왼쪽 단 줄간격을 넓힘', left);
          ok(left.used >= left.room - 40 && left.used <= left.room, '왼쪽 단이 종이 아래 가까이까지 차고 넘치지 않음', left);
          eq(a.warn, '', '자동으로 채워도 넘침 경고 없음');
          await hub.put('/api/ws/sample/bulletin', { ...settings, autoFill: false });
          const b = await look();
          eq(b.cols.map((c) => c.fill), [null, null], '끄면 줄간격을 넓히지 않음');
          ok(b.cols[0].used < left.used, '끄면 원래 간격 (덜 참)', [b.cols[0], left]);
        } finally { await hub.put('/api/ws/sample/bulletin', settings); }
        noErrors('주보 자동 채우기');
      }],
      ['주보 꾸미기(예제): 기본 스타일을 고르면 미리보기가 바뀌고 [적용]하면 주보에 들어가며, AI로 만든 스타일은 내 스타일로 저장하고 기본으로 되돌릴 수 있고, 직접 조합한 스타일도 적용된다', async () => {
        const wk = await sampleWeek();
        const S = '/api/ws/sample';
        const look = async (want, timeout = 8000) => {   // 미리보기 틀의 교회 이름 글꼴·강조색
          const end = Date.now() + timeout; let v = null;
          while (Date.now() < end) {
            const f = page.frames().find((x) => x.url().includes('look='));
            v = f ? await f.evaluate(() => { const c = document.querySelector('.church'); return c ? { font: getComputedStyle(c).fontFamily, a: getComputedStyle(document.documentElement).getPropertyValue('--a').trim(), url: location.href } : null; }).catch(() => null) : null;
            if (v && want(v)) return v;
            await sleep(200);
          }
          throw new Error(`꾸밈 미리보기가 기대대로 바뀌지 않았습니다: ${JSON.stringify(v)}`);
        };
        await go(`/week/${wk}/outputs?ws=sample`);
        await clickText('주보 꾸미기');
        await waitText('겉모양');
        await look((v) => v.a === '#2f5d50');
        await clickText('고전적인', '.style-picks button');
        await look((v) => v.font.includes('Myeongjo') && v.a === '#1f3a5f');
        eq((await hub.get(`${S}/bulletin/style`)).data.theme, 'basic', '고르기만 하면 저장하지 않음');
        await clickText('이 스타일로 적용');
        await waitText('스타일을 주보에 적용했습니다');
        eq((await hub.get(`${S}/bulletin/style`)).data.theme, 'classic', '적용하면 저장');
        has((await hub.get(`${S}/weeks/${wk}/bulletin?format=print`)).data, 'Nanum Myeongjo', '주보에 들어감');
        const ta = await page.$('textarea[aria-label="원하는 주보 분위기"]');
        await ta.type('따뜻한 가을 느낌, 갈색');
        await clickText('AI로 만들기');
        await waitText('새 스타일');
        await look((v) => v.a === '#7a4a24');
        await clickText('내 스타일로 저장');
        await waitText('저장했습니다. 언제든');
        const v1 = (await hub.get(`${S}/bulletin/style`)).data;
        eq([v1.myStyles.length, v1.theme], [1, 'classic'], '내 스타일에 저장 (적용은 따로)');
        ok(await page.evaluate(() => [...document.querySelectorAll('.style-picks button')].some((b) => b.innerText.includes('예시 · 따뜻한 갈색'))), '내 스타일이 목록에 나옴');
        await clickText('기본', '.style-picks button');
        await clickText('이 스타일로 적용');
        await waitText('스타일을 주보에 적용했습니다');
        eq((await hub.get(`${S}/bulletin/style`)).data.theme, 'basic', '기본으로 되돌림');
        // 직접 조합하기: 색을 바꾸면 미리보기가 그 색으로
        await page.select('select[aria-label="조합 색"]', 'burgundy');
        await look((v) => v.a === '#7a1f2b');
        await page.select('select[aria-label="조합 단 바탕"]', 'leftDark');
        await waitText('조합: 버건디');
        await clickText('이 스타일로 적용');
        await waitText('스타일을 주보에 적용했습니다');
        const v2 = (await hub.get(`${S}/bulletin/style`)).data;
        ok(v2.theme === 'custom' && v2.customCss.includes('--a:#7a1f2b') && v2.customCss.includes('.sheet>div:first-child{background:var(--a)'), '조합한 스타일 적용', v2.customName);
        await hub.put(`${S}/bulletin/style`, { theme: 'basic', customCss: '' });
        await clickText('닫기', '.dialog .row.end button');
        await hub.put(`${S}/bulletin/style`, { myStyles: [] });
        noErrors('주보 꾸미기');
      }],
      ['주보 기본 스타일 26가지(예제): 어느 스타일을 골라도 예제 주보 2단·4면이 종이를 넘치지 않고 화면 오류가 없다', async () => {
        const wk = await sampleWeek();
        const S = '/api/ws/sample';
        const themes = (await hub.get(`${S}/bulletin/style`)).data.themes;
        eq(themes.length, 26, '스타일 수');
        const bad = [];
        const p2 = await browser.newPage();
        try {
          for (const t of themes) {
            const { token } = (await hub.post(`${S}/bulletin/style/preview`, { theme: t.id })).data;
            for (const fmt of ['print', 'fold4']) {
              await p2.goto(U(`${S}/weeks/${wk}/bulletin?format=${fmt}&look=${token}`), { waitUntil: 'load' }); await sleep(150);
              const fit = await p2.evaluate(() => window.__fit || null);
              if (!fit) bad.push(`${t.name} ${fmt}: 분량을 재지 못함`);
              else for (const x of fit) if (x.status === 'over') bad.push(`${t.name} ${fmt} ${x.name}: 약 ${x.lines}줄 넘침`);
            }
          }
        } finally { await p2.close(); }
        eq(bad, [], '넘치는 스타일');
        noErrors('주보 기본 스타일');
      }],
      ['휴대폰 주보 인포그래픽 × 기본 스타일 26가지(예제): 어느 스타일이든 표제 카드 글자와 카드 글자가 바탕과 충분히 구별되고(명도 대비), 강조색이 스타일을 따라가며, 화면 오류가 없다', async () => {
        const wk = await sampleWeek();
        const S = '/api/ws/sample';
        const themes = (await hub.get(`${S}/bulletin/style`)).data.themes;
        const bad = [], heroes = new Set();
        const p2 = await browser.newPage();
        await p2.setViewport({ width: 390, height: 844 });
        try {
          for (const t of themes) {
            const { token } = (await hub.post(`${S}/bulletin/style/preview`, { theme: t.id })).data;
            await p2.goto(U(`${S}/weeks/${wk}/bulletin?format=mobile&look=${token}`), { waitUntil: 'load' });
            const r = await p2.evaluate(() => {
              const nums = (s) => [...String(s).matchAll(/rgba?\(([^)]+)\)|color\(srgb ([^)]+)\)/g)].map((m) => m[1] ? m[1].split(/[ ,/]+/).slice(0, 3).map(Number) : m[2].split(/[ /]+/).slice(0, 3).map((x) => Number(x) * 255));
              const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
              const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
              const hero = document.querySelector('.ig-hero'), title = document.querySelector('.ig-title');
              if (!hero || !title) return { missing: true };
              const ends = nums(getComputedStyle(hero).backgroundImage);
              const ink = nums(getComputedStyle(title).color)[0];
              const sec = document.querySelector('section[data-b=ann]') || document.querySelector('section');
              const secBg = nums(getComputedStyle(sec).backgroundColor)[0], secInk = nums(getComputedStyle(sec.querySelector('li,p,span') || sec).color)[0];
              return { hero: ends.map((e) => ratio(e, ink)), card: ratio(secBg, secInk), bg: getComputedStyle(hero).backgroundImage };
            });
            if (r.missing) { bad.push(`${t.name}: 표제 카드 없음`); continue; }
            heroes.add(r.bg);
            if (Math.min(...r.hero) < 3) bad.push(`${t.name}: 표제 글자 대비 ${Math.min(...r.hero).toFixed(2)}`);
            if (r.card < 4.5) bad.push(`${t.name}: 카드 글자 대비 ${r.card.toFixed(2)}`);
          }
        } finally { await p2.close(); }
        eq(bad, [], '잘 안 보이는 스타일');
        ok(heroes.size >= 15, '스타일마다 표제 카드 색이 달라짐', heroes.size);
        noErrors('인포그래픽 스타일');
      }],
      ['주보 여백(예제): 2단·4면 모두 사방 안쪽 여백과 단 사이 간격을 넉넉히 두고(인쇄할 때도 같음) 본문 글자를 키웠으며, 예제 주보는 넘치지 않는다', async () => {
        ok(PAD >= 7 && GAP >= 18 && FONT >= 12.5, '여백·간격·글자 크기 값', { PAD, GAP, FONT });
        const wk = await sampleWeek();
        const p2 = await browser.newPage();
        try {
          for (const fmt of ['print', 'fold4']) for (const media of ['screen', 'print']) {
            await p2.emulateMediaType(media);
            await p2.goto(U(`/api/ws/sample/weeks/${wk}/bulletin?format=${fmt}`), { waitUntil: 'load' }); await sleep(150);
            const g = await p2.evaluate(() => {
              const mm = (() => { const m = document.createElement('div'); m.style.width = '100mm'; document.body.appendChild(m); const w = m.getBoundingClientRect().width / 100; m.remove(); return w; })();
              const sh = document.querySelector('.sheet').getBoundingClientRect();
              const [a, b] = [...document.querySelectorAll('.sheet')[0].children].map((x) => x.getBoundingClientRect());
              return { pad: (a.left - sh.left) / mm, padTop: (a.top - sh.top) / mm, gap: (b.left - a.right) / mm, font: parseFloat(getComputedStyle(document.querySelector('.sheet')).fontSize), fit: (window.__fit || []).filter((x) => x.status === 'over').map((x) => x.name) };
            });
            const where = `${fmt}·${media}`;
            ok(Math.abs(g.pad - PAD) < 0.5 && Math.abs(g.padTop - PAD) < 0.5, `${where}: 사방 안쪽 여백 ${PAD}mm`, g);
            ok(Math.abs(g.gap - GAP) < 0.5, `${where}: 단 사이 ${GAP}mm`, g);
            eq(g.font, FONT, `${where}: 본문 글자 크기`);
            if (media === 'screen') eq(g.fit, [], `${where}: 넘치는 단·면 없음`);
          }
        } finally { await p2.close(); }
        noErrors('주보 여백');
      }],
      ['저장 안 한 입력(예제): 성도 추가 창에 이름을 쓰고 바깥을 누르면 묻고, [취소]하면 창과 입력이 그대로 남는다', async () => {
        await go('/people?ws=sample');
        await clickText('성도 추가');
        await typeLabel('이름', '닫기시험성도');
        dialogsSeen.length = 0; dialogPlan.push(false);
        await page.evaluate(() => document.querySelector('.dialog-back')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
        await sleep(200);
        ok(dialogsSeen.some((m) => m.includes('저장하지 않은 입력')), '닫기 전에 물어야 함', dialogsSeen);
        eq(await page.evaluate(() => [...document.querySelectorAll('.dialog label')].find((l) => l.innerText.trim().startsWith('이름'))?.querySelector('input')?.value), '닫기시험성도', '[취소]하면 입력이 남음');
        await clickText('닫기', '.dialog button');   // 이번에는 [확인] → 닫힘
        await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 3000 });
        // 아무것도 안 쓰고 닫으면 묻지 않는다
        await clickText('성도 추가'); dialogsSeen.length = 0;
        await clickText('닫기', '.dialog button');
        await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 3000 });
        eq(dialogsSeen, [], '입력이 없으면 묻지 않음');
        noErrors('저장 안 한 입력');
      }],
      ['예배 정보(예제): 설교 제목을 쓰자마자 다른 화면으로 가도 서버에 저장된다', async () => {
        const wk = await sampleWeek();
        const before = (await hub.get(`/api/ws/sample/weeks/${wk}`)).data.week.sermonTitle;
        try {
          await go(`/week/${wk}?ws=sample`);
          await typeLabel('설교 제목', '바로떠나기 시험 제목');
          await page.evaluate(() => [...document.querySelectorAll('a')].find((a) => a.innerText.includes('이번 주 준비함'))?.click());   // 0.7초 기다리지 않고 곧바로
          let got = '';
          for (let i = 0; i < 20 && got !== '바로떠나기 시험 제목'; i++) { await sleep(150); got = (await hub.get(`/api/ws/sample/weeks/${wk}`)).data.week.sermonTitle; }
          eq(got, '바로떠나기 시험 제목', '떠난 뒤 서버의 설교 제목');
        } finally { await hub.put(`/api/ws/sample/weeks/${wk}`, { sermonTitle: before }); }
        errors = errors.filter((e) => !/Failed to load resource/.test(e));
        noErrors('예배 정보 떠나기');
      }],
      ['출석(예제): 체크하고 저장하지 않은 채 날짜를 바꾸면 먼저 묻고, [취소]해도 체크는 그 날짜에 보관되어 돌아오면 다시 나온다', async () => {
        await go('/people/attendance?ws=sample');
        const dateInput = await page.waitForSelector('label.inline input[type="date"]');
        const d0 = await dateInput.evaluate((x) => x.value);
        const saved0 = JSON.stringify((await hub.get('/api/ws/sample/people')).data.attendance[d0] || []);
        const name = await page.evaluate(() => { const b = [...document.querySelectorAll('button.att')].find((x) => !x.classList.contains('on')); b?.click(); return b?.innerText.trim(); });
        ok(name, '체크할 성도 단추');
        await sleep(100);
        const setDate = (v) => page.evaluate((val) => { const i = document.querySelector('label.inline input[type="date"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, val); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); }, v);
        dialogsSeen.length = 0; dialogPlan.push(false);   // [취소] = 저장하지 않고 날짜만 바꿈
        await setDate('2020-01-05'); await sleep(300);
        ok(dialogsSeen.some((m) => m.includes('아직 저장하지 않았습니다')), '날짜를 바꾸기 전에 물어야 함', dialogsSeen);
        eq(await page.evaluate(() => document.querySelector('label.inline input[type="date"]').value), '2020-01-05', '바뀐 날짜');
        await setDate(d0); await sleep(300);
        await waitText('저장하지 않은 출석 체크를 다시 불러왔습니다');
        ok(await page.evaluate((n) => [...document.querySelectorAll('button.att.on')].some((b) => b.innerText.replace(/^✓\s*/, '').trim() === n), name), '돌아오면 체크가 다시 보여야 함', name);
        eq(JSON.stringify((await hub.get('/api/ws/sample/people')).data.attendance[d0] || []), saved0, '서버 출석은 그대로 (저장은 하지 않음)');
        await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('att-draft:')) localStorage.setItem(k, 'null'); });
        noErrors('출석 날짜 바꾸기');
      }],
      ['녹음 회의록 창(예제): 녹취록을 붙여 넣은 뒤 바깥을 누르면 묻고, [취소]하면 붙여 넣은 글이 남는다', async () => {
        await go('/admin/minutes?ws=sample');
        await clickText('녹음으로 회의록 만들기');
        await clickText('녹취록 글 붙여 넣기');
        await typeLabel('녹취록', '한 시간 분량 녹취록이라고 칩시다');
        dialogsSeen.length = 0; dialogPlan.push(false);
        await page.evaluate(() => document.querySelector('.dialog-back')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
        await sleep(200);
        ok(dialogsSeen.some((m) => m.includes('저장하지 않은 입력')), '닫기 전에 물어야 함', dialogsSeen);
        has(await page.evaluate(() => document.querySelector('.dialog textarea')?.value || ''), '한 시간 분량 녹취록', '[취소]하면 글이 남음');
        dialogPlan.push(true);
        await clickText('닫기', '.dialog button');
        await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 3000 });
        noErrors('녹음 회의록 창 닫기');
      }],
      ['예제 설정: AI 키와 업데이트 알림은 프로그램 전체 설정이라 예제 화면에서는 바꿀 수 없고, 실제 교회 설정에서는 바꿀 수 있다', async () => {
        await go('/settings?ws=sample');
        await waitText('프로그램 전체 설정');
        eq(await page.$('input[aria-label="제미나이 API 키"]'), null, '예제: 키 입력 칸이 없어야 함');
        eq(await page.evaluate(() => [...document.querySelectorAll('label.check')].find((l) => l.innerText.includes('새 버전이 나오면'))?.querySelector('input')?.disabled), true, '예제: 업데이트 알림 바꾸기 막힘');
        await go('/settings?ws=real');
        await waitText('AI 연결');
        ok(await page.$('input[aria-label="제미나이 API 키"]'), '실제 교회: 키 입력 칸이 있어야 함');
        noErrors('예제 설정');
      }],
      ['키보드(예제): 창을 열면 초점이 창 안으로 가고 Escape 로 닫히며(입력이 있으면 묻고), 장부 줄은 Tab·Enter 로 연다', async () => {
        await go('/people?ws=sample');
        await clickText('성도 추가');
        await page.waitForSelector('.dialog');
        ok(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), '초점이 창 안에 있어야 함');
        ok(await page.evaluate(() => { const d = document.querySelector('[role="dialog"]'); const id = d?.getAttribute('aria-labelledby'); return !!id && !!document.getElementById(id)?.innerText; }), '창 제목이 창 이름으로 이어져야 함');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 3000 });
        await clickText('성도 추가');
        await typeLabel('이름', '이스케이프시험');
        dialogsSeen.length = 0; dialogPlan.push(false);
        await page.keyboard.press('Escape'); await sleep(200);
        ok(dialogsSeen.some((m) => m.includes('저장하지 않은 입력')), 'Escape 도 저장 안 한 입력이 있으면 물어야 함', dialogsSeen);
        ok(await page.$('.dialog'), '[취소]하면 창이 그대로');
        dialogPlan.push(true); await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 3000 });
        await go('/finance?ws=sample');
        for (let i = 0; i < 12 && !(await page.$('.fin-table tbody tr[role="button"]')); i++) { await page.click('button[aria-label="지난달"]'); await sleep(150); }   // 기록이 있는 달까지
        await page.waitForSelector('.fin-table tbody tr[role="button"]');
        await page.focus('.fin-table tbody tr[role="button"]');
        await page.keyboard.press('Enter');
        await waitText('장부 기록 고치기');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 3000 });
        noErrors('키보드');
      }],
      ['왼쪽 메뉴(예제): 하는 일별 묶음이 보이고, 누르면 그 화면이 열려 그 칸만 강조되며, 화면 크게 보기를 켜면 글자가 커진다', async () => {
        await go('/?ws=sample');
        const groups = await page.$$eval('.side-group-name', (xs) => xs.map((x) => x.textContent));
        eq(groups, ['예배 준비', '사람 돌봄', '재정', '행정·문서', '설정·도움'], '메뉴 묶음');
        const active = () => page.$$eval('.side-nav a[aria-current="page"]', (xs) => xs.map((x) => x.textContent));
        eq(await active(), ['이번 주 준비함'], '홈에서 강조된 칸');
        for (const [label, path] of [['심방', '/people/visits'], ['기부금 영수증', '/finance/receipts'], ['회의록', '/admin/minutes'], ['봉사 배정', '/admin/serve'], ['성도 명부', '/people']]) {
          await page.evaluate((t) => [...document.querySelectorAll('.side-nav a')].find((a) => a.textContent === t)?.click(), label);
          await page.waitForFunction((p) => location.pathname === p, { timeout: 5000 }, path).catch(() => { throw new Error(`"${label}"을 눌러도 ${path} 로 가지 않았습니다 (지금 ${page.url()})`); });
          eq(await active(), [label], `${label}: 강조된 칸`);
        }
        has(await page.$eval('.top-context', (x) => x.textContent), '이번 주일', '위쪽 날짜 줄');
        ok(/D-\d|오늘/.test(await page.$eval('.dday', (x) => x.textContent)), '이번 주일까지 남은 날');
        const size = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
        eq(await size(), 16, '처음 글자 크기');
        await page.click('.big-toggle input'); await sleep(100);
        eq(await size(), 18, '크게 보기 켠 뒤 글자 크기');
        await page.reload({ waitUntil: 'networkidle0' });
        eq(await size(), 18, '다시 열어도 크게 보기 유지');
        await page.click('.big-toggle input'); await sleep(100);
        eq(await size(), 16, '끈 뒤 글자 크기');
        noErrors('왼쪽 메뉴');
      }],
      ['이번 주 준비함(휴대폰 크기): 준비 목록의 단추가 찌그러지지 않고 그 줄 오른쪽 위에 한 줄로 보인다', async () => {
        await page.setViewport({ width: 390, height: 844 });
        try {
          const wk = await sampleWeek();
          const w = (await hub.get(`/api/ws/sample/weeks/${wk}`)).data.week;
          // 예제 예배를 이번 주일로 옮겨 홈 화면에 준비 목록이 나오게 (끝나면 되돌림)
          const now = new Date(); const sun = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ((7 - now.getDay()) % 7));
          const ymd = `${sun.getFullYear()}-${String(sun.getMonth() + 1).padStart(2, '0')}-${String(sun.getDate()).padStart(2, '0')}`;
          await hub.put(`/api/ws/sample/weeks/${wk}`, { date: ymd });
          try {
            await go('/?ws=sample');
            await page.waitForSelector('.step > button', { timeout: 8000 });
            const rows = await page.$$eval('.step', (xs) => xs.filter((li) => li.querySelector(':scope > button')).map((li) => {
              const b = li.querySelector(':scope > button').getBoundingClientRect(), l = li.querySelector('.step-label').getBoundingClientRect(), t = li.querySelector('.step-text').getBoundingClientRect();
              return { label: li.querySelector('.step-label').textContent, bw: Math.round(b.width), bh: Math.round(b.height), sameRow: Math.abs((b.top + b.bottom) / 2 - (l.top + l.bottom) / 2) < 14, textBelow: t.top >= l.bottom - 2 };
            }));
            ok(rows.length >= 2, '단추가 있는 준비 줄', rows);
            const bad = rows.filter((r) => r.bw < 60 || r.bh > 48 || !r.sameRow || !r.textBelow);
            eq(bad, [], '찌그러지거나 자리가 어긋난 단추 (너비 60px 이상·한 줄 높이·이름과 같은 줄·설명은 아래)');
            ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '옆으로 넘치지 않음');
          } finally { await hub.put(`/api/ws/sample/weeks/${wk}`, { date: w.date }); }
        } finally { await page.setViewport({ width: 1280, height: 900 }); }
        noErrors('휴대폰 준비 목록');
      }],
      ['왼쪽 메뉴(휴대폰 크기): 메뉴는 접혀 있다가 [메뉴]로 펼치고, 고르면 다시 접힌다', async () => {
        await page.setViewport({ width: 390, height: 844 });
        try {
          await go('/?ws=sample');
          const shown = () => page.$eval('.side-nav', (x) => getComputedStyle(x).display !== 'none');
          eq(await shown(), false, '처음에는 접힘');
          await page.click('.side-toggle'); await sleep(100);
          eq(await shown(), true, '[메뉴]를 누르면 펼침');
          await page.evaluate(() => [...document.querySelectorAll('.side-nav a')].find((a) => a.textContent === '출석')?.click());
          await page.waitForFunction(() => location.pathname === '/people/attendance', { timeout: 5000 });
          await sleep(100);
          eq(await shown(), false, '고른 뒤 다시 접힘');
          ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '옆으로 넘치지 않음');
        } finally { await page.setViewport({ width: 1280, height: 900 }); }
        noErrors('휴대폰 메뉴');
      }],
      ['봉사 칸(예제): 이름 단추로만 바꿔도 닫기 전에 묻는다', async () => {
        await go('/admin/serve?ws=sample');
        await page.evaluate(() => document.querySelector('.serve-cell')?.click());
        await page.waitForSelector('.dialog .chip');
        await page.evaluate(() => document.querySelector('.dialog .chip')?.click());
        dialogsSeen.length = 0; dialogPlan.push(false);
        await page.evaluate(() => document.querySelector('.dialog-back')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
        await sleep(200);
        ok(dialogsSeen.some((m) => m.includes('저장하지 않은 입력')), '단추로 바꾼 뒤 닫기 전에 물어야 함', dialogsSeen);
        ok(await page.$('.dialog'), '[취소]하면 창이 그대로');
        dialogPlan.push(true);
        await clickText('닫기', '.dialog button');
        await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 3000 });
        noErrors('봉사 칸 닫기');
      }],
      ['주보 편집 저장 안 한 글(예제): 고치던 글이 있으면 닫기 전에 묻고, 저장 못 한 채 화면을 떠났다 다시 열면 그 글을 되살린다 (일부러 닫으면 버림)', async () => {
        const wk = await sampleWeek();
        await go(`/week/${wk}/outputs?ws=sample`);
        await clickText('주보 편집 (배치·글 고치기)');
        await waitText('주보 편집 ·');
        await page.evaluate(() => [...document.querySelectorAll('.bul-blocks li')].find((li) => li.innerText.includes('교회 소식'))?.querySelector('button:last-of-type')?.click());
        const ta = await page.waitForSelector('textarea[aria-label="교회 소식 이번 주 글"]');
        await ta.click(); await ta.evaluate((x) => x.select()); await page.keyboard.press('Backspace'); await ta.type('저장 안 한 광고 글');
        dialogsSeen.length = 0; dialogPlan.push(false);
        await clickText('닫기', '.dialog button');
        ok(dialogsSeen.some((m) => m.includes('저장하지 않은 입력')), '닫기 전에 물어야 함', dialogsSeen);
        ok(await page.$('textarea[aria-label="교회 소식 이번 주 글"]'), '[취소]하면 창이 그대로');
        await go(`/week/${wk}/outputs?ws=sample`);   // 저장하지 않고 화면을 떠남 (탭 닫기·새로 고침과 같음)
        await clickText('주보 편집 (배치·글 고치기)');
        await waitText('입력을 되살렸습니다');
        eq(await page.$eval('textarea[aria-label="교회 소식 이번 주 글"]', (x) => x.value), '저장 안 한 광고 글', '되살린 글');
        eq((await hub.get(`/api/ws/sample/weeks/${wk}/bulletin/blocks`)).data.blocks.find((b) => b.id === 'ann').text, null, '저장은 하지 않음');
        await clickText('닫기', '.dialog button');   // [확인] → 버림
        await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 3000 });
        await clickText('주보 편집 (배치·글 고치기)'); await waitText('주보 편집 ·'); await sleep(300);
        ok(!(await page.$('textarea[aria-label="교회 소식 이번 주 글"]')), '버리고 닫으면 다음에는 되살리지 않음');
        await clickText('닫기', '.dialog button');
        noErrors('주보 편집 저장 안 한 글');
      }],
      ['주보 분량(예제): 편집 창에 단·면마다 여유·넘침이 나오고, 저장하지 않은 긴 글도 미리보기에 바로 반영해 넘치는 칸에 ‘잘림’을 붙인다', async () => {
        await paperOn();
        const wk = await sampleWeek();
        await go(`/week/${wk}/outputs?ws=sample`);
        await clickText('주보 편집 (배치·글 고치기)');
        await waitText('주보 편집 ·');
        await page.waitForFunction(() => /왼쪽 단[\s\S]*여유 있음/.test(document.querySelector('.bul-fit')?.innerText || ''), { timeout: 15000 })
          .catch(async () => { throw new Error(`처음 분량이 나오지 않았습니다: ${await page.evaluate(() => document.querySelector('.bul-fit')?.innerText)}`); });
        await page.evaluate(() => [...document.querySelectorAll('.bul-blocks li')].find((li) => li.innerText.includes('교회 소식'))?.querySelector('button:last-of-type')?.click());
        const ta = await page.waitForSelector('textarea[aria-label="교회 소식 이번 주 글"]');
        const long = Array.from({ length: 70 }, (_, i) => `분량 시험 광고 ${i + 1}번째 줄입니다`).join('\n');
        await ta.evaluate((x, v) => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(x, v); x.dispatchEvent(new Event('input', { bubbles: true })); }, long);
        await page.waitForFunction(() => { const t = document.querySelector('.bul-fit')?.innerText || ''; return t.includes('저장하지 않은 글로') && /오른쪽 단[\s\S]*넘침 · 약 \d+줄/.test(t); }, { timeout: 15000 })
          .catch(async () => { throw new Error(`저장 전 글의 넘침이 나오지 않았습니다: ${await page.evaluate(() => document.querySelector('.bul-fit')?.innerText)}`); });
        has(await page.evaluate(() => [...document.querySelectorAll('.bul-blocks li')].find((li) => li.innerText.includes('교회 소식'))?.innerText || ''), '잘림', '넘치는 칸에 잘림 표시');
        eq((await hub.get(`/api/ws/sample/weeks/${wk}/bulletin/blocks`)).data.blocks.find((b) => b.id === 'ann').text, null, '미리보기만 하고 저장하지 않음');
        await clickText('닫기', '.dialog button');   // [확인] → 버림
        await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 3000 });
        noErrors('주보 분량');
      }],
      ['제미나이 연결(설정): AI 연결 칸에 API 키를 넣고 저장하면 연결됨으로 바뀌고 입력 칸은 비며, 지우면 다시 연결 안 됨', async () => {
        await go('/settings?ws=real');   // 예제 화면에서는 프로그램 전체 설정인 AI 키를 바꿀 수 없다 (예제 설정 점검 참고)
        await waitText('AI 연결');
        const gem = () => page.evaluate(() => [...document.querySelectorAll('.ai-list li')].find((li) => li.innerText.includes('제미나이'))?.innerText || '');
        has(await gem(), '연결 안 됨', '처음에는 연결 안 됨');
        const input = await page.$('input[aria-label="제미나이 API 키"]');
        await input.type('AIzaSy-ui_TEST.0123456789abcdefghij');
        await clickText('키 저장');
        await waitText('제미나이 API 키를 저장했습니다');
        has(await gem(), '연결됨', '저장하면 연결됨');
        eq(await page.$eval('input[aria-label="제미나이 API 키"]', (x) => x.value), '', '저장한 뒤 키 칸은 비움 (키를 다시 보여 주지 않음)');
        await clickText('키 지우기');   // 확인 창 [확인]
        await waitText('제미나이 API 키를 지웠습니다');
        has(await gem(), '연결 안 됨', '지우면 연결 안 됨');
        noErrors('제미나이 연결');
      }],
      ['주보 확정본(예제): 결과물 탭에서 [주보 확정]을 누르면 1차가 생기고, 표어를 바꾸면 ‘초안에 변경이 있습니다’가 나오며, 다시 확정하면 2차가 된다', async () => {
        const wk = await sampleWeek();
        const settings = (await hub.get('/api/ws/sample/bulletin')).data;
        try {
          await hub.put('/api/ws/sample/bulletin', { ...settings, paper: true });   // 확정본의 인쇄용 링크는 종이 주보를 켠 교회에만 보임
          await go(`/week/${wk}/outputs?ws=sample`);
          await clickText('주보 확정');
          await waitText('확정본 1차');
          await waitText('확정한 뒤 바뀐 내용이 없습니다');
          const href = await page.evaluate(() => [...document.querySelectorAll('.bul-final a')].find((a) => a.innerText === '인쇄용')?.getAttribute('href'));
          ok(href && href.includes('final=1'), '확정본 인쇄용 링크', href);
          await hub.put('/api/ws/sample/bulletin', { ...settings, motto: '화면시험 새 표어' });
          await go(`/week/${wk}/outputs?ws=sample`);
          await waitText('초안에 변경이 있습니다');
          await clickText('2차로 다시 확정');   // 확인 창 [확인]
          await waitText('확정본 2차');
          await waitText('확정한 뒤 바뀐 내용이 없습니다');
          noErrors('주보 확정본');
        } finally { await hub.put('/api/ws/sample/bulletin', settings); }
      }],
      ['이번 주 준비함 주보(예제): 준비함에 이번 주 주보 칸이 바로 보이고, [주보 편집]을 누르면 결과물 탭으로 가지 않고 그 자리에서 주보 편집 창이 열리며, [주보 수정]·[주보 꾸미기]도 열린다', async () => {
        // 예제에는 이번 주 예배가 없을 수 있어, 이번 주일 예배를 하나 만들었다가 끝나면 지운다
        const x = new Date(); x.setDate(x.getDate() + ((7 - x.getDay()) % 7));
        const sun = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
        const had = (await hub.get('/api/ws/sample')).data.weeks.some((w) => w.date === sun);
        const made = had ? null : (await hub.post('/api/ws/sample/weeks', { date: sun, name: '준비함 시험 예배' })).data.week?.id;
        try {
        await go('/?ws=sample');
        await waitText('📰 이번 주 주보');
        has(await page.evaluate(() => document.querySelector('.hero-bulletin')?.innerText || ''), '휴대폰 주보 보기', '준비함 주보 줄의 휴대폰 주보 단추');
        await clickText('주보 편집 (배치·글 고치기)', '.hero-bulletin button');
        await waitText('주보 편집 ·');
        ok(await page.$('.bul-preview iframe'), '주보 편집 미리보기가 열림');
        eq(new URL(page.url()).pathname, '/', '준비함에 그대로 있음');
        await clickText('닫기', '.dialog button');
        await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 5000 });
        await clickText('주보 수정', '.home-head button');
        await waitText('주보 편집 ·');
        await clickText('닫기', '.dialog button');
        await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 5000 });
        await clickText('주보 꾸미기', '.hero-bulletin button');
        await page.waitForSelector('.dialog .style-dot, .dialog .combo-grid', { timeout: 8000 });
        await clickText('닫기', '.dialog button');
        await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 5000 });
        } finally { if (made) await hub.del(`/api/ws/sample/weeks/${made}`); }
        noErrors('준비함 주보');
      }],
      ['주보 끌어 옮기기·바로 고치기(예제): 편집 창 미리보기에서 칸을 끌어 다른 단의 맨 위로 옮기면 배치가 저장되고, 칸을 누르면 그 자리에 글 상자가 떠서 고쳐 저장되며, 칸 글자 크기를 바꾸면 주보에 반영된다', async () => {
        await paperOn();
        const wk = await sampleWeek();
        const S = '/api/ws/sample';
        const settings = (await hub.get(`${S}/bulletin`)).data;
        const B = `${S}/weeks/${wk}/bulletin`;
        const frame = () => page.frames().find((x) => x.url().includes('bulletin?format=print') && x.url().includes('edit=1'));
        const inFrame = async (fn, arg, timeout = 8000) => {
          const end = Date.now() + timeout; let v;
          while (Date.now() < end) { const f = frame(); v = f ? await f.evaluate(fn, arg).catch(() => null) : null; if (v) return v; await sleep(200); }
          throw new Error('편집 미리보기에서 기대한 것을 찾지 못했습니다');
        };
        // 미리보기 안 좌표 → 화면 좌표 (미리보기는 줄여서 보임)
        const toPage = async (p) => { const el = await page.$('.bul-preview iframe'); const bx = await el.boundingBox(); const k = bx.width / 1120; return { x: bx.x + p.x * k, y: bx.y + p.y * k }; };
        try {
          const ann0 = settings.layout.find((x) => x.id === 'ann');
          await hub.put(`${S}/bulletin`, { ...settings, layout: settings.layout.map((x) => (x.id === 'ann' ? { ...x, on: true } : x)) });
          await go(`/week/${wk}/outputs?ws=sample`);
          await clickText('주보 편집 (배치·글 고치기)');
          await waitText('주보 편집 ·');
          await waitText('칸을 끌어');
          // 교회 소식 칸을 다른 단의 첫 칸 위로 끌어 놓기
          const pos = await inFrame(() => {
            if (!document.body.classList.contains('bul-editing')) return null;
            const cols = [...document.querySelectorAll('.sheet>div')];
            const sec = document.querySelector('section[data-b="ann"]'); if (!sec) return null;
            const from = cols.findIndex((c) => c.contains(sec)), other = cols[1 - from];
            const first = other.querySelector('section[data-b]'); if (!first) return null;
            const a = sec.getBoundingClientRect(), b = first.getBoundingClientRect();
            return { from: from ? 'R' : 'L', to: from ? 'L' : 'R', before: first.dataset.b, src: { x: a.left + 30, y: a.top + 12 }, dst: { x: b.left + 40, y: b.top + 4 } };
          });
          const p1 = await toPage(pos.src), p2 = await toPage(pos.dst);
          await page.mouse.move(p1.x, p1.y); await page.mouse.down();
          await page.mouse.move(p1.x + 20, p1.y + 20, { steps: 4 }); await page.mouse.move(p2.x, p2.y, { steps: 12 }); await sleep(100);
          await page.mouse.up();
          await waitText('배치를 저장했습니다');
          const l1 = (await hub.get(`${S}/bulletin`)).data.layout;
          eq(l1.find((x) => x.id === 'ann').col, pos.to, '끌어 놓은 단');
          eq(l1.findIndex((x) => x.id === 'ann') + 1, l1.findIndex((x) => x.id === pos.before), '끌어 놓은 칸 바로 뒤가 원래 첫 칸');
          const html = (await hub.get(`${B}?format=print`)).data;
          ok(html.indexOf('data-b="ann"') < html.indexOf(`data-b="${pos.before}"`), '주보에서도 교회 소식이 그 칸 앞', pos);
          // 칸을 누르면 그 자리에서 고치기
          const c = await inFrame(() => { const r = document.querySelector('section[data-b="ann"]')?.getBoundingClientRect(); return r && r.top > 0 ? { x: r.left + 30, y: r.top + 12 } : null; });
          const pc = await toPage(c);
          await page.mouse.click(pc.x, pc.y);
          const ta = await page.waitForSelector('.bul-inline textarea[aria-label="교회 소식 바로 고치기 글"]', { timeout: 5000 });
          await ta.click({ clickCount: 3 }); await page.keyboard.press('Backspace'); await ta.type('미리보기에서 바로 고친 광고');
          await page.evaluate(() => [...document.querySelectorAll('.bul-inline button')].find((b) => b.innerText.trim() === '저장')?.click());
          await waitText('이 예배 주보에 저장했습니다');
          await inFrame(() => document.body.innerText.includes('미리보기에서 바로 고친 광고') || null);
          ok(!(await page.$('.bul-inline')), '저장하면 글 상자가 닫힘');
          // 칸 글자 크기
          await page.select('select[aria-label="교회 소식 글자 크기"]', 'xl');
          await waitText('배치를 저장했습니다');
          await inFrame(() => document.querySelector('section[data-b="ann"].xl') || null);
          eq((await hub.get(`${S}/bulletin`)).data.layout.find((x) => x.id === 'ann').size, 'xl', '저장된 교회 소식 글자 크기');
          ok(ann0, '교회 소식 칸이 있음');
          await clickText('닫기', '.dialog button');
        } finally {
          await hub.put(`${S}/bulletin`, settings);
          const cur = (await hub.get(`${B}/blocks`)).data.blocks.find((x) => x.id === 'ann');
          if (cur?.text !== null) await hub.put(`${B}/blocks`, { id: 'ann', text: null });
        }
        noErrors('주보 끌어 옮기기');
      }],
      ['주보 표지 사진(예제): 고정 정보에서 표지 사진을 넣고 저장하면 접는 4면 표지 전체를 사진이 덮고 글자는 흰색으로 얹히며, 2단 맨 위에도 사진 띠가 들어가고 넘치지 않는다', async () => {
        await paperOn();
        const wk = await sampleWeek();
        const S = '/api/ws/sample';
        const settings = (await hub.get(`${S}/bulletin`)).data;
        const png = path.join(files, '표지사진.png');
        fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
        try {
          await go(`/week/${wk}/outputs?ws=sample`);
          await clickText('주보 고정 정보');
          const input = await page.waitForSelector('input[aria-label="표지 사진 파일"]');
          await input.uploadFile(png);
          await page.waitForSelector('img.cover-thumb', { timeout: 15000 });
          await page.evaluate(() => [...document.querySelectorAll('.dialog button.primary')].find((b) => b.innerText.trim() === '저장')?.click());
          await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 5000 });
          const id = (await hub.get(`${S}/bulletin`)).data.coverPhoto;
          ok(/^[a-f0-9]{16}$/.test(id || ''), '표지 사진이 저장됨', id);
          const p2 = await browser.newPage();
          try {
            await p2.goto(U(`${S}/weeks/${wk}/bulletin?format=fold4`), { waitUntil: 'load' }); await sleep(200);
            const c = await p2.evaluate(() => {
              const cv = document.querySelector('.cover.pc'), bg = cv?.querySelector('img.cover-bg');
              if (!cv || !bg) return null;
              const a = cv.getBoundingClientRect(), b = bg.getBoundingClientRect(), face = cv.parentElement.getBoundingClientRect();
              return { cover: [Math.round(a.width), Math.round(a.height)], img: [Math.round(b.width), Math.round(b.height)], face: [Math.round(face.width), Math.round(face.height)], color: getComputedStyle(cv.querySelector('.church')).color, adjust: getComputedStyle(cv).printColorAdjust || getComputedStyle(cv).webkitPrintColorAdjust, fit: (window.__fit || []).filter((x) => x.status === 'over').map((x) => x.name) };
            });
            ok(c, '4면 표지에 사진 표지');
            eq(c.img, c.cover, '사진이 표지 전체를 덮음');
            ok(Math.abs(c.cover[0] - c.face[0]) <= 1 && Math.abs(c.cover[1] - c.face[1]) <= 1, '표지가 1면 전체', c);
            eq(c.color, 'rgb(255, 255, 255)', '표지 글자는 흰색');
            eq(c.adjust, 'exact', '인쇄할 때도 바탕·사진을 그대로 찍음');
            eq(c.fit, [], '4면 넘침 없음');
            await p2.goto(U(`${S}/weeks/${wk}/bulletin?format=print`), { waitUntil: 'load' }); await sleep(200);
            const h = await p2.evaluate(() => ({ band: !!document.querySelector('header.pc img.cover-bg'), fit: (window.__fit || []).filter((x) => x.status === 'over').map((x) => x.name) }));
            eq(h, { band: true, fit: [] }, '2단 맨 위 사진 띠, 넘침 없음');
          } finally { await p2.close(); }
        } finally { await hub.put(`${S}/bulletin`, settings); }
        noErrors('주보 표지 사진');
      }],
      ['주보 사진(예제): 주보 편집의 사진·포스터 칸에서 사진 파일을 고르면 크기를 줄여 올리고 미리보기에 나오며, 빼면 사라진다', async () => {
        await paperOn();
        const wk = await sampleWeek();
        const png = path.join(files, '행사사진.png');
        fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
        await go(`/week/${wk}/outputs?ws=sample`);
        await clickText('주보 편집 (배치·글 고치기)');
        await waitText('주보 편집 ·');
        await page.evaluate(() => [...document.querySelectorAll('.bul-blocks li')].find((li) => li.innerText.includes('사진·포스터'))?.querySelector('button:last-of-type')?.click());
        const input = await page.waitForSelector('input[aria-label="주보 사진 파일"]');
        await input.uploadFile(png);
        await waitText('사진을 이번 주 주보에 넣었습니다', 15000);
        const B = `/api/ws/sample/weeks/${wk}/bulletin`;
        const img = (await hub.get(`${B}/blocks`)).data.blocks.find((b) => b.id === 'photo').img;
        ok(/^[a-f0-9]{16}$/.test(img || ''), '사진이 저장됨', img);
        await page.waitForFunction(() => !!document.querySelector('iframe[title="주보 미리보기"]')?.contentDocument?.querySelector('section.photo img'), { timeout: 15000 })
          .catch(() => { throw new Error('미리보기에 사진이 나오지 않았습니다'); });
        ok(await page.$('.bul-photo img'), '편집 창에 사진 작게 보임');
        await clickText('사진 빼기', '.dialog button');
        await waitText('사진을 뺐습니다');
        eq((await hub.get(`${B}/blocks`)).data.blocks.find((b) => b.id === 'photo').img, null, '빼면 저장된 사진 없음');
        await clickText('닫기', '.dialog button');
        await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 3000 });
        noErrors('주보 사진');
      }],
      ['주보 사진 여러 장(예제): 사진·포스터 칸에서 사진 세 장을 한 번에 고르면 모두 들어가 미리보기에 격자로 나오고, ← 로 순서를 바꾸고 한 장만 뺄 수 있다', async () => {
        await paperOn();
        const wk = await sampleWeek();
        const B = `/api/ws/sample/weeks/${wk}/bulletin`;
        // 화면이 사진을 줄여 다시 저장하므로, 색이 서로 다른 사진 세 장을 만든다
        const datas = await page.evaluate(() => ['#c0392b', '#2e86c1', '#27ae60'].map((c) => { const k = document.createElement('canvas'); k.width = 40; k.height = 30; const g = k.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 40, 30); return k.toDataURL('image/png'); }));
        const pngs = datas.map((d, i) => { const f = path.join(files, `여러장${i + 1}.png`); fs.writeFileSync(f, Buffer.from(d.split(',')[1], 'base64')); return f; });
        try {
          await go(`/week/${wk}/outputs?ws=sample`);
          await clickText('주보 편집 (배치·글 고치기)');
          await waitText('주보 편집 ·');
          await page.evaluate(() => [...document.querySelectorAll('.bul-blocks li')].find((li) => li.innerText.includes('사진·포스터'))?.querySelector('button:last-of-type')?.click());
          const input = await page.waitForSelector('input[aria-label="주보 사진 파일"]');
          await input.uploadFile(...pngs);
          await waitText('사진 3장을 이번 주 주보에 넣었습니다', 15000);
          const first = (await hub.get(`${B}/blocks`)).data.blocks.find((b) => b.id === 'photo').imgs;
          eq(first.length, 3, '세 장 저장');
          await page.waitForFunction(() => document.querySelector('iframe[title="주보 미리보기"]')?.contentDocument?.querySelectorAll('section.photo .pics img').length === 3, { timeout: 15000 })
            .catch(() => { throw new Error('미리보기에 사진 세 장이 격자로 나오지 않았습니다'); });
          eq(await page.$$eval('.bul-photos img', (x) => x.length), 3, '편집 창에 세 장 작게 보임');
          await page.click('button[aria-label="사진 2 앞으로"]');
          await waitText('사진 순서를 바꿨습니다');
          eq((await hub.get(`${B}/blocks`)).data.blocks.find((b) => b.id === 'photo').imgs, [first[1], first[0], first[2]], '2번 사진이 맨 앞으로');
          await clickText('사진 빼기', '.bul-photos button');
          await waitText('사진을 뺐습니다');
          eq((await hub.get(`${B}/blocks`)).data.blocks.find((b) => b.id === 'photo').imgs, [first[0], first[2]], '맨 앞 한 장만 빠짐');
          await clickText('닫기', '.dialog button');
          await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 3000 });
        } finally { await hub.put(`${B}/blocks`, { id: 'photo', img: null }); }
        noErrors('주보 사진 여러 장');
      }],
      ['잠금: 설정에서 켜고 🔒 잠그기를 누르면 성도·재정이 잠금 화면이 되고, 암호를 넣으면 열린다', async () => {
        await go('/settings?ws=real');
        await waitText('잠금 (성도·재정·행정)');
        const set = async (label, v) => { const el = await page.$(`input[aria-label="${label}"]`); await el.click({ clickCount: 3 }); await el.type(v); };
        await set('새 잠금 암호', '1357'); await set('새 잠금 암호 확인', '1357');
        await clickText('잠금 켜기');
        await waitText('잠금을 켰습니다');
        await clickText('🔒 잠그기');
        await go('/people?ws=real');
        await waitText('성도 자료는 잠겨 있습니다');
        await go('/finance?ws=real');
        await waitText('재정 자료는 잠겨 있습니다');
        const pin = await page.$('input[aria-label="잠금 암호"]');
        await pin.type('9999'); await clickText('열기');
        await waitText('잠금 암호가 맞지 않습니다');
        await pin.type('1357'); await clickText('열기');
        await waitText('수입·지출 입력');
        await go('/people?ws=real');
        await waitText('성도 추가');   // 한 번 풀면 성도도 열림
        // 끄기 (다른 점검에 영향 없게)
        await go('/settings?ws=real');
        await set('지금 잠금 암호', '1357');
        await clickText('잠금 끄기');
        await waitText('잠금을 껐습니다');
        errors = errors.filter((e) => !/status of 4(23|03)/.test(e));   // 잠긴 자료를 부를 때 나오는 423·403 은 정상
        noErrors('잠금');
      }],
      ['자막 탭(예제): 예배 정보를 바꾸면 자막 탭에서 장마다 글이 펼쳐져 보이고, 접었다 펼 수 있다', async () => {
        const wk = await sampleWeek();
        const W = `/api/ws/sample/weeks/${wk}`;
        const w0 = (await hub.get(W)).data.week;
        try {
          await hub.put(W, { sermonTitle: '화면 자막 점검 설교', announcements: ['화면 자막 점검 광고'] });
          await go(`/week/${wk}/subs?ws=sample`);
          await waitText('예배 순서와 자막');
          await waitText('화면 자막 점검 설교');   // 말씀 선포 자막이 처음부터 펼쳐져 있다
          await waitText('화면 자막 점검 광고');
          await waitText('예배 정보: 설교 제목');
          const opened = () => page.evaluate(() => document.querySelectorAll('ol.slide-peek').length);
          const n0 = await opened();
          ok(n0 >= 3, '예배 정보에서 채우는 자막은 펼쳐져 있음', n0);
          await clickText('모두 펼치기');
          const total = await page.evaluate(() => document.querySelectorAll('ol.order > li').length);
          await page.waitForFunction((t) => document.querySelectorAll('ol.slide-peek').length === t, { timeout: 5000 }, total);
          await clickText('모두 접기');
          await page.waitForFunction(() => document.querySelectorAll('ol.slide-peek').length === 0, { timeout: 5000 });
          ok(!(await page.evaluate(() => document.body.innerText.includes('화면 자막 점검 설교'))), '접으면 자막 글이 숨음');
          noErrors('자막 탭');
        } finally {
          await hub.put(W, { sermonTitle: w0.sermonTitle, announcements: w0.announcements });
        }
      }],
      ['찬양 콘티(예제): music sheet 공유 링크를 넣고 가져오기 → 곡 목록이 보이고, 예배송출 자막에 넣기 → 이번 주 찬양에 들어간다', async () => {
        await go(`/week/${await sampleWeek()}/setlist?ws=sample`);
        await waitText('라온 music sheet에서 가져오기');
        const input = await page.$('input[aria-label="music sheet 공유 링크"]');
        await input.click({ clickCount: 3 }); await input.type(ms.link('opentoken1'));
        await clickText('가져오기');
        await waitText('화면시험 새 노래'); await waitText('Intro → V1 → C → V1 → C ×2');
        await clickText('예배송출 자막에 넣기');
        await waitText('예배송출 콘티에 2곡을 넣었습니다');
        const list = await page.evaluate(() => document.querySelector('ol.setlist')?.innerText || '');
        ok(list.indexOf('화면시험 새 노래') >= 0 && list.indexOf('화면시험 새 노래') < list.indexOf('은혜의 강'), '이번 주 찬양에 music sheet 순서대로', list.slice(0, 200));
        noErrors('music sheet 가져오기');
      }],
      ['잠금: 성도만 잠그면 재정·행정은 열리고 성도 정보만 가려졌다고 알려 주며, 풀어 둔 성도 명부도 자리를 비워 다시 잠기면 화면에서 곧바로 가려진다', async () => {
        // 다시 잠기는 시간을 2.5초로 줄인 시험 서버 (실제로는 설정한 분 단위)
        const h2 = await startHub({ name: 'ui-lock', env: { LOCK_IDLE_MS: '2500' } });
        const p2 = await browser.newPage();
        const errs = [];
        p2.on('pageerror', (e) => errs.push(String(e.message)));
        try {
          await h2.put('/api/ws/real/church', { name: '잠금시험교회', pastor: '시험 목사' });
          await h2.post('/api/ws/real/members', { name: '잠금시험성도' });
          expectStatus(await h2.put('/api/ws/real/lock', { pin: '1234', areas: ['people'], idleMin: 1 }), 200, '성도만 잠그기');
          // 재정·행정: 잠금 화면이 아니라 화면이 열리고, 성도 정보만 가려졌다고 알린다
          for (const [p, title] of [['/finance', '재정'], ['/admin', '행정']]) {
            await p2.goto(`${h2.base}${p}?ws=real`, { waitUntil: 'networkidle0' });
            await p2.waitForFunction(() => /성도 정보가 잠겨 있어/.test(document.body.innerText), { timeout: 8000 }).catch(() => { throw new Error(`${title}: 성도만 잠갔는데 안내가 나오지 않았습니다`); });
            ok(!(await p2.$('input[aria-label="잠금 암호"]')), `${title} 화면이 잠금 화면으로 막히면 안 됨`);
          }
          // 성도: 잠금 화면 → 풀면 명부가 보임 → 손대지 않고 기다리면 화면도 잠금 화면으로
          await p2.goto(`${h2.base}/people?ws=real`, { waitUntil: 'networkidle0' });
          await p2.waitForSelector('input[aria-label="잠금 암호"]');
          await p2.type('input[aria-label="잠금 암호"]', '1234'); await p2.keyboard.press('Enter');
          await p2.waitForFunction(() => document.body.innerText.includes('잠금시험성도'), { timeout: 8000 });
          await p2.waitForFunction(() => !!document.querySelector('input[aria-label="잠금 암호"]') && !document.body.innerText.includes('잠금시험성도'), { timeout: 8000, polling: 200 })
            .catch(() => { throw new Error('다시 잠긴 뒤에도 화면에 성도 이름이 남아 있습니다'); });
          eq(errs, [], '화면 오류');
        } finally { await p2.close(); await h2.stop(); }
      }],
      ['자료 손상 복구: 우리 교회 자료 파일이 깨졌으면 처음 설정 대신 복구 화면이 나오고, 백업을 골라 되살리면 자료가 열린다', async () => {
        const h2 = await startHub({ name: 'ui-broken', prepare: (d) => {
          fs.writeFileSync(path.join(d, 'real.json'), '{"church":{"name":"깨');
          fs.mkdirSync(path.join(d, 'backups'));
          fs.writeFileSync(path.join(d, 'backups', 'real-2026-01-01.json'), JSON.stringify({ version: 1, church: { name: '복구시험교회', pastor: '' }, weeks: {}, members: {} }));
        } });
        const p2 = await browser.newPage();
        const errs = [];
        p2.on('pageerror', (e) => errs.push(String(e.message)));
        p2.on('console', (m) => { if (m.type() === 'error' && !/status of 503/.test(m.text())) errs.push(m.text()); });
        p2.on('dialog', (d) => d.accept());
        try {
          await p2.goto(`${h2.base}/?ws=real`, { waitUntil: 'networkidle0' });
          await p2.waitForFunction(() => document.body.innerText.includes('자료 파일을 읽지 못했습니다'), { timeout: 10000 }).catch(() => { throw new Error('복구 화면이 나오지 않았습니다'); });
          const text = await p2.evaluate(() => document.body.innerText);
          has(text, '복구시험교회', '고를 수 있는 백업과 그 안의 교회 이름');
          has(text, 'real.json.broken-', '깨진 파일을 보관한 이름');
          ok(!text.includes('우리 교회로 시작하기'), '처음 설정 화면이 아님', text.slice(0, 200));
          const clicked = await p2.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => x.innerText.includes('이 백업으로 되살리기')); b?.click(); return !!b; });
          ok(clicked, '[이 백업으로 되살리기] 단추');
          await p2.waitForFunction(() => document.querySelector('.brand small')?.textContent === '복구시험교회' && !document.querySelector('.recovery'), { timeout: 15000 })
            .catch(async () => { throw new Error(`되살린 뒤 자료가 열리지 않았습니다: ${(await p2.evaluate(() => document.body.innerText)).slice(0, 300)}`); });
          eq(errs, [], '복구 화면 오류');
        } finally { await p2.close(); await h2.stop(); }
      }],
      ['모든 화면이 오류 없이 열린다 (위 메뉴 · 예배 탭 · 성도·재정·행정 탭)', async () => {
        const wk = await sampleWeek();
        const pages = [['/', '이번 주'], [`/week/${wk}/info`, '예배 정보'], [`/week/${wk}/setlist`, '콘티'], [`/week/${wk}/subs`, '자막'], [`/week/${wk}/outputs`, '준비 상태'], [`/week/${wk}/after`, '설교 후 자료'],
          ['/people/list', '성도'], ['/people/visits', '심방'], ['/people/attendance', '출석'], ['/finance/ledger', '재정'], ['/finance/report', '보고서'], ['/finance/receipts', '영수증'], ['/finance/settings', '항목'],
          ['/admin/calendar', '일정'], ['/admin/minutes', '회의록'], ['/admin/serve', '봉사'], ['/admin/certs', '증명서'], ['/songs', '찬양 자료'], ['/apps', '프로그램'], ['/settings', '설정'], ['/guide', '사용설명서']];
        const bad = [];
        for (const [p, t] of pages) {
          await go(`${p}${p.includes('?') ? '&' : '?'}ws=sample`);
          const text = await page.evaluate(() => document.body.innerText);
          if (!text.includes(t)) bad.push(`${p}: "${t}" 없음`);
          const e = errors.filter((x) => !/Failed to load resource: the server responded with a status of 404/.test(x) || !/favicon/.test(x)); errors = [];
          if (e.length) bad.push(`${p}: 화면 오류 ${e[0]}`);
        }
        eq(bad, [], '문제가 있는 화면');
      }],
    ]);
  } finally {
    await browser.close().catch(() => {});
    await hub.stop(); await gh.close(); await ms.close();
    fs.rmSync(files, { recursive: true, force: true });
    fs.rmSync(profile, { recursive: true, force: true });
  }
}
