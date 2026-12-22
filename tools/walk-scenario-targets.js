// 操作確認モードの中の「押す所」を、使う人の言葉（押す所の種類と名前）で探す関数。
// 筋書きの試験（test/walk-scenarios.test.js・test/walk-unmarked-press.test.js）と撮影の台本（.devdata/scenarios/shoot-scenarios.js）が使う。
// jsdom と Chrome のどちらの document でも動くように、この関数は外の変数を使わない（Chrome には関数の文字を渡して動かす）。
// 押せる印（data-wgo・.wk-go）の有無では選ばない（印のない所も押すため）。隠したアイテム（wk-hide）と、小さなウィンドウの下に重ねた画面（sc-under）の中は探さない。
// 見つからない時は null。
//   kind と arg:
//     'アプリ' 名前                 … kintone のポータルとスペースの画面の［アプリ］の行
//     'スペース' 名前               … kintone のポータルの［スペース］の行
//     'ボタン' 文字・'リンク' 文字   … 画面のボタン・リンクの文字
//     '行' [表の名前, 何行目]        … 表（レコード一覧・関連レコード一覧・テーブル）の行（見出しの行を除いて 1 から数える）
//     'タブ' 名前・'ツリーの行' 名前 … 画面のタブ・ツリーの行（件数の「（5）」を除いた名前）
//     'ラジオボタン' [項目名, 値]・'ドロップダウン' 項目名
//     'レコードを追加する'・'レコードを編集する' … kintone のアプリの帯の［＋］と鉛筆
//     '帯のボタン' 文字              … 画面の帯（.screen-band）の中の、文字が一致する所（追加と編集の画面の［キャンセル］［保存］など）
//     'ウィンドウの ✕'              … 小さなウィンドウの見出しの ✕
//     'タイル' 題名                  … タイルのアイテムの、題名が一致するタイル
//     '項目' 項目名・'検索欄'        … 文字を入れるアイテム（項目名が一致する項目のアイテム・画面の最初の検索のアイテム）。アイテムの要素を返す
//     '検索のボタン'                … 画面の最初の検索のアイテムの［検索］
//     '製品のボタン' 文字            … アイテムの外で、文字が一致するいちばん内側の要素（kintone のアプリの帯の［キャンセル］［保存］、
//                                     Salesforce のリストビューの［新規］・レコードの［編集］・新規作成と編集の画面の［キャンセル］［保存］など。ナビゲーションバーは除く）
//     '3×3 の点'・'クイックビューのアプリ' 名前・'すべて表示'・'ランチャーのアプリ' 名前 … Salesforce のアプリの切り替え
//     'タブ（ナビゲーションバー）' 名前・'さらに表示'・'メニューの項目' 名前 … Salesforce のナビゲーションバー
//     '戻る'・'ホーム画面に戻る'・'画面一覧'・'画面一覧の行' [画面設計の id, 画面の id] … 上の帯と画面一覧
'use strict';

function findPressTarget(doc, kind, arg) {
  const stage = doc.querySelector('#wk-stage');
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const live = (el) => !el.closest('.wk-hide, .sc-under');
  const all = (sel, root = stage) => (root ? [...root.querySelectorAll(sel)].filter(live) : []);
  const byText = (sel, text, root) => all(sel, root).find((el) => norm(el.textContent) === text) || null;
  const byTitle = (sel, text) => all(sel).find((el) => el.getAttribute('title') === text) || null;
  const partByLabel = (label) => all('.part').find((p) => {
    const l = p.querySelector('.plabel-text, .pfr-head b');
    return l && norm(l.textContent) === label;
  }) || null;
  // root の中で、文字が text と一致する（includes なら text を含む）いちばん内側の要素。アイテムの中は除く
  const innermost = (root, text, includes = false) => {
    if (!root) return null;
    const hit = (el) => (includes ? norm(el.textContent).includes(text) : norm(el.textContent) === text);
    return [...root.querySelectorAll('*')].filter((el) => live(el) && !el.closest('.part') && hit(el)).find((el) => ![...el.children].some(hit)) || null;
  };
  const band = doc.querySelector('#wk-band');
  switch (kind) {
    case 'アプリ': return byTitle('.wkk-c-app .wkk-row', arg);
    case 'スペース': return byTitle('.wkk-c-space .wkk-row', arg);
    case 'ボタン': return byText('.part .pbtn', arg);
    case 'リンク': return byText('.part .plink', arg);
    case '行': {
      const p = partByLabel(arg[0]);
      const rows = p ? [...p.querySelectorAll('tr, .ptl-rec, .pkb-card')].filter((r) => !r.querySelector('th')) : [];
      return rows[arg[1] - 1] || null;
    }
    case 'タブ': return byText('.part .ptabs span', arg);
    case 'ツリーの行': return all('.part .ptr-row').find((r) => norm((r.querySelector('.ptr-name') || {}).textContent) === arg) || null;
    case 'ラジオボタン': {
      const p = partByLabel(arg[0]);
      return p ? [...p.querySelectorAll('.popt')].find((o) => norm(o.textContent) === arg[1]) || null : null;
    }
    case 'ドロップダウン': { const p = partByLabel(arg); return p ? p.querySelector('.pbox') : null; }
    case 'レコードを追加する': case 'レコードを編集する': return all('[title]').find((el) => el.getAttribute('title') === kind) || null;
    case '帯のボタン': return innermost(stage && stage.querySelector('.screen-band'), arg);
    case 'ウィンドウの ✕': return all('.sc-win-x')[0] || null;
    case 'タイル': return all('.part .ptm').find((t) => norm((t.querySelector('b') || {}).textContent) === arg) || null;
    case '項目': return partByLabel(arg);
    case '検索欄': return all('.part.pt-search')[0] || null;
    case '検索のボタン': { const p = all('.part.pt-search')[0]; return p ? [...p.querySelectorAll('*')].reverse().find((el) => norm(el.textContent) === '検索') || null : null; }
    case '製品のボタン': {
      const hit = (el) => norm(el.textContent) === arg;
      return all('*').filter((el) => !el.closest('.part, .sfb-nav') && hit(el)).find((el) => ![...el.children].some(hit)) || null;
    }
    case '3×3 の点': return all('.sfb-waffle')[0] || null;
    case 'クイックビューのアプリ': return byTitle('.wsf-quick li', arg);
    case 'すべて表示': return all('.wsf-quick-all span')[0] || null;
    case 'ランチャーのアプリ': return byTitle('.wsf-tile', arg);
    case 'タブ（ナビゲーションバー）': return byText('.sfb-nav > .sfb-tab', arg);
    case 'さらに表示': return innermost(stage && stage.querySelector('.sfb-nav'), 'さらに表示', true);
    case 'メニューの項目': return all('[data-wgo="design"]').find((el) => norm(el.textContent) === arg && !el.matches('.sfb-nav > .sfb-tab')) || null;
    case '戻る': return band && band.querySelector('[data-walk="back"]');
    case 'ホーム画面に戻る': return band && band.querySelector('[data-walk="home"]');
    case '画面一覧': return band && band.querySelector('[data-walk="list"]');
    case '画面一覧の行': return doc.querySelector(`#wk-list [data-wl-design="${arg[0]}"][data-wl-screen="${arg[1]}"]`);
  }
  return null;
}

module.exports = { findPressTarget };
