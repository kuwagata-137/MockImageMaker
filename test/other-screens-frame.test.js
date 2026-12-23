'use strict';
// v2.2.0 段階 5: アプリ・システム・業務フロー図の画面と最初の画面の枠（画像 q218・q214 の案B）のテスト。
// 1 つ目のテストは、v2.1.0 にあったボタンと入力欄が、画面・左の入口・選んでいるものごとに全部残っていることを確かめる
// （見本の作り方は other-screens-controls.js の冒頭）。はみ出しと図の表示領域は、jsdom では測れないので、Electron で撮影して測る。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { bootApp, ROOT, HTML_NAME } = require('./harness');
const { collectControls, EXPECTED_FILE, STATE_FILE } = require('./other-screens-controls');

const KEY = 'mockimagemaker.v1';
const states = () => JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
async function boot(t, state, opts = {}) {
  const app = bootApp({ localStorage: { [KEY]: JSON.stringify(state) }, ...opts });
  t.after(() => app.close());
  const T = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const $$ = (sel) => [...app.document.querySelectorAll(sel)];
  const click = (sel) => { const el = $(sel); assert.ok(el, `${sel} がない`); el.click(); };
  const key = (k) => app.document.body.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  return { app, T, $, $$, click, key };
}
const tripOf = (state) => state.systems.find((y) => y.name === '出張管理').id;
const materialsAPI = () => ({ available: true, sweep: async () => ({ ok: true }) });

test('v2.1.0 にあったボタンと入力欄は、画面・左の入口・選んでいるものごとに、全部残っている（最初の画面の追加と取り込みは［追加・取り込み ▾］の中）', async () => {
  const before = JSON.parse(fs.readFileSync(EXPECTED_FILE, 'utf8'));
  const now = await collectControls();
  const menu = now['最初の画面']['追加・取り込みのメニュー'];
  assert.ok(menu.includes('action=add-biz') && menu.includes('action=import-html') && menu.includes('action=new-system') && menu.includes('action=new-target'));
  const missing = [];
  let n = 0;
  for (const [screen, scenes] of Object.entries(before)) {
    for (const [scene, controls] of Object.entries(scenes)) {
      // 今の版で data-* が増えたボタン（向きの切り替えの data-axis など）は、前の data-* が全部あれば残っているとみなす
      const has = [...now[screen][scene], ...(screen.startsWith('最初の画面') ? menu : [])];
      const kept = (c) => has.includes(c) || has.some((x) => c.split(' ').every((part) => x.split(' ').includes(part)));
      controls.forEach((c) => { n += 1; if (!kept(c)) missing.push(`${screen}・${scene}: ${c}`); });
    }
  }
  assert.ok(n > 2000, `比べた数が少なすぎる: ${n}`);
  assert.deepEqual(missing, []);
});

test('3 つの画面の枠: 濃紺の帯・1 段のツールバー・左のアイコンの列・下の横並び・右のパネルが、編集の画面と同じクラスでそろう。左の入口は、画面を移ると作り直す', async (t) => {
  const { biz } = states();
  const { T, $, $$ } = await boot(t, biz, { materialsAPI: materialsAPI() });
  const rail = () => $$('#sys-rail button').map((b) => b.querySelector('span').textContent);
  const parts = ['.brandbar.ui-top #sys-title', '#toolbar.ui-bar', '#sys-rail.ui-rail', '.ui-strip > #sys-list.ui-shots', '#sys-side-panel.ui-side .side-tab', '#sys-view'];
  const seen = {};
  for (const id of [tripOf(biz), 'rel:kintone', biz.bizFlows[0].id]) {
    T.openSystem(id, { panel: 'swimlane' });
    parts.forEach((sel) => assert.ok($(sel), `${id}: ${sel}`));
    assert.equal($$('#sys-rail button.active').length, 1);
    assert.deepEqual($$('#toolbar .fold-btn').map((b) => b.textContent.trim()), ['編集', '向き', 'スペース', 'グループ']);
    seen[id] = [rail(), $('#sys-list .sys-dhead').textContent, $('#sys-list').getAttribute('aria-label')];
  }
  assert.deepEqual(Object.values(seen), [
    [['概要', '役割', 'スイムレーン図', '画面遷移図', '関連図', '資料', '設計ノート', '履歴'], '画面設計 3 つ', '画面設計の一覧'],
    [['概要', 'アプリ相関図', '操作確認', '履歴'], 'アプリ 1 つ','アプリの一覧'],
    [['概要', '役割', '業務フロー図', '元にしたMPD', '履歴'], 'リンク先 3 つ', 'リンク先の一覧'],
  ]);
});

