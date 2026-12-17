// 주보 점검: 설교 요약 꺼내기, 이번 주 글 길이 (임시 자료만 씀)
import { describe, expect, it } from 'vitest';
// @ts-ignore 서버 모듈은 JS
import { summaryParts, cleanWeekBlock, WEEK_BLOCK_MAX, outlined, bulletinData, bulletinHtml, cleanBulletinSettings } from '../server/bulletin.mjs';

describe('주보', () => {
  it('설교 요약: 첫머리의 제목·본문 줄만 빼고, 가운데점(·)이 든 본문 문장은 그대로 둔다', () => {
    const md = '# 주보용 설교 요약\n\n목자 · 시편 23:1-6\n\n하나님은 우리의 목자이십니다.\n은혜 · 감사 · 실천을 함께 나눕니다.\n\n라온교회 | 2026-11-22\n\n## 핵심 문장\n\n> 부족함이 없습니다';
    const p = summaryParts(md);
    expect(p.body).toBe('하나님은 우리의 목자이십니다.\n은혜 · 감사 · 실천을 함께 나눕니다.');
    expect(p.key).toBe('부족함이 없습니다');
  });
  it('이번 주 글: 정한 길이를 넘으면 잘라 저장하지 않고 알려 준다', () => {
    expect(cleanWeekBlock({ id: 'ann', text: '가'.repeat(5331) })?.text?.length).toBe(5331);
    expect(() => cleanWeekBlock({ id: 'ann', text: '가'.repeat(WEEK_BLOCK_MAX + 1) })).toThrow(/자까지/);
  });
});

describe('주보 꾸미기', () => {
  it('기본 스타일 26가지는 모두 거르기를 그대로 통과한다 (빠지는 설정 없음, 이름 중복 없음)', async () => {
    const { THEMES, cleanCss } = await import('../server/bulletinStyle.mjs');
    expect(Object.keys(THEMES).length).toBe(26);
    const names = Object.values(THEMES).map((t: any) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const [id, t] of Object.entries(THEMES) as [string, any][]) {
      const r = cleanCss(t.css);
      expect({ id, dropped: r.dropped, same: r.css.replace(/\s/g, '') === t.css.replace(/\s/g, '') }).toEqual({ id, dropped: 0, same: true });
    }
  });
});

describe('주보 그림 정리', () => {
  it('표지 사진·로고로 쓰는 그림은 오래되어도 지우지 않고, 아무 데도 안 쓰는 오래된 그림만 지운다', async () => {
    const { pruneImages } = await import('../server/bulletin.mjs');
    const old = Date.now() - 2 * 3600e3;
    const db: any = { bulletin: { logo: 'a'.repeat(16), coverPhoto: 'b'.repeat(16) }, weeks: {}, bulletinImages: { ['a'.repeat(16)]: { at: old }, ['b'.repeat(16)]: { at: old }, ['c'.repeat(16)]: { at: old }, ['d'.repeat(16)]: { at: Date.now() } } };
    pruneImages(db);
    expect(Object.keys(db.bulletinImages).sort()).toEqual(['a'.repeat(16), 'b'.repeat(16), 'd'.repeat(16)]);
  });
  it('사진·포스터 칸에 넣은 여러 장은 모두 지우지 않는다 (예전 자료의 한 장도)', async () => {
    const { pruneImages } = await import('../server/bulletin.mjs');
    const old = Date.now() - 2 * 3600e3, id = (c: string) => c.repeat(16);
    const db: any = { bulletin: {}, weeks: { w1: { bulletin: { blocks: { photo: { img: id('a'), imgs: [id('a'), id('b'), id('c')] } } } }, w2: { bulletin: { blocks: { photo: { img: id('d') } } } } }, bulletinImages: Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((c) => [id(c), { at: old }])) };
    pruneImages(db);
    expect(Object.keys(db.bulletinImages).sort()).toEqual(['a', 'b', 'c', 'd'].map(id));
  });
});

