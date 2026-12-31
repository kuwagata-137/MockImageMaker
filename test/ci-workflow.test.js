'use strict';
// 自動テストの設定（.github/workflows/test.yml）の試験（v2.2.2 の K28）。
//  - 権限を読み取りだけにする
//  - 保存・名前付きパイプ・AI サイドバーの試験を、Windows でも実行する（アプリは Windows 用で、名前の変更の失敗と claude.cmd の起動は Linux で再現できない）

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'test.yml'), 'utf8').replace(/\r\n/g, '\n');

test('test.yml: 権限は読み取りだけ（contents: read）', () => {
  assert.match(yml, /^permissions:\n {2}contents: read$/m);
  assert.doesNotMatch(yml, /: write/);
});

test('test.yml: PR と、main への push だけで動かす（作業ブランチへの push で、同じ試験を 2 回動かさない）', () => {
  assert.match(yml, /^on:\n {2}push:\n {4}branches: \[main\]\n {2}pull_request:\n/m);
});

test('test.yml: Windows で、保存・名前付きパイプ・AI サイドバーの試験を実行する', () => {
  assert.match(yml, /runs-on: windows-latest/);
  const listed = new Set(yml.slice(yml.indexOf('runs-on: windows-latest')).match(/test\/[\w-]+\.test\.js/g) || []);
  for (const name of listed) assert.ok(fs.existsSync(path.join(ROOT, name)), `${name} がある`);
  // Windows だけで実行する試験（skip の条件に win32 を書いた試験）と、保存先・パイプの試験を、一覧から漏らさない
  const need = fs.readdirSync(path.join(ROOT, 'test')).filter((n) => n.endsWith('.test.js') && n !== path.basename(__filename)).filter((n) => {
    if (/^(storage|data-location|data-ai-output|data-in-use|automation|mcp\.|materials-main|material-files|v230-(history|migrate|old-output)|v231-(snapshot-mark|replaced|newer-data|old-notice|history-version))/.test(n)) return !/^(data-location-ui)/.test(n);
    return /skip: process\.platform !== 'win32'/.test(fs.readFileSync(path.join(ROOT, 'test', n), 'utf8'));
  });
  assert.deepEqual(need.filter((n) => !listed.has(`test/${n}`)), []);
});
