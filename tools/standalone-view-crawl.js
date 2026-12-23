// tools/standalone-view-scenes.js が、ページの中で使う関数（前の版の表示中に、押せるものを全部押す）。page.evaluate でページへ渡すので、外の変数を使わない。
'use strict';

// window.__V を作る。prepare() は画面設計の名前の並びを返し、run(n) は n 番目の画面設計の前の版で、画面・図・選んだアイテムごとに押せるものを全部押す
function installViewCrawl() {
  const T = window.__test__;
  const V = { targets: [] };
  window.__V = V;
  const CTRL = 'button, input, select, textarea, summary, [data-action], [data-drag], [tabindex="0"]';
  // 前の版の表示を終える・ほかの所へ移るもの（変わるのが正しい）は、押さない
  const LEAVE = ['rev-stop-view', 'rev-restore-viewing', 'home', 'back-system'];
  const root = () => document.querySelector('#app');
  const shown = (e) => e.checkVisibility() && e.getClientRects().length > 0;
  const nameOf = (e) => [e.dataset.action || e.dataset.drag || e.dataset.pf || e.id || e.className || e.tagName, (e.textContent || e.value || '').trim().slice(0, 16)].join(':');
  const list = () => [...root().querySelectorAll(CTRL)].filter((e) => shown(e) && !e.disabled && !LEAVE.includes(e.dataset.action));
  const toast = () => document.querySelector('#toast');
  const closeAll = () => {
    const b = document.querySelector('.modal [data-dlg="cancel"]'); if (b) b.click();
    if (T.walkState()) T.endWalkthrough();
  };

  V.prepare = () => {
    T.buildCrmSample({ name: '顧客管理システム', target: 'salesforce', look: 'salesforce' });
    V.targets = T.visibleDesigns(T.store.state).map((d) => d.id);
    V.targets.forEach((id) => { T.actions.addRevision(id, { note: '確認用の版' }); T.actions.updateDesignInfo(id, { description: '版の後に変更した説明' }); });
    return V.targets.map((id) => T.store.state.designs.find((d) => d.id === id).name);
  };

  // 状態の並び: 画面ごと（何も選ばない・種類ごとに 1 つ・2 つ・吹き出し）と、項目一覧（項目ごと）・3 つの図
  const statesOf = (d) => {
    const out = [];
    const types = new Set();
    d.screens.forEach((s) => {
      out.push(() => T.openScreen(s.id));
      s.parts.filter((p) => !types.has(p.type) && types.add(p.type)).forEach((p) => out.push(() => { T.openScreen(s.id); T.selectPart(p.id); }));
      if (s.parts.length > 2) out.push(() => { T.openScreen(s.id); T.ui.sel = s.parts.slice(0, 3).map((p) => ({ k: 'p', id: p.id })); T.updateEditor(); });
      s.callouts.slice(0, 1).forEach((c) => out.push(() => { T.openScreen(s.id); T.ui.sel = [{ k: 'c', id: c.id }]; T.updateEditor(); }));
    });
    out.push(() => T.runCommand('openItems'));
    const itemTypes = new Set();
    d.items.filter((i) => !itemTypes.has(i.type) && itemTypes.add(i.type)).forEach((i) => out.push(() => { T.runCommand('openItems'); T.selectItem(i.id); }));
    ['openMap', 'openProcess', 'openFlow'].forEach((c) => out.push(() => T.runCommand(c)));
    return out;
  };
  const press = (e) => {
    const o = { bubbles: true, cancelable: true };
    if (e.matches('input, select, textarea')) {
      if (e.type === 'checkbox' || e.type === 'radio') { e.click(); return; }
      if (e.tagName === 'SELECT') e.selectedIndex = e.options.length - 1; else e.value = '9';
      e.dispatchEvent(new Event('input', o)); e.dispatchEvent(new Event('change', o));
      return;
    }
    e.dispatchEvent(new MouseEvent('mousedown', { ...o, button: 0, buttons: 1 }));
    document.dispatchEvent(new MouseEvent('mousemove', { ...o, clientX: 300, clientY: 300, buttons: 1 }));
    document.dispatchEvent(new MouseEvent('mouseup', { ...o, clientX: 300, clientY: 300 }));
    e.click();
  };

  V.run = async (n) => {
    const id = V.targets[n];
    const r = { pressed: 0, states: 0, changed: [], refused: [], silent: [], noReason: [] };
    T.leaveViewing(); T.openDesign(id); T.showAiTab(false);
    const rev = T.currentDesign().revisions.at(-1).id;
    const start = () => { closeAll(); T.leaveViewing(); if (T.ui.view !== 'editor' || T.ui.designId !== id) T.openDesign(id); T.showAiTab(false); T.startViewRevision(rev); };
    start();
    const real = JSON.stringify(T.store.realState), seen = JSON.stringify(T.store.state);
    const states = statesOf(T.currentDesign());
    for (const go of states) {
      r.states += 1;
      start(); go();
      [...root().querySelectorAll('button, input, select, textarea')].filter((e) => shown(e) && e.disabled && !/前の版/.test(e.title + (e.closest('label, .field, .set-fold') || { title: '' }).title)).forEach((e) => r.noReason.push(nameOf(e)));
      const count = list().length;
      for (let k = 0; k < count; k += 1) {
        const e = list()[k];
        if (!e) break;
        const name = nameOf(e);
        toast().hidden = true; toast().textContent = '';
        const before = root().innerHTML.length + T.ui.zoom;
        press(e);
        await Promise.resolve();
        r.pressed += 1;
        const now = T.store.isViewing ? [JSON.stringify(T.store.realState), JSON.stringify(T.store.state)] : [JSON.stringify(T.store.state), seen];
        if (now[0] !== real || now[1] !== seen) { r.changed.push(name); T.store.isViewing ? null : T.store.undo(); return r; }
        if (/変更できません/.test(toast().textContent)) r.refused.push(name);
        else if (!document.querySelector('.modal') && root().innerHTML.length + T.ui.zoom === before && e.matches('button, [data-action]')) r.silent.push(name);
        start(); go();
      }
    }
    start(); closeAll(); T.leaveViewing();
    return r;
  };
}

module.exports = { installViewCrawl };