test('左の入口を押すと、中央と見出しの件数が変わる。押したボタンは作り直さない（フォーカスを残す）', async (t) => {
  const { rel } = states();
  const { T, $, click } = await boot(t, rel, { materialsAPI: materialsAPI() });
  T.openSystem(tripOf(rel), { panel: 'swimlane' });
  const before = $('#sys-rail [data-panel="roles"]');
  for (const [panel, head, count] of [['roles', '役割（出張管理）', '3 つ'], ['materials', '資料（出張管理）', 'ファイル 3 つ'], ['appflow', '画面遷移図（出張管理）', '画面 7 個'], ['notes', '設計ノート（出張管理）', '③ 確認待ち'], ['swimlane', 'スイムレーン図（出張管理）', '工程 7 つ']]) {
    click(`#sys-rail [data-panel="${panel}"]`);
    assert.equal(T.ui.sysPanel, panel);
    assert.equal($('#sys-view h3').textContent, head);
    assert.equal($('#sys-view .view-count').textContent, count);
    assert.ok($(`#sys-rail [data-panel="${panel}"]`).title.includes(`　${count}\n`), '吹き出しも同じ件数');
  }
  assert.equal($('#sys-rail [data-panel="roles"]'), before);
});

test('［図の説明］: 説明文は、押した時だけ表示する。ほかの図へ移っても、表示したままにする', async (t) => {
  const { rel } = states();
  const { T, $, click } = await boot(t, rel);
  T.openSystem(tripOf(rel), { panel: 'swimlane' });
  assert.equal($('#fig-note').hidden, true);
  assert.equal($('.fig-help').getAttribute('aria-expanded'), 'false');
  click('.fig-help');
  assert.equal($('#fig-note').hidden, false);
  assert.equal($('.fig-help').getAttribute('aria-expanded'), 'true');
  assert.match($('#fig-note').textContent, /役割ごとのレーンに、工程を左から順に並べ/);
  T.openSystem('rel:kintone', { panel: 'swimlane' });
  assert.equal($('#fig-note').hidden, false);
  click('.fig-help');
  assert.equal($('#fig-note').hidden, true);
  assert.equal(JSON.stringify(T.store.state).includes('figHelp'), false, '保存データには入れない');
});

test('図を自動で合わせる倍率は、5% 刻みに切り捨てる（はみ出さない側）', async (t) => {
  const { T } = await boot(t, states().rel);
  assert.deepEqual([[1470, 824], [1000, 1000], [1000, 999], [400, 824], [20000, 824], [2000, 700]].map(([w, avail]) => T.swimFitStep(w, avail)), [0.55, 1, 0.95, 1, 0.1, 0.35]);
});

test('最初の画面の［追加・取り込み ▾］: 押すとメニューを出し、もう一度押す・Esc・ほかの所を押すと閉じる。関連図の表示でも使える。項目を選ぶと閉じる', async (t) => {
  const { app, T, $, click, key } = await boot(t, states().rel, { materialsAPI: materialsAPI() });
  const open = () => !!$('.home-add-pop');
  const btn = '[data-action="home-add-menu"]';
  click(btn);
  assert.equal(open(), true);
  assert.equal($(btn).getAttribute('aria-expanded'), 'true');
  click(btn);
  assert.equal(open(), false);
  click(btn);
  key('Escape');
  assert.equal(open(), false);
  assert.equal(app.document.activeElement, $(btn), 'フォーカスをボタンへ戻す');
  click(btn);
  click('#home-cards');
  assert.equal(open(), false);
  click('[data-action="home-map"]');
  click(btn);
  assert.equal(open(), true);
  click('.home-add-pop [data-action="new-system"]');
  assert.equal(open(), false);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok($('#dialog-root .modal'), '新しいアプリのウィンドウ');
  click('[data-dlg="cancel"]');
  assert.equal(T.ui.sysMenu, null);
});

