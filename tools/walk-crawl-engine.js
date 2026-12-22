// 操作確認用 HTML の巡回（tools/walk-crawl.js の中身）。jsdom で HTML を開き（窓を出さない）、ホーム画面から、たどり着いた全部の画面で押せる所を全部押す。
// 押した結果: 移る（新しい場所なら、その先も巡回する）・ウィンドウ（行を 1 つずつ選んで進む）・メニューが開く（メニューの項目も押す）・
// 押しても移らない（ボタン・リンクの文字・タイル・ウィンドウの ✕・押せる印のある行）。押すたびに［← 戻る］で戻し、戻れない時は場所を指定して戻す。
// 選んだ値ごと: 画面のドロップダウン・ラジオボタン・ツリーの末端の行の値を 1 つずつ選び、そのたびに画面のボタン・リンクの文字を押す。
// ある値では直接移り、ほかの値では「どの条件で進みますか」のウィンドウになるボタンは、ウィンドウになった値を「分岐の欠け」にする。
// 場所は、画面（walkAtOf）と、画面に表示しているステータス（進捗バー・ステータスの表示）と Salesforce のアプリで見分ける
'use strict';

const { bootApp } = require('../test/harness');
const { finalizeRaw } = require('./walk-crawl-merge');

const tick = () => new Promise((r) => setTimeout(r, 0));
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
// 押しても移らない時に「押しても移らない所」にする種類（check_walkthrough の deadEnds と同じ数え方。統括役の判断）。
// タブ（今選んでいるタブを除く）と、ツリーの末端の行（今選んでいる行を除く）も数える。ただし、条件別移動先で選ぶ値に使うツリーの行は、分岐の欠けの側で数える。
// 製品の部位（帯の［＋］と鉛筆・［新規］［編集］・表の行の詳細の画面など）は、移る画面がないと知らせた時に数える
// グラフ（2026-12-17）は、押せる印のあるグラフ（移動先か通知文のあるグラフ）だけを押すので、移らない時は外れに数える
const DEAD_KINDS = ['ボタン', 'リンク', 'タイル', 'ウィンドウの ✕', 'タブ', 'グラフ'];
const NO_SCREEN = /移動先がありません|画面がありません|見つかりません/;
// 前の画面に戻る所（ボタン・リンク・表の行移動先）を、戻り先のない場所で押した時の通知。画面設計の欠けではないので数えない（2 回目の受入検査の直し）
const NO_BACK = /^前の画面がありません$/;
const OUT_OF_SCOPE = /入っていません/;

