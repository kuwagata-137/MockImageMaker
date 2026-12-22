// 筋書きの見本（tools/system-walk-sample-real.js）の kintone の画面設計（架空の業務）。
//   アプリ「申請管理」: 各種申請（S1）・取引先登録申請（S2）・取引先台帳（S4）
//   アプリ「経理」: 部署予算（S3。2 種類のレコード）
//   アプリ「総務」    : 備品台帳（見た目が標準・小さなウィンドウ）
//   （アプリ未登録）  : 会議室予約（スマホの画面）
'use strict';

const P = require('./system-walk-sample-real-parts');

const IDS = ['d-apply', 'd-preq', 'd-partner', 'd-budget', 'd-goods', 'd-room'];
const state = (id, name) => ({ id, name });

// ── 各種申請（S1）: ツリーで申請の種類を選び、［新規申請］の分かれる移動先（routes）で種類ごとの入力画面へ移る。
// ［申請する］は条件で 2 つに分かれる。課長と部長が［承認する］。最後の承認の後は申請一覧（操作の after）。ツリーの「申請の手引き」は行の移り先（lineTargets）
const APPLY_STATES = [state('t-ap1', '申請前'), state('t-ap2', '課長承認待ち'), state('t-ap3', '部長承認待ち'), state('t-ap4', '承認済み')];
const APPLY_ACTIONS = [
  { id: 'a-ap1', name: '申請する', from: 't-ap1', to: 't-ap2', role: '申請者', cond: '申請者の部署に課長がいる' },
  { id: 'a-ap2', name: '申請する', from: 't-ap1', to: 't-ap3', role: '申請者', cond: '申請者の部署に課長がいない' },
  { id: 'a-ap3', name: '承認する', from: 't-ap2', to: 't-ap3', role: '課長', cond: '' },
  { id: 'a-ap4', name: '承認する', from: 't-ap3', to: 't-ap4', role: '部長', cond: '', after: P.ref('s-ap-list') },
];
const APPLY_TREE = '申請の種類\n  道路使用申請\n  看板設置申請\n  備品購入申請\n申請の手引き';
function applyDesign() {
  const I = {
    no: P.text('i-ap-no', '申請番号'), title: P.text('i-ap-title', '件名'), kind: P.text('i-ap-kind', '申請の種類'), amount: P.num('i-ap-amount', '金額', '円'),
    purpose: P.choice('i-ap-purpose', '使用の目的', 'radio', ['工事', '催し物']), place: P.choice('i-ap-place', '設置場所', 'dropdown', ['店舗の壁面', '道路沿いの土地']),
    st: P.status('i-ap-st', APPLY_STATES, APPLY_ACTIONS),
  };
  const kinds = [['道路使用申請', 's-ap-road', I.purpose], ['看板設置申請', 's-ap-sign', I.place], ['備品購入申請', 's-ap-goods', null]];
  const list = P.screen('s-ap-list', '申請一覧', [
    P.tree('p-ap-tree', 24, 104, APPLY_TREE, '申請の種類 > 道路使用申請', { '申請の手引き': P.ref('s-ap-guide') }),
    P.search('p-ap-search', 288, 104),
    P.button('p-ap-new', '新規申請', 1136, 104, { routes: kinds.map(([when, sid]) => ({ when, ...P.ref(sid) })) }),
    P.records('p-ap-table', '申請の一覧', [
      ['c-ap-no', I.no, ['A-0001', 'A-0002', 'A-0003']], ['c-ap-title', I.title, ['駅前通りの舗装工事', '新店舗の看板', '会議用のモニター']],
      ['c-ap-kind', I.kind, ['道路使用申請', '看板設置申請', '備品購入申請']], ['c-ap-amount', I.amount, ['80000', '150000', '60000']],
    ], 288, 168, 968),
  ]);
  const input = ([name, sid, extra]) => P.screen(sid, `${name}の入力`, [
    P.field(`p-${sid}-title`, I.title, 24, 104), P.field(`p-${sid}-amount`, I.amount, 368, 104, '', 200),
    ...(extra ? [P.field(`p-${sid}-extra`, extra, 24, 184)] : []),
    P.button(`p-${sid}-apply`, '申請する', 24, 280, P.goTo('s-ap-detail')), P.cancel(`p-${sid}-cancel`, 160, 280),
  ]);
  const detail = P.screen('s-ap-detail', '申請内容確認', [
    P.steps('p-ap-steps', I.st.id, 't-ap1', 24, 104), P.badge('p-ap-badge', I.st.id, 't-ap1', 928, 108),
    P.field('p-ap-d-no', I.no, 24, 160, 'A-0001'), P.field('p-ap-d-title', I.title, 368, 160, '駅前通りの舗装工事'),
    P.field('p-ap-d-kind', I.kind, 712, 160, '道路使用申請'), P.field('p-ap-d-amount', I.amount, 24, 240, '80000', 200),
    P.button('p-ap-d-apply', '申請する', 24, 336), P.button('p-ap-d-ok', '承認する', 160, 336),
    P.link('p-ap-d-list', '一覧に戻る', 24, 400, P.goTo('s-ap-list')),
  ], P.show);
  const guide = P.screen('s-ap-guide', '申請の手引き', [
    P.desc('p-ap-g-desc', '申請の種類を左のツリーで選んでから［新規申請］を押します。', 24, 104),
    P.link('p-ap-g-back', '申請一覧に戻る', 24, 176, P.BACK),
  ]);
  return P.design('d-apply', '各種申請', 'kintone', 'kintone', Object.values(I), [list, ...kinds.map(input), detail, guide]);
}

