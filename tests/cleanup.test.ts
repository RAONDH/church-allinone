import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
// @ts-ignore 점검 도우미(.mjs)
import { removeTmp, tmpDir } from './harness/lib.mjs';

describe('시험 뒷정리', () => {
  it('임시 폴더를 지운다', () => {
    const dir = tmpDir('cleanup');
    expect(removeTmp(dir)).toBe(true);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('윈도우가 폴더를 붙잡아 EPERM 이 나도 오류를 던지지 않고 알리기만 한다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const locked = () => { throw Object.assign(new Error('Permission denied'), { code: 'EPERM' }); };
    expect(removeTmp('잠긴-폴더', locked)).toBe(false);
    expect(warn.mock.calls[0][0]).toContain('EPERM');
    warn.mockRestore();
  });
});
