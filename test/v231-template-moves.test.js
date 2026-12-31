'use strict';
// v2.3.1 の B4（質問 q222 の答え「案A 全部を自動で設定」）: ひな形（一覧・入力・詳細）で画面を作成した時に、ひな形のボタンの移動先を、
// この画面設計の画面の画面種別に合わせて設定する（「＋ 新規登録」→ 追加の画面、「保存」→ 詳細の画面、「キャンセル」→ 前の画面に戻る、
// 「編集」→ 編集の画面〔なければ追加の画面〕、「削除」→ 一覧の画面）。後から追加した画面にも合わせる（前に作成したボタンは、ひな形で作ったままで、
// 移動先が（なし）のものだけ）。1 回の［元に戻す］で、追加した画面と設定した移動先の両方が戻る。AI のツール add_screen も同じ結果。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp, waitFor } = require('./harness');

const plain = (v) => JSON.parse(JSON.stringify(v));

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const id = api.actions.createDesign('顧客管理', 'kintone');
  api.openDesign(id);
  const design = () => api.store.state.designs.find((d) => d.id === id);
  const screenNamed = (name) => design().screens.find((s) => s.name === name);
  // ボタンの移動先を「（なし）」「前の画面に戻る」「画面の名前」で読む
  const toOf = (screenName, label) => {
    const p = screenNamed(screenName).parts.find((x) => x.type === 'button' && x.label === label);
    if (!p.props.to) return '（なし）';
    if (p.props.to === 'back') return '前の画面に戻る';
    return p.props.to === 'screen' ? (design().screens.find((s) => s.id === p.props.screenId) || { name: '（ない画面）' }).name : p.props.to;
  };
  // ウィンドウ「ひな形を選ぶ」「画面を追加する」で、ひな形をダブルクリックして確定する（人の操作）
  const byDialog = async (cmd, tpl) => {
    api.runCommand(cmd);
    await waitFor(() => $('.modal'), { label: cmd });
    $(`.modal .tpl[data-tpl="${tpl}"]`).dispatchEvent(new app.window.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await waitFor(() => !$('.modal'), { label: `${cmd} を閉じる` });
  };
  const toast = () => ($('#toast').hidden ? '' : $('#toast').textContent);
  return { app, api, $, id, design, screenNamed, toOf, byDialog, toast };
}

test('一覧 → 入力 → 詳細の順に作成すると、ボタン 5 個の移動先が全部設定される。前に作成したボタンを設定した時は、通知を表示する', async (t) => {
  const { toOf, byDialog, toast, design } = await boot(t);
  await byDialog('chooseTemplate', 'list');
  assert.equal(toOf('一覧', '＋ 新規登録'), '（なし）', '追加の画面がまだない');
  assert.equal(toast(), '', '前に作成したボタンがない時は、通知しない');

  await byDialog('addScreen', 'input');
  assert.deepEqual([toOf('入力', '保存'), toOf('入力', 'キャンセル'), toOf('一覧', '＋ 新規登録')], ['（なし）', '前の画面に戻る', '入力']);
  assert.equal(toast(), '前に作成したボタン「＋ 新規登録」に、移動先「2 入力」を設定しました。元に戻す時は、［元に戻す］を押します。');

  await byDialog('addScreen', 'detail');
  assert.deepEqual([toOf('詳細', '編集'), toOf('詳細', '削除'), toOf('入力', '保存')], ['入力', '一覧', '詳細']);
  assert.equal(toast(), '前に作成したボタン「保存」に、移動先「3 詳細」を設定しました。元に戻す時は、［元に戻す］を押します。');
  assert.deepEqual(plain(design().screens.map((s) => s.name)), ['一覧', '入力', '詳細']);
});

test('1 回の［元に戻す］で、追加した画面と、前に作成したボタンに設定した移動先の両方が戻る', async (t) => {
  const { api, toOf, byDialog, design } = await boot(t);
  await byDialog('chooseTemplate', 'list');
  await byDialog('addScreen', 'input');
  assert.equal(toOf('一覧', '＋ 新規登録'), '入力');
  api.runCommand('undo');
  assert.deepEqual(plain(design().screens.map((s) => s.name)), ['一覧']);
  assert.equal(toOf('一覧', '＋ 新規登録'), '（なし）');
});