// jsdom では幅が測れないので、need 段まで縮めると収まる幅を、右の部分の右端の位置で代わりに表す。実際の幅での重なりは、非表示の Electron で測る
test('上の帯の幅が足りない時は、連携の札 → 検索の欄 → 表示の切り替え → 版 → 保存状態 → アプリの名称の順に、収まる段まで縮める。広くなると元に戻す', async (t) => {
  let onStatus = null;
  const { app, $ } = await boot(t, states().rel, { aiAPI: { onRequest() {}, ready() {}, onStatus: (cb) => { onStatus = cb; } } });
  const top = $('.ui-top');
  const steps = () => [...top.classList].filter((c) => c.startsWith('fit-'));
  let need = 0;
  top.getBoundingClientRect = () => ({ left: 0, right: 800 });
  $('.ui-top-r').getBoundingClientRect = () => ({ left: 0, right: steps().length < need ? 900 : 700 });
  const order = ['fit-chip', 'fit-search', 'fit-icon', 'fit-ver', 'fit-save', 'fit-brand'];
  for (need of [3, 6, 1, 0]) {
    app.window.dispatchEvent(new app.window.Event('resize'));
    assert.deepEqual(steps(), order.slice(0, need));
  }
  need = 1;
  onStatus({ clients: [{ client: 'claude-code', versionState: 'same' }, { client: 'cursor', versionState: 'older' }] });
  assert.deepEqual(steps(), ['fit-chip'], '札が変わった時も合わせ直す');
  const chip = $('#ai-chip');
  assert.match(chip.title, /^連携している AI が 2 つあります（Claude Code・cursor）\n/, '丸だけの時も、吹き出しで全文を読める');
  assert.match(chip.getAttribute('aria-label'), /AI の入口の版が違います/);
  assert.deepEqual(['home-cards', 'home-map'].map((a) => $(`[data-action="${a}"]`).getAttribute('aria-label')), ['並べて表示', '関連図'], 'アイコンだけの時の読み上げ用の名前');
});

test('スペース挿入・スペース調整の間は、［選択］の青を消し、［スペース］のボタン名を、そのモードの名前にする。やめると元に戻す', async (t) => {
  const { biz } = states();
  const { T, $, click, key } = await boot(t, biz);
  const view = () => [$('#toolbar .fold-btn[data-fold="sys-space"]').textContent.trim(), $('#toolbar .fold-btn[data-fold="sys-space"]').classList.contains('on'), $('#sys-mode-select').classList.contains('on')];
  for (const id of [tripOf(biz), 'rel:kintone', biz.bizFlows[0].id]) {
    T.openSystem(id, { panel: 'swimlane' });
    assert.deepEqual(view(), ['スペース', false, true]);
    click('#sys-gap-ins');
    assert.deepEqual(view(), ['スペース挿入', true, false]);
    click('#sys-gap-adj');
    assert.deepEqual(view(), ['スペース調整', true, false]);
    key('Escape');
    assert.deepEqual(view(), ['スペース', false, true]);
  }
});

test('貼り付け中とグループ枠を描く間は、［編集］［グループ］のボタン名を、そのモードの名前にして、そのボタンだけを青にする。やめると元に戻す', async (t) => {
  const { biz } = states();
  const { T, $, $$, click, key } = await boot(t, biz);
  const names = () => ['sys-edit', 'sys-space', 'sys-group'].map((f) => $(`#toolbar .fold-btn[data-fold="${f}"]`).textContent.trim());
  const blue = () => $$('#toolbar .fold-btn.on, #sys-mode-select.on, #sys-mode-connect.on, #sys-mode-hand.on').map((b) => b.textContent.trim());
  const usual = ['編集', 'スペース', 'グループ'];
  for (const id of [tripOf(biz), biz.bizFlows[0].id]) {
    T.openSystem(id, { panel: 'swimlane' });
    T.selectStep(T.findSwim(T.store.state, id).swimlane.steps[0].id);
    click('#sys-copy');
    for (const [mode, name] of [['#sys-mode-select', '選択'], ['#sys-mode-hand', '手のひら']]) {
      click(mode);
      click('#sys-paste');
      assert.deepEqual([names(), blue()], [['貼り付け', 'スペース', 'グループ'], ['貼り付け']]);
      key('Escape');
      assert.deepEqual([names(), blue()], [usual, [name]]);
    }
    click('#sys-frame');
    assert.deepEqual([names(), blue()], [['編集', 'スペース', 'グループ枠'], ['グループ枠']]);
    click('#sys-paste');
    assert.deepEqual([names(), blue()], [['貼り付け', 'スペース', 'グループ'], ['貼り付け']], 'グループ枠から貼り付けに切り替える');
    key('Escape');
    assert.deepEqual([names(), blue()], [usual, ['選択']]);
  }
});

