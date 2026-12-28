'use strict';
// v2.2.2 K17: 一覧の説明。業務フロー図の説明は 1 件以上ある時だけ、スイムレーン図の場所はいつも表示する
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  return { app, api, $ };
}

test('K17: 業務フロー図の説明は、一覧に業務フロー図がある時だけ表示する。スイムレーン図の場所は、件数にかかわらず表示する', async (t) => {
  const { api, $ } = await boot(t);
  const FLOW = /業務フロー図を押すと、複数のシステムにまたがる業務の流れの図を開きます。/;
  const SWIM = /業務の流れの図（スイムレーン図）は、アプリを開いて描きます。/;
  api.goHome();
  assert.doesNotMatch($('#home-note').textContent, /業務フロー図/);
  assert.match($('#home-note').textContent, SWIM);
  const id = api.actions.createBizFlow({ id: 'bf-1', name: '受注の流れ', plan: { roles: ['営業'], steps: [{ key: 'k1', roleKey: '営業', role: '営業', text: '受注を登録する' }], edges: [] }, material: { id: 'm-1', name: '受注の流れ.html', kind: 'bdm', size: 1, file: 'm-1.html' } });
  assert.ok(id);
  api.goHome();
  assert.match($('#home-note').textContent, FLOW);
  assert.match($('#home-note').textContent, SWIM);
});
