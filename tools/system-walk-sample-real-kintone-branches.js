// 筋書きの見本（tools/system-walk-sample-real.js）の kintone の画面設計のうち、移り先の欄の追加（v2.1.0_開発計画.md の 14 章の「追加」）を確かめるもの（架空の業務）。
//   アプリ「申請管理」: 経費精算（routes の when が、操作する人と金額の条件の言葉。押すと、ウィンドウで条件を選ぶ）
//   アプリ「工事管理」: 工事届（行の値ごとに開く画面。レコード一覧の props.rowTo と、テーブルの項目の props.rowTo が並び [{ when, designId, screenId }]）
//   アプリ「総務」    : 総務の窓口（タイルの props.tileTargets。「よくある質問」のタイルは移り先なし）
'use strict';

const P = require('./system-walk-sample-real-parts');

const IDS = ['d-expense', 'd-notice', 'd-desk'];
const route = (when, screenId, designId = '') => ({ when, ...P.ref(screenId, designId) });

// ── 経費精算: 経費の入力の［次へ］は金額の条件、経費確認の［閉じる］は操作する人で、移る画面が分かれる（どちらも画面で選ぶ値ではない）
function expenseDesign() {
  const I = { no: P.text('i-ex-no', '精算番号'), title: P.text('i-ex-title', '件名'), amount: P.num('i-ex-amount', '金額', '円') };
  return P.design('d-expense', '経費精算', 'kintone', 'kintone', Object.values(I), [
    P.screen('s-ex-list', '経費一覧', [
      P.records('p-ex-table', '経費の一覧', [
        ['c-ex-no', I.no, ['E-0001', 'E-0002', 'E-0003']], ['c-ex-title', I.title, ['展示会の出展費', '出張の交通費', '研修の受講料']],
        ['c-ex-amount', I.amount, ['800000', '42000', '120000']],
      ], 24, 104),
    ]),
    P.screen('s-ex-add', '経費の入力', [
      P.field('p-ex-a-title', I.title, 24, 104), P.field('p-ex-a-amount', I.amount, 368, 104, '', 200),
      P.button('p-ex-a-next', '次へ', 24, 200, { routes: [route('50 万円以上', 's-ex-board'), route('50 万円未満', 's-ex-detail')] }),
      P.cancel('p-ex-a-cancel', 160, 200),
    ]),
    P.screen('s-ex-detail', '経費確認', [
      P.field('p-ex-d-no', I.no, 24, 104, 'E-0001'), P.field('p-ex-d-title', I.title, 368, 104, '展示会の出展費'),
      P.field('p-ex-d-amount', I.amount, 712, 104, '800000', 200),
      P.button('p-ex-d-close', '閉じる', 24, 200, { routes: [route('申請者', 's-ex-list'), route('経理担当者', 's-ex-pay')] }),
    ], P.show),
    P.screen('s-ex-board', '役員会への付議', [
      P.desc('p-ex-b-desc', '金額が 50 万円以上の経費は、役員会に付議してから精算します。', 24, 104),
      P.link('p-ex-b-back', '経費の入力に戻る', 24, 176, P.BACK),
    ]),
    P.screen('s-ex-pay', '支払処理', [
      P.field('p-ex-p-no', I.no, 24, 104, 'E-0001'), P.field('p-ex-p-amount', I.amount, 368, 104, '800000', 200),
      P.button('p-ex-p-ok', '支払済みにする', 24, 200, P.goTo('s-ex-list'), 160),
    ]),
  ]);
}

