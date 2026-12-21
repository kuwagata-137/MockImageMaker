// 筋書きの見本（tools/system-walk-sample-real.js）の Salesforce の画面設計（架空の業務。どれも見た目は Salesforce）。
//   アプリ「営業」    : 営業ダッシュボード（画面種別がホームの画面だけ。アプリのホーム）・商談・取引先（新規作成と編集の画面は、製品のボタンで開く）
//   アプリ「サービス」: ケース・ナレッジ（ホームの画面を持たない。先頭のタブの一覧の画面から始まる）
//   アプリ「総合管理」: 画面設計 13 個（ナビゲーションバーに収まらないタブは「さらに表示」）
// 商談の詳細の［ケースを見る］は、ほかのアプリ（サービス）の画面設計へ移るボタン（一時タブで開く）
'use strict';

const P = require('./system-walk-sample-real-parts');

const GENERAL_NAMES = ['契約書管理', '請求書発行', '入金消込', '見積書作成', '発注管理', '納品記録', '在庫管理', '製品マスタ', '価格表管理', 'キャンペーン管理', 'リード管理', '活動記録', '報告書作成'];
const GENERAL_IDS = GENERAL_NAMES.map((_, i) => `d-sf-g${String(i + 1).padStart(2, '0')}`);
const IDS = ['d-sf-dash', 'd-sf-opp', 'd-sf-acc', 'd-sf-case', 'd-sf-kb', ...GENERAL_IDS];

// 一覧の画面（レコード一覧）と詳細の画面（項目を値だけ表示）を持つ画面設計。
// cols は [項目の id, 項目の名前, サンプル値 3 つ]。o.list・o.detail は画面の名前、o.listParts・o.detailParts は追加するアイテム、o.more は追加する画面
function sfObject(id, name, key, cols, o = {}) {
  const items = cols.map(([iid, iname]) => P.text(iid, iname));
  const rows = cols.map(([, , s], i) => [`c-${key}-${i + 1}`, items[i], s]);
  const listName = o.list || `${name}一覧`;
  const top = o.listParts ? 160 : 104;
  const list = P.screen(`s-${key}-list`, listName, [...(o.listParts || []), P.records(`p-${key}-table`, `${listName.replace(/一覧$/, '')}の一覧`, rows, 24, top)]);
  const fields = items.slice(0, 3).map((it, i) => P.field(`p-${key}-d-${i + 1}`, it, 24 + i * 344, 104, cols[i][2][0]));
  const detail = P.screen(`s-${key}-detail`, o.detail || `${name}の詳細`, [...fields, ...(o.detailParts || [])], P.show);
  return P.design(id, name, 'salesforce', 'salesforce', items, [list, detail, ...(o.more || [])]);
}

// 営業ダッシュボード: 画面種別がホームの画面「ダッシュボード」だけ（タブには並べない。検査役の B7）
function dashDesign() {
  const metric = (id, label, x, samples, unit, more = {}) => P.graph(id, label, x, 104, 400, 160, { chart: 'metric', samples, unit, ...more });
  // グラフの移動先と通知文（2026-12-17）: 今月の受注額 → 商談の一覧（元のレポート）・進行中の商談 → 通知文だけ
  return P.design('d-sf-dash', '営業ダッシュボード', 'salesforce', 'salesforce', [], [
    P.screen('s-dash', 'ダッシュボード', [
      metric('p-dash-1', '今月の受注額', 24, '今月の受注額, 1280', '万円', P.goTo('s-opp-list', 'd-sf-opp')),
      metric('p-dash-2', '進行中の商談', 440, '進行中の商談, 24', '件', { notice: '進行中の商談のレポートを開きました。' }),
      metric('p-dash-3', '受注率', 856, '受注率, 32', '%'),
      P.button('p-dash-go', '商談を見る', 1112, 288, P.goTo('s-opp-list', 'd-sf-opp'), 144),
    ], { kind: 'home' }),
  ]);
}

