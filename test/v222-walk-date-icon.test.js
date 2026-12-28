'use strict';
// v2.2.2 の K22: 操作確認モードで、ブラウザがカレンダーの印を表示する日付・日時の入力欄に、アプリの絵の印を重ねて表示しない。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

for (const target of ['kintone', 'salesforce']) {
  test(`${target}: 日付と日時の欄はブラウザの印だけにする。編集の画面の印と、製品標準の［保存］［キャンセル］は残す`, async (t) => {
    const app = bootApp();
    const T = await app.api();
    t.after(() => app.close());
    T.openDesign(T.actions.createDesign('受注管理', target));
    const did = T.ui.designId;
    const sid = T.currentScreen().id;
    T.actions.updateScreen(did, sid, { name: '受注の追加', kind: 'add' });
    const add = (type, y, patch) => { const id = T.actions.addPart(did, sid, type, { x: 40, y }); T.actions.updatePart(did, sid, id, patch); return id; };
    const day = add('date', 200, { label: '受注日' });
    const time = add('datetime', 280, { label: '受付日時' });
    const num = add('number', 360, { label: '金額', props: { unit: '円' } });
    const mark = (root, id) => { const e = app.document.querySelector(`${root} .part[data-part-id="${id}"] .pbox .pr`); return e && e.textContent; };
    assert.deepEqual([day, time, num].map((id) => mark('#stage', id)), ['📅', '🕒', '円']);
    T.runCommand('startWalkthrough');
    const input = (id) => app.document.querySelector(`#walk-root .part[data-part-id="${id}"] .wk-in`);
    assert.deepEqual([input(day).type, input(time).type], ['date', 'datetime-local']);
    assert.deepEqual([day, time, num].map((id) => mark('#walk-root', id)), [null, null, '円']);
    const text = app.document.querySelector('#walk-root').textContent;
    assert.ok(text.includes('保存') && text.includes('キャンセル'), text);
    T.endWalkthrough();
    assert.deepEqual([day, time, num].map((id) => mark('#stage', id)), ['📅', '🕒', '円']);
  });
}
