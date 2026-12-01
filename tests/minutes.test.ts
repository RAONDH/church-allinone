import { describe, expect, it } from 'vitest';
// @ts-ignore 서버 모듈은 JS
import { parseMinutesJson, minutesPrompt, sampleMinutes } from '../server/minutes-ai.mjs';

describe('회의록 정리', () => {
  it('AI 답을 회의록 칸으로', () => {
    const r = parseMinutesJson('```json\n{"title":"제직회","summary":"1. 재정 보고","decisions":["1) 예산 통과","성탄 행사"],"todos":[{"who":"박집사","what":"업체 연락","when":"이번 주"},{"who":"","what":"","when":""}],"attendees":"5명"}\n```');
    expect(r.decisions).toBe('1. 예산 통과\n2. 성탄 행사');
    expect(r.todos).toBe('- [박집사] 업체 연락 (이번 주)');
    expect(r.content).toBe('1. 재정 보고');
  });
  it('형식이 틀리면 알려 준다', () => { expect(() => parseMinutesJson('죄송합니다')).toThrow(); });
  it('지시문에 녹취록과 지어내지 말라는 규칙이 들어간다', () => {
    const p = minutesPrompt({ church: '예제교회', meeting: '당회', date: '2026-11-15', attendees: '', transcript: '[00:00:01] 안녕하세요' });
    expect(p.system).toContain('지어내지 않습니다');
    expect(p.prompt).toContain('[00:00:01] 안녕하세요');
    expect(sampleMinutes().todos).toContain('난방기');
  });
});

// @ts-ignore 서버 모듈은 JS
import { addNewMeetings, DEFAULT_MEETINGS, cleanMinutes } from '../server/admin.mjs';
describe('회의록 초안: 정리 칸 4개·메모·회의 종류', () => {
  it('AI 답의 진행 사항·다음에 결정할 것을 회의록 칸으로 (결정 사항·업무 분장과 함께)', () => {
    const r = parseMinutesJson('{"title":"교사회의","summary":"1. 성탄","decisions":["발표회 12/20"],"progress":["- 순서지 작업 중","찬양 연습 2회 함"],"todos":[{"who":"이권사","what":"순서지","when":"12/6"}],"nextAgenda":["1) 내년 교사 수련회 날짜"],"attendees":""}');
    expect([r.decisions, r.progress, r.todos, r.nextAgenda]).toEqual(['1. 발표회 12/20', '- 순서지 작업 중\n- 찬양 연습 2회 함', '- [이권사] 순서지 (12/6)', '1. 내년 교사 수련회 날짜']);
    const s = sampleMinutes();
    expect([!!s.progress, !!s.nextAgenda]).toEqual([true, true]);
  });
  it('회의 중 메모를 지시문에 함께 넣고, 녹취록이 없으면 메모만으로 정리하게 한다', () => {
    const p = minutesPrompt({ meeting: '교역자회의', date: '2026-12-01', notes: '심방 일정 다시 잡기', transcript: '' });
    expect(p.prompt).toContain('[회의 중 메모]\n심방 일정 다시 잡기');
    expect(p.prompt).toContain('녹취록 없음');
    expect(p.system).toContain('다음에 결정할 것');
    expect(cleanMinutes({ date: '2026-12-01', progress: '진행', nextAgenda: '다음', notes: '메모' })).toMatchObject({ progress: '진행', nextAgenda: '다음', notes: '메모' });
  });
  it('회의 종류: 기본에 사무총회·교사회의·전체회의·교역자회의, 쓰던 목록에는 없는 것만 한 번 더한다 (예전 교사 회의는 그대로)', () => {
    for (const n of ['당회', '제직회', '사무총회', '교사회의', '전체회의', '교역자회의']) expect(DEFAULT_MEETINGS).toContain(n);
    expect(addNewMeetings(['당회', '교사 회의', '전체회의'])).toEqual(['당회', '교사 회의', '전체회의', '사무총회', '교역자회의']);
  });
});