test('利用者が移動先を設定したボタン・文字を変えたボタン・利用者が置いたボタンは、変更しない', async (t) => {
  const { api, id, design, screenNamed, toOf, byDialog, toast } = await boot(t);
  await byDialog('chooseTemplate', 'input');
  assert.deepEqual([toOf('入力', '保存'), toOf('入力', 'キャンセル')], ['（なし）', '前の画面に戻る'], '［ひな形を選ぶ］でも、「キャンセル」は設定する');
  const input = screenNamed('入力');
  const save = input.parts.find((p) => p.label === '保存');
  // 「保存」の文字を変える。「キャンセル」は URL に変える。利用者が置いたボタン（文字は最初の値のまま）を 1 個追加する
  api.actions.updatePart(id, input.id, save.id, { label: '登録する' });
  api.actions.updatePart(id, input.id, input.parts.find((p) => p.label === 'キャンセル').id, { props: { to: 'url', url: 'https://example.com/' } });
  api.actions.addPart(id, input.id, 'button', { x: 600, y: 600 });
  const before = plain(screenNamed('入力').parts);
  await byDialog('addScreen', 'detail');
  assert.deepEqual(plain(screenNamed('入力').parts), before, '入力の画面のボタンは、どれも変わらない');
  assert.equal(toast(), '');
  assert.deepEqual([toOf('詳細', '編集'), toOf('詳細', '削除')], ['入力', '（なし）'], '新しい画面のボタンは設定する（一覧の画面はない）');
  assert.equal(design().screens.length, 2);
});

test('該当する画面種別の画面が 2 つ以上ある時は、設定しない（誤った移動先を設定しないため）', async (t) => {
  const { toOf, byDialog, toast } = await boot(t);
  await byDialog('chooseTemplate', 'list');
  await byDialog('addScreen', 'detail');
  assert.deepEqual([toOf('詳細', '編集'), toOf('詳細', '削除')], ['（なし）', '一覧']);
  await byDialog('addScreen', 'input');
  assert.deepEqual([toOf('一覧', '＋ 新規登録'), toOf('詳細', '編集'), toOf('入力', '保存')], ['入力', '入力', '詳細']);
  assert.equal(toast(), '前に作成したボタン 2 個（「＋ 新規登録」「編集」）に、移動先「3 入力」を設定しました。元に戻す時は、［元に戻す］を押します。');
  // 追加の画面が 2 つになる。新しい画面の「保存」は詳細の画面へ。詳細の画面が 2 つになった後の「保存」は設定しない
  await byDialog('addScreen', 'detail');
  await byDialog('addScreen', 'input');
  assert.deepEqual([toOf('入力 2', '保存'), toOf('入力 2', 'キャンセル')], ['（なし）', '前の画面に戻る']);
  assert.equal(toOf('詳細 2', '編集'), '入力', '作成した時に、追加の画面は 1 つだった');
});

test('AI のツール add_screen でも、人の操作と同じ移動先になる。返事の templateMoves に、設定した移動先を入れる', async (t) => {
  const { api, id, toOf } = await boot(t);
  const call = async (tool, args) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
  const first = design1(api, id).screens[0].id;
  api.actions.applyTemplate(id, first, 'list');
  const a = await call('add_screen', { design: id, template: 'input' });
  assert.equal(a.ok, true);
  assert.deepEqual(a.result.templateMoves.map((m) => [m.screen.name, m.item.label, m.to]), [['一覧', '＋ 新規登録', { screen: '入力' }], ['入力', 'キャンセル', { back: true }]]);
  const b = await call('add_screen', { design: id, template: 'detail' });
  assert.deepEqual(b.result.templateMoves.map((m) => [m.screen.name, m.item.label, m.to]),
    [['入力', '保存', { screen: '詳細' }], ['詳細', '編集', { screen: '入力' }], ['詳細', '削除', { screen: '一覧' }]]);
  assert.deepEqual(['＋ 新規登録', '保存', 'キャンセル', '編集', '削除'].map((l, i) => toOf(['一覧', '入力', '入力', '詳細', '詳細'][i], l)), ['入力', '詳細', '前の画面に戻る', '入力', '一覧']);
  const c = await call('add_screen', { design: id, name: 'メモ' });
  assert.equal('templateMoves' in c.result, false, '設定した移動先がない時は、返事に入れない');
});
function design1(api, id) { return api.store.state.designs.find((d) => d.id === id); }

test('見本のアプリ（CRM）の画面のボタンは、今までどおり（自動で設定しない）', async (t) => {
  const { api } = await boot(t);
  const sys = api.buildCrmSample();
  const customer = api.store.state.designs.find((d) => d.name === '顧客');
  assert.ok(sys && customer);
  const detail = customer.screens.find((s) => s.name === '顧客の詳細');
  assert.deepEqual(plain(detail.parts.filter((p) => p.type === 'button' && ['編集', '削除'].includes(p.label)).map((p) => p.props.to)), ['', '']);
});