// only は範囲を絞る時の { design: 画面設計の名前か id } か { system: アプリの名前か id }（2026-12-17。画面の多いシステムを、画面設計・アプリごとに巡回するため）
// onPress は、押すたびに呼ぶ関数（押した場所の名前・押した所の種類。巡回の時間を測る台本が使う）。
// stop は、その文字を含む「押しても移らない所」（画面 種類 文字）を見つけたら、巡回を止める（押した順を早く得るため）。
// found は、新しい場所を見つけた時に呼ぶ関数（複数の処理で同時に巡回する時。tools/walk-crawl-parallel.js）。ある時は、その場所を巡回せずに found に渡す。どれも 2026-12-21
function crawler(html, { maxPress = 30000, only = null, onPress = null, stop = '', found = null } = {}) {
  const a = bootApp({ html, url: 'https://localhost/vendor/walk.html' });
  // ブラウザの履歴（history.pushState・back）は使わない。巡回ツールは、元の場所に戻す時に戻り先（walk.trail）を直接戻すので、
  // ブラウザの履歴と戻り先がずれ、後から届く popstate で［← 戻る］が余分に動き、✕ などが「移らない」ように見えるため。
  // ブラウザの戻るの試験は test/walk-scenarios*.test.js で行う
  ['pushState', 'replaceState', 'back', 'forward', 'go'].forEach((k) => { try { a.window.history[k] = () => {}; } catch (e) { /* 差し替えられない時は、そのまま */ } });
  const doc = a.document;
  const $ = (s) => doc.querySelector(s);
  const out = { reached: new Set(), deadEnds: new Map(), outOfScope: new Map(), branchGaps: new Map(), notices: new Map(), stuck: [], unexamined: [], pressed: 0 };
  // 調べられない所（前の版のアプリが出力した HTML などで、押す・選ぶ操作が失敗した所）。巡回は止めずに、ここに書く
  const unexamined = (screen, what, reason) => out.unexamined.push({ screen, what, reason });
  const guard = async (screen, what, fn) => {
    try { await fn(); } catch (e) { unexamined(screen, what, `${e && e.name}: ${e && e.message}`); }
  };
  let api;
  const click = (el) => el.dispatchEvent(new a.window.MouseEvent('click', { bubbles: true }));
  const settle = async () => { await tick(); await tick(); };
  const stage = () => $('#wk-stage');
  const live = (el) => !el.closest('.wk-hide, .sc-under, .wk-dd');

  // 今の場所の名前と、見分けるためのキー
  const name = () => {
    const s = api.walkState();
    if (!s) return '（操作確認モードではない）';
    if (s.page) return { home: 'ホーム画面', space: 'スペースの画面', launcher: 'アプリケーションランチャー' }[s.page] || s.page;
    const d = api.store.state.designs.find((x) => x.id === s.designId);
    const sc = d && d.screens.find((x) => x.id === s.screenId);
    return `${d ? d.name : s.designId}／${sc ? sc.name : s.screenId}`;
  };
  const shownStatus = () => [norm(($('#wk-stage .psteps span.on') || {}).textContent), norm(($('#wk-stage .pstatus .pbadge') || {}).textContent)].filter(Boolean).join('・');
  // 今のレコードのステータス（画面に表示していなくても入れる。自動の操作で一覧の画面へ移った後も、進んだステータスで押せる所を調べるため）
  const recStatus = (s) => { const c = (s.cur || {})[s.designId]; return (s.status || {})[c ? `${s.designId}#${c}` : s.designId] || ''; };
  // Salesforce は、画面設計の画面を表示するアプリ（walk.app）でナビゲーションバーが変わるので、キーに入れる
  const key = () => { const s = api.walkState(); return s ? JSON.stringify([api.walkAtOf(), shownStatus(), s.target === 'salesforce' ? s.app || '' : '', s.page ? '' : recStatus(s)]) : 'end'; };
  const snap = () => {
    const s = api.walkState();
    return { key: key(), trail: s.trail.length, trailCopy: JSON.stringify(s.trail), logCopy: JSON.stringify(s.statusLog || []), at: api.walkAtOf(), keep: JSON.parse(JSON.stringify(Object.fromEntries(Object.keys(s).filter((k) => !NAV_KEYS.includes(k)).map((k) => [k, s[k]])))) };
  };
  // 今の画面で選んでいる値（選んだ値 walk.picks のうち、キーに今の画面の id を含むもの）
  const picksText = () => {
    const s = api.walkState();
    return s && s.picks ? Object.entries(s.picks).filter(([k]) => s.screenId && k.includes(s.screenId)).map(([, p]) => p.v).join('・') : '';
  };

  // 押せる所の一覧 [{ key, kind, label, el, marked }]。key は種類・文字・同じ種類と文字の何番目か（描き直した後に、同じ所を探すため）
  // アプリケーションランチャーは、ホームの上に重ねたウィンドウなので、ウィンドウの中だけを押す（後ろの画面は押せない）
  function pressables() {
    let st = stage();
    if (st && api.walkState() && api.walkState().page === 'launcher') st = st.querySelector('.wsf-launch') || st;
    if (!st) return [];
    const list = [];
    const add = (kind, el, label) => { if (el && live(el)) list.push({ kind, el, label: norm(label).slice(0, 40), marked: el.classList.contains('wk-go') || !!el.dataset.wgo }); };
    st.querySelectorAll('.part.pt-button').forEach((el) => add('ボタン', el, el.textContent));
    st.querySelectorAll('.part.pt-link').forEach((el) => add('リンク', el, el.textContent));
    // グラフ（2026-12-17）は、移動先か通知文のある（押せる印の付いた）グラフだけを押す（どちらもないグラフは、check_walkthrough の deadEnds に数えないため）
    st.querySelectorAll('.part.pt-graph.wk-go').forEach((el) => add('グラフ', el, (el.querySelector('.plabel-text') || el).textContent));
    st.querySelectorAll('.part .ptm').forEach((el) => add('タイル', el, (el.querySelector('b') || el).textContent));
    // タブとツリーの行は、画面設計で今選んでいるタブ・行（props.current）を除く（操作確認の中で選んだ行が変わっても、同じ所を押すため）
    st.querySelectorAll('.part.pt-tabs .ptabs span').forEach((el) => { if (norm(el.textContent) !== norm(propsOf(el).current)) add('タブ', el, el.textContent); });
    st.querySelectorAll('.part.pt-tree .ptr-row').forEach((el) => {
      const nm = norm((el.querySelector('.ptr-name') || el).textContent);
      if (nm !== treeName(String(propsOf(el).current || '').split(' > ').pop())) add(norm((el.querySelector('.ptr-tw') || {}).textContent) ? 'ツリーの開閉' : 'ツリーの行', el, nm);
    });
    st.querySelectorAll('.part').forEach((p) => {
      const label = norm((p.querySelector('.plabel-text, .pfr-head b') || {}).textContent);
      [...p.querySelectorAll('tr, .ptl-rec, .pkb-card')].filter((r) => !r.querySelector('th') && !isTotalRow(r)).forEach((r, i) => add('行', r, `${label} の ${i + 1} 行目`));
    });
    st.querySelectorAll('.sc-win-x').forEach((el) => add('ウィンドウの ✕', el, '✕'));
    // 製品の部位（ホーム画面のアプリ・スペース・タイル、共通ヘッダー、アプリの帯、ナビゲーションバー、メニューの項目など。押せる印のある所）
    st.querySelectorAll('.wk-go, [data-wgo]').forEach((el) => {
      if (!el.closest('.part')) add('製品の部位', el, el.getAttribute('title') || el.textContent);
    });
    // アイテムの中の製品の部位（ルックアップの値・関連レコード一覧の［一覧で表示］・表の列のボタン。印 data-wprod。値移動先のある項目の値。印 data-wvalue。2 回目の受入検査の直し）
    st.querySelectorAll('.part[data-wprod], .part [data-wprod], .part[data-wvalue]').forEach((el) => add('製品の部位', el, el.getAttribute('title') || el.textContent));
    // 操作確認の帯の［⚡ 自動の操作「〇〇」を実行する］（製品が自動で進める操作。帯のほかのボタン〔戻る・ホーム・画面一覧〕は押さない）
    doc.querySelectorAll('#wk-band [data-walk="auto"]').forEach((el) => add('自動の操作', el, el.textContent));
    const seen = {};
    list.forEach((p) => { const k = `${p.kind}|${p.label}`; seen[k] = (seen[k] || 0) + 1; p.key = `${k}|${seen[k]}`; });
    return list;
  }
  const find = (k) => pressables().find((p) => p.key === k) || null;
  // ツリーの行の名前（アプリは、行の終わりの「（数字）」を件数として別に表示するので、比べる時は外す）
  const treeName = (v) => norm(v).replace(/\s*[（(]\d+[)）]$/, '');
  // 要素 el のアイテムの props（今の画面設計のデータから。ホーム画面〔Salesforce のアプリのホームにした画面〕では、そのアイテムのある画面設計から。2026-12-17）
  function propsOf(el) {
    const part = el.closest('.part');
    const id = api.walkState().designId;
    const d = part && api.store.state.designs.find((x) => (id ? x.id === id : x.screens.some((sc) => sc.parts.some((q) => q.id === part.dataset.partId))));
    const p = d && d.screens.flatMap((x) => x.parts).find((q) => q.id === part.dataset.partId);
    return (p && p.props) || {};
  }

  // 要素 el のアイテムが、条件別移動先（props.routes）を持つか。ホーム画面の画面設計の画面のアイテムは、今の画面設計の外にあるので、全部の画面設計から探す
  function hasRoutes(el) {
    const part = el.closest('.part');
    if (!part) return false;
    let props = propsOf(el);
    if (!Object.keys(props).length) {
      const p = api.store.state.designs.flatMap((d) => d.screens.flatMap((x) => x.parts)).find((q) => q.id === part.dataset.partId);
      props = (p && p.props) || {};
    }
    return Array.isArray(props.routes) && props.routes.length > 0;
  }

  // 開いているウィンドウを閉じ、メニューを閉じて、base の場所に戻す（［← 戻る］で戻れない時は、場所を指定して戻す）
  // 場所と履歴の欄（戻す時に元に戻さない欄。walkGoTo が場所を決め、履歴は［← 戻る］の数え方に使う）。
  // under・underDesign は、小さなウィンドウの画面を開いた元（場所の欄。2026-12-17）
  const NAV_KEYS = ['trail', 'hist', 'histSkip', 'histWait', 'seen', 'statusLog', 'saveToast', 'listOpen', 'zoom', 'page', 'target', 'appId', 'designId', 'screenId', 'under', 'underDesign', 'pickN', 'recN'];
  // jump は、［← 戻る］を押さずに、base の中身で直接戻す（ほかの処理が見つけた場所へ移る時。押して戻ると、関係のない画面を何度も描き直すため）
  async function restore(base, jump = false) {
    const c = $('#dialog-root [data-dlg="cancel"]');
    if (c) { click(c); await settle(); }
    for (let n = 0; !jump && n < 50 && api.walkState() && key() !== base.key && api.walkState().trail.length > base.trail; n++) {
      click($('#wk-band [data-walk="back"]'));
      await settle();
    }
    const s = api.walkState();
    if (!s) return false;
    // 選んだ値・ツリーの開閉・入力した値・レコードも、元の場所の時に戻す（選んだ値で表示が変わるアイテム〔条件で表示する項目など〕を、元の形で押すため）
    // 場所と履歴の欄（NAV_KEYS）のほかは、全部元の場所の時に戻す。ステータス・選んだ値・ツリーの開閉・入力した値・レコードのほか、
    // 開いているメニュー・ドロップダウン・Salesforce の新規作成のウィンドウなど（前の版のアプリにしかない欄も、名前を決め打ちせずに戻す）
    const fields = [...new Set([...Object.keys(s), ...Object.keys(base.keep)])].filter((k) => !NAV_KEYS.includes(k));
    const same = (k) => JSON.stringify(s[k]) === JSON.stringify(base.keep[k]);
    // 戻り先と、ステータスの記録が元の場所の時と違う時も戻す（同じ画面へ移る所〔walkGoTo の again〕を押すと、場所は同じでも戻り先が 1 つ増える。
    // 増えたまま次の所を押すと、［前の画面に戻る］のボタンや ✕ が同じ画面へ戻り、「押しても移らない」と見分けるため。2026-12-21）
    const drift = JSON.stringify(s.trail) !== base.trailCopy || JSON.stringify(s.statusLog || []) !== base.logCopy;
    if (key() !== base.key || drift || stage().querySelector('.wsf-quick, .wsf-more-menu, .wk-dd') || !fields.every(same)) {
      fields.forEach((k) => { if (base.keep[k] !== undefined) s[k] = JSON.parse(JSON.stringify(base.keep[k])); else delete s[k]; });
      api.walkGoTo(base.at);
      await settle();
      // 同じ画面へ移る時も、アプリは戻り先を積む（walkGoTo の again）。積んだ分を外し、戻り先の数を元の場所の時にそろえる
      // （そろえないと、次に押した所で戻り先の数が変わり、移らない所を「移った」と見分ける）
      // 戻り先の中身も元の場所の時に戻す（数だけそろえると、戻り先の中身が違い、✕ や［← 戻る］の行き先が変わる）
      const w = api.walkState();
      if (w) { w.trail = JSON.parse(base.trailCopy); w.statusLog = JSON.parse(base.logCopy); }
    }
    return key() === base.key;
  }
  // seq（押す所のキーの並び）を、今の場所から順に押す。押せた時は、最後に押した所を返す
  async function replay(seq) {
    let p = null;
    for (const k of seq) {
      p = find(k);
      if (!p) return null;
      const m = $('#wk-msg');
      if (m) m.hidden = true;
      if (onPress) onPress(name(), p.kind);
      click(p.el);
      out.pressed += 1;
      await settle();
    }
    return p;
  }

  const record = (map, k, v) => { if (!map.has(k)) map.set(k, v); };
  // 戻り先の 1 つずつを、画面設計と画面の id（ページの時はページの名前）で表す
  const trailId = (t) => (t.screenId ? `${t.designId}/${t.screenId}` : t.page || '?');
  const trailIds = () => (api.walkState() ? api.walkState().trail.map(trailId) : []);
  // 押しても移らない所（行は、表ごとに 1 件にまとめる）
  // step は、base の場所でした操作（押した順 path の最後の 1 つ。tools/walk-replay.js で押し直して、原因を調べるため。2026-12-21）
  function deadEntry(base, p, msg, where = name(), step = { press: [p.key] }) {
    const label = p.kind === '行' ? p.label.replace(/ の \d+ 行目$/, '') : p.label;
    const k = `${where}|${p.kind}|${label}`;
    if (OUT_OF_SCOPE.test(msg)) return { map: 'outOfScope', k, v: { screen: where, kind: p.kind, label, message: msg } };
    return { map: 'deadEnds', k, v: { screen: where, kind: p.kind, label, message: msg, status: shownStatus(), picks: picksText(), path: [...base.path, step] } };
  }
  function deadEnd(...args) {
    const e = deadEntry(...args);
    record(out[e.map], e.k, e.v);
    if (stop && e.map === 'deadEnds' && `${e.v.screen} ${e.v.kind} ${e.v.label}`.includes(stop)) maxPress = -1;
  }

  // base の場所で、seq を押した結果を調べる（移った先が新しい場所なら、そこも巡回する）
  // 製品の部位（共通ヘッダー・ナビゲーションバー・メニューの項目など）は、どの画面で押しても行き先が同じなので、行き先ごとに 1 回だけ押す。その見分けの id（製品の部位でない時と、［← 戻る］は null）。
  // ［＋］・鉛筆など、表の列のボタン（data-wact。行のレコードで結果が変わる）と、小さなウィンドウの画面で押す所は、画面ごとに数える
  function chromeIdOf(base, p) {
    if (!p || p.kind !== '製品の部位') return null;
    const d = p.el.dataset;
    if (d.wgo === 'back') return null;
    // 小さなウィンドウの画面（下に画面を重ねた画面）では、ウィンドウの外を押すとウィンドウを閉じることがあるので、画面ごとに数える
    const perScreen = ['add', 'edit', 'detail'].includes(d.sk) || d.wact || !!stage().querySelector('.sc-under');
    // 条件別移動先のある列ボタン（2026-12-21）は、押した行の値で行き先が変わるので、行ごとに押す（p.key は、同じ文字の何番目か）
    return [d.wgo, d.id, d.sk, p.label, perScreen ? base.key : '', colHasRoutes(p.el) ? p.key : ''].join('|');
  }
  // 要素 el が、条件別移動先（colButtons の routes）のある列ボタンか（2026-12-21）
  function colHasRoutes(el) {
    if (!el.dataset.wcol) return false;
    const pr = propsOf(el);
    const b = pr.colButtons && typeof pr.colButtons === 'object' ? pr.colButtons[el.dataset.wcol] : null;
    return !!b && Array.isArray(b.routes) && b.routes.length > 0;
  }
  // 列ボタンの結果（直接移る行と、進む条件のウィンドウになる行が同じ列ボタンにあれば、ウィンドウになった行は分岐の欠け
  // 〔列ボタンの条件別移動先で移動先のない値〕。行の結果〔rowOutcome〕と同じ数え方。2026-12-21）
  const colRes = new Map();
  function colOutcome(base, p, o) {
    const part = p.el.closest('.part');
    const table = norm(((part && part.querySelector('.plabel-text, .pfr-head b')) || {}).textContent);
    const k = `${base.where}|${table}|${p.label}`;
    const r = colRes.get(k) || { screen: base.where, table, label: p.label, moved: false, dialog: [] };
    if (o === '移る') r.moved = true;
    else r.dialog.push(rowName(p.el.closest('tr, .ptl-rec, .pkb-card') || p.el));
    colRes.set(k, r);
  }
  async function tryPress(base, seq, depth = 0, item = null) {
    if (out.pressed > maxPress) return;
    if (!(await restore(base))) { out.stuck.push(`${name()} に戻れない（${seq.join(' → ')} の前）`); return; }
    const before = pressables().map((p) => p.key);
    // 製品の部位（共通ヘッダー・ナビゲーションバー・メニューの項目など）は、どの画面で押しても行き先が同じなので、行き先ごとに 1 回だけ押す
    // メニューの項目（seq の 2 つ目から）は、開いた時に読んだ要素 item で見分ける（元の場所では、メニューが閉じていて見つからないため）
    const last = item || find(seq[seq.length - 1]);
    const chrome = chromeIdOf(base, last);
    if (chrome && chromeDone.has(chrome)) return;
    // 押す前に済みにする（巡回の途中のほかの画面で、同じ所を押し直さないため）。ただし、メニューを開く所（MENU_OPENERS）は済みにしない。
    // 画面によっては、押すと戻り先が積まれて「移った」と見分けるため、最初に押した画面で済みにすると、メニューの項目を 1 度も押さない
    if (chrome && !MENU_OPENERS.includes(last.el.dataset.wgo)) chromeDone.add(chrome);
    const rule = pressRule(last); // 押す前の画面で、押す所の決まりを読む
    const trailBefore = trailIds(); // 押す前の戻り先（押しても移らない所の記録に入れる。押し直した時の戻り先と比べるため）
    const p = await replay(seq);
    if (!p) return;
    if (!api.walkState()) { out.stuck.push(`${seq.join(' → ')} で操作確認が終わった`); return; }
    const colRoutes = seq.length === 1 && p.kind === '製品の部位' && colHasRoutes(p.el);
    if ($('#dialog-root .modal')) {
      if (p.kind === '行') rowOutcome(base, p, 'ウィンドウ');
      if (colRoutes && norm(($('#dialog-root h2') || {}).textContent) === 'どの条件で進みますか') colOutcome(base, p, 'ウィンドウ');
      await tryDialog(base, seq, p);
      return;
    }
    if (key() !== base.key || api.walkState().trail.length !== base.trail) {
      if (p.kind === '行') rowOutcome(base, p, '移る');
      if (colRoutes) colOutcome(base, p, '移る');
      await visit([...base.path, { press: seq, at: key() }]);
      return;
    }
    const opened = pressables().filter((x) => !before.includes(x.key));
    // メニューを開く所（アプリケーションランチャー・さらに表示・kintone の一覧の切り替えなど）は、済みから外し、どの画面でも押す。
    // 画面ごとにメニューの項目が違う所（一覧の切り替え）や、画面によっては押すと移る所（ランチャー）があるため。メニューの項目は、それぞれの行き先ごとに 1 回だけ押す
    if (opened.length && chrome) chromeDone.delete(chrome);
    if (opened.length && depth < 2) { for (const x of opened) await tryPress(base, [...seq, x.key], depth + 1, x); return; }
    const m = $('#wk-msg');
    const msg = m && !m.hidden ? norm(m.textContent) : '';
    if (seq.length === 1 && rule.notice) { record(out.notices, `${base.where}|${p.kind}|${p.label}`, { screen: base.where, kind: p.kind, label: p.label, notice: rule.notice, message: msg }); return; }
    if (seq.length === 1 && rule.self) return; // 今開いている画面を移動先に明示した所は、移らないのが正しい
    if (p.kind === 'ツリーの行') { pendingTree.push({ where: name(), entry: deadEntry(base, p, msg, name(), { press: seq }) }); return; } // 値を選ぶツリーかどうかは、値ごとに押した後に決める
    if (NO_BACK.test(msg)) return; // 前の画面に戻る所を、戻り先のない場所で押した時
    if (DEAD_KINDS.includes(p.kind) || (p.kind === '行' && p.marked) || NO_SCREEN.test(msg)) deadEnd(base, p, msg, name(), { press: seq, trail: trailBefore, baseTrail: JSON.parse(base.trailCopy).map(trailId) });
  }
  // 表の行の結果（直接移る行と、ウィンドウになる行が同じ表にあれば、ウィンドウになった行は分岐の欠け〔行移動先（条件別）で移動先のない値〕）
  const rowRes = new Map();
  function rowOutcome(base, p, o) {
    const table = p.label.replace(/ の \d+ 行目$/, '');
    const k = `${base.where}|${table}`;
    const r = rowRes.get(k) || { screen: base.where, table, moved: false, dialog: [] };
    if (o === '移る') r.moved = true;
    else {
      const row = find(p.key);
      r.dialog.push(row ? rowName(row.el) : p.label);
    }
    rowRes.set(k, r);
  }
  // ウィンドウの行（進む条件・操作の条件）を 1 つずつ選んで進む
  // 行の欄ごとの文字（表は td、ほかの一覧は文字の入った末端の要素）
  const rowCells = (r) => (r.querySelector('td') ? [...r.querySelectorAll('td')] : [...r.querySelectorAll('*')].filter((e) => !e.children.length)).map((e) => norm(e.textContent)).filter(Boolean);
  // 行の名前（欄ごとの文字を「 | 」で区切って連結する。数字の欄がつながって読めなくならないように）
  const rowName = (r) => rowCells(r).join(' | ').slice(0, 60);
  // 表の合計の行（アプリの walkIsTotalRow と同じ。どれかの欄の値が「合計」「小計」「総計」だけの行）。押せる印がなく、分岐の欠けにも数えない
  const isTotalRow = (r) => rowCells(r).some((v) => /^(合計|小計|総計)$/.test(v));
  // ウィンドウの選択肢の名前（条件〔span〕と「移動先: …」〔small〕などの要素の文字を「 → 」で区切って連結する）
  const choiceName = (label) => [...label.children].filter((e) => e.tagName !== 'INPUT').map((e) => norm(e.textContent)).filter(Boolean).join(' → ') || norm(label.textContent);
  // 押す所 p の、押した時の決まり { notice, self }。notice はボタン・リンクの通知文（props.notice。印刷・ダウンロード・送信など、画面を移らずに通知を表示する所）、
  // self は移動先に今開いている画面を明示した所（押しても移らないのが正しい）
  function pressRule(p) {
    if (!p || !p.el || !p.el.closest('.part')) return { notice: '', self: false };
    const props = propsOf(p.el);
    const s = api.walkState();
    const isHere = (ref) => !!ref && ref.screenId === s.screenId && (!ref.designId || ref.designId === s.designId);
    const indexIn = (sel) => [...p.el.closest('.part').querySelectorAll(sel)].indexOf(p.el);
    const notice = ['ボタン', 'リンク', 'グラフ'].includes(p.kind) ? norm(props.notice || '') : '';
    if (p.kind === 'ボタン' || p.kind === 'リンク' || p.kind === 'グラフ') return { notice, self: props.to === 'screen' && isHere(props) };
    if (p.kind === 'タブ') return { notice, self: isHere((props.tabTargets || [])[indexIn('.ptabs span')]) };
    if (p.kind === 'タイル') return { notice, self: isHere((props.tileTargets || [])[indexIn('.ptm')]) };
    if (p.kind === 'ツリーの行') return { notice, self: Object.entries(props.lineTargets || {}).some(([path, ref]) => treeName(path.split(' > ').pop()) === p.label && isHere(ref)) };
    if (p.kind === '行') return { notice, self: !Array.isArray(props.rowTo) && isHere(props.rowTo) };
    return { notice, self: false };
  }
  // ウィンドウの選択肢を 1 つずつ選んで進む。選んだ後に続けてウィンドウが開く時（操作の条件を選んだ後の、進む条件のウィンドウ。2026-12-17）は、
  // そのウィンドウの選択肢も全部選ぶ。picks は、前のウィンドウで選んだ選択肢の番号の並び（押し直した時に、同じ選択肢を選んでから進むため）
  const choose = async (i) => {
    const input = doc.querySelectorAll('#dialog-root label input')[i];
    if (!input) return null;
    input.checked = true;
    click($('#dialog-root [data-dlg="ok"]'));
    await settle();
    return input;
  };
  async function tryDialog(base, seq, p, picks = []) {
    const n = doc.querySelectorAll('#dialog-root label input').length;
    for (let i = 0; i < n; i++) {
      if (i > 0) {
        await restore(base);
        if (!(await replay(seq)) || !$('#dialog-root .modal')) return;
        for (const j of picks) { if (!(await choose(j)) || !$('#dialog-root .modal')) return; }
      }
      const input = await choose(i);
      if (!input || !api.walkState()) return;
      if ($('#dialog-root .modal')) { await tryDialog(base, seq, p, [...picks, i]); continue; }
      const step = { press: seq, choose: [...picks, i] };
      if (key() !== base.key || api.walkState().trail.length !== base.trail) await visit([...base.path, { ...step, at: key() }]);
      else deadEnd(base, { kind: 'ウィンドウの選択肢', label: `${p.label} の ${choiceName(input.closest('label')).slice(0, 60)}`, key: `${p.key}#${[...picks, i].join('.')}` }, '', name(), step);
    }
    if (!n) await restore(base);
  }

  // 画面の値を選ぶ所（ドロップダウン・ラジオボタン・ツリーの末端の行）と、その値 [{ id, label, values, pick(v) }]。
  // id は「種類|名前|同じ種類と名前の何番目か」（前の版のアプリが出力した HTML には、描き直した後に data-part-id のないアイテムがあるため、アイテムの id は使わない）
  const PICK_SEL = { radio: '.part.pt-radio', dropdown: '.part.pt-dropdown', tree: '.part.pt-tree' };
  const pickLabel = (type, p) => (type === 'tree' ? 'ツリー' : norm((p.querySelector('.plabel-text') || {}).textContent));
  // 今の画面で、id の値を選ぶ所の要素
  function pickerEl(id) {
    const [type, label, nth] = id.split('|');
    return [...stage().querySelectorAll(PICK_SEL[type])].filter((p) => live(p) && pickLabel(type, p) === label)[Number(nth) - 1] || null;
  }
  // ドロップダウンの選択肢（画面設計の項目の選択肢。アイテムの id がない時は、項目の名前で探す）
  function dropdownValues(p, label) {
    const d = api.store.state.designs.find((x) => x.id === api.walkState().designId);
    if (!d) return [];
    const part = d.screens.flatMap((s) => s.parts).find((q) => q.id === p.dataset.partId);
    const it = d.items.find((x) => (part ? x.id === part.itemId : x.name === label));
    return (it && it.props && it.props.options) || [];
  }
  const PICK = {
    radio: async (p, v) => { const o = [...p.querySelectorAll('.popt')].find((x) => norm(x.textContent) === v); if (o) { click(o); await settle(); } },
    dropdown: async (p, v) => {
      const box = p.querySelector('.pbox');
      if (!box) return;
      click(box);
      await settle();
      const o = [...stage().querySelectorAll('.wk-dd-opt')].find((x) => x.dataset.v === v);
      if (o) { click(o); await settle(); }
    },
    tree: async (p, v) => { const r = [...p.querySelectorAll('.ptr-row')].find((x) => norm((x.querySelector('.ptr-name') || x).textContent) === v); if (r) { click(r); await settle(); } },
  };
  const VALUES = {
    radio: (p) => [...p.querySelectorAll('.popt')].map((o) => norm(o.textContent)),
    dropdown: (p, label) => dropdownValues(p, label),
    tree: (p) => [...p.querySelectorAll('.ptr-row')].filter((r) => !norm((r.querySelector('.ptr-tw') || {}).textContent)).map((r) => norm((r.querySelector('.ptr-name') || r).textContent)),
  };
  function pickers() {
    const res = [];
    Object.keys(PICK_SEL).forEach((type) => {
      const seen = {};
      stage().querySelectorAll(PICK_SEL[type]).forEach((p) => {
        if (!live(p)) return; // ウィンドウの画面の下に表示した画面（.sc-under）は押せないので、値も選ばない
        const label = pickLabel(type, p);
        seen[label] = (seen[label] || 0) + 1;
        const id = `${type}|${label}|${seen[label]}`;
        res.push({ id, label, values: VALUES[type](p, label), pick: async (v) => { const el = pickerEl(id); if (el) await PICK[type](el, v); } });
      });
    });
    return res;
  }
  // 値ごとにボタン・リンクの文字を押す。ある値で直接移り、ほかの値でウィンドウになるボタンは、ウィンドウになった値を分岐の欠けにする
  async function tryValues(base) {
    // 値を選ぶ所の一覧は、元の場所に戻してから読む（直前に押した所の先の画面の一覧を読まないため）
    if (!(await restore(base))) { unexamined(base.where, '値を選ぶ所の値を 1 つずつ選んで押す', '元の場所に戻れない'); return; }
    const list = pickers();
    for (let pi = 0; pi < list.length; pi++) {
      const pk = list[pi];
      // 値で行き先が変わるのは、条件別移動先（props.routes）のあるボタン・リンクだけ（アプリの pressWalkRoutes・walkActionGo と同じ）。
      // ほかのボタン・リンクは、どの値を選んでも同じ所へ移るので、値ごとには押さない（2026-12-17。巡回の時間を短くするため）
      const targets = pressables().filter((p) => (p.kind === 'ボタン' || p.kind === 'リンク') && hasRoutes(p.el)).map((p) => p.key);
      if (!targets.length) continue;
      const res = {};
      const dest = {}; // 値ごとの移った先（値で行き先が変わるボタンがあれば、このツリーは値を選ぶ所）
      for (const v of pk.values) {
        for (const t of targets) {
          if (!(await restore(base))) return;
          // 戻った後の画面で、同じ値を選ぶ所（アイテムの id）を探す。戻った画面の形が違って見つからない時は、調べられない所にする
          const again = pickers().find((x) => x.id === pk.id);
          if (!again) { unexamined(base.where, `${pk.label} で「${v}」を選んで ${t.split('|')[1]} を押す`, '戻った後の画面に、値を選ぶ所が見つからない'); continue; }
          await again.pick(v);
          if (key() !== base.key) { await visit([...base.path, { pick: [pk.id, v], at: key() }]); break; } // 値を選ぶと移る行（ツリーの行の移動先）
          const p = await replay([t]);
          if (!p || !api.walkState()) continue;
          const dialog = !!$('#dialog-root .modal');
          const moved = !dialog && (key() !== base.key || api.walkState().trail.length !== base.trail);
          (res[t] = res[t] || {})[v] = dialog ? 'ウィンドウ' : moved ? '移る' : '移らない';
          if (moved) (dest[t] = dest[t] || {})[v] = key();
          if (moved) await visit([...base.path, { pick: [pk.id, v], press: [t], at: key() }]);
        }
      }
      for (const [t, byV] of Object.entries(res)) {
        const r = Object.values(byV);
        if (new Set(Object.values(dest[t] || {})).size > 1 || (r.includes('移る') && r.includes('ウィンドウ'))) drivers.add(`${base.where}|${pk.label}`);
        if (!r.includes('移る') || !r.includes('ウィンドウ')) continue;
        const values = Object.entries(byV).filter(([, o]) => o === 'ウィンドウ').map(([v]) => v);
        const label = t.split('|')[1];
        gap(`${base.where}|${label}|${pk.label}`, { screen: base.where, press: `${t.split('|')[0]}「${label}」`, picker: pk.label, values });
      }
    }
  }

  // 今の場所を巡回する（初めての場所だけ）
  const visited = new Set();
  let onlyIds = null; // 範囲を絞った時の画面設計の id
  const chromeDone = new Set();
  const MENU_OPENERS = ['quick', 'more', 'views']; // メニューを開く製品の部位（data-wgo）。アプリケーションランチャー・さらに表示・kintone の一覧の切り替え
  const pendingTree = []; // 移らなかったツリーの行（値を選ぶツリーでなければ、押しても移らない所）
  const drivers = new Set(); // 値を選ぶ所のうち、ボタンの行き先を変えるもの（画面|値を選ぶ所）
  const gap = (k, v) => { if (!out.branchGaps.has(k)) out.branchGaps.set(k, v); else v.values.forEach((x) => { if (!out.branchGaps.get(k).values.includes(x)) out.branchGaps.get(k).values.push(x); }); };
  // path は、巡回の始めの場所から今の場所までの操作の並び（[{ start }｜{ goto }, { press, choose, pick, at }…]。at は、操作の後の場所のキー）
  async function visit(path) {
    const k = key();
    if (visited.has(k) || out.pressed > maxPress) return;
    visited.add(k);
    const s = api.walkState();
    if (s.designId) out.reached.add(`${s.designId}/${s.screenId}`);
    if (onlyIds && (s.page || !onlyIds.has(s.designId))) return; // 範囲を絞った時は、範囲の外の画面では押さない
    const base = { ...snap(), where: name(), path };
    if (found) { found(base); return; } // 複数の処理で巡回する時は、見つけた場所を渡し、どの処理が巡回するかは親の処理が決める
    await explore(base);
  }
  // base の場所で、押せる所を全部押し、値を選ぶ所の値を 1 つずつ選んで押す（ほかの処理が見つけた場所も、base の中身で戻してから巡回する）
  async function explore(base) {
    visited.add(base.key);
    if (!(await restore(base, true))) { out.stuck.push(`${base.where} に戻れない（場所を巡回する前）`); return; }
    for (const p of pressables()) await guard(base.where, `${p.kind}「${p.label}」を押す`, () => tryPress(base, [p.key]));
    await guard(base.where, '値を選ぶ所の値を 1 つずつ選んで押す', () => tryValues(base));
    await restore(base);
  }

  // 範囲を絞る画面設計の id（only.design は画面設計、only.system はアプリ。名前か id）。見つからない時は止める
  function onlyDesignIds(scope, o) {
    const hit = (x, v) => x.id === v || x.name === v;
    if (o.design) {
      const d = scope.designs.find((x) => hit(x, o.design));
      if (!d) throw new Error(`画面設計「${o.design}」は、システム「${scope.label}」の操作確認の範囲にありません`);
      return new Set([d.id]);
    }
    const y = (api.store.state.systems || []).find((x) => !x.trashedAt && hit(x, o.system));
    const ids = y ? y.designIds.filter((id) => scope.designs.some((d) => d.id === id)) : [];
    if (!ids.length) throw new Error(`アプリ「${o.system}」には、システム「${scope.label}」の操作確認の範囲の画面設計がありません`);
    return new Set(ids);
  }

  let target = '';
  async function begin() {
    api = await a.api();
    target = api.walkState().target;
    onlyIds = only ? onlyDesignIds(api.walkScope(api.store.state, target), only) : null;
  }
  // 巡回の始めの場所を巡回する（範囲を絞った時は、範囲の画面設計ごとに、一覧の画面〔ない時は最初の画面〕から）
  async function startVisits() {
    if (!onlyIds) { await visit([{ start: true, at: key() }]); return; }
    for (const d of api.walkScope(api.store.state, target).designs.filter((x) => onlyIds.has(x.id))) {
      const sc = d.screens.find((x) => x.kind === 'list') || d.screens[0];
      if (!sc) continue;
      api.walkGoTo({ designId: d.id, screenId: sc.id });
      await settle();
      await visit([{ goto: { designId: d.id, screenId: sc.id }, at: key() }]);
    }
  }
  // 巡回の生データ（tools/walk-crawl-merge.js の finalizeRaw で外れの一覧にする。処理の間で受け渡せるように、JSON に写す）
  function rawOf() {
    const scope = api.walkScope(api.store.state, target);
    const all = scope.designs.filter((d) => !onlyIds || onlyIds.has(d.id)).flatMap((d) => d.screens.map((sc) => ({ k: `${d.id}/${sc.id}`, name: `${d.name}／${sc.name}` })));
    return JSON.parse(JSON.stringify({
      target: scope.label || target, all, reached: [...out.reached], visited: [...visited],
      deadEnds: [...out.deadEnds], outOfScope: [...out.outOfScope], notices: [...out.notices], branchGaps: [...out.branchGaps],
      rowRes: [...rowRes], colRes: [...colRes], drivers: [...drivers], pendingTree,
      stuck: out.stuck, unexamined: out.unexamined, pressed: out.pressed, pageErrors: [...a.errors],
    }));
  }

  // 押した順 path を、元に戻す操作（restore）を使わずに、始めの場所から実際に押して進める（tools/walk-replay.js。2026-12-21）。
  // 操作ごとに、操作の後の場所・巡回の時の場所（at）・戻り先の数を返す。最後の操作の前後で場所が変わらなければ、moved は false
  async function replayPath(path) {
    const log = [];
    let before = null;
    for (const [i, step] of path.entries()) {
      before = key();
      const pressed = [];
      if (step.goto) { api.walkGoTo(step.goto); await settle(); }
      if (step.pick) { const pk = pickers().find((x) => x.id === step.pick[0]); if (!pk) { log.push({ i, error: `値を選ぶ所「${step.pick[0]}」が見つからない`, where: name() }); return { log, moved: null }; } await pk.pick(step.pick[1]); }
      for (const k of step.press || []) {
        const p = find(k);
        if (!p) { log.push({ i, error: `押す所「${k}」が見つからない`, where: name(), have: pressables().map((x) => x.key) }); return { log, moved: null }; }
        pressed.push(p.label);
        click(p.el);
        await settle();
      }
      for (const j of step.choose || []) { if (!(await choose(j))) { log.push({ i, error: `ウィンドウの ${j} 番目の選択肢がない`, where: name() }); return { log, moved: null }; } }
      const w = api.walkState();
      const m = $('#wk-msg');
      log.push({ i, step, pressed, where: name(), key: key(), same: !step.at || key() === step.at, trail: w ? w.trail.length : null, trailIds: trailIds(), message: m && !m.hidden ? norm(m.textContent) : '' });
    }
    return { log, moved: before !== key() };
  }

  return {
    async replay(path) { api = await a.api(); const r = await replayPath(path); try { a.window.close(); } catch (e) { /* 閉じられない時は、そのまま */ } return JSON.parse(JSON.stringify(r)); },
    async run() {
      await begin();
      await startVisits();
      const raw = rawOf();
      try { a.window.close(); } catch (e) { /* 閉じられない時は、そのまま */ }
      return finalizeRaw([raw], only);
    },
    // 複数の処理で同時に巡回する時の、子の処理の操作（tools/walk-crawl-parallel.js）。begin → （1 つ目の処理だけ）start → work を繰り返す → raw
    begin,
    start: startVisits,
    work: explore,
    raw: rawOf,
    pressed: () => out.pressed,
  };
}

module.exports = { crawler };