// ── 取引先登録申請（S2）: 登録申請確認の見本のステータスは課長承認待ち。部長の［承認する］（最後の承認）の後は、取引先台帳の取引先一覧（操作の after）
const PREQ_STATES = [state('t-pr1', '申請前'), state('t-pr2', '課長承認待ち'), state('t-pr3', '部長承認待ち'), state('t-pr4', '承認済み')];
const PREQ_ACTIONS = [
  { id: 'a-pr1', name: '申請する', from: 't-pr1', to: 't-pr2', role: '申請者', cond: '' },
  { id: 'a-pr2', name: '承認する', from: 't-pr2', to: 't-pr3', role: '課長', cond: '' },
  { id: 'a-pr3', name: '承認する', from: 't-pr3', to: 't-pr4', role: '部長', cond: '', after: P.ref('s-pt-list', 'd-partner') },
];
function partnerRequestDesign() {
  const I = { no: P.text('i-pr-no', '申請番号'), company: P.text('i-pr-company', '会社名'), addr: P.text('i-pr-addr', '所在地'), st: P.status('i-pr-st', PREQ_STATES, PREQ_ACTIONS) };
  const fields = (sid, y, s) => [P.field(`p-${sid}-no`, I.no, 24, y, s[0]), P.field(`p-${sid}-company`, I.company, 368, y, s[1]), P.field(`p-${sid}-addr`, I.addr, 712, y, s[2])];
  return P.design('d-preq', '取引先登録申請', 'kintone', 'kintone', Object.values(I), [
    P.screen('s-pr-list', '登録申請一覧', [
      P.search('p-pr-search', 24, 104),
      P.records('p-pr-table', '登録申請の一覧', [
        ['c-pr-no', I.no, ['T-0101', 'T-0102', 'T-0103']], ['c-pr-company', I.company, ['サンプル商事', '見本工業', '架空物産']],
        ['c-pr-addr', I.addr, ['東京都', '大阪府', '愛知県']],
      ], 24, 160),
    ]),
    P.screen('s-pr-detail', '登録申請確認', [
      P.steps('p-pr-steps', I.st.id, 't-pr2', 24, 104), P.badge('p-pr-badge', I.st.id, 't-pr2', 928, 108),
      ...fields('s-pr-detail', 160, ['T-0101', 'サンプル商事', '東京都']),
      P.button('p-pr-d-apply', '申請する', 24, 256), P.button('p-pr-d-ok', '承認する', 160, 256),
      P.link('p-pr-d-list', '一覧に戻る', 24, 320, P.goTo('s-pr-list')),
    ], P.show),
    P.screen('s-pr-add', '登録申請の入力', [
      ...fields('s-pr-add', 104, ['', '', '']),
      P.button('p-pr-a-save', '保存', 24, 200, P.goTo('s-pr-detail')), P.cancel('p-pr-a-cancel', 160, 200),
    ]),
  ]);
}