// ── 工事届: 届一覧の行は、欄「届の種類」の値で開く画面が分かれる（変更届は合うルートがないので、ウィンドウで選ぶ）。
// 着工届確認のテーブル「添付書類」の行は、欄「書類の種類」の値で分かれる（項目の props.rowTo。報告書は合うルートがない）
function noticeDesign() {
  const I = {
    no: P.text('i-nt-no', '届番号'), kind: P.text('i-nt-kind', '届の種類'), work: P.text('i-nt-work', '工事名'),
    docs: P.subtableItem('i-nt-docs', '添付書類', [['c-ntd-kind', '書類の種類', 'text1'], ['c-ntd-file', 'ファイル名', 'text1']],
      { rowTo: [route('図面', 's-nt-drawing'), route('写真', 's-nt-photo')] }),
  };
  const head = (sid, s) => [P.field(`p-${sid}-no`, I.no, 24, 104, s[0]), P.field(`p-${sid}-kind`, I.kind, 368, 104, s[1]), P.field(`p-${sid}-work`, I.work, 712, 104, s[2])];
  return P.design('d-notice', '工事届', 'kintone', 'kintone', Object.values(I), [
    P.screen('s-nt-list', '届一覧', [
      P.records('p-nt-table', '届の一覧', [
        ['c-nt-no', I.no, ['N-01', 'N-02', 'N-03']], ['c-nt-kind', I.kind, ['着工届', '完了届', '変更届']],
        ['c-nt-work', I.work, ['本社ビルの外壁工事', '倉庫の屋根工事', '駐車場の舗装工事']],
      ], 24, 104, 1232, { rowTo: [route('着工届', 's-nt-start'), route('完了届', 's-nt-end')] }),
    ]),
    P.screen('s-nt-start', '着工届確認', [
      ...head('s-nt-start', ['N-01', '着工届', '本社ビルの外壁工事']),
      P.subtable('p-nt-docs', I.docs, [['c-ntd-kind', ['図面', '写真', '報告書']], ['c-ntd-file', ['立面図.pdf', '現況写真.jpg', '事前調査報告書.pdf']]], 24, 200),
    ], P.show),
    P.screen('s-nt-end', '完了届確認', head('s-nt-end', ['N-02', '完了届', '倉庫の屋根工事']), P.show),
    P.screen('s-nt-add', '届の入力', head('s-nt-add', ['', '', ''])),
    P.screen('s-nt-drawing', '図面の表示', [P.desc('p-nt-dr-desc', '立面図.pdf を表示します。', 24, 104), P.link('p-nt-dr-back', '届に戻る', 24, 176, P.BACK)]),
    P.screen('s-nt-photo', '写真の表示', [P.desc('p-nt-ph-desc', '現況写真.jpg を表示します。', 24, 104), P.link('p-nt-ph-back', '届に戻る', 24, 176, P.BACK)]),
  ]);
}

// ── 総務の窓口: タイルを押すと、備品台帳・会議室予約（ほかの画面設計）と、名刺の申し込みへ移る。「よくある質問」は移り先なし
const DESK_TILES = '備品の貸出, 備品を借りる\n会議室の予約, 会議室を予約する\n名刺の申し込み, 名刺を注文する\nよくある質問, 困った時に読む';
function deskDesign() {
  const I = { name: P.text('i-dk-name', '氏名'), count: P.choice('i-dk-count', '枚数', 'dropdown', ['100 枚', '200 枚']) };
  return P.design('d-desk', '総務の窓口', 'kintone', 'kintone', Object.values(I), [
    P.screen('s-dk-menu', '窓口メニュー', [
      P.tiles('p-dk-tiles', 24, 104, DESK_TILES, [P.ref('s-gd-list', 'd-goods'), P.ref('s-rm-list', 'd-room'), P.ref('s-dk-card'), null]),
    ]),
    P.screen('s-dk-card', '名刺の申し込み', [
      P.field('p-dk-c-name', I.name, 24, 104), P.field('p-dk-c-count', I.count, 368, 104),
      P.button('p-dk-c-ok', '申し込む', 24, 200, P.goTo('s-dk-menu')), P.cancel('p-dk-c-cancel', 160, 200),
    ]),
  ]);
}

const designs = () => [expenseDesign(), noticeDesign(), deskDesign()];

module.exports = { IDS, designs };
