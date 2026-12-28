// ai-output-namesakes.js — 分け先のフォルダと「旧版」に移った出力と、記録ファイルから、同じ名前の別の画面設計・アプリの出力を見つける（v2.2.2）
// 直下の HTML だけで見分けると、1 回目の整理で HTML が移った後の 2 回目に、別の画面設計の PDF を最新版と判別するため
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const F = require('./data-folder');
const N = require('./ai-output-names');
const R = require('./ai-output-record');

const STAMP = /_\d{8}-\d{6}(?: \(\d+\))?(?=\.[^.]+$)/; // 「旧版」へ移した時に付けた日時（stampedName）
const isHtml = (name) => /\.html?$/i.test(name);
const namesIn = (dir) => fsp.readdir(dir).catch((err) => { if (err.code === 'ENOENT') return []; throw err; });

// 直下のファイル loose の判別に関係する物だけを読み、identifier（ai-output-identify.js）に知らせる。
// 記録にある出力で、書いた時のままの HTML は、記録で出力元が分かるので読まない。onProgress({ done, total }) は、HTML を 1 つ読むごとに呼ぶ
// folderFilter(name) は、root の直下のうち調べるフォルダ（省略すると全部。v2.2.3）
async function readNamesakes(root, identifier, loose, onProgress = () => {}, folderFilter = () => true) {
  if (!identifier.watchNames(loose)) return;
  const entries = await fsp.readdir(root, { withFileTypes: true }).catch((err) => { if (err.code === 'ENOENT') return []; throw err; });
  const htmls = []; // 読む HTML { file, name: 日時のない名前, entry: 記録 }
  await F.eachLimit(entries.filter((x) => x.isDirectory() && folderFilter(x.name)), async (e) => {
    const dir = path.join(root, e.name);
    const oldDir = path.join(dir, N.OLD_FOLDER);
    try {
      const [now, old, record] = await Promise.all([namesIn(dir), namesIn(oldDir), R.readRecord(dir)]);
      if (!record.writable) throw new Error('記録ファイルを読めません');
      record.files.forEach((f) => identifier.addOwner(f.name, f.source.slice(0, f.source.lastIndexOf(':'))));
      now.filter(isHtml).forEach((name) => htmls.push({ file: path.join(dir, name), name, dir, entry: R.findEntry(record, name) }));
      old.filter(isHtml).forEach((name) => htmls.push({ file: path.join(oldDir, name), name: name.replace(STAMP, '') }));
    } catch (err) {
      console.warn(`分け先のフォルダを読めませんでした（${dir}）:`, err);
      identifier.markUnreadable();
    }
  });
  const targets = htmls.filter((h) => identifier.isWatched(h.name));
  let done = 0;
  await F.eachLimit(targets, async ({ file, name, dir, entry }) => {
    if (!entry || !(await R.isUnchanged(dir, entry))) await identifier.readPlaced(file, name);
    done += 1;
    onProgress({ done, total: targets.length });
  });
}

module.exports = { readNamesakes };
