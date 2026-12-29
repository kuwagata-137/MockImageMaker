// data-moved-follow.js — 起動した時に、「移動済み」の印（data-moved-mark.js）のあるデータの保存先から、移した先へ切り替える（v2.2.2）
//  - 前のフォルダのデータが移した時のままなら、［切り替える］だけを聞く
//  - 移した後に前のフォルダへ保存された変更（v2.2.1 までのパソコン・休止していたパソコンの保存）があれば、どちらのデータで開くかを選んでもらう。
//    選ばなかった方は、移した先に別の名前（designs-not-loaded-<日時>.json）で残す。どちらを選んでも、以後は移した先を使う
//  - 前のフォルダのデータを読めない時は、「変更がない」とみなさずに知らせる
//  - 後から追加された AI の出力は、ここではコピーせず、設定の lateAi に前のフォルダを書く（ウィンドウを表示した後にコピーする。data-moved-outputs.js）
//  - 聞く所（planFollow）と、ファイルを変える所（commit）を分ける。commit は、移した先をほかのパソコンが使っているかを聞いた後に呼ぶ
// commit は、ファイルのコピー → データを残す → データを書く → 印を書き直す → 指し先を書く の順に行う。指し先を最後に書くので、途中で止まっても、
// 次の起動でもう一度選べる。印を書き直した後は、同じ変更をもう聞かない（ほかのパソコンでも）
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const L = require('./data-location');
const Moved = require('./data-moved-mark');
const { sameContent, hasEntries } = require('./data-folder');
const { knownFilesOf, copyLateFiles, isMaterial, isHistory } = require('./data-moved-files');
const { skipCopy } = require('./data-app-files');
const { AI_OUTPUT_FOLDER, isAiRel } = require('./data-ai-output');
const { STATE_FILE_NAME, retryBusy, readJsonFile, readStateFiles } = require('./storage-read');
const { hashOf, keepNotLoaded, rebindCopy } = require('./storage-rescue');
const { designCount } = require('./storage-rescue-choice');

const NAMES_SHOWN = 5;

// フォルダのデータを読む。戻り値 { text, hash, at, designs } か { unreadable: true, error }（使用中・本体が壊れている）
async function readData(dir) {
  try {
    const s = await readStateFiles(dir);
    if (s.source === 'broken' || s.main.status === 'bad') return { unreadable: true, error: s.main.error || '形が正しくありません', text: null };
    const file = path.join(dir, STATE_FILE_NAME + { main: '', tmp: '.tmp', bak: '.bak', none: '' }[s.source]);
    const at = await fsp.stat(file).then((st) => st.mtime.toISOString(), () => '');
    return { text: s.text, hash: hashOf(s.text), at, designs: designCount(s.text) };
  } catch (err) {
    return { unreadable: true, error: String(err.message || err), text: null };
  }
}

// 前のフォルダのデータ old に、移した後の変更があるか
const isChanged = (moved, old, target) => !old.unreadable && old.text !== null && old.hash !== moved.stateHash && old.hash !== target.hash;

// 同じ中身を別の名前で残してあれば、その場所を返す。なければ残す（途中で止まった後のやり直しで、重ねて残さない）
async function keepOnce(dir, text) {
  for (const name of (await fsp.readdir(dir)).filter((n) => /^designs-not-loaded-.*\.json$/.test(n))) {
    if ((await fsp.readFile(path.join(dir, name), 'utf8').catch(() => null)) === text) return path.join(dir, name);
  }
  return keepNotLoaded(dir, text);
}

// 壊れていて形を確かめられないファイルを、そのまま別の名前で写す。同じ中身の写しがあれば、その場所を返す
async function keepRawOnce(dir, name) {
  const file = path.join(dir, name);
  const names = await fsp.readdir(dir);
  for (const n of names.filter((x) => x.startsWith(`${STATE_FILE_NAME}.unreadable-`))) {
    if (await sameContent(file, path.join(dir, n))) return path.join(dir, n);
  }
  const base = `${STATE_FILE_NAME}.unreadable-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '')}`;
  let kept = base;
  for (let n = 2; names.includes(kept); n += 1) kept = `${base}-${n}`;
  await retryBusy(() => fsp.copyFile(file, path.join(dir, kept)));
  return path.join(dir, kept);
}

// 移した先の今のデータを、別の名前で残す。戻り値は残した場所の並び。
// 本体を読めない時は、1 つ前の保存（.bak）と、書き終わっている .tmp も残す（replaceState が、本体を .bak へ、新しいデータを .tmp へ上書きするため）
async function keepCurrent(dir) {
  const data = await readData(dir);
  if (!data.unreadable) return data.text === null ? [] : [await keepOnce(dir, data.text)];
  const kept = [];
  for (const suffix of ['', '.bak', '.tmp']) {
    const r = await readJsonFile(path.join(dir, STATE_FILE_NAME + suffix));
    if (r.status === 'ok') kept.push(await keepOnce(dir, r.text));
    else if (r.status !== 'missing' && (suffix !== '.tmp' || r.unread)) kept.push(await keepRawOnce(dir, STATE_FILE_NAME + suffix)); // 書きかけの .tmp は残さない
  }
  return [...new Set(kept)];
}

// 移した先のデータを text に置き換える（今のデータは .bak にも残る）
async function replaceState(dir, text) {
  const file = path.join(dir, STATE_FILE_NAME);
  await retryBusy(() => fsp.writeFile(`${file}.tmp`, text, 'utf8'));
  await retryBusy(() => fsp.rename(file, `${file}.bak`)).catch((err) => { if (err.code !== 'ENOENT') throw err; });
  await retryBusy(() => fsp.rename(`${file}.tmp`, file));
}

