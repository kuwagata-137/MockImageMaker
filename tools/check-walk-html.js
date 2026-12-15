// 使い方: node tools/check-walk-html.js
// v2.1.0 の操作確認用 HTML を確かめる（headless の Chrome。ウィンドウを表示しない）。
// アプリを開いて見本（tools/system-walk-sample.js の架空の業務）を組み立て、__test__.buildWalkHtml(store.state, 'kintone') で操作確認用 HTML を作り、
// .devdata/walk-html/kintone-walkthrough.html に書く。その HTML を開き、ホーム画面 → スペース → アプリ（画面設計）→ ほかの画面 →［← 戻る］→［⌂ ホーム画面に戻る］を
// 実際にマウスで押して、帯の場所の文字が期待どおりかを確かめる。どの場所でも［操作確認を終了する］がないこと、Esc で終わらないことも確かめる。
// 結果はログに OK／NG で出力し、NG が 1 つでもあれば終了コード 1。
'use strict';

const puppeteer = require('puppeteer');
const W = require('./system-walk-sample');

const fails = [];
const errors = [];
const check = (ok, label, detail) => {
  if (!ok) fails.push(label);
  console.log(`${ok ? 'OK' : 'NG'} ${label}${detail ? `: ${detail}` : ''}`);
};
// 帯の場所の文字が want と同じで、［操作確認を終了する］がないか（ほかの欄は want の中に書いたものだけ比べる）
async function expectBand(page, label, want) {
  const b = await W.bandState(page);
  const diff = Object.keys(want).filter((k) => b[k] !== want[k]);
  check(b.root && !diff.length && !b.end, label, `場所「${b.where}」・戻る「${b.back}」・戻れる ${b.backOn}・ホーム画面に戻れる ${b.homeOn}・終了のボタン ${b.end}`
    + (diff.length ? `（違う欄: ${diff.join('・')}）` : ''));
}

async function walkThrough(page) {
  await expectBand(page, '1 開くとホーム画面（ポータル）から始まる', { where: 'システム「kintone」／ ポータル', backOn: false, homeOn: false });
  await W.clickAt(page, '#wk-stage .wkk-c-space [data-wgo="space"]', '営業管理');
  await expectBand(page, '2 スペース「営業管理」へ移る', { where: 'システム「kintone」／ スペース「営業管理」', back: '← 戻る（ポータル）', homeOn: true });
  await W.clickAt(page, '#wk-stage .wkk-c-app [data-wgo="design"]', '顧客管理');
  await expectBand(page, '3 スペースの［アプリ］の「顧客管理」で画面設計の一覧の画面へ移る', { where: 'システム「kintone」／ 画面設計「顧客管理」／ 画面「一覧」', back: '← 戻る（スペース「営業管理」）' });
  await W.clickAt(page, '#wk-stage .part.wk-go', '新規登録');
  await expectBand(page, '4 ボタン［新規登録］で同じ画面設計のほかの画面へ移る', { where: 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の登録」', back: '← 戻る（一覧）' });
  await W.clickAt(page, '#wk-band [data-walk="back"]');
  await expectBand(page, '5 ［← 戻る］で 1 つ前の画面に戻る', { where: 'システム「kintone」／ 画面設計「顧客管理」／ 画面「一覧」', back: '← 戻る（スペース「営業管理」）' });
  await W.clickAt(page, '#wk-band [data-walk="home"]');
  await expectBand(page, '6 ［⌂ ホーム画面に戻る］でポータルへ移る（戻る先は積む）', { where: 'システム「kintone」／ ポータル', back: '← 戻る（顧客管理 ／ 一覧）', backOn: true, homeOn: false });
  await page.keyboard.press('Escape');
  await W.sleep(200);
  await expectBand(page, '7 Esc を押しても操作確認モードは終わらない', { where: 'システム「kintone」／ ポータル' });
  // 範囲の外（Salesforce の取引先）へ移るボタンは、移らずに通知を表示する
  await W.clickAt(page, '#wk-stage .wkk-c-app [data-wgo="design"]', '備品貸出');
  await W.clickAt(page, '#wk-stage .part.wk-go', '取引先を見る');
  const b = await W.bandState(page);
  check(b.where === 'システム「kintone」／ 画面設計「備品貸出」／ 画面「一覧」' && b.msg.includes('この HTML には入っていません'),
    '8 範囲の外の画面へのボタンは移らずに通知を表示する', `場所「${b.where}」・通知「${b.msg}」`);
  const left = await page.evaluate(() => ({ end: document.querySelectorAll('[data-walk="end"]').length, save: !!document.querySelector('#tb-save, [data-action="save"]:not([disabled])') }));
  check(left.end === 0, '9 ページのどこにも［操作確認を終了する］がない', JSON.stringify(left));
}

(async () => {
  const browser = await puppeteer.launch(W.launchOptions());
  try {
    const app = await W.openSampleApp(browser, errors);
    const file = await W.writeWalkHtml(app, 'kintone');
    console.log('操作確認用 HTML:', file);
    await app.close();
    const page = await W.openWalkHtml(browser, file, errors);
    await walkThrough(page);
  } finally {
    await browser.close();
  }
  check(!errors.length, '10 ページのエラーがない', errors.length ? errors.join(' ／ ') : '');
  console.log(fails.length ? `NG ${fails.length} 件: ${fails.join('・')}` : 'OK 全部の確かめが合った');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => {
  console.error('NG', e);
  process.exit(1);
});
