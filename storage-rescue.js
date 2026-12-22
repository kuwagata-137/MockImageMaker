// storage-rescue.js — データの保存先に保存できなかった変更のコピー（2026-12-21・v2.1.0 の計画外の追加）
// データの保存先をネットワークの共有フォルダにすると、保存の途中で接続が切れることがある。保存に失敗したまま終了する時は、
// 最後の中身を、このパソコンの <userData>/unsaved-changes/designs.json にコピーして残す（storage.js の flushRescue）。
// 次の起動では、コピーがデータの保存先の designs.json より新しければコピーを読み込み、古ければコピーの名前を変えて残す（読み込まない）。
'use strict';

const path = require('path');
const fsp = require('fs').promises;

const RESCUE_DIR = 'unsaved-changes';
const RESCUE_FILE = 'designs.json';

const rescueFile = (userData) => path.join(userData, RESCUE_DIR, RESCUE_FILE);
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
const mtimeOf = (file) => fsp.stat(file).then((s) => s.mtimeMs, () => 0);

async function writeRescue(userData, json) {
  const file = rescueFile(userData);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, json, 'utf8');
  return file;
}

const removeRescue = (userData) => fsp.unlink(rescueFile(userData)).catch(() => {});

// コピーを読むかどうかを決める。stateFile はデータの保存先の designs.json。戻り値は
// { use: true, text, notice }（コピーを読む）・{ use: false, notice }（コピーの方が古いので、名前を変えて残した）・null（コピーがない・読めない）
async function pickRescue(userData, stateFile) {
  const file = rescueFile(userData);
  let text;
  try {
    text = await fsp.readFile(file, 'utf8');
    JSON.parse(text);
  } catch (_) {
    return null;
  }
  if ((await mtimeOf(file)) > (await mtimeOf(stateFile))) {
    return { use: true, text, notice: '前回の終了の時に、データの保存先へ保存できなかった変更を、このパソコンに残したコピーから読み込みました。' };
  }
  const kept = path.join(path.dirname(file), `designs-not-loaded-${stamp()}.json`);
  await fsp.rename(file, kept).catch(() => {});
  return {
    use: false,
    notice: `前回の終了の時に、データの保存先へ保存できなかった変更のコピーがあります。データの保存先のデータの方が新しいため、コピーは読み込みませんでした（コピーは ${kept} に残しました）。`,
  };
}

module.exports = { writeRescue, removeRescue, pickRescue, rescueFile };
