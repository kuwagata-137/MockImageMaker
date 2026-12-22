'use strict';
// 操作確認用 HTML の巡回（tools/walk-crawl.js）の試験。見本（tools/system-walk-sample-real.js）から作った操作確認用 HTML で確かめる。
//   1. 見本の押しても移らない所・分岐の欠けの件数が、AI の check_walkthrough（deadEnds・branchGaps）と同じ（2 つの方法の結果を照らし合わせるため）
//   2. 見本に移動先と画面を付けた見本（fill）では、外れ（たどり着けない画面・押しても移らない所・分岐の欠け・ページのエラー）が 0 件
//   3. fill から移動先を 1 つ外すと、その 1 件が出る（巡回の時間を短くするため、関係する画面設計だけを入れた見本で動かす）

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const SAMPLE = require('../tools/system-walk-sample-real');
const { crawler } = require('../tools/walk-crawl-engine');
const { faults, summary } = require('../tools/walk-crawl');

// 見本の保存データ（edit で直す）から、システム target の操作確認用 HTML と、check_walkthrough の結果を作る
async function prepare(target, edit = (st) => st) {
  const a = bootApp({ localStorage: { [SAMPLE.STORAGE_KEY]: JSON.stringify(edit(SAMPLE.buildRealState())) } });
  const api = await a.api();
  const html = api.buildWalkHtml(api.store.state, target);
  const check = JSON.parse(JSON.stringify((await api.aiDispatch('check_walkthrough', { target })).result));
  a.close();
  return { html, check };
}
const designOf = (st, id) => st.designs.find((d) => d.id === id);
const partOf = (st, designId, partId) => designOf(st, designId).screens.flatMap((s) => s.parts).find((p) => p.id === partId);
const ref = (screenId) => ({ designId: '', screenId });
// 画面設計 ids だけを残す（アプリからも外す）
const only = (ids) => (st) => {
  st.designs = st.designs.filter((d) => ids.includes(d.id));
  st.systems.forEach((y) => { y.designIds = y.designIds.filter((id) => ids.includes(id)); });
  return st;
};
// 見本に、足りない移動先と画面（編集・追加の画面、タブ「添付ファイル」、変更届と報告書の行）を付ける（試験役の判断。test/walk-routes.test.js の fillSample と同じ所）。
// 総務の窓口には、追加の画面の［保存］で移る詳細の画面も付ける。タブ「添付ファイル」の移動先は、同じ画面ではなく、ほかの画面にする（同じ画面へは移らないため）
function fill(st) {
  const addKind = (id, kind) => {
    const d = designOf(st, id);
    if (d && !d.screens.some((s) => s.kind === kind)) d.screens.push({ ...d.screens[0], id: `${id}-${kind}`, name: `${d.name}の${kind}`, kind, parts: [], callouts: [] });
  };
  ['d-apply', 'd-preq', 'd-expense', 'd-budget', 'd-goods', 'd-notice', 'd-room'].forEach((id) => addKind(id, 'edit'));
  addKind('d-desk', 'add');
  addKind('d-desk', 'detail');
  addKind('d-desk', 'edit');
  partOf(st, 'd-budget', 'p-bg-tabs').props.tabTargets[3] = ref('s-bg-exec');
  partOf(st, 'd-budget', 'p-bg-x-tabs').props.tabTargets[3] = ref('s-bg-detail');
  partOf(st, 'd-notice', 'p-nt-table').props.rowTo.push({ when: '変更届', ...ref('s-nt-add') });
  designOf(st, 'd-notice').items.find((x) => x.id === 'i-nt-docs').props.rowTo.push({ when: '報告書', ...ref('s-nt-drawing') });
  return st;
}
const line = (x) => `${x.screen} の${x.kind}「${x.label}」`;

