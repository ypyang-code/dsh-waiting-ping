import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULTS, inQuietHours, normalizeConfig } from '../lib/config.js';

test('normalizeConfig 补齐默认值', () => {
  const config = normalizeConfig(undefined);
  assert.equal(config.enabled, DEFAULTS.enabled);
  assert.equal(config.quietStart, '22:00');
  assert.equal(config.repeatWaitingTimes, 1);
});

test('normalizeConfig 拦截越界与非法值', () => {
  const config = normalizeConfig({
    repeatWaitingTimes: 999,
    repeatWaitingSeconds: -5,
    minIntervalSeconds: 0.2,
    quietStart: '25:99',
    titleMax: 1,
    unknownKey: 'ignored',
  });
  assert.equal(config.repeatWaitingTimes, 10); // 上限夹取
  assert.equal(config.repeatWaitingSeconds, 15); // 下限夹取
  assert.equal(config.minIntervalSeconds, 0); // 下限夹取
  assert.equal(config.quietStart, DEFAULTS.quietStart);
  assert.equal(config.titleMax, 10); // 下限夹取
  assert.equal('unknownKey' in config, false);
});

test('normalizeConfig 接受合法覆盖', () => {
  const config = normalizeConfig({ enabled: false, sound: false, quietStart: '23:15', quietEnd: '07:00' });
  assert.equal(config.enabled, false);
  assert.equal(config.sound, false);
  assert.equal(config.quietStart, '23:15');
  assert.equal(config.quietEnd, '07:00');
});

const base = normalizeConfig({ quietHoursEnabled: true, quietStart: '22:00', quietEnd: '08:30' });
const at = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  const date = new Date(2026, 0, 15, h, m, 0, 0);
  return date;
};

test('inQuietHours 覆盖跨午夜区间', () => {
  assert.equal(inQuietHours(base, 'done', at('23:00')), true);
  assert.equal(inQuietHours(base, 'done', at('07:59')), true);
  assert.equal(inQuietHours(base, 'done', at('12:00')), false);
  assert.equal(inQuietHours(base, 'done', at('08:30')), false);
});

test('有等待输入豁免时，勿扰只压完成/失败', () => {
  assert.equal(inQuietHours(base, 'waiting', at('23:00')), false);
  assert.equal(inQuietHours({ ...base, quietExceptWaiting: false }, 'waiting', at('23:00')), true);
});

test('勿扰关闭时不受影响', () => {
  assert.equal(inQuietHours({ ...base, quietHoursEnabled: false }, 'done', at('23:00')), false);
});
