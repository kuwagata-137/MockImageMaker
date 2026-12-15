'use strict';
// 筋書きの試験（walk-scenarios.test.js・walk-unmarked-press.test.js）の土台。見本（tools/system-walk-sample-real.js）でアプリを起動し、
// 操作確認モードの中を、押す所の種類と名前（tools/walk-scenario-targets.js）で押して進む。
// 今の場所・ステータス・帯の下の通知は、画面に表示されている文字と、操作確認モードの場所（walkState）から読む。期待値は試験の側に手で書く。

const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const SAMPLE = require('../tools/system-walk-sample-real');
const { findPressTarget } = require('../tools/walk-scenario-targets');

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const settle = async () => { await tick(); await tick(); };
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const fmt = (arg) => (arg == null ? '' : Array.isArray(arg) ? arg.join('・') : String(arg));
// ok() が true になるまで、10 ミリ秒ごとに確かめ直して待つ（上限 ms。上限まで待っても false の時は false を返す。決まった時間だけ待つと、
// ほかの試験と並べて動かした時に間に合わないため）
async function until(ok, ms = 3000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) return false;
    await tick(10);
  }
  return true;
}

// 見本のデータでアプリを起動する（target を渡すと、そのシステムの操作確認モードを始める）
async function bootSample(t, target = null) {
  const a = bootApp({ localStorage: { [SAMPLE.STORAGE_KEY]: JSON.stringify(SAMPLE.buildRealState()) } });
  t.after(() => a.close());
  const api = await a.api();
  if (target) api.startSystemWalk(target);
  return walker(a, api);
}
// 操作確認用 HTML（ベンダーに渡すファイル）を、見本のデータで作って開く
async function bootWalkHtml(t, target) {
  const src = await bootSample(t);
  const v = bootApp({ html: src.api.buildWalkHtml(src.api.store.state, target), url: `https://localhost/vendor/${target}_walk.html` });
  t.after(() => v.close());
  return walker(v, await v.api());
}