for (const [target, total] of [['kintone', 40], ['salesforce', 38]]) {
  test(`巡回（${target} の見本）: 押しても移らない所と分岐の欠けの件数が、check_walkthrough と同じ。全部の画面にたどり着き、ページのエラーがない`, async () => {
    const { html, check } = await prepare(target);
    const r = await crawler(html).run();
    assert.deepEqual({ deadEnds: r.deadEnds.length, branchGaps: r.branchGaps.length }, { deadEnds: check.deadEnds.length, branchGaps: check.branchGaps.length },
      `巡回: ${r.deadEnds.map(line).join(' / ')}`);
    assert.deepEqual({ screens: r.screens, unreachable: r.unreachable, pageErrors: r.pageErrors, stuck: r.stuck },
      { screens: { reached: total, total }, unreachable: [], pageErrors: [], stuck: [] });
  });
}

test('巡回（移動先と画面を付けた kintone の見本）: 外れが 0 件。check_walkthrough も 0 件', async () => {
  const { html, check } = await prepare('kintone', fill);
  const r = await crawler(html).run();
  assert.deepEqual({ deadEnds: r.deadEnds.map(line), branchGaps: r.branchGaps, unreachable: r.unreachable, pageErrors: r.pageErrors },
    { deadEnds: [], branchGaps: [], unreachable: [], pageErrors: [] });
  assert.equal(faults(r), 0);
  assert.deepEqual([check.deadEnds.length, check.branchGaps.length], [0, 0]);
});

test('巡回（タイルの移動先を 1 つ外した見本）: 押しても移らない所が 1 件（タイル「よくある質問」）と、たどり着けない画面が 1 件出る', async () => {
  const { html, check } = await prepare('kintone', (st) => {
    only(['d-desk', 'd-goods', 'd-room'])(fill(st));
    partOf(st, 'd-desk', 'p-dk-tiles').props.tileTargets[3] = null;
    return st;
  });
  const r = await crawler(html).run();
  assert.deepEqual(r.deadEnds.map(line), ['総務の窓口／窓口メニュー のタイル「よくある質問」']);
  assert.deepEqual(r.unreachable, ['総務の窓口／よくある質問']);
  assert.deepEqual([r.branchGaps.length, check.deadEnds.length], [0, 1]);
});

test('巡回（ツリーの値の移動先を 1 つ外した見本）: 分岐の欠けが 1 件（ツリーで「看板設置申請」を選んだ時の［新規申請］）出る', async () => {
  const { html, check } = await prepare('kintone', (st) => {
    only(['d-apply'])(fill(st));
    const btn = partOf(st, 'd-apply', 'p-ap-new');
    btn.props.routes = btn.props.routes.filter((x) => x.when !== '看板設置申請');
    return st;
  });
  const r = await crawler(html).run();
  assert.deepEqual(r.branchGaps.map((x) => `${x.screen} の${x.press}: ${x.picker}「${x.values.join('・')}」`), ['各種申請／申請一覧 のボタン「新規申請」: ツリー「看板設置申請」']);
  assert.deepEqual([r.deadEnds.length, check.branchGaps.length], [0, 1]);
});

test('巡回（ボタンの移動先を 1 つ外した見本）: 押しても移らない所が 1 件（ボタン「申し込む」）出る', async () => {
  const { html, check } = await prepare('kintone', (st) => {
    only(['d-desk', 'd-goods', 'd-room'])(fill(st));
    Object.assign(partOf(st, 'd-desk', 'p-dk-c-ok').props, { to: '', designId: '', screenId: '' });
    return st;
  });
  const r = await crawler(html).run();
  assert.deepEqual(r.deadEnds.map(line), ['総務の窓口／名刺の申し込み のボタン「申し込む」']);
  assert.deepEqual([r.unreachable, r.branchGaps.length, check.deadEnds.length], [[], 0, 1]);
});

