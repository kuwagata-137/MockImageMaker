// storage-read.js — designs.json の読み取りと、壊れていないかの検査（v2.2.2 に storage.js から分けた）
//  - 使用中で読めない（EPERM・EBUSY・EACCES）時は、合わせて約 3 秒まで待って読み直す（K4）
//  - 待っても使用中で読めない時は、壊れているとは判定せず、1 つ前の保存（.bak）も開かない（busyError。次の保存で、新しい保存を古い内容で上書きするため）
//  - JSON として読めても、画面設計（designs）・アプリ（systems）・業務フロー図（bizFlows）の形が違うファイルは、壊れていると判定する（K37）。
//    新しい版のモックイメージメーカーのデータ（schemaVersion が KNOWN_SCHEMA_VERSION より大きい）と、版が正しくないデータは検査しない（ページの migrate() が保存を止める）
//  - readStateFiles(dir) は、本体 → .tmp（本体がなく、書き終わっている時）→ .bak の順に、開くデータを決める。ファイルは変更しない
// ページの側の対になる検査は、mock_v*.html の brokenSections()。
'use strict';

const path = require('path');
const fsp = require('fs').promises;

const STATE_FILE_NAME = 'designs.json';
const KNOWN_SCHEMA_VERSION = 5; // mock_v*.html の SCHEMA_VERSION と同じにする（test/v222-storage-shape.test.js で確かめる）

// Windows では、ほかのアプリ（ウイルス対策・エクスプローラーのプレビューなど）が一瞬ファイルをつかんでいると、書き込み・名前の変更・読み取りが
// EPERM・EBUSY・EACCES で失敗する。少し待ってやり直す（待つのは合わせて約 3 秒。デバッグとリリースの見直し①-1）
const BUSY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const BUSY_WAITS = [50, 100, 200, 400, 800, 1600];
// waits は残りの待ち時間の並び（前から使って減らす）。同じ並びを渡した読み取りは、合わせて約 3 秒までしか待たない
async function retryBusy(fn, waits = [...BUSY_WAITS]) {
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      if (!BUSY_CODES.has(err && err.code) || !waits.length) throw err;
      await new Promise((resolve) => setTimeout(resolve, waits.shift()));
    }
  }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const SECTIONS = [['designs', '画面設計'], ['systems', 'アプリ'], ['bizFlows', '業務フロー図']];

const versionOf = (data) => (data.schemaVersion === undefined ? 1 : Number(data.schemaVersion));
// 読める一覧か。形の違う要素が混ざっているだけの時は、ページがその要素だけを外して開く（normalizeState）。
// 要素はあるのに、読めるものが 1 つもない時は、空の一覧を開くことになるので、壊れているとみなす
const isReadableList = (v) => Array.isArray(v) && (!v.length || v.some(isObj));
// 壊れている部分の名前の並び（なければ空）。アプリと業務フロー図の欄は、古い形のデータにはないので、欄がない時は壊れているとみなさない
function brokenSections(data) {
  const v = versionOf(data);
  if (!Number.isInteger(v) || v < 1 || v > KNOWN_SCHEMA_VERSION) return [];
  return SECTIONS.filter(([key]) => (key === 'designs' || key in data) && !isReadableList(data[key])).map(([, name]) => name);
}

const versionOfText = (text) => versionOf(JSON.parse(text));
// この版で保存してよいデータか（新しい版のデータと、版が正しくないデータは、ページが保存を止める）
function isWritableText(text) {
  const v = versionOfText(text);
  return Number.isInteger(v) && v >= 1 && v <= KNOWN_SCHEMA_VERSION;
}

// 中身を検査する。戻り値は { status: 'ok', text, version } か { status: 'bad', error, text? }。text があるのは、一部だけが壊れていて、残りを表示できる時
function inspectText(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    return { status: 'bad', error: 'JSON が壊れています' };
  }
  if (!isObj(data)) return { status: 'bad', error: 'データの形が正しくありません' };
  const broken = brokenSections(data);
  return broken.length ? { status: 'bad', error: `一部（${broken.join('・')}）が壊れています`, text } : { status: 'ok', text, version: versionOf(data) };
}

// 戻り値は inspectText の戻り値か、{ status: 'missing' }（ファイルが無い）か、{ status: 'bad', error, unread: true }（ファイルを開けず、中身が正しいかを確認できない）。
// 1 回読めないだけで .bak を読むと、最後の保存が抜けるため、使用中で読めない時は waits の時間だけ待って読み直す
async function readJsonFile(file, waits) {
  let text;
  try {
    text = await retryBusy(() => fsp.readFile(file, 'utf8'), waits);
  } catch (err) {
    if (err.code === 'ENOENT') return { status: 'missing' };
    return { status: 'bad', error: String(err.code || err.message || err), unread: true, busy: BUSY_CODES.has(err.code) };
  }
  return inspectText(text);
}

// 使用中で読めない時の例外（busy が印。storage:load がページに渡し、ページは保存を止めて、消えていないことを表示する）
const busyError = (name) => Object.assign(new Error(`データの保存先の ${name} を、ほかのパソコンかソフトが使用しています`), { busy: true });

// 開くデータを決める。戻り値 { source, text, main, version }（main は本体の readJsonFile の戻り値。version は保存データの版で、正しく読めた時だけ入る）。source は次のどれか。
//  'main'（本体）・'tmp'（本体がなく、書き終わった .tmp。.bak より新しい）・'bak'（1 つ前の保存）・'none'（初めての起動。text は null）・
//  'broken'（1 つ前の保存も壊れている。text は、残りを表示できるファイルの中身。ページの migrate() が保存を止める）
// 開くデータを決めるために読むファイルが使用中の時も例外（busyError）。
// どのファイルも表示できない時は例外（ページは保存を止める）。CheckListMaker は「どちらも読めなければ初めての起動」とみなすため、壊れたデータを次の保存で上書きして消す
async function readStateFiles(dir) {
  const file = path.join(dir, STATE_FILE_NAME);
  const waits = [...BUSY_WAITS]; // 本体・.tmp・.bak の読み取りを合わせて約 3 秒まで待つ
  const readOr = async (suffix) => {
    const r = await readJsonFile(file + suffix, waits);
    if (r.busy) throw busyError(STATE_FILE_NAME + suffix);
    return r;
  };
  const main = await readOr('');
  if (main.status === 'ok') return { source: 'main', text: main.text, main, version: main.version };
  // 本体がなく、書き終わった .tmp があれば、それが最後の保存（本体を .bak へ回した後に、.tmp を本体へ置き換えられなかった。
  // 書きかけの .tmp は JSON が壊れているので読まない）。見直し①-1
  if (main.status === 'missing') {
    const tmp = await readOr('.tmp');
    if (tmp.status === 'ok') return { source: 'tmp', text: tmp.text, main, version: tmp.version };
  }
  const bak = await readOr('.bak');
  if (bak.status === 'ok') return { source: 'bak', text: bak.text, main, version: bak.version };
  if (main.status === 'missing' && bak.status === 'missing') return { source: 'none', text: null, main };
  const text = main.text || bak.text;
  if (text) return { source: 'broken', text, main };
  throw new Error(`${STATE_FILE_NAME} を読めません（${main.error || 'ファイルがありません'}）。1 つ前の保存（.bak）も読めません`);
}

module.exports = { STATE_FILE_NAME, KNOWN_SCHEMA_VERSION, BUSY_WAITS, retryBusy, versionOfText, isWritableText, readJsonFile, readStateFiles };
