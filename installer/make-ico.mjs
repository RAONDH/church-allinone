#!/usr/bin/env node
// 윈도우 아이콘(public/app.ico) 만들기: 프로그램 아이콘(public/icon.svg — 휴대폰 '홈 화면에 추가'와 같은 그림)을 여러 크기 PNG 로 찍어 ICO 하나에 담는다.
// 로고를 바꿨을 때만 다시 돌린다:  node installer/make-ico.mjs   (크롬 필요)
// 만든 public/app.ico 는 화면 빌드(dist/app.ico)와 업데이트 묶음에 함께 들어가고,
// 윈도우에서 켜질 때 바탕화면·시작 메뉴 바로 가기의 아이콘으로 쓴다 (server/winShortcut.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const HUB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIZES = [16, 24, 32, 48, 64, 128, 256];
const chrome = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome'].filter(Boolean).find((p) => fs.existsSync(p));
if (!chrome) { console.error('크롬을 찾지 못했습니다 (CHROME_PATH 로 알려 주세요)'); process.exit(1); }

const svg = fs.readFileSync(path.join(HUB, 'public', 'icon.svg'), 'utf8');
const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
const pngs = [];
try {
  const page = await browser.newPage();
  for (const s of SIZES) {
    await page.setViewport({ width: s, height: s, deviceScaleFactor: 1 });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${s}" height="${s}" `)}</body></html>`);
    pngs.push(Buffer.from(await page.screenshot({ type: 'png', omitBackground: true, clip: { x: 0, y: 0, width: s, height: s } })));
  }
} finally { await browser.close(); }

// ICO = 머리(6바이트) + 그림마다 목록(16바이트) + PNG 그대로 (윈도우 비스타 이후 PNG 를 담은 ICO 를 읽음)
export function packIco(images) {
  const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let off = 6 + dir.length;
  images.forEach(({ size, png }, i) => {
    const d = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, d); dir.writeUInt8(size >= 256 ? 0 : size, d + 1);   // 256 은 0 으로 적는다
    dir.writeUInt8(0, d + 2); dir.writeUInt8(0, d + 3); dir.writeUInt16LE(1, d + 4); dir.writeUInt16LE(32, d + 6);
    dir.writeUInt32LE(png.length, d + 8); dir.writeUInt32LE(off, d + 12);
    off += png.length;
  });
  return Buffer.concat([head, dir, ...images.map((x) => x.png)]);
}
const ico = packIco(SIZES.map((size, i) => ({ size, png: pngs[i] })));
fs.writeFileSync(path.join(HUB, 'public', 'app.ico'), ico);
console.log(`✓ public/app.ico (${SIZES.join('·')}px, ${ico.length} 바이트)`);