// ── 取引先台帳（S4）: 追加と編集の画面は、kintone と同じく帯の［キャンセル］［保存］だけ（画面にボタンを置かない）。
// 取引先確認の［Salesforce の取引先を見る］は、範囲の外のシステム（Salesforce）の画面へ移るボタン（検査役の B6）
function partnerDesign() {
  const I = { code: P.text('i-pt-code', '取引先コード'), company: P.text('i-pt-company', '会社名'), tel: P.text('i-pt-tel', '電話番号') };
  const fields = (sid, y, s) => [P.field(`p-${sid}-code`, I.code, 24, y, s[0]), P.field(`p-${sid}-company`, I.company, 368, y, s[1]), P.field(`p-${sid}-tel`, I.tel, 712, y, s[2])];
  return P.design('d-partner', '取引先台帳', 'kintone', 'kintone', Object.values(I), [
    P.screen('s-pt-list', '取引先一覧', [
      P.search('p-pt-search', 24, 104),
      P.records('p-pt-table', '取引先の一覧', [
        ['c-pt-code', I.code, ['C-001', 'C-002', 'C-003']], ['c-pt-company', I.company, ['サンプル商事', '見本工業', '架空物産']],
        ['c-pt-tel', I.tel, ['03-0000-0001', '06-0000-0002', '052-000-0003']],
      ], 24, 160),
    ]),
    P.screen('s-pt-detail', '取引先確認', [
      ...fields('s-pt-detail', 104, ['C-001', 'サンプル商事', '03-0000-0001']),
      P.button('p-pt-d-sf', 'Salesforce の取引先を見る', 24, 200, P.goTo('s-acc-list', 'd-sf-acc'), 240),
      P.link('p-pt-d-list', '一覧に戻る', 24, 264, P.goTo('s-pt-list')),
    ], P.show),
    P.screen('s-pt-add', '取引先の登録', fields('s-pt-add', 104, ['', '', ''])),
    P.screen('s-pt-edit', '取引先の編集', fields('s-pt-edit', 104, ['C-001', 'サンプル商事', '03-0000-0001'])),
  ]);
}

// ── 部署予算（S3）: 1 つの画面設計に 2 種類のレコード（予算一覧と予算確認・内訳一覧と内訳確認）。予算一覧の行は既定の詳細の画面（予算確認）、
// 内訳一覧の行は rowTo で内訳確認へ。予算確認のテーブル「内訳」の行は rowTo（項目の props）で内訳一覧へ。タブは tabTargets で内訳一覧・執行状況へ
// （「予算」「添付ファイル」は移り先なし）。予算一覧は縦に長い（スクロールの位置を戻す試験に使う）
const BUDGET_TABS = ['予算', '内訳', '執行状況', '添付ファイル'];
function budgetDesign() {
  const I = {
    dept: P.text('i-bg-dept', '部署名'), year: P.text('i-bg-year', '年度'), amount: P.num('i-bg-amount', '予算額', '円'),
    lines: P.subtableItem('i-bg-lines', '内訳', [['c-bgl-item', '費目', 'text1'], ['c-bgl-amount', '金額', 'number']], { rowTo: P.ref('s-bgl-list') }),
    item: P.text('i-bg-item', '費目'), spent: P.num('i-bg-spent', '執行額', '円'),
  };
  const head = [P.field('p-bg-d-dept', I.dept, 24, 160, '総務部'), P.field('p-bg-d-year', I.year, 368, 160, '2026年度'), P.field('p-bg-d-amount', I.amount, 712, 160, '5000000', 200)];
  return P.design('d-budget', '部署予算', 'kintone', 'kintone', Object.values(I), [
    P.screen('s-bg-list', '予算一覧', [
      P.search('p-bg-search', 24, 104),
      P.records('p-bg-table', '予算の一覧', [
        ['c-bg-dept', I.dept, ['総務部', '営業部', '経理部']], ['c-bg-year', I.year, ['2026年度', '2026年度', '2026年度']],
        ['c-bg-amount', I.amount, ['5000000', '8000000', '3000000']],
      ], 24, 160),
    ], { height: 1200 }),
    P.screen('s-bg-detail', '予算確認', [
      P.tabs('p-bg-tabs', 24, 104, BUDGET_TABS, '予算', [null, P.ref('s-bgl-list'), P.ref('s-bg-exec'), null]),
      ...head,
      P.subtable('p-bg-lines', I.lines, [['c-bgl-item', ['消耗品費', '旅費', '通信費']], ['c-bgl-amount', ['1200000', '3000000', '800000']]], 24, 248),
      P.link('p-bg-d-list', '一覧に戻る', 24, 440, P.goTo('s-bg-list')),
    ], P.show),
    P.screen('s-bg-exec', '執行状況', [
      P.tabs('p-bg-x-tabs', 24, 104, BUDGET_TABS, '執行状況', [P.ref('s-bg-detail'), P.ref('s-bgl-list'), null, null]),
      P.graph('p-bg-x-graph', '月ごとの執行額', 24, 160, 640, 320, { chart: 'bar', samples: '4月, 120\n5月, 180\n6月, 150', unit: '万円' }),
    ]),
    P.screen('s-bg-add', '予算登録', [P.field('p-bg-a-dept', I.dept, 24, 104), P.field('p-bg-a-year', I.year, 368, 104), P.field('p-bg-a-amount', I.amount, 712, 104, '', 200)]),
    P.screen('s-bgl-list', '内訳一覧', [
      P.records('p-bgl-table', '内訳の一覧', [['c-bgl-l-item', I.item, ['消耗品費', '旅費', '通信費']], ['c-bgl-l-spent', I.spent, ['400000', '1200000', '300000']]],
        24, 104, 800, { rowTo: P.ref('s-bgl-detail') }),
      P.link('p-bgl-back', '予算確認に戻る', 24, 296, P.BACK),
    ]),
    P.screen('s-bgl-detail', '内訳確認', [
      P.field('p-bgl-d-item', I.item, 24, 104, '消耗品費'), P.field('p-bgl-d-spent', I.spent, 368, 104, '400000', 200),
      P.link('p-bgl-d-back', '内訳一覧に戻る', 24, 200, P.BACK),
    ], P.show),
  ]);
}

