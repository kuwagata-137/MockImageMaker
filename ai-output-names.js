// ai-output-names.js — AI の出力のフォルダ名とファイル名（v2.2.2 のフォルダ作成ルールの見直し）
// 「AI の出力」の中を、「システム名_アプリ名」のフォルダに 1 段だけ分ける。ページ（AI の窓口）は名前だけを渡し、ここで安全な 1 つの名前にする。
//  - アプリに入っていない画面設計は「システム名_アプリ未登録」、システム単位の出力（操作確認用 HTML）は「システム名_システム全体」
//  - 使えない文字は「_」に変え、予約名（CON など）は前に「_」を付ける。フォルダの区切りと「..」が残らないので、AI の出力の外を指さない
//  - Windows の 260 文字の制限に収まるように短くする。短くした名前には、元の名前から計算した 6 文字を付ける（別の名前が同じにならないように）
'use strict';

const path = require('path');
const crypto = require('crypto');

const OLD_FOLDER = '旧版';
const NO_APP = 'アプリ未登録';
const WHOLE_SYSTEM = 'システム全体';
const NO_SYSTEM = 'システムなし'; // ページの targetLabel と同じ名前
const PATH_MAX = 259;
// 「旧版」へ移した名前が増える分: \旧版\ と、番号「 (99)」、日時「_20261228-153012」、番号「 (99)」
const OLD_NAME_ROOM = 30;
const NAME_LIMITS = { folder: 60, folderMin: 24, file: 120, fileMin: 24 };
const HASH_LENGTH = 6;

const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])\s*(?=\.|$)/i;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const trimEnd = (s) => s.replace(/[. ]+$/, '');
const clean = (name) => trimEnd(String(name == null ? '' : name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim());
const keepUsable = (name) => (RESERVED.test(name) ? `_${name}` : name);
const hashOf = (name) => crypto.createHash('sha256').update(name).digest('hex').slice(0, HASH_LENGTH);
// 前から n 文字まで（絵文字の途中で切らない）
const cut = (s, n) => trimEnd(s.slice(0, n).replace(/[\ud800-\udbff]$/, ''));

// フォルダ名。place は { system, app }（名前。アプリに入っていない時の app は null）、kind は出力元（'design'・'app'・'target'）、root は AI の出力のフォルダ
function outputFolderName(place, kind, root = '') {
  const { system, app } = place || {};
  const left = clean(system) || NO_SYSTEM;
  const right = kind === 'target' ? WHOLE_SYSTEM : app == null ? NO_APP : clean(app) || 'アプリ';
  const max = clamp(Math.floor((PATH_MAX - root.length - 1 - OLD_NAME_ROOM) * 0.45), NAME_LIMITS.folderMin, NAME_LIMITS.folder);
  const full = `${left}_${right}`;
  if (full.length + 1 <= max) return keepUsable(full); // 1 は、予約名の前に付ける「_」の分
  // システム名は、アプリ名が短い時を除いて 4 割まで
  const room = max - HASH_LENGTH - 3;
  const system2 = cut(left, Math.max(Math.floor(room * 0.4), room - right.length));
  return keepUsable(`${system2}_${cut(right, room - system2.length)}_${hashOf(`${system}\n${app}`)}`);
}

// ファイル名。長い時は、拡張子（.png など）を残して短くする。dirLength は書くフォルダの場所の長さ
function outputFileName(name, fallback, dirLength = 0) {
  const s = clean(name);
  if (!s) return fallback;
  const ext = (/\.[A-Za-z0-9]{1,5}$/.exec(s) || [''])[0];
  const max = clamp(PATH_MAX - dirLength - OLD_NAME_ROOM, NAME_LIMITS.fileMin, NAME_LIMITS.file);
  if (s.length + 1 <= max) return keepUsable(s);
  const base = cut(s.slice(0, s.length - ext.length), max - ext.length - HASH_LENGTH - 2);
  return keepUsable(`${base}_${hashOf(String(name))}${ext}`);
}

// 番号を付けた名前。1 は番号なし、2 からは「名前 (2).拡張子」
function numberedName(name, n) {
  if (n <= 1) return name;
  const ext = path.extname(name);
  return `${name.slice(0, name.length - ext.length)} (${n})${ext}`;
}

module.exports = { OLD_FOLDER, NAME_LIMITS, outputFolderName, outputFileName, numberedName };
