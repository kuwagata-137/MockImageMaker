// data-location-questions.js — 起動した時に、データの保存先について聞くウィンドウの文とボタン（v2.2.2 に data-location-startup.js から分けた）
// 表示するのは data-location-startup.js の createAsker。聞く場面は data-location-startup.js・data-moved-follow.js・storage-rescue-choice.js。
'use strict';

const F = require('./data-folder');

const timeText = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '不明';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

// データの保存先を使っているパソコンの文。marks は印（data-in-use.js の otherUsers）
const usersText = (marks, dir) => `${marks.map((m) => `${m.host}${m.user ? `（${m.user}）` : ''}`).join('、')}が、データの保存先（${dir}）を使っています。`;
// 使用中に、ほかのパソコンが同じ保存先を開いた時の通知文（10 分ごとの確認。画面の帯に表示する。v2.2.2 の K2）
const joinedNotice = (marks, dir) => `${usersText(marks, dir)}同時に使うと、後から保存した方が、前に保存した変更を消します。どちらかのモックイメージメーカーを終了してください。`;

// 聞く中身。answers は選んだボタンの番号から答えの名前を引く並び（肯定を左に並べる。Windows の決まり）
const QUESTIONS = {
  unreadable: (file) => ({
    title: 'データの保存先の設定を読み込めません',
    message: `データの保存先の設定ファイル（${file}）を読み込めません。`,
    detail: 'ほかのアプリがファイルを開いている可能性があります。しばらく待ってから［再試行］を押してください。\n'
      + '［既定の場所に戻す］を押すと、このパソコンの既定の場所のデータで開きます（設定ファイルは別の名前で残します）。',
    buttons: ['再試行', '既定の場所に戻す', '終了する'], answers: ['retry', 'default', 'quit'], defaultId: 0, cancelId: 2,
  }),
  setAsideFailed: (file, err) => ({
    title: '設定ファイルの名前を変えられません',
    message: `データの保存先の設定ファイル（${file}）の名前を変えられません（${F.fileErrorText(err)}）。`,
    detail: 'ほかのアプリがファイルを開いている可能性があります。ファイルを閉じてから［再試行］を押してください。',
    buttons: ['再試行', '終了する'], answers: ['retry', 'quit'], defaultId: 0, cancelId: 1,
  }),
  resetFailed: (file, err) => ({
    title: '既定の場所に戻せません',
    message: `データの保存先の設定ファイル（${file}）を変更できません（${F.fileErrorText(err)}）。`,
    detail: 'ほかのアプリがファイルを開いている可能性があります。ファイルを閉じてから［再試行］を押してください。',
    buttons: ['再試行', '終了する'], answers: ['retry', 'quit'], defaultId: 0, cancelId: 1,
  }),
  unreachable: (dir) => ({
    title: 'データの保存先に接続できません',
    message: `データの保存先（${dir}）に接続できません。`,
    detail: 'ネットワークの接続と、サーバーが動いていることを確認してから［再試行］を押してください。\n'
      + '［既定の場所に戻す］を押すと、このパソコンの既定の場所のデータで開きます（データの保存先のデータは削除しません）。',
    buttons: ['再試行', '既定の場所に戻す', '終了する'], answers: ['retry', 'default', 'quit'], defaultId: 0, cancelId: 2,
  }),
  useDefault: (dir) => ({
    title: '既定の場所に戻す',
    message: `既定の場所（${dir}）のデータで開きます。`,
    detail: '今までのデータの保存先のデータは、そのまま残ります。元のデータの保存先に戻す時は、［ファイル］の［データの保存先…］で、そのフォルダに切り替えてください。',
    buttons: ['既定の場所で開く', 'キャンセル'], answers: ['default', 'back'], defaultId: 1, cancelId: 1,
  }),
  moved: (moved, dir) => ({
    title: 'データの保存先が変わりました',
    message: `データの保存先（${dir}）のデータは、次のフォルダへ移動済みです。\n${moved.target}`,
    detail: `移動した日時: ${timeText(moved.movedAt)}${moved.host ? `（${moved.host}）` : ''}\n［切り替える］を押すと、このパソコンのデータの保存先を新しいフォルダに変更して開きます。前のフォルダのデータは変更しません。`,
    buttons: ['切り替える', '終了する'], answers: ['switch', 'quit'], defaultId: 0, cancelId: 1,
  }),
  // 移した後に、前のフォルダへ保存された変更がある時（data-moved-follow.js）。old と target は { at: 保存した時刻, designs: 画面設計の件数 }
  movedChanged: (moved, dir, { old, target }) => ({
    title: '前のフォルダに、移した後の変更があります',
    message: `前のフォルダ（${dir}）に、移した後の変更があります。どちらのデータで開くかを選んでください。`,
    detail: `このデータは、${timeText(moved.movedAt)} に次のフォルダへ移動済みです${moved.host ? `（${moved.host}）` : ''}。その後に、前のフォルダへ保存したパソコンがあります。\n${moved.target}\n\n`
      + `移した先のデータ: ${target.unreadable ? '読めません' : `${timeText(target.at)} に保存、画面設計 ${target.designs} 件`}\n前のフォルダのデータ: ${timeText(old.at)} に保存、画面設計 ${old.designs} 件\n\n`
      + 'どちらを選んでも、今後は移した先のフォルダに保存します。選ばなかったデータは、移した先のフォルダに、別の名前で残します。',
    buttons: ['移した先のデータで開く', '前のフォルダのデータで開く', '終了する'], answers: ['target', 'old', 'quit'], defaultId: 0, cancelId: 2,
  }),
  movedUnreadable: (moved, dir, error) => ({
    title: '前のフォルダのデータを読めません',
    message: `データの保存先（${dir}）のデータは移動済みですが、前のフォルダのデータを読めないため、移した後の変更があるかを確認できません（${error}）。`,
    detail: `移動先: ${moved.target}\nほかのアプリがファイルを開いている可能性があります。しばらく待ってから［再試行］を押してください。\n［移した先のデータで開く］を押すと、前のフォルダのデータを変更せずに残して、移した先のデータで開きます。`,
    buttons: ['再試行', '移した先のデータで開く', '終了する'], answers: ['retry', 'target', 'quit'], defaultId: 0, cancelId: 2,
  }),
  movedFailed: (dir, err) => ({
    title: '移した先のフォルダに切り替えられません',
    message: `データの保存先（${dir}）から、移した先のフォルダに切り替えられません（${F.fileErrorText(err)}）。`,
    detail: '前のフォルダのデータは、そのまま残っています。ネットワークの接続と、フォルダに書き込む権限を確認してから［再試行］を押してください。',
    buttons: ['再試行', '終了する'], answers: ['retry', 'quit'], defaultId: 0, cancelId: 1,
  }),
  movedMissing: (moved, dir) => ({
    title: '移動先にデータがありません',
    message: `データの保存先（${dir}）のデータは移動済みですが、移動先のフォルダ（${moved.target}）に画面設計のデータがありません。`,
    detail: '移動した後にデータが変わっている可能性があります。［前のデータで開く］を押すと、移動した時のデータで開きます。\nほかのパソコンのデータの保存先を確認してから開いてください。',
    buttons: ['前のデータで開く', '終了する'], answers: ['open', 'quit'], defaultId: 1, cancelId: 1,
  }),
  inUse: (marks, dir) => ({
    title: 'データの保存先を使っています',
    message: usersText(marks, dir),
    detail: `${marks.map((m) => `${marks.length > 1 ? `${m.host} の` : ''}始めた時刻: ${timeText(m.startedAt)}`).join('\n')}\n同時に使うと、後から保存した方が、前に保存した変更を消します。相手がモックイメージメーカーを終了してから開いてください。`,
    buttons: ['開く', '終了する'], answers: ['open', 'quit'], defaultId: 1, cancelId: 1,
  }),
  // 保存できなかった変更のコピーを読み込むか（v2.2.2 の K1。storage-rescue-choice.js が呼ぶ）。current と copy は { at: 保存した時刻, designs: 画面設計の件数 }。
  // 選ばなかった方も残るが、Esc と × では、データの保存先のデータを変えない側（今のデータで開く）にする
  rescue: ({ dir, recorded, current, copy }) => ({
    title: '保存できなかった変更のコピーがあります',
    message: 'データの保存先へ保存できなかった変更のコピーが、このパソコンにあります。どちらのデータで開くかを選んでください。',
    detail: `今のデータ: ${timeText(current.at)} に保存、画面設計 ${current.designs} 件（${dir}）\nコピー: ${timeText(copy.at)} に保存、画面設計 ${copy.designs} 件\n\n`
      + `${recorded ? '今のデータは、前回の終了の時のデータと内容が違います（ほかのパソコンで保存した時など）。' : 'このコピーには、どのデータの保存先の変更かの記録がありません（以前の版で残したコピー）。'}\n`
      + '［コピーで開く］を選ぶと、データの保存先のデータが、コピーの内容に変わります。選ばなかったデータは、データの保存先のフォルダに、別の名前で残します。',
    buttons: ['今のデータで開く', 'コピーで開く'], answers: ['current', 'copy'], defaultId: 0, cancelId: 0,
  }),
};

module.exports = { QUESTIONS, joinedNotice };
