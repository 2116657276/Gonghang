import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectReplyFacts, describeDraftImpact, displayMoney, groundedAgentResponse, describeUnknownReasons, verifyModelReply } from './consumer-agent-response.js';

test('F3 金额按分格式化，预算允许仍明确显示余额减少', () => {
  assert.equal(displayMoney(70000), '700.00 元');
  assert.equal(displayMoney(-123), '-1.23 元');
  const text = describeDraftImpact(
    { minimumProjectedCashMinor: 70000, minimumSavingsHeadroomMinor: 20000, status: 'allowed' },
    { minimumProjectedCashMinor: 60000, minimumSavingsHeadroomMinor: 10000, status: 'allowed' });
  assert.match(text, /700\.00 元 → 600\.00 元（减少 100\.00 元）/);
  assert.match(text, /200\.00 元 → 100\.00 元（减少 100\.00 元）/);
  assert.match(text, /不代表余额没有变化/);
});

test('F3 缺少金额或资金依据时不宣称零影响或预算允许', () => {
  const text = describeDraftImpact(
    { minimumProjectedCashMinor: 70000, minimumSavingsHeadroomMinor: 20000, status: 'allowed' },
    { minimumProjectedCashMinor: null, minimumSavingsHeadroomMinor: null, status: 'unknown' });
  assert.match(text, /依据不足（无法比较）/);
  assert.doesNotMatch(text, /→ 0\.00|加入后仍在/);
  assert.match(groundedAgentResponse([], { periodBound: true, ledgerMonth: null }), /没有读到可核对的资金事实/);
  assert.match(groundedAgentResponse([], { periodBound: false, ledgerMonth: null }), /还没有绑定预算周期/);
});


test('F3 未知原因区分未确认必要支出、过期快照和跨月缺失', () => {
  assert.match(describeUnknownReasons(['BUDGET_NECESSITIES_UNCONFIRMED']), /本月必要支出尚未确认/);
  assert.match(describeUnknownReasons(['SNAPSHOT_STALE', 'FINANCE_BASIS_UNKNOWN']), /快照已过期/);
  assert.doesNotMatch(describeUnknownReasons(['SNAPSHOT_STALE', 'FINANCE_BASIS_UNKNOWN']), /未建立.*月份/);
  assert.match(describeUnknownReasons(['PERIOD_OR_FACT_UNKNOWN', 'ADJACENT_PERIOD_UNKNOWN']), /相邻月份预算/);
});

test('回答验证：事实内的金额日期放行，编造数字一律拒绝', () => {
  const facts = collectReplyFacts('预算周期：2026-09-01 至 2026-09-30。已确认现金：700.00 元；储蓄余量：100.00 元。总流入：3000.00 元。');
  // Same numbers, different units and formats all pass.
  assert.equal(verifyModelReply('你的已确认现金是 700 元（¥700），整体仍在预算内。', facts), '你的已确认现金是 700 元（¥700），整体仍在预算内。');
  // Date formats derived from tool facts pass.
  assert.match(verifyModelReply('9月30日是本周期最后一天。', facts) ?? '', /9月30日/);
  // Qualitative replies without numbers pass.
  assert.equal(verifyModelReply('这个问题需要先读取你的预算依据。', facts), '这个问题需要先读取你的预算依据。');
  // Invented amounts fail closed.
  assert.equal(verifyModelReply('你的已确认现金是 7000 元。', facts), null);
  assert.equal(verifyModelReply('总流入 300 元，支出可忽略。', facts), null);
  // Invented dates fail closed.
  assert.equal(verifyModelReply('10月15日之后余额会更宽松。', facts), null);
  assert.equal(verifyModelReply('2025年9月30日是本周期最后一天。', facts), null);
  assert.match(verifyModelReply('2026年9月30日是本周期最后一天。', facts) ?? '', /2026年9月30日/);
  // Empty replies never pass.
  assert.equal(verifyModelReply('   ', facts), null);
});

test('回答验证：保留负号、千分位、万单位与小数边界，防止绕过校验', () => {
  const deficitFacts = collectReplyFacts('2026-09-30 储蓄缺口：-219.00 元；已确认现金：1200.00 元；目标池：500000.00 元。');
  // Negative and positive must match sign.
  assert.equal(verifyModelReply('储蓄余量为 -219 元（-¥219.00）。', deficitFacts), '储蓄余量为 -219 元（-¥219.00）。');
  assert.equal(verifyModelReply('储蓄余量为 219 元。', deficitFacts), null);
  // Comma-separated thousands and 万 units normalize properly when matching facts, and reject fabricated values.
  assert.equal(verifyModelReply('已确认现金 1,200元，目标池 50万元。', deficitFacts), '已确认现金 1,200元，目标池 50万元。');
  assert.equal(verifyModelReply('已确认现金 2,200元。', deficitFacts), null);
  assert.equal(verifyModelReply('需要补充 10万元。', deficitFacts), null);
  // Malformed commas or >2 decimal places fail closed instead of bypassing or rounding to pass.
  const narrowFacts = collectReplyFacts('现金：500.12 元；余额：200.00 元。');
  assert.equal(verifyModelReply('余额大约 500.123元。', narrowFacts), null);
  assert.equal(verifyModelReply('余额大约 1,200元。', narrowFacts), null);
  assert.equal(verifyModelReply('余额大约 12,34元。', narrowFacts), null);
  assert.equal(verifyModelReply('余额大约 500.12.34元。', narrowFacts), null);
});
