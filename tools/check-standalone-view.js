// 使い方: node tools/check-standalone-view.js --only=html,save,import,view,crawl,bands,band-zoom [--size=1264x735] [--old=v2.1.0 のアプリの HTML]
// 出力した HTML（編集できる HTML）と、前の版の表示・AI の変更の帯の確認（v2.2.0 段階 7）。headless の Chrome で開き、ウィンドウは表示しない。
//   html   … 出力した HTML に、AI の入口・AI メモリ・このパソコンの設定が入らないこと。点検・全体検索・図・メニュー・PDF の出力を、本物のマウスとキーで動かす
//   save   … ［HTML を保存する］で保存し直した HTML を、もう一度開いて変更し、アプリに取り込む
//   import … --old のアプリ（前の版）で出力した HTML を開き、今のアプリに取り込む（--old がなければ何もしない）
//   view   … 前の版の表示中に、本物のマウスとキーで触っても、保存データが 1 文字も変わらないこと。帯・ツールバー・左の列・右のパネルが重ならないこと
//   crawl  … 前の版の表示中に、画面・図・選んだアイテムごとに、押せるものを全部押す（CRM の見本。--design=番号,番号 で画面設計を選ぶ）
//   bands  … 前の版の黄色い帯・AI の紫とオレンジの帯が、幅 1100〜1600 で、ほかの所と重ならず、ボタンを全部押せること
// アイテム検索・設定の折りたたみ・設定一括変更・右クリックメニュー・配置補助線を、出力した HTML で動かす確認は、tools/shoot-app.js の --only=editing にある。
// 画像は screenshots/v<版>_段階7_*.png。作業用のファイルは .devdata/check-standalone-view/（終わったら消す）。NG が 1 つでもあれば終了コード 1。
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const puppeteer = require('puppeteer');
const { ROOT, VERSION, launchOptions } = require('./system-walk-sample');
const parts = require('./standalone-view-scenes');

const HTML_NAME = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).build.files.find((f) => f.endsWith('.html'));
const WORK = path.join(ROOT, '.devdata', `check-standalone-view-${process.pid}`);
const arg = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').split('=').slice(1).join('=');
const sizes = arg('size') ? [arg('size').split('x').map(Number)] : null;
const only = arg('only').split(',').filter(Boolean);

async function main() {
  fs.mkdirSync(WORK, { recursive: true });
  const fails = [];
  const check = (ok, label, detail) => {
    if (!ok) fails.push(label);
    console.log(`${ok ? 'OK' : 'NG'} ${label}`, detail === undefined ? '' : JSON.stringify(detail));
  };
  const browser = await puppeteer.launch(launchOptions());
  const write = (name, html) => { const f = path.join(WORK, name); fs.writeFileSync(f, html); return pathToFileURL(f).href; };
  const shot = (page, name) => page.screenshot({ path: path.join(ROOT, 'screenshots', `v${VERSION}_段階7_${name}.png`) });
  const env = { browser, sizes, designs: arg('design').split(',').filter(Boolean).map(Number), check, write, shot, appUrl: pathToFileURL(path.join(ROOT, HTML_NAME)).href, oldUrl: arg('old') ? pathToFileURL(path.resolve(arg('old'))).href : '' };
  try {
    for (const name of only.length ? only : Object.keys(parts)) {
      console.log(`\n── ${name} ──`);
      await parts[name](env);
    }
  } finally {
    await browser.close();
    fs.readdirSync(WORK).forEach((f) => fs.unlinkSync(path.join(WORK, f)));
    fs.rmdirSync(WORK);
  }
  console.log(fails.length ? `\nNG が ${fails.length} 件あります。` : '\nすべて OK です。');
  if (fails.length) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