function oppDesign() {
  const d = sfObject('d-sf-opp', '商談', 'opp', [
    ['i-opp-name', '商談名', ['新店舗の空調設備', '倉庫の照明工事', '事務所の改装']], ['i-opp-acc', '取引先名', ['サンプル商事', '見本工業', '架空物産']],
    ['i-opp-phase', 'フェーズ', ['提案', '見積', '交渉']],
  ], {
    listParts: [P.button('p-opp-new', '新規', 1136, 104, P.goTo('s-opp-new'))],
    detailParts: [P.button('p-opp-case', 'ケースを見る', 24, 200, P.goTo('s-case-list', 'd-sf-case'), 144)],
  });
  const [name, acc] = d.items;
  d.screens.push(P.screen('s-opp-new', '商談の新規作成', [
    P.field('p-opp-n-name', name, 24, 104), P.field('p-opp-n-acc', acc, 368, 104),
    P.button('p-opp-n-save', '保存', 24, 200, P.goTo('s-opp-detail')), P.cancel('p-opp-n-cancel', 160, 200),
  ]));
  return d;
}

// 取引先: 詳細の画面に、商談の関連リスト（関連レコード一覧。行を押すと商談の詳細）。
// 新規作成と編集の画面には、ボタンを置かない（製品のリストビューの［新規］・レコードの［編集］と、その画面の［キャンセル］［保存］で操作する）
function accDesign() {
  const opp = { name: { id: 'i-opp-name', name: '商談名' }, phase: { id: 'i-opp-phase', name: 'フェーズ' } };
  const d = sfObject('d-sf-acc', '取引先', 'acc', [
    ['i-acc-name', '取引先名', ['サンプル商事', '見本工業', '架空物産']], ['i-acc-tel', '電話', ['03-0000-0001', '06-0000-0002', '052-000-0003']],
  ], {
    detailParts: [P.related('p-acc-rel', '商談', { designId: 'd-sf-opp', name: '商談' }, [
      ['c-acc-r1', opp.name, ['新店舗の空調設備', '倉庫の照明工事', '事務所の改装']], ['c-acc-r2', opp.phase, ['提案', '見積', '交渉']],
    ], 24, 200)],
  });
  const [name, tel] = d.items;
  const form = (sid, s) => [P.field(`p-${sid}-name`, name, 24, 104, s[0]), P.field(`p-${sid}-tel`, tel, 368, 104, s[1])];
  d.screens.push(P.screen('s-acc-new', '取引先の新規作成', form('s-acc-new', ['', ''])), P.screen('s-acc-edit', '取引先の編集', form('s-acc-edit', ['サンプル商事', '03-0000-0001'])));
  return d;
}

const caseDesign = () => sfObject('d-sf-case', 'ケース', 'case', [
  ['i-case-no', 'ケース番号', ['00001001', '00001002', '00001003']], ['i-case-title', '件名', ['エラー E-11 が出る', 'リモコンが効かない', '点検の依頼']],
]);
const kbDesign = () => sfObject('d-sf-kb', 'ナレッジ', 'kb', [
  ['i-kb-title', 'タイトル', ['エラー E-11 の直し方', 'フィルターの掃除', '点検の申し込み']], ['i-kb-cat', '分類', ['故障', 'お手入れ', '申し込み']],
], { list: '記事一覧', detail: '記事の詳細' });

// 総合管理の画面設計 13 個（〇〇一覧と〇〇の詳細）
const generalDesign = (name, i) => {
  const key = `g${String(i + 1).padStart(2, '0')}`;
  return sfObject(GENERAL_IDS[i], name, key, [
    [`i-${key}-title`, 'タイトル', [1, 2, 3].map((n) => `${name}の見本 ${n}`)], [`i-${key}-owner`, '担当者', ['ユーザー名', 'ユーザー名', 'ユーザー名']],
  ]);
};

const designs = () => [dashDesign(), oppDesign(), accDesign(), caseDesign(), kbDesign(), ...GENERAL_NAMES.map(generalDesign)];

module.exports = { IDS, GENERAL_IDS, GENERAL_NAMES, designs };