test('工程の種類を選んで図に置く前の間は、［選択］の青を消し、右のパネルのその種類だけを青にする。やめると元に戻す', async (t) => {
  const { biz } = states();
  const { T, $$, click, key } = await boot(t, biz);
  const blue = () => $$('#toolbar .fold-btn.on, #sys-mode-select.on, #sys-mode-connect.on, #sys-mode-hand.on, #sys-box .pal-btn.on').map((b) => b.textContent.trim());
  const kind = (k) => `#sys-box [data-kind="${k}"]`;
  for (const id of [tripOf(biz), biz.bizFlows[0].id]) {
    T.openSystem(id, { panel: 'swimlane' });
    click(kind('decision'));
    assert.deepEqual(blue(), ['判断']);
    click(kind('task'));
    assert.deepEqual(blue(), ['作業'], 'ほかの種類に切り替える');
    click(kind('task'));
    assert.deepEqual(blue(), ['選択'], '同じ種類をもう一度押すとやめる');
    click('#sys-mode-connect');
    click(kind('task'));
    assert.deepEqual(blue(), ['作業']);
    key('Escape');
    assert.deepEqual(blue(), ['選択']);
  }
});

// 2 つの色（#rrggbb）の明度差
function contrast(a, b) {
  const lum = (hex) => [0.2126, 0.7152, 0.0722].reduce((sum, w, i) => {
    const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return sum + w * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }, 0);
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test('フォーカスの枠と背景の明度差は 3:1 以上、設計ノートのタブの印は、全部の状態で 4.5:1 以上', () => {
  // 画面ごとの実際の枠は、Electron で Tab キーを押して測る。ここでは、枠と印に使う色の値を確かめる
  const css = fs.readFileSync(path.join(ROOT, HTML_NAME), 'utf8').split('</style>')[0].replace(/\r\n/g, '\n'); // Git の設定によって、改行が CRLF になることがある
  const colorOf = (pattern) => { const m = css.match(pattern); assert.ok(m, `${pattern} がない`); return m[1]; };
  const light = colorOf(/--ui-focus:(#[0-9a-f]{6});\n\}/);
  const dark = colorOf(/\n\.ui-top,\.ui-rail,[^{]*\{--ui-focus:(#[0-9a-f]{6})\}/);
  ['#ffffff', '#f8fafc', '#f1f5f9', '#e6efff', '#dbeafe', '#dfe5ee'].forEach((bg) => assert.ok(contrast(light, bg) >= 3, `${light} と ${bg}`));
  ['#172033', '#222d45', '#2b3750'].forEach((bg) => assert.ok(contrast(dark, bg) >= 3, `${dark} と ${bg}`));
  ['#2563eb', '#1d3f6e', '#dc2626', '#7c3aed'].forEach((bg) => assert.ok(contrast('#ffffff', bg) >= 3, `白と ${bg}`));
  const fixed = css.split('\n').filter((l) => /:focus-visible[^{]*\{[^}]*outline:[^}]*#60a5fa/.test(l)).filter((l) => !/^\.(sys-list button|ui-search|sys-strip )/.test(l));
  assert.deepEqual(fixed, [], '明るい青の枠を直接書くのは、濃紺の所だけ');
  ['review', 'done', 'doing', 'skipped'].forEach((s) => { // 未着手（todo）は、「確認を飛ばした」（skipped）と同じ行で指定する
    const mark = colorOf(new RegExp(`\\.nt-tab\\.${s} i\\{color:(#[0-9a-f]{6})[;}]`));
    ['#f8fafc', '#eef2f7'].forEach((bg) => assert.ok(contrast(mark, bg) >= 4.5, `${s} の印 ${mark} と ${bg}`));
  });
});

test('左のアイコンの吹き出し: マウスを合わせると名前と件数を表示し、離れると消す。件数が変わると書き換える。編集の画面も同じ', async (t) => {
  const { rel } = states();
  const { app, T, $ } = await boot(t, rel, { materialsAPI: materialsAPI() });
  const over = (el) => el.dispatchEvent(new app.window.MouseEvent('mouseover', { bubbles: true }));
  const tip = () => ($('#rail-tip') && !$('#rail-tip').hidden ? $('#rail-tip').textContent : null);
  T.openSystem(tripOf(rel), { panel: 'swimlane' });
  assert.equal(tip(), null);
  over($('#sys-rail [data-panel="notes"] .rail-hit'));
  assert.equal(tip(), '設計ノート　③ 確認待ち');
  over($('#sys-rail [data-panel="roles"] .rail-hit'));
  assert.equal(tip(), '役割　3 つ');
  T.actions.addRole(tripOf(rel), '総務');
  T.renderSystem();
  assert.equal(tip(), '役割　4 つ');
  over($('#sys-view'));
  assert.equal(tip(), null);
  T.goHome();
  T.openDesign(rel.designs[0].id);
  over($('#ed-rail [data-rail="items"] .rail-hit'));
  assert.equal(tip(), `データベースの項目　${rel.designs[0].items.length} 個`);
  assert.equal($('#ed-rail [data-rail="items"] .rail-hit').getAttribute('title'), '', 'ブラウザの吹き出しを重ねて表示しない');
});

test('左のアイコンの吹き出し: 押すと消え、マウスを離して合わせ直すまで表示しない。ほかのアイコンと、キーでのフォーカスの移動では表示する。編集の画面も同じ', async (t) => {
  const { rel } = states();
  const { app, T, $ } = await boot(t, rel, { materialsAPI: materialsAPI() });
  const over = (el) => el.dispatchEvent(new app.window.MouseEvent('mouseover', { bubbles: true }));
  const tip = () => ($('#rail-tip') && !$('#rail-tip').hidden ? $('#rail-tip').textContent : null);
  const check = (one, other, away) => {
    over($(`${one} .rail-hit`));
    assert.ok(tip());
    $(one).click();
    assert.equal(tip(), null, '押すと消える');
    over($(`${one} .rail-hit`));
    assert.equal(tip(), null, '離れるまでは表示しない');
    over($(`${other} .rail-hit`));
    assert.ok(tip(), 'ほかのアイコンに移ると表示する');
    over($(`${one} .rail-hit`));
    assert.ok(tip(), '戻ると表示する');
    $(one).click();
    over($(away));
    over($(`${one} .rail-hit`));
    assert.ok(tip(), '列の外へ離れて合わせ直すと表示する');
    $(one).click();
    const matches = $(other).matches;
    $(other).matches = function focusVisible(sel) { return sel === ':focus-visible' || matches.call(this, sel); }; // jsdom は :focus-visible を判定できない
    $(other).focus();
    assert.ok(tip(), 'キーでフォーカスを移した時は表示する');
    $(other).blur();
  };
  T.openSystem(tripOf(rel), { panel: 'swimlane' });
  check('#sys-rail [data-panel="roles"]', '#sys-rail [data-panel="notes"]', '#sys-view');
  T.goHome();
  T.openDesign(rel.designs[0].id);
  check('#ed-rail [data-rail="items"]', '#ed-rail [data-rail="map"]', '#toolbar');
});

test('横並びの並べ替え: 件数の見出しと左端の余白では先頭、追加のボタンと右の余白ではいちばん後ろへ移し、挿入位置の線を表示する。編集の画面も同じ', async (t) => {
  const { rel } = states();
  const { app, T, $, $$ } = await boot(t, rel);
  const send = (el, type, clientX) => el.dispatchEvent(new app.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'mouseup' ? 0 : 1, clientX, clientY: 40 }));
  // 並びの i 番目を、target の上（x の位置）で放す。放す前の線の数も調べる
  const drop = (list, wrap, item, i, target, x) => {
    send($$(`${list} ${item}`)[i], 'mousedown', 300);
    place(list, wrap); // 編集の画面は、押した時点で横並びを描き直すので、位置は押した後に差し替える
    send($(target), 'mousemove', x);
    assert.equal($$(`${list} .drop-before, ${list} .drop-after`).length, 1, `${target} の上で、線を 1 本だけ表示する`);
    send(app.document, 'mouseup', x);
  };
  const place = (list, cards) => $$(`${list} ${cards}`).forEach((el, i) => { el.getBoundingClientRect = () => ({ left: 100 + i * 100, right: 190 + i * 100, width: 90, top: 0, bottom: 60, height: 60 }); });
  const check = (list, wrap, item, targets) => {
    const ids = () => $$(`${list} ${wrap}`).map((el) => el.dataset.id);
    for (const [target, x, toFirst] of targets) {
      const before = ids();
      assert.ok(before.length > 1);
      const from = toFirst ? before.length - 1 : 0;
      drop(list, wrap, item, from, target, x);
      const rest = before.filter((_, i) => i !== from);
      assert.deepEqual(ids(), toFirst ? [before[from], ...rest] : [...rest, before[from]], `${target} の ${x} で放した時`);
    }
  };
  T.openSystem(tripOf(rel), { panel: 'swimlane' });
  check('#sys-list', '.sys-dwrap', '.sys-dcard', [['#sys-list .sys-dhead', 20, true], ['#sys-list', 5, true], ['#sys-list .sys-add', 700, false], ['#sys-list', 900, false]]);
  // カードの間のすき間（右隣の左半分より手前）は、右隣の前
  const [first, second, third] = $$('#sys-list .sys-dwrap').map((el) => el.dataset.id);
  drop('#sys-list', '.sys-dwrap', '.sys-dcard', 0, '#sys-list', 295);
  assert.deepEqual($$('#sys-list .sys-dwrap').map((el) => el.dataset.id), [second, first, third]);
  T.goHome();
  const design = rel.designs.find((d) => d.screens.length > 1);
  T.openDesign(design.id);
  check('#screen-list', '.sl-wrap', '.sl-item', [['#screen-list', 5, true], ['#screen-list .sl-add', 700, false], ['#screen-list', 900, false]]);
  // 横並びの外で放した時は、並べ替えない
  const before = $$('#screen-list .sl-wrap').map((el) => el.dataset.id);
  send($$('#screen-list .sl-item')[0], 'mousedown', 300);
  send($('#toolbar'), 'mousemove', 900);
  assert.equal($$('#screen-list .drop-before, #screen-list .drop-after').length, 0);
  send(app.document, 'mouseup', 900);
  assert.deepEqual($$('#screen-list .sl-wrap').map((el) => el.dataset.id), before);
});

test('並べ替えた後の描き直しに時間がかかっても、直後のクリックで画面設計を開かない', async (t) => {
  const { rel } = states();
  const { app, T, $, $$ } = await boot(t, rel);
  T.openSystem(tripOf(rel), { panel: 'swimlane' });
  const send = (el, type, clientX) => el.dispatchEvent(new app.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'mouseup' ? 0 : 1, clientX, clientY: 40 }));
  const move = T.actions.moveDesignInSystem;
  let late = 0;
  const now = app.window.Date.now;
  app.window.Date.now = () => now() + late;
  T.actions.moveDesignInSystem = (...args) => { const r = move(...args); late = 1000; return r; }; // 描き直しに 1 秒かかった時
  send($$('#sys-list .sys-dcard')[1], 'mousedown', 300);
  send($$('#sys-list .sys-dcard')[0], 'mousemove', -10);
  send(app.document, 'mouseup', -10);
  assert.equal(late, 1000, '並べ替えた');
  $$('#sys-list .sys-dcard')[0].click();
  assert.equal(T.ui.view, 'system');
  late = 2000;
  $$('#sys-list .sys-dcard')[0].click();
  assert.equal(T.ui.view, 'editor', '時間がたった後のクリックでは開く');
  assert.ok($('#screen-list'));
});

test('保存状態表示の欄は、文字が変わっても「保存済み 00:00」の幅を確保する', async (t) => {
  // 幅は jsdom で測れないので、Electron で測る。ここでは、見えない文字で幅を確保する行があることだけを確かめる
  const { $ } = await boot(t, states().rel);
  const css = fs.readFileSync(path.join(ROOT, HTML_NAME), 'utf8').split('</style>')[0];
  assert.match(css, /\n\.save-state span::after\{content:'保存済み 00:00';[^}]*visibility:hidden/);
  assert.equal($('#save-state').textContent, '自動保存', '読み上げと検索の文字は変えない');
});

test('最初の画面の左の一覧: アプリを押しても［一覧の説明］を押しても、一覧のスクロールの位置を保つ', async (t) => {
  const { $, $$, click } = await boot(t, states().rel);
  $('#home-side .sys-list').scrollTop = 120;
  $$('#home-side .sys-item')[1].click();
  assert.equal($('#home-side .sys-list').scrollTop, 120);
  click('.home-help');
  assert.equal($('#home-note').hidden, false);
  assert.equal($('#home-side .sys-list').scrollTop, 120);
});

test('最初の画面の「名前で検索」: 打つと、左の一覧と右の画面設計を絞り込む。欄は作り直さない', async (t) => {
  const { app, $, $$ } = await boot(t, states().rel);
  const box = $('#home-search');
  assert.ok(box.closest('.ui-top'));
  const type = (v) => { box.value = v; box.dispatchEvent(new app.window.Event('input', { bubbles: true })); };
  type('支払');
  assert.equal($('#home-search'), box);
  assert.deepEqual($$('#home-side .sys-item .nm').map((e) => e.textContent), ['支払管理']);
  assert.deepEqual($$('#home-cards .card-name').map((e) => e.textContent), ['支払']);
  type('');
  assert.ok($$('#home-side .sys-item').length > 3);
});