describe('휴대폰 주보 읽기 편하게', () => {
  const make = (text: string) => {
    const week = { id: 'w1', date: '2026-12-20', name: '주일 예배', announcements: ['성탄 예배'], bulletin: { blocks: { summary: { text } } } };
    return bulletinData({ db: { church: { name: '시험교회' }, bulletin: {}, after: {} }, week, order: [] });
  };
  it('번호 붙은 줄: 큰 번호(1. 가.)와 작은 번호(1) (1) 가))를 나눠 가지런히 놓고, 번호 없는 글은 그대로 둔다', () => {
    const h = outlined('1. 첫째\n  1) 작은 번호\n(2) 괄호 번호\n이어지는 글\n\n가. 한글 번호');
    expect({
      big: (h.match(/class="ol1"/g) || []).length, small: (h.match(/class="ol2"/g) || []).length,
      plain: h.includes('<p class="olp">이어지는 글</p>'), gap: h.includes('olgap'), num: h.includes('<b class="on">1.</b><span>첫째</span>'),
    }).toEqual({ big: 2, small: 2, plain: true, gap: true, num: true });
    expect(outlined('번호 없는 글\n<b>굵게</b>')).toBe('<p>번호 없는 글<br>&lt;b&gt;굵게&lt;/b&gt;</p>');
  });
  it('글자 크기 단추(가-·가+)는 휴대폰 주보에만 있고, 종이 주보(2단·접는 4면)와 편집 창에는 없다. 종이 주보의 설교 요약 모양은 그대로', () => {
    const d = make('1. 첫째\n2. 둘째');
    const mobile = bulletinHtml(d, 'mobile'), edit = bulletinHtml(d, 'mobile', { edit: true });
    const print = bulletinHtml(d, 'print'), fold = bulletinHtml(d, 'fold4');
    expect({ mobile: mobile.includes('class="fs"'), edit: edit.includes('class="fs"'), print: print.includes('class="fs"'), fold: fold.includes('class="fs"') })
      .toEqual({ mobile: true, edit: false, print: false, fold: false });
    expect({ mobileOl: mobile.includes('class="ol1"'), printOl: print.includes('class="ol1"'), foldOl: fold.includes('class="ol1"'), printText: print.includes('1. 첫째<br>2. 둘째') })
      .toEqual({ mobileOl: true, printOl: false, foldOl: false, printText: true });
  });
});

describe('접는 4면 소책자 모양·뜯어서 내는 카드 (스마트 주보에서 가져옴)', () => {
  const make = (bulletin: any) => bulletinData({ db: { church: { name: '시험교회', pastor: '홍길동' }, bulletin, after: {} }, week: { id: 'w1', date: '2026-12-20', name: '주일 예배', sermonTitle: '기다림 끝에 오신 빛', passage: '이사야 9:1-7', announcements: ['성탄 예배'] }, order: [] });
  it('기본은 지금 모양(테두리 표지)이고 카드는 꺼져 있다. 모르는 모양 값은 기본으로', () => {
    const s = cleanBulletinSettings({});
    expect({ fold: s.foldStyle, card: s.showCard, title: s.cardTitle, odd: cleanBulletinSettings({ foldStyle: 'x' }).foldStyle }).toEqual({ fold: 'basic', card: false, title: '마음으로 드리는 고백', odd: 'basic' });
    const h = bulletinHtml(make({ paper: true }), 'fold4');
    expect({ cover: h.includes('<div class="cover">'), booklet: h.includes('class="cover2"'), head: h.includes('class="fhead"'), memo: h.includes("m.className='memo'"), card: h.includes('data-b="card"') })
      .toEqual({ cover: true, booklet: false, head: false, memo: false, card: false });
  });
  it('소책자: 큰 제목 표지(마지막 낱말에 색)·면마다 머리줄과 꼬리줄(쪽 번호)·남는 자리 메모 줄, 줄간격 자동 채우기는 쓰지 않는다', () => {
    const h = bulletinHtml(make({ paper: true, foldStyle: 'booklet', autoFill: true }), 'fold4');
    expect({
      title: h.includes('기다림 끝에 오신 <span class="acc">빛</span>'), heads: (h.match(/class="fhead"/g) || []).length, foots: (h.match(/class="ffoot"/g) || []).length,
      pageNo: h.includes('<b class="fno">3</b>'), memo: h.includes("m.className='memo'"), noAutoFill: h.includes('if(false)for(const p of parts)'),
    }).toEqual({ title: true, heads: 3, foots: 3, pageNo: true, memo: true, noAutoFill: true });
  });
  it('뜯어서 내는 카드: 켜면 종이 주보에 절취선과 적을 칸이 들어가고, 휴대폰 주보에는 들어가지 않는다', () => {
    const d = make({ paper: true, showCard: true, cardTitle: '새가족 카드', cardItems: '이름 | 연락처\n기도 제목' });
    const fold = bulletinHtml(d, 'fold4'), print = bulletinHtml(d, 'print'), mobile = bulletinHtml(d, 'mobile');
    expect({ fold: fold.includes('✂ 절취선') && fold.includes('<h3>새가족 카드</h3>'), fields: (fold.match(/<span><b>/g) || []).length, print: print.includes('data-b="card"'), mobile: mobile.includes('data-b="card"') })
      .toEqual({ fold: true, fields: 2, print: true, mobile: false });
  });
});
