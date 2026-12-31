// automation-render.js — AI の画面の画像・図の画像と出力（get_screen_image・get_view_image・export_design・export_system_doc〔第 10 段階の後半〕・export_bdm〔第 11 段階〕・
// export_walkthrough〔v2.1.0 段階 D。render kind は export_design の HTML と同じ 'files'〕）と資料を読む（read_material）の、main の側の仕上げ（第 7 段階の T6）
// ページの AI の窓口は、ファイルに書かず、印刷用の HTML（render）を返す。ここでそれを PNG・PDF にする。
//  - 画面の画像（render.kind 'image'）: PNG（長い辺を 1568 ピクセルまでに縮める）にして、返事の image（base64）に入れる
//  - 出力（'pdf'・'png'・'files'）: AI の出力の置き場所（データの保存先が既定の場所の時は ドキュメント\モックイメージメーカー\AI の出力、
//    既定の場所でない時は データの保存先そのもの〔v2.2.3。v2.2.2 までは <データの保存先>\AI の出力〕。data-ai-output.js）に書き、場所を返事の files に入れる。
//    中を「システム名_アプリ名」のフォルダに分け、最新版を番号のない名前で書き、前のファイルを「旧版」へ移す（ai-output-files.js。v2.2.2）。PDF は開かない
//  - 資料を読む（'material'。第 9 段階の後半）: 資料の窓口（materials-main.js の finishRead）が読み、中身を返事の result に、画像の PNG（base64）を images に入れる。
//    断り書き notice は result の JSON のいちばん前に置く（資料の文より先に読まれるように）
//  - MPD に出力する（'bdm'。第 11 段階）: 資料の窓口（materials-main.js の bdmExport）が資料の MPD を元に HTML を作り、出力と同じように書く
// 確かめ（headless か開発版）のときだけ、環境変数 MIM_AI_EXPORT_DIR で書くフォルダを変えられる。設計は AI設計基盤_設計書.md の 8-7・9-2。
'use strict';

const path = require('path');
const { createOutputWriter } = require('./ai-output-files');
const L = require('./data-location');
const { aiOutputDirOf, hasInbox, customAiDirOf, isOutputReachable, unreachableText } = require('./data-ai-output');
const { runOutput } = require('./ai-output-gate');
const F = require('./data-folder');

const IMAGE_MAX_SIDE = 1566; // 画面の画像の長い辺（1568 に収める。細かさの端数で 1 ピクセル増えないように少し小さく）
const IMAGE_SCALE = 2; // 小さい画面（スマホなど）は 2 倍まで細かくする

class UnwritableOutput extends Error {}

// 「旧版」の期限を過ぎたファイルを、出力の時に自動で削除した時の、返事の欄と画面の通知（v2.3.1 の D4。削除した時だけ）。
// 期限の数値は ai-output-old.js の KEEP_MS（30 日）
const removedOldText = (n) => `「旧版」フォルダにある、30 日を過ぎたファイル ${n} 件を削除しました。`;