function walker(a, api) {
  const doc = a.document;
  const $ = (s) => doc.querySelector(s);
  const $$ = (s) => [...doc.querySelectorAll(s)];
  const state = () => api.store.state;
  const appName = (id) => (state().systems.find((y) => y.id === id) || { name: id }).name;
  const w = {
    a, api, doc, window: a.window,
    stage: () => $('#wk-stage'),
    // 今の場所。画面は「画面設計の名前／画面の名前」、ホーム画面は「ポータル」「スペース「〇〇」」「ホーム（アプリ「〇〇」）」「アプリケーションランチャー」
    here() {
      const s = api.walkState();
      if (!s) return '（操作確認モードではない）';
      if (s.page === 'home') return s.target === 'salesforce' ? `ホーム（アプリ「${appName(s.appId)}」）` : 'ポータル';
      if (s.page === 'space') return `スペース「${appName(s.appId)}」`;
      if (s.page === 'launcher') return 'アプリケーションランチャー';
      const d = state().designs.find((x) => x.id === s.designId);
      const sc = d && d.screens.find((x) => x.id === s.screenId);
      return `${d ? d.name : s.designId}／${sc ? sc.name : s.screenId}`;
    },
    // 帯の下の通知（表示している時だけ）
    msg() { const m = $('#wk-msg'); return m && !m.hidden ? norm(m.textContent) : ''; },
    target: (kind, arg = null) => findPressTarget(doc, kind, arg),
    // 押す。見つからない時は、今の場所を書いて失敗にする
    press(kind, arg = null) {
      const el = w.target(kind, arg);
      if (!el) throw new assert.AssertionError({ message: `押す所が見つからない: ${kind}「${fmt(arg)}」（今の場所: ${w.here()}）` });
      click(el);
      return el;
    },
    // Salesforce のナビゲーションバーのタブを押す。タブに表示されていない時は「さらに表示」のメニューから選ぶ
    pressNav(name) {
      const tab = w.target('タブ（ナビゲーションバー）', name);
      if (tab) { click(tab); return; }
      w.press('さらに表示');
      w.press('メニューの項目', name);
    },
    // 筋書きの 1 手（[種類, 名前]）
    // 「ウィンドウで選ぶ」は、開いているウィンドウ（進む条件を選ぶウィンドウなど）で arg を含む行を選んで進む
    async step([kind, arg]) {
      if (kind === 'ウィンドウで選ぶ') {
        if (!$('#dialog-root .modal')) throw new assert.AssertionError({ message: `ウィンドウが開いていない（「${arg}」を選ぶ所。今の場所: ${w.here()}）` });
        await w.choose(arg);
        return;
      }
      if (kind === 'ナビゲーションバー') w.pressNav(arg);
      else w.press(kind, arg);
      await settle();
    },
    // 文字を入れる（kind は '項目'〔arg は項目名〕か '検索欄'）。文字を入れる欄（input・textarea・contenteditable）がない時は、アイテムの箱を押してから探し直す。
    // 入れ方は人と同じく、欄の値を変えて input と change を起こす
    async typeInto(kind, arg, text) {
      const editable = (p) => p && p.querySelector('input:not([type="radio"]):not([type="checkbox"]), textarea, [contenteditable="true"], [contenteditable=""]');
      let part = w.target(kind, arg);
      if (!part) throw new assert.AssertionError({ message: `文字を入れるアイテムがない: ${kind}「${fmt(arg)}」（今の場所: ${w.here()}）` });
      let box = editable(part);
      if (!box) {
        const id = part.dataset.partId;
        click(part.querySelector('.pbox, .psearch, .pval, .pph') || part);
        await settle();
        part = $(`#wk-stage .part[data-part-id="${id}"]`);
        box = editable(part);
      }
      if (!box) throw new assert.AssertionError({ message: `文字を入れる欄がない: ${kind}「${fmt(arg)}」（今の場所: ${w.here()}）` });
      box.focus();
      if ('value' in box && box.tagName !== 'DIV') box.value = text;
      else box.textContent = text;
      const W = a.window;
      box.dispatchEvent(new W.Event('input', { bubbles: true }));
      box.dispatchEvent(new W.Event('change', { bubbles: true }));
      await settle();
    },
    // 項目のアイテムに表示している値（文字を入れる欄があれば、その値。ない時はアイテムの文字から項目名を除いたもの）
    fieldText(label) {
      const part = w.target('項目', label);
      if (!part) return '（アイテムがない）';
      const box = part.querySelector('input:not([type="radio"]):not([type="checkbox"]), textarea');
      if (box) return norm(box.value);
      return norm(part.textContent).replace(label, '').trim();
    },
    // 表の行のうち、表示している行の文字（隠した行〔hidden・display:none〕を除く）
    shownRows(label) {
      const part = w.target('項目', label);
      if (!part) return null;
      const W = a.window;
      const shown = (el) => {
        for (let x = el; x && x !== part; x = x.parentElement) if (x.hidden || W.getComputedStyle(x).display === 'none') return false;
        return true;
      };
      return [...part.querySelectorAll('tr, .ptl-rec, .pkb-card')].filter((r) => !r.querySelector('th') && shown(r)).map((r) => norm(r.textContent));
    },
    // 表の行（見出しの行を除く）のうち、text を含む最初の行が何行目か（1 から数える。ない時は 0）
    rowIndex(label, text) {
      const part = w.target('項目', label);
      const rows = part ? [...part.querySelectorAll('tr, .ptl-rec, .pkb-card')].filter((r) => !r.querySelector('th')) : [];
      return rows.findIndex((r) => norm(r.textContent).includes(text)) + 1;
    },
    // 通知の文字（帯の下の通知と、画面の中のトースト〔role="status"・クラス名に toast〕）
    notices() {
      const m = w.msg();
      const toasts = $$('#wk-stage [role="status"], #wk-stage [class*="toast"]').map((el) => norm(el.textContent)).filter(Boolean);
      return [m, ...toasts].filter(Boolean).join(' / ');
    },
    // キーを押す（フォーカスのある要素で keydown を起こす。el を渡した時は、その要素にフォーカスを置いてから）。
    // ボタンの要素の上の Enter・Space は、アプリが止めなければ、ブラウザと同じくボタンを押す（jsdom はキーでボタンを押さないため）
    async key(key, el = null) {
      if (el) el.focus();
      const target = doc.activeElement || doc.body;
      const go = target.dispatchEvent(new a.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      if (go && (key === 'Enter' || key === ' ') && target.tagName === 'BUTTON' && target.isConnected) target.click();
      await settle();
    },
    // フォーカスのある要素の文字
    focusText: () => norm((doc.activeElement || {}).textContent),
    // ステータスの操作のボタンを押す。cond を渡した時は、条件を選ぶウィンドウで cond の行を選んで実行する。ウィンドウの行の文字を返す
    async act(label, cond = null) {
      w.press('ボタン', label);
      await settle();
      const dlg = $('#dialog-root .modal');
      if (!cond) { assert.equal(dlg, null, `操作「${label}」で、条件を選ぶウィンドウを開かない`); return []; }
      assert.ok(dlg, `操作「${label}」で、条件を選ぶウィンドウを開く`);
      return w.choose(cond);
    },
    // 開いているウィンドウで、text を含む行を選んで、肯定のボタンを押す。ウィンドウの行の文字を返す
    async choose(text) {
      const rows = $$('#dialog-root label');
      const row = rows.find((l) => norm(l.textContent).includes(text));
      assert.ok(row, `ウィンドウに「${text}」の行がある（行: ${rows.map((l) => norm(l.textContent)).join(' / ')}）`);
      row.querySelector('input').checked = true;
      click($('#dialog-root [data-dlg="ok"]'));
      await settle();
      return rows.map((l) => norm(l.textContent));
    },
    // 開いているウィンドウを［キャンセル］で閉じる
    async closeDialog() {
      const c = $('#dialog-root [data-dlg="cancel"]');
      if (c) { click(c); await settle(); }
    },
    // ブラウザの履歴が落ち着くまで待つ（［← 戻る］が戻したブラウザの履歴の popstate〔walk.histSkip〕を、アプリが受け終わるまで）
    settleHistory: () => until(() => { const s = api.walkState(); return !s || !s.histSkip; }),
    // ブラウザの戻る。履歴が落ち着いてから戻り、戻り先の数（trail）が減るまで待つ（上限 3 秒）
    async browserBack() {
      await w.settleHistory();
      const s0 = api.walkState();
      const before = s0 ? s0.trail.length : -1;
      a.window.history.back();
      await until(() => { const s = api.walkState(); return !s || s.trail.length !== before; });
      await settle();
    },
    // ［⌂ ホーム画面に戻る］（押せる時だけ）
    goHome() { const h = w.target('ホーム画面に戻る'); if (h && !h.disabled) click(h); },
    restart(target) { api.runCommand('endWalkthrough'); api.startSystemWalk(target); },
    // 進捗バーの今のステータス・ステータスの表示・選んでいるタブ・選んでいるツリーの行
    stepOn: () => norm(($('#wk-stage .psteps span.on') || {}).textContent),
    badge: () => norm(($('#wk-stage .pstatus .pbadge') || {}).textContent),
    tabOn: () => norm(($('#wk-stage .ptabs span.on') || {}).textContent),
    treeOn: () => norm(($('#wk-stage .ptr-row.on .ptr-name') || {}).textContent),
    // 表示しているボタンのうち、names に入るものの文字
    shownButtons: (names) => $$('#wk-stage .part .pbtn').filter((b) => !b.closest('.wk-hide')).map((b) => norm(b.textContent)).filter((n) => names.includes(n)),
    // Salesforce のナビゲーションバーのアプリ名と、タブ（選んでいるタブに「（選択）」。「さらに表示」は除く）
    sfApp: () => norm(($('#wk-stage .sfb-nav .sfb-app') || {}).textContent),
    sfTabs: () => $$('#wk-stage .sfb-nav > .sfb-tab').filter((el) => !norm(el.textContent).includes('さらに表示'))
      .map((el) => norm(el.textContent) + (el.classList.contains('on') ? '（選択）' : '')),
    // 画面一覧の「つながっていない」の画面（画面設計の名前／画面の名前）と、見出しの「確認済み 〇／〇」
    lostRows: () => $$('#wk-list [data-wl-design]').filter((r) => r.querySelector('.wl-lost')).map((r) => {
      const d = state().designs.find((x) => x.id === r.dataset.wlDesign);
      const sc = d && d.screens.find((x) => x.id === r.dataset.wlScreen);
      return `${d ? d.name : '?'}／${sc ? sc.name : '?'}`;
    }),
    listHead: () => norm(($('#wk-list .wl-head span') || {}).textContent),
  };
  return w;
}

module.exports = { SAMPLE, tick, settle, until, click, norm, bootSample, bootWalkHtml, walker };