function filesNotice(dir, { copied, conflicts }) {
  const notices = [];
  if (copied.length) {
    const isMemory = (rel) => /^ai-memory[\\/]/i.test(rel);
    const counts = [['資料', copied.filter(isMaterial)], ['AI メモリ', copied.filter(isMemory)], ['履歴ファイル', copied.filter(isHistory)],
      ['そのほかのファイル', copied.filter((rel) => !isMaterial(rel) && !isMemory(rel) && !isHistory(rel))]];
    notices.push(`前のフォルダのファイル（${counts.filter(([, list]) => list.length).map(([name, list]) => `${name} ${list.length} 件`).join('、')}）を、移した先のフォルダにコピーしました。`);
  }
  if (conflicts.length) {
    const names = conflicts.slice(0, NAMES_SHOWN).join('、') + (conflicts.length > NAMES_SHOWN ? ` ほか ${conflicts.length - NAMES_SHOWN} 件` : '');
    notices.push(`移した先のフォルダに、同じ名前で内容が違うファイルがあるため、コピーしなかったファイルがあります（${names}）。前のフォルダ（${dir}）に残しています。`);
  }
  return notices;
}

// データを切り替え、通知文の並びを返す。choice は 'target'（移した先のデータで開く）か 'old'（前のフォルダのデータで開く）
async function follow({ userData, dir, moved, choice, inUse }) {
  const { target } = moved;
  const [old, now] = [await readData(dir), await readData(target)]; // 聞いている間に保存された変更も含めるため、読み直す
  if (choice === 'old' && old.unreadable) throw new Error(`前のフォルダのデータを読めません（${old.error}）`);
  const changed = isChanged(moved, old, now);
  const files = await knownFilesOf(dir, (rel) => skipCopy(rel) || isAiRel(rel));
  const notices = filesNotice(dir, await copyLateFiles({ from: dir, to: target, known: moved.files, now: files, allMaterials: changed || !!old.unreadable }));
  if (old.unreadable) {
    notices.unshift(`移した先のデータで開きました。前のフォルダ（${dir}）のデータは読めないため、確認していません。前のフォルダは削除しないでください。`);
  } else if (changed && choice === 'old') {
    if (inUse) await keepOnce(target, old.text); // ほかのパソコンの後の保存で消えても、残るように
    const kept = await keepCurrent(target);
    await replaceState(target, old.text);
    notices.unshift(`前のフォルダのデータを、移した先のフォルダ（${target}）で開きました。${kept.length ? `移した先にあったデータは ${kept.join('、')} に残しました。` : ''}`);
  } else if (changed) {
    const kept = await keepOnce(target, old.text);
    notices.unshift(`移した先のデータで開きました。前のフォルダにあった、移した後の変更は ${kept} に残しました。`);
  }
  const outputs = Object.fromEntries(Object.entries(moved.files).filter(([key]) => isAiRel(key.split('/').join(path.sep)))); // AI の出力は、まだ調べていないので、前の一覧のまま残す
  await Moved.writeMoved(dir, { ...moved, files: { ...outputs, ...files }, stateHash: old.unreadable ? moved.stateHash : old.hash })
    .catch((err) => console.warn('「移動済み」の印を書き直せませんでした（ほかのパソコンで、同じ変更をもう一度聞きます）:', err));
  await rebindCopy(userData, dir, target);
  L.writeLocation(userData, { dir: target, cleanup: null, lateAi: (await hasEntries(path.join(dir, AI_OUTPUT_FOLDER))) ? dir : null });
  return notices;
}

// 失敗したら聞く（再試行・終了する）。終了する時は null
async function retrying(ask, dir, task) {
  for (;;) {
    try {
      return await task();
    } catch (err) {
      console.warn('移した先のフォルダへの切り替えに失敗しました:', err);
      if ((await ask('movedFailed', dir, err)) !== 'retry') return null;
    }
  }
}

// 開くフォルダを決める。戻り値 { dir, commit(inUse) } か null（終了する）。commit は通知文の並びか null（終了する）を返す
async function decide({ userData, dir, ask }) {
  const moved = await Moved.readMoved(dir);
  if (!moved) return { dir, commit: async () => [] };
  let [old, now] = [await readData(dir), await readData(moved.target)];
  if (now.text === null && !now.unreadable) {
    if ((await ask('movedMissing', moved, dir)) !== 'open') return null;
    // 前のフォルダを使い続けるので、印を外す（印があると、保存しないため）
    return { dir, commit: () => retrying(ask, dir, async () => { await Moved.removeMoved(dir); return []; }) };
  }
  while (old.unreadable) {
    const a = await ask('movedUnreadable', moved, dir, old.error);
    if (a === 'target') break;
    if (a !== 'retry') return null;
    old = await readData(dir);
  }
  let choice = 'target';
  if (isChanged(moved, old, now)) choice = await ask('movedChanged', moved, dir, { old, target: now });
  else if (!old.unreadable && (await ask('moved', moved, dir)) !== 'switch') return null;
  if (choice === 'quit') return null;
  return { dir: moved.target, commit: (inUse) => retrying(ask, dir, () => follow({ userData, dir, moved, choice, inUse })) };
}
const planFollow = (args) => retrying(args.ask, args.dir, async () => ({ plan: await decide(args) })).then((r) => r && r.plan);

module.exports = { planFollow };