// materials は materials-main.js の initMaterials の戻り値（{ files, finishRead }）。ないときの資料を読む頼みは unavailable。
// notify(文) は、アプリの画面に通知を表示する関数（automation-main.js。省くと表示しない）
function createRenderFinisher({ app, renderer, headless = false, materials = null, notify = null }) {
  const fixedDir = () => ((headless || !app.isPackaged) && process.env.MIM_AI_EXPORT_DIR ? path.resolve(process.env.MIM_AI_EXPORT_DIR) : null);
  const placeOf = (userData) => ({ userData, dataDir: L.dataDirOf(userData), documentsDir: app.getPath('documents') });
  const exportDir = () => fixedDir() || aiOutputDirOf(placeOf(app.getPath('userData')));

  // 出力の受け口を作る。出力先が分からない時と、接続できない時は、ほかの場所に書かずに断る（v2.2.2）。文はそのまま AI に返す（UnwritableOutput）
  async function openWriter(render) {
    const dir = fixedDir();
    if (dir) return createOutputWriter(dir, render);
    const userData = app.getPath('userData');
    if (L.readLocation(userData).unreadable) {
      throw new UnwritableOutput('データの保存先の設定ファイル（data-location.json）を読み込めないため、ファイルを出力していません。モックイメージメーカーを再起動してから、もう一度依頼してください。');
    }
    const place = placeOf(userData);
    const root = aiOutputDirOf(place);
    if (!(await isOutputReachable(place, root))) {
      const { reason, action } = await unreachableText(root, place);
      throw new UnwritableOutput(`${reason}ため、ファイルを出力していません。${action}`
        + '保存先は、モックイメージメーカーの［ファイル］の［データの保存先…］で変更できます。');
    }
    return createOutputWriter(root, render, { listFolder: hasInbox(place) && !customAiDirOf(place) }); // データの保存先の直下に書く時は、出力フォルダを一覧に書く（v2.2.3）
  }

  // 出力 out で「旧版」のファイルを自動で削除した時に、返事に足す欄（削除していない時は空）。画面にも通知する（通知できなくても、出力は成功にする）
  function removedOldOf(out) {
    const n = out.expired;
    if (!n) return {};
    try {
      if (notify) notify(`AI がファイルを出力しました。${removedOldText(n)}`);
    } catch (err) {
      console.warn('「旧版」のファイルを削除した通知を表示できませんでした:', err);
    }
    return { removedOld: { files: n, note: removedOldText(n) } };
  }

  async function makeFile(kind, f) {
    if (kind === 'pdf') return renderer.renderPdf({ html: f.html, pageSize: f.pageSize });
    if (kind === 'png') return renderer.renderPng({ html: f.html, width: f.width, height: f.height });
    return Buffer.from(String(f.text), 'utf8');
  }

  // 資料を読む。finishRead の返事 { ok, content, images } を、ページの返事の result（system・material）と合わせる。失敗はその code と文で返す
  async function finishMaterial(rest, render) {
    const failed = { ok: false, error: { code: 'read_failed', message: '資料を読めませんでした。もう一度依頼してください。' } };
    if (!materials) return { ok: false, error: { code: 'unavailable', message: '資料を使えません。モックイメージメーカーを起動し直してください。' } };
    let r;
    try {
      r = await materials.finishRead(render);
    } catch (err) {
      console.error('[automation] 資料を読めませんでした:', err); // 文にファイルの場所が入ることがあるので、AI には返さない
      return failed;
    }
    if (!r || r.ok !== true) return r && r.error ? { ok: false, error: r.error } : failed;
    return { ...rest, result: { notice: r.content.notice, ...rest.result, ...r.content }, images: r.images || [] };
  }

  // MPD に出力する（export_bdm。第 11 段階）。render は { kind: 'bdm', systemId, file, plan, name }。資料の窓口（materials-main.js の bdmExport）が
  // 資料の MPD を元に HTML を作り、ここで AI の出力のフォルダに書く。返事の result に files・folder・warnings（読み直しの食い違い）を足す
  async function finishBdm(rest, render) {
    if (!materials || typeof materials.bdmExport !== 'function') return { ok: false, error: { code: 'unavailable', message: '資料を使えません。モックイメージメーカーを起動し直してください。' } };
    const failed = { code: 'render_failed', message: 'MPD に出力できませんでした。' };
    let r;
    try {
      r = await materials.bdmExport({ systemId: render.systemId, file: render.file, plan: render.plan });
    } catch (err) {
      console.error('[automation] MPD に出力できませんでした:', err); // 文にファイルの場所が入ることがあるので、AI には返さない
      return { ok: false, error: failed };
    }
    if (!r || r.ok !== true) return { ok: false, error: (r && r.error) || failed };
    try {
      const out = await openWriter(render);
      await out.write(render.name, Buffer.from(r.html, 'utf8'), 'export.html');
      return { ...rest, result: { ...rest.result, files: out.files, folder: out.folder, warnings: r.warnings, ...removedOldOf(out) } };
    } catch (err) {
      if (err instanceof UnwritableOutput) return { ok: false, error: { code: 'render_failed', message: err.message } };
      return { ok: false, error: { code: 'render_failed', message: `ファイルを書けませんでした（${F.fileErrorText(err)}）。` } };
    }
  }

  // ページの返事 { ok, result, render } を { ok, result, image?, images? } にする（render がなければそのまま返す）。
  // ファイルを書く出力は、出力のフォルダの変更・整理と同時に行わない（ai-output-gate.js）
  async function finish(res) {
    if (!res || res.ok !== true || !res.render) return res;
    if (['material', 'image'].includes(res.render.kind)) return finishRender(res);
    return runOutput(() => finishRender(res)).catch((err) => ({ ok: false, error: { code: 'render_failed', message: err.message } }));
  }
  async function finishRender(res) {
    const { render, ...rest } = res;
    if (render.kind === 'material') return finishMaterial(rest, render);
    if (render.kind === 'bdm') return finishBdm(rest, render);
    let files = []; // 書けたファイル（途中で失敗したときも、失敗の文で知らせる。AI がやり直して「(2)」のファイルを増やさないように）
    try {
      if (render.kind === 'image') {
        const png = await renderer.renderPng({ html: render.html, width: render.width, height: render.height, scale: IMAGE_SCALE, maxSide: IMAGE_MAX_SIDE });
        return { ...rest, image: png.toString('base64'), result: { ...rest.result, image: { width: png.readUInt32BE(16), height: png.readUInt32BE(20) } } };
      }
      const out = await openWriter(render);
      files = out.files;
      for (const f of render.files || []) await out.write(f.name, await makeFile(render.kind, f), 'export', f.part);
      return { ...rest, result: { ...rest.result, files, folder: out.folder, ...removedOldOf(out) } };
    } catch (err) {
      if (err instanceof UnwritableOutput) return { ok: false, error: { code: 'render_failed', message: err.message } };
      const written = files.length ? `途中まで書けたファイル（${files.length} 個）は残しています: ${files.join('、')}` : '';
      return { ok: false, error: { code: 'render_failed', message: `画像・ファイルを作れませんでした（${F.fileErrorText(err)}）。${written}` } };
    }
  }

  return { finish, exportDir };
}

module.exports = { createRenderFinisher, IMAGE_MAX_SIDE };
