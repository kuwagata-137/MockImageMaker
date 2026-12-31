'use strict';
// v2.3.1 の A2・B5: ウィンドウの下のボタンの行を、ウィンドウの下端に固定する（全部のウィンドウに共通）。
// 誤りの文・Esc の注意・ボタンの行を 1 つの枠（.modal-foot）に入れ、枠をウィンドウの下端に固定する。題名も上端に固定し、中の欄だけをスクロールさせる。
// jsdom では要素の位置が取れないため、ここでは構造と CSS の指定を確認する。実際の位置は、非表示の Chrome で確認した（開発記録.txt）。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { bootApp, ROOT, HTML_NAME } = require('./harness');

const SOURCE = fs.readFileSync(path.join(ROOT, HTML_NAME), 'utf8');
// CSS の 1 つの規則の中身（セレクタが完全に一致する規則）
const rule = (selector) => {
  const at = SOURCE.indexOf(`\n${selector}{`);
  assert.notEqual(at, -1, `CSS に ${selector} の規則がある`);
  return SOURCE.slice(at + selector.length + 2, SOURCE.indexOf('}', at));
};

test('ウィンドウの構造: 誤りの文・Esc の注意・ボタンの行が、下端に固定する枠の中に、この順に並ぶ', async (t) => {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  api.newSystemWithDialog();
  const modal = app.document.querySelector('.modal');
  assert.deepEqual([...modal.children].map((el) => el.className || el.tagName), ['H2', 'modal-body', 'modal-foot']);
  assert.deepEqual([...modal.querySelector('.modal-foot').children].map((el) => el.className), ['modal-error', 'modal-notice', 'modal-actions']);
  // ボタンの並び（肯定が左、取りやめが右）は変えない
  assert.deepEqual([...modal.querySelectorAll('.modal-actions button')].map((b) => b.dataset.dlg), ['ok', 'cancel']);
});

test('CSS: ウィンドウの中をスクロールしても、下の枠は下端に、題名は上端に固定する', () => {
  assert.match(rule('.modal'), /overflow-y:auto/, 'スクロールするのは、今までどおりウィンドウ（.modal）');
  const foot = rule('.modal-foot');
  assert.match(foot, /position:sticky/);
  assert.match(foot, /bottom:-18px/, '固定する位置は余白の内側から測るため、下の余白の分だけ外へ出す');
  assert.match(foot, /background:#fff/, '下を通る欄を隠す');
  // 高さが収まるウィンドウの見た目を変えない: 下の余白 18 ドットを枠の中に入れ、同じ分だけ外の余白を引く
  assert.match(foot, /padding-bottom:18px/);
  assert.match(foot, /margin-bottom:-18px/);
  const title = rule('.modal>h2');
  assert.match(title, /position:sticky/);
  assert.match(title, /top:-20px/);
  assert.match(title, /padding-top:20px/);
  assert.match(title, /margin-top:-20px/);
});

test('CSS: キーで移った欄と、表示した注意が、固定した枠の下に隠れない（スクロールの余白）', () => {
  assert.match(rule('.modal'), /scroll-padding:\d+px 0 \d+px/);
});

test('CSS: ウィンドウ「AI メモリ」（別の並べ方）では、枠を固定しない', () => {
  const foot = rule('.aim-modal .modal-foot');
  assert.match(foot, /position:static/);
  assert.match(foot, /padding:0/);
  assert.match(foot, /margin:0/);
});