test('巡回（タブ・ツリーの行・行の値の移動先を外した見本）: タブとツリーの末端の行は押しても移らない所、表の行の値は分岐の欠けに数える（check_walkthrough と同じ件数）', async () => {
  const { html, check } = await prepare('kintone', (st) => {
    only(['d-apply', 'd-budget', 'd-notice'])(fill(st));
    partOf(st, 'd-budget', 'p-bg-tabs').props.tabTargets[1] = null; // 予算確認のタブ「内訳」
    const btn = partOf(st, 'd-apply', 'p-ap-new').props;
    Object.assign(btn, { routes: [], to: 'screen', screenId: 's-ap-road' }); // ツリーを値を選ぶ所に使わない形にする
    const rows = partOf(st, 'd-notice', 'p-nt-table').props.rowTo;
    rows.splice(rows.findIndex((x) => x.when === '着工届'), 1); // 届一覧の行の値「着工届」
    return st;
  });
  const r = await crawler(html).run();
  assert.deepEqual(r.deadEnds.map(line).sort(), ['各種申請／申請一覧 のツリーの行「備品購入申請」', '各種申請／申請一覧 のツリーの行「看板設置申請」', '部署予算／予算確認 のタブ「内訳」'].sort());
  assert.deepEqual(r.branchGaps.map((x) => `${x.screen} の${x.press}`), ['工事届／届一覧 の表「届の一覧」の行']);
  assert.deepEqual([check.deadEnds.length, check.branchGaps.length], [3, 1]);
});

test('巡回（経費精算だけの見本）: 帯の［⚡ 自動の操作「支払を確定する」を実行する］を押し、操作を選ぶウィンドウの行を全部選んで、全部のステータスの画面にたどり着く', async () => {
  const { html } = await prepare('kintone', only(['d-expense']));
  const r = await crawler(html).run();
  // 申請前から［申請する］のウィンドウで 3 つの操作を選び、課長・部長・経理の確認待ちへ進む。経理確認待ちから、自動の操作で支払済みへ進む
  assert.deepEqual(r.statuses, ['支払済み', '申請前', '経理確認待ち', '課長承認待ち', '部長承認待ち'].sort());
  assert.deepEqual([r.screens, r.unreachable, r.branchGaps, r.pageErrors], [{ reached: 5, total: 5 }, [], [], []]);
});

// アプリの新しい規則（開発役 A・D が作っている）のうち、巡回ツールの側で決める 3 つ。check_walkthrough とは比べない（アプリの側ができてから比べる）
test('巡回（通知文・今の画面の移動先・表の合計の行）: 通知文のあるボタンは「通知を表示する所」に数え、今の画面を移動先にしたボタンと合計の行は外れに数えない', async () => {
  const { html } = await prepare('kintone', (st) => {
    only(['d-desk', 'd-goods', 'd-room', 'd-notice'])(fill(st));
    Object.assign(partOf(st, 'd-desk', 'p-dk-c-ok').props, { to: '', designId: '', screenId: '', notice: '申し込みを受け付けました（見本）' }); // 送信などの通知
    Object.assign(partOf(st, 'd-desk', 'p-dk-c-cancel').props, { to: 'screen', designId: '', screenId: 's-dk-card' }); // 今の画面を移動先に明示
    const table = partOf(st, 'd-notice', 'p-nt-table');
    table.view.samples['c-nt-no'][2] = '合計'; // 3 行目（変更届）を合計の行にし、変更届の行移動先を外す
    table.props.rowTo = table.props.rowTo.filter((x) => x.when !== '変更届');
    return st;
  });
  const r = await crawler(html).run();
  assert.deepEqual(r.notices.map((x) => `${x.screen} の${x.kind}「${x.label}」：${x.notice}`), ['総務の窓口／名刺の申し込み のボタン「申し込む」：申し込みを受け付けました（見本）']);
  assert.deepEqual({ deadEnds: r.deadEnds.map(line), branchGaps: r.branchGaps, unreachable: r.unreachable }, { deadEnds: [], branchGaps: [], unreachable: [] });
  assert.equal(faults(r), 0, '通知を表示する所は、外れに数えない');
  const lines = summary(r).split('\n');
  assert.equal(lines[1], '件数の内訳:');
  assert.equal(lines[2], '  印刷とダウンロード・送信などの通知（外れに数えない）: 1 件');
});