// ── 段階監査の指摘 ──
// 移動先の画面を削除すると、ボタンには to: 'screen' が残り、画面の id だけが空になる（前からの動作）。この形も、移動先なしと同じに扱う
test('移動先の画面を削除した後、ひな形で同じ画面種別の画面を作り直すと、もう一度設定される', async (t) => {
  const { api, id, design, screenNamed, toOf, byDialog } = await boot(t);
  await byDialog('chooseTemplate', 'list');
  await byDialog('addScreen', 'input');
  assert.equal(toOf('一覧', '＋ 新規登録'), '入力');
  api.actions.deleteScreen(id, screenNamed('入力').id);
  const p = screenNamed('一覧').parts.find((x) => x.label === '＋ 新規登録');
  assert.deepEqual(plain([p.props.to, p.props.designId, p.props.screenId]), ['screen', '', ''], '削除した後の形（保存データの動作は変えない）');
  await byDialog('addScreen', 'input');
  assert.equal(toOf('一覧', '＋ 新規登録'), '入力');
  assert.deepEqual(plain(design().screens.map((s) => s.name)), ['一覧', '入力']);
});

test('利用者が（なし）に戻したボタンは、関係のない画面を追加しても、再び設定されない', async (t) => {
  const { api, id, screenNamed, toOf, byDialog, toast } = await boot(t);
  await byDialog('chooseTemplate', 'list');
  await byDialog('addScreen', 'input');
  await byDialog('addScreen', 'detail');
  const input = screenNamed('入力');
  api.actions.updatePart(id, input.id, input.parts.find((x) => x.label === '保存').id, { props: { to: '', designId: '', screenId: '' } });
  assert.equal(toOf('入力', '保存'), '（なし）');
  await byDialog('addScreen', 'graph');
  assert.equal(toOf('入力', '保存'), '（なし）', '詳細の画面は前からあるため、設定しない');
  assert.equal(toast(), '');
});

test('条件別移動先・通知文・「ステータスを進めない」のあるボタンは、移動先が（なし）でも変更しない', async (t) => {
  const { api, id, design, screenNamed, byDialog } = await boot(t);
  await byDialog('chooseTemplate', 'detail');
  const detail = screenNamed('詳細');
  const [edit, del] = ['編集', '削除'].map((l) => detail.parts.find((x) => x.label === l));
  api.actions.updatePart(id, detail.id, edit.id, { props: { routes: [{ when: '課長', designId: '', screenId: '' }] } });
  api.actions.updatePart(id, detail.id, del.id, { props: { notice: '削除しました。' } });
  const extra = api.actions.addPart(id, detail.id, 'button', { x: 600, y: 600 });
  api.actions.updatePart(id, detail.id, extra, { label: '編集', props: { noAction: true } });
  const before = JSON.stringify(screenNamed('詳細').parts);
  await byDialog('addScreen', 'input');
  await byDialog('addScreen', 'list');
  assert.equal(JSON.stringify(screenNamed('詳細').parts), before);
  assert.deepEqual(plain(design().screens.map((s) => s.name)), ['詳細', '入力', '一覧']);
});

test('［やり直す］1 回で、追加した画面と、設定した移動先の全部が戻る', async (t) => {
  const { api, toOf, byDialog, design } = await boot(t);
  await byDialog('chooseTemplate', 'list');
  await byDialog('addScreen', 'input');
  await byDialog('addScreen', 'detail');
  api.runCommand('undo');
  assert.deepEqual([design().screens.length, toOf('入力', '保存')], [2, '（なし）']);
  api.runCommand('redo');
  assert.deepEqual(plain(design().screens.map((s) => s.name)), ['一覧', '入力', '詳細']);
  assert.deepEqual([toOf('入力', '保存'), toOf('詳細', '編集'), toOf('詳細', '削除'), toOf('一覧', '＋ 新規登録')], ['詳細', '入力', '一覧', '入力']);
});

test('通知は、ウィンドウを開いた時に消す（ウィンドウの上に重ならない。通知のない次の追加の後に残らない）', async (t) => {
  const { api, $, byDialog, toast } = await boot(t);
  await byDialog('chooseTemplate', 'list');
  await byDialog('addScreen', 'input');
  assert.match(toast(), /^前に作成したボタン/);
  api.runCommand('addScreen');
  await waitFor(() => $('.modal'), { label: '画面を追加する' });
  assert.equal(toast(), '', 'ウィンドウを開いた時に消える');
  $('.modal [data-dlg="cancel"]').click();
  await waitFor(() => !$('.modal'), { label: '閉じる' });
  await byDialog('addScreen', 'detail');
  assert.match(toast(), /^前に作成したボタン「保存」/, '次の通知は表示する');
  await byDialog('addScreen', 'graph');
  assert.equal(toast(), '', '通知のない追加の後に、前の通知が残らない');
});
