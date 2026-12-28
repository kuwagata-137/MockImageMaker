'use strict';
// v2.2.2 の K11: 画面設計の出力のウィンドウに、スイムレーン図が入らないことと、出力する場所を書く。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const tick = () => new Promise((r) => setTimeout(r, 0));
const exportAPI = { savePdf: async () => ({ ok: false, canceled: true }), saveHtml: async () => ({ ok: false, canceled: true }), savePng: async () => ({ ok: false, canceled: true }), openHtml: async () => ({ ok: false, canceled: true }) };
async function boot(t) {
  const app = bootApp({ exportAPI });
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  return { api, $ };
}

const NOTE = 'スイムレーン図は入りません。アプリの画面の［出力］から、アプリ設計書（PDF）で出力します。';
test('K11: 画面設計の出力のウィンドウに、スイムレーン図が入らないことと、出力する場所を書く。PDF・HTML・PNG のどれを選んでも表示する', async (t) => {
  const { api, $ } = await boot(t);
  const id = api.actions.createDesign('受注管理', 'kintone');
  api.openExportDialog(id);
  await tick();
  for (const kind of ['pdf', 'html', 'png']) {
    $(`.modal [data-xkind="${kind}"]`).click();
    assert.equal([...$('.modal').querySelectorAll('.xp-note')].filter((p) => p.textContent === NOTE && !p.closest('[hidden]')).length, 1, kind);
  }
});

test('K11: 案内文のとおり、アプリの画面の［出力］に、アプリ設計書（PDF）がある', async (t) => {
  const { api, $ } = await boot(t);
  const y = api.actions.createSystem({ name: '営業支援' });
  api.openSystem(y);
  api.runCommand('exportDialog');
  await tick();
  assert.match($('.sys-pop [data-action="sys-export-doc"]').textContent, /アプリ設計書（PDF）/);
});