// グラフの移動先と通知文（2026-12-17）。見本の営業ダッシュボード（Salesforce のアプリのホーム）の「今月の受注額」は商談の一覧へ移り、「進行中の商談」は通知文だけ
test('巡回（グラフの移動先と通知文）: 通知文だけのグラフは「通知を表示する所」、移動先の画面がないグラフは押しても移らない所に数える（check_walkthrough と同じ件数）', async () => {
  const graphs = (r) => r.deadEnds.filter((x) => x.kind === 'グラフ').map((x) => x.label);
  const ok = await prepare('salesforce', only(['d-sf-dash', 'd-sf-opp']));
  const r = await crawler(ok.html).run();
  // ダッシュボードは、アプリのホームと、画面設計の画面の 2 か所で押すので、同じグラフが 2 回入ることがある
  assert.deepEqual([...new Set(r.notices.filter((x) => x.kind === 'グラフ').map((x) => `${x.label}：${x.notice}`))], ['進行中の商談：進行中の商談のレポートを開きました。']);
  assert.deepEqual(graphs(r), [], '移動先のあるグラフは移る');
  assert.deepEqual([r.deadEnds.length, r.pageErrors.length], [ok.check.deadEnds.length, 0]);
  const lost = await prepare('salesforce', (st) => {
    only(['d-sf-dash', 'd-sf-opp'])(st);
    partOf(st, 'd-sf-dash', 'p-dash-1').props.screenId = 's-gone';
    return st;
  });
  const r2 = await crawler(lost.html).run();
  assert.deepEqual([...new Set(graphs(r2))], ['今月の受注額']);
  assert.ok(lost.check.deadEnds.some((x) => x.item && x.item.id === 'p-dash-1'), 'check_walkthrough も数える');
  // 巡回は、アプリのホームに表示したダッシュボード（場所「ホーム画面」）でも同じグラフを押すので、その分を除いて比べる（check_walkthrough は画面設計の画面で 1 回数える）
  assert.equal(r2.deadEnds.filter((x) => x.screen !== 'ホーム画面').length, lost.check.deadEnds.length);
});

// 押した順（path）の記録と押し直し（tools/walk-replay.js。2026-12-21）。巡回で見つけた押しても移らない所は、押した順を始めの場所から実際に押し直しても移らない。
// 巡回ツールの戻し方（restore）が、実際の操作と違う状態を作っていないかを確かめる（戻り先が増えたまま押し、移る所を「移らない」と見分けた不具合の直しの試験）
test('巡回（押した順の記録）: 押しても移らない所ごとに押した順を記録し、始めの場所から押し直しても移らない', async () => {
  const { html } = await prepare('kintone');
  const r = await crawler(html).run();
  assert.ok(r.deadEnds.length > 0, '見本には押しても移らない所がある');
  for (const d of r.deadEnds) {
    assert.ok(Array.isArray(d.path) && d.path.length >= 2, `${line(d)} に押した順がある`);
    const rp = await crawler(html).replay(d.path);
    assert.equal(rp.moved, false, `${line(d)} を押し直しても移らない: ${JSON.stringify(rp.log.map((x) => x.error || x.where))}`);
  }
});

// 複数の処理で同時に巡回する（tools/walk-crawl-parallel.js。2026-12-21）。結果は、1 つの処理で巡回した時と同じ
test('巡回（複数の処理）: 3 つの処理で同時に巡回した結果の件数が、1 つの処理の巡回と同じ', async () => {
  const os = require('os');
  const fs = require('fs');
  const path = require('path');
  const { crawlParallel } = require('../tools/walk-crawl-parallel');
  const { html } = await prepare('kintone');
  const single = await crawler(html).run();
  const file = path.join(os.tmpdir(), `walk-crawl-parallel-${process.pid}.html`);
  fs.writeFileSync(file, html);
  try {
    const par = await crawlParallel(file, { jobs: 3 });
    const sets = (x) => ({ deadEnds: [...new Set(x.deadEnds.map(line))].sort(), branchGaps: x.branchGaps.map((g) => `${g.screen}|${g.press}|${g.picker}|${[...g.values].sort()}`).sort(), screens: x.screens, unreachable: x.unreachable, pageErrors: x.pageErrors, notices: x.notices.length });
    assert.deepEqual(sets(par), sets(single));
  } finally {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
});
