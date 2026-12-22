// tools/shoot-app-focus.js が、ページの中で使う関数（欄の一覧・見本の組み立て・画面の開き直し）。page.evaluate でページへ渡すので、外の変数を使わない。
'use strict';

// window.__F を作り、調べる画面と設定（subjects）の名前を返す。base は、欄を 1 つ操作するたびに戻す中身
function installPageTools(DESIGN_ID) {
  const T = window.__test__;
  const FIELDS = 'select, input, textarea, button, summary, [tabindex="0"]';
  const SIDE = '#side-panel, #db-view', SYS = '#sys-view, #sys-side, #sys-box';
  const shown = (e) => !e.disabled && e.tabIndex >= 0 && e.type !== 'file' && e.checkVisibility() && e.getClientRects().length > 0;
  const foldOf = (e) => (e.closest('[data-fold-key]') ? e.closest('[data-fold-key]').dataset.foldKey : '');
  const identity = (e) => (!e || e === document.body ? null
    : JSON.stringify([e.tagName, e.type || '', e.id, { ...e.dataset }, e.name || '', e.type === 'radio' ? e.value : '', foldOf(e)]));
  const F = { base: null, subjects: [], roots: '' };
  window.__F = F;
  F.list = () => [...document.querySelectorAll(F.roots)].flatMap((r) => [...r.querySelectorAll(FIELDS)]).filter(shown)
    .filter((e) => !e.closest('#side-ai') && !(e.type === 'radio' && !e.checked));
  F.ids = () => F.list().map(identity);
  F.active = () => identity(document.activeElement);
  // 動いたり消えたりしてはいけない物: アイテムと吹き出し・工程の数と位置、選んでいる項目と矢印（欄の機能で増減する項目と矢印の数は見ない）
  F.things = () => JSON.stringify([
    T.store.state.designs.map((d) => [d.id, d.items.some((it) => it.id === T.ui.itemId), d.screens.map((s) => [s.parts.map((p) => [p.id, p.x, p.y]), s.callouts.length])]),
    [...T.store.state.systems, ...T.store.state.bizFlows].map((y) => [y.roles.length, y.swimlane.steps.map((x) => [x.id, x.pos, x.x, x.y, x.col]), y.swimlane.edges.some((e) => e.id === T.ui.edgeSel)]),
  ]);
  // 続けて押すキーを調べる所: 右のパネルの中か、フォーカスが外れた時。文字の欄では、文字の操作になるので調べない
  F.pressable = () => (!F.active() || !!document.activeElement.closest('#side-panel, #sys-side-panel')) && !document.activeElement.matches('input:not([type=checkbox]):not([type=radio]), textarea');
  F.closeDialog = () => { const b = document.querySelector('.modal [data-dlg="cancel"]'); if (b) b.click(); };
  F.enter = (i) => {
    F.closeDialog();
    T.store.state = structuredClone(F.base);
    T.store.undoStack.length = 0;
    if (T.ui.view === 'editor') T.showAiTab(false);
    F.subjects[i].go();
    document.activeElement.blur();
    return F.ids();
  };
  F.focus = (id) => {
    const e = F.list().find((x) => identity(x) === id);
    if (!e) return { on: false };
    e.scrollIntoView({ block: 'nearest' });
    e.focus();
    return {
      last: [...document.querySelectorAll(`${FIELDS}, a[href]`)].filter(shown).at(-1) === e, on: document.activeElement === e, tag: e.tagName, type: e.type || '', options: e.tagName === 'SELECT' ? [e.selectedIndex, e.options.length] : null,
      text: e.matches('input:not([type=checkbox]):not([type=radio]):not([type=color]), textarea'),
    };
  };
  F.after = () => ({
    active: F.active(), dialog: !!document.querySelector('.modal'), view: T.ui.view, side: (document.querySelector('#side-settings, #sys-side') || { dataset: {} }).dataset.key || '',
    chosen: T.ui.view === 'editor' ? T.ui.sel.length > 0 || !!T.ui.itemId : T.ui.stepSels.length > 0 || !!T.ui.edgeSel,
  });

  // マウスで押す位置（見えない選択ボタンはラベル）。文字の欄・メニューを開くボタン・AI のタブの切り替え・ほかの物に重なって押せない欄・
  // 選択肢が 1 つの選択欄（値が変わらない）・押した後に処理がフォーカスを当てる設計ノートの段階のタブ（v2.1.0 と同じ）は null
  F.mouseAt = (id) => {
    const e = F.list().find((x) => identity(x) === id);
    if (!e || e.matches('input:not([type=checkbox]):not([type=radio]), textarea, [aria-haspopup], #side-tab-ai, [data-action="sys-note-tab"]') || (e.options && e.options.length < 2)) return null;
    e.scrollIntoView({ block: 'center' });
    const box = (e.type === 'radio' && e.closest('label')) || e;
    const r = box.getBoundingClientRect();
    const [x, y] = [r.left + Math.min(r.width / 2, 40), r.top + r.height / 2];
    const hit = document.elementFromPoint(x, y);
    return hit && (box.contains(hit) || hit.contains(box)) ? { x, y, select: e.tagName === 'SELECT' } : null;
  };
  F.pickOther = (id) => {
    const e = F.list().find((x) => identity(x) === id);
    if (!e || e.options.length < 2) return;
    e.selectedIndex = e.selectedIndex ? 0 : 1;
    ['input', 'change'].forEach((type) => e.dispatchEvent(new Event(type, { bubbles: true })));
  };
  F.heldByMouse = () => {
    const e = document.activeElement;
    return !!e.closest('#side-panel, #sys-side-panel, #db-view, #sys-view') && !e.closest('#side-ai') && !e.matches('input:not([type=checkbox]):not([type=radio]), textarea, [role="menuitem"]');
  };

  // 閉じている区分を全部開く
  const openFolds = () => {
    for (let k = 0; k < 40; k += 1) {
      const f = [...document.querySelectorAll('#side-settings details[data-fold-key]:not([open])')].find((x) => x.checkVisibility());
      if (!f) return;
      T.runCommand('toggleSettingFold', f.dataset.foldKey);
    }
  };
  // カードと条件の欄を増やす（追加のボタンを押し、空の選択欄は 2 つ目の選択肢を選ぶ）
  const enrich = () => {
    const pressed = new Set();
    for (let k = 0; k < 60; k += 1) {
      openFolds();
      const list = [...document.querySelectorAll('#side-settings select, #side-settings button[data-action$="-add"]')].filter((e) => !e.disabled);
      const next = list.find((e) => !pressed.has(identity(e)) && (e.tagName === 'BUTTON' || (e.selectedIndex === 0 && e.options.length > 1)));
      if (!next) return;
      pressed.add(identity(next));
      if (next.tagName === 'BUTTON') next.click();
      else { next.selectedIndex = 1; next.dispatchEvent(new Event('change', { bubbles: true })); }
      F.closeDialog();
    }
  };
  const add = (name, roots, go) => F.subjects.push({ name, go: () => { F.roots = roots; go(); openFolds(); } });
  const open = () => T.openDesign(DESIGN_ID);
  const choose = (sel) => { open(); T.ui.sel = sel; T.updateEditor(); };

  const addEditorSubjects = () => {
    const id = T.actions.createDesign('確認用の画面設計', 'kintone');
    T.store.commit((s) => { s.designs.find((x) => x.id === (id.id || id)).id = DESIGN_ID; s.systems[0].designIds.push(DESIGN_ID); });
    open();
    const parts = [];
    Object.keys(T.PART_TYPES).forEach((type) => ['初期値', '設定済み'].forEach((state) => {
      T.actions.addPart(DESIGN_ID, T.ui.screenId, type, { x: 32, y: 64 });
      const p = T.currentScreen().parts.at(-1);
      T.selectPart(p.id);
      if (state === '設定済み') enrich();
      parts.push([`${type}（${state}）`, p.id]);
    }));
    T.actions.addCallout(DESIGN_ID, T.ui.screenId, { x: 400, y: 400 });
    const co = T.currentScreen().callouts[0];
    parts.forEach(([name, pid]) => add(`アイテム ${name}`, SIDE, () => { open(); T.selectPart(pid); }));
    if (co) add('吹き出し', SIDE, () => choose([{ k: 'c', id: co.id }]));
    add('設定一括変更（4 つ選択）', SIDE, () => choose(parts.slice(0, 8).filter((_, i) => i % 2).map(([, pid]) => ({ k: 'p', id: pid }))));
    Object.keys(T.LOOKS || { kintone: 1, salesforce: 1 }).forEach((look) => add(`画面の設定 ${look}`, SIDE, () => { T.store.commit((s) => { s.designs.find((x) => x.id === DESIGN_ID).look = look; }); open(); }));
    const seen = new Set();
    T.currentDesign().items.filter((it) => !seen.has(it.type) && seen.add(it.type)).forEach((it) => add(`データベースの項目 ${it.type}`, SIDE, () => { open(); T.selectItem(it.id); }));
    ['openMap', 'openProcess', 'openFlow'].forEach((cmd) => add(`編集の画面の図 ${cmd}`, SIDE, () => { open(); T.runCommand(cmd); }));
  };
  const addSystemSubjects = () => {
    const sys = [['アプリ', T.store.state.systems[0].id], ['システム', 'rel:kintone'], ['業務フロー図', T.store.state.bizFlows[0].id]];
    sys.forEach(([name, sid]) => {
      T.openSystem(sid);
      const panels = [...document.querySelectorAll('#sys-rail [data-panel]')].map((b) => b.dataset.panel);
      panels.forEach((panel) => add(`${name}の画面 ${panel}`, SYS, () => T.openSystem(sid, { panel })));
      const y = [...T.store.state.systems, ...T.store.state.bizFlows].find((x) => x.id === sid);
      if (!y) return;
      const swim = () => T.openSystem(sid, { panel: 'swimlane' });
      const kinds = new Set();
      y.swimlane.steps.filter((x) => !kinds.has(x.kind) && kinds.add(x.kind)).forEach((x) => add(`${name}の工程 ${x.kind}`, SYS, () => { swim(); T.selectStep(x.id); }));
      add(`${name}の工程 2 つ選択`, SYS, () => { swim(); T.ui.stepSels = y.swimlane.steps.slice(0, 2).map((x) => x.id); T.renderSystem(); });
      if (y.swimlane.edges.length) add(`${name}の矢印`, SYS, () => { swim(); T.ui.edgeSel = y.swimlane.edges[0].id; T.renderSystem(); });
    });
  };
  addEditorSubjects();
  addSystemSubjects();
  F.base = structuredClone(T.store.state);
  return F.subjects.map((s) => s.name);
}

module.exports = { installPageTools };