// ── 備品台帳（見た目が標準）: 小さなウィンドウ「貸出内容の確認」（名前に「確認」があるが詳細の画面ではない。画面の並びで備品確認より前に置く）。
// ウィンドウの［キャンセル］と、備品の登録の［キャンセル］は「前の画面に戻る」
function goodsDesign() {
  const I = { no: P.text('i-gd-no', '備品番号'), name: P.text('i-gd-name', '備品名'), place: P.text('i-gd-place', '保管場所') };
  const fields = (sid, s) => [P.field(`p-${sid}-no`, I.no, 24, 104, s[0]), P.field(`p-${sid}-name`, I.name, 368, 104, s[1]), P.field(`p-${sid}-place`, I.place, 712, 104, s[2])];
  return P.design('d-goods', '備品台帳', 'kintone', 'standard', Object.values(I), [
    P.screen('s-gd-list', '備品一覧', [
      P.search('p-gd-search', 24, 104),
      P.button('p-gd-lend', '貸出の申し込み', 1096, 104, P.goTo('s-gd-win'), 160),
      P.records('p-gd-table', '備品の一覧', [
        ['c-gd-no', I.no, ['B-01', 'B-02', 'B-03']], ['c-gd-name', I.name, ['プロジェクター', 'ノートパソコン', 'ホワイトボード']],
        ['c-gd-place', I.place, ['倉庫 A', '倉庫 B', '会議室']],
      ], 24, 160),
    ]),
    P.screen('s-gd-win', '貸出内容の確認', [
      P.field('p-gd-w-name', I.name, 344, 256, 'プロジェクター'),
      P.desc('p-gd-w-desc', '貸出の期間と借りる人を確かめてから申し込みます。', 344, 336, 592),
      P.button('p-gd-w-ok', '申し込む', 680, 564, P.goTo('s-gd-list')), P.cancel('p-gd-w-cancel', 816, 564),
    ], { overlay: { under: 's-gd-list', pos: 'center', w: 640, h: 432, foot: true } }),
    P.screen('s-gd-detail', '備品確認', [...fields('s-gd-detail', ['B-01', 'プロジェクター', '倉庫 A']), P.link('p-gd-d-list', '一覧に戻る', 24, 200, P.goTo('s-gd-list'))], P.show),
    P.screen('s-gd-add', '備品の登録', [
      ...fields('s-gd-add', ['', '', '']),
      P.button('p-gd-a-save', '保存', 24, 200, P.goTo('s-gd-detail')), P.cancel('p-gd-a-cancel', 160, 200),
    ]),
  ]);
}

// ── 会議室予約（（アプリ未登録））: 予約の入力はスマホの画面。予約一覧の行は予約確認
function roomDesign() {
  const I = { room: P.choice('i-rm-room', '会議室', 'dropdown', ['第 1 会議室', '第 2 会議室']), when: P.text('i-rm-when', '日時'), user: P.text('i-rm-user', '予約した人') };
  return P.design('d-room', '会議室予約', 'kintone', 'kintone', Object.values(I), [
    P.screen('s-rm-list', '予約一覧', [
      P.records('p-rm-table', '予約の一覧', [
        ['c-rm-room', I.room, ['第 1 会議室', '第 2 会議室', '第 1 会議室']], ['c-rm-when', I.when, ['12/16 10:00', '12/16 13:00', '12/17 9:00']],
        ['c-rm-user', I.user, ['ユーザー名', 'ユーザー名', 'ユーザー名']],
      ], 24, 104),
    ]),
    P.screen('s-rm-detail', '予約確認', [P.field('p-rm-d-room', I.room, 24, 104, '第 1 会議室'), P.field('p-rm-d-when', I.when, 368, 104, '12/16 10:00')], P.show),
    P.phone('s-rm-add', '予約の入力', [
      P.field('p-rm-a-room', I.room, 16, 104, '', 343), P.field('p-rm-a-when', I.when, 16, 184, '', 343),
      P.button('p-rm-a-ok', '予約する', 16, 280, P.goTo('s-rm-list'), 160), P.cancel('p-rm-a-cancel', 199, 280, 160),
    ]),
  ]);
}

const designs = () => [applyDesign(), partnerRequestDesign(), partnerDesign(), budgetDesign(), goodsDesign(), roomDesign()];

module.exports = { IDS, designs };
