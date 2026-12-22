// mcp-schemas.js — MCP の道具の入力の形（zod）（第 7 段階）
// 入口（mcp-server.js）は形だけを確かめ、知らない欄を断る（綴りの誤りを早く知らせるため。ページの側は知らない欄を読まずに飛ばすので）。
// 値の中身（項目があるか・選べる値か・設定の欄 props の中身）は、ページの「AI の窓口」（mock_v*.html の AI_TOOLS）で確かめる。
// 選べる値を並べた所（機器・表の中身・吹き出しの色など）は、ページの値と同じにする（test/mcp.test.js で get_catalog と比べる）。
'use strict';

const { z } = require('zod');

const obj = (shape) => z.object(shape).strict();
const ref = (what) => z.union([z.string(), z.number()]).describe(what);
const opt = (schema) => schema.optional();

const DEVICES = ['pc', 'tablet', 'phone'];
// 見た目（第 12 段階）と画面の項目の出し方。ページの LOOKS・ITEM_VIEWS（get_catalog の looks・itemViews）と同じ
const LOOKS = ['standard', 'salesforce', 'kintone'];
const ITEM_VIEWS = ['input', 'show'];
// 画面種別（v2.1.0）。ページの SCREEN_KINDS と同じ
const SCREEN_KINDS = ['list', 'add', 'detail', 'edit', 'home', 'other'];
const BAND_TABS_MAX = 12;
// 小さなウィンドウの位置とヘッダーの形（第 16 段階）。ページの WINDOW_POS・HEADER_KINDS（get_catalog の window.positions・headerKinds）と同じ
const WINDOW_POS = ['center', 'bottomRight', 'right'];
const HEADER_KINDS = ['app', 'portal'];
const TABLE_KINDS = ['subtable', 'records', 'related'];
// グループ枠・レコードの見出し・関連レコード一覧の並べて表示のアイコンの色（第 14 段階）。ページの FRAME_COLORS と同じ
const FRAME_COLORS = ['blue', 'green', 'orange', 'red', 'purple', 'gray', 'none'];
const CALLOUT_COLORS = ['yellow', 'red', 'blue', 'gray'];
const CALLOUT_TIPS = ['dot', 'arrow', 'none'];
const ALIGN_HOW = ['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom', 'hdist', 'vdist', 'width', 'height'];
// AI の頼みで伸ばせる画面の高さの上限（ドット）。ページの AI_SCREEN_H_MAX（get_catalog の maxScreenHeight）と同じ（test/ai-write.test.js で比べる）
const MAX_SCREEN_HEIGHT = 20000;

const S = {
  design: ref('画面設計の id か名前'),
  system: ref('アプリの id か名前'),
  role: ref('役割の id か名前（そのアプリの中で）'),
  material: ref('資料の id か名前（そのアプリの資料の中で。list_materials の id・name）'),
  screen: ref('画面の id か名前（その画面設計の中で）'),
  part: ref('アイテムの id か赤い番号（その画面の中で）'),
  item: ref('データベースの項目の id か項目名'),
  expect: opt(z.string().describe('読んだときの更新日時（get_design などの updatedAt）。今の更新日時と違えば断る（人がモックイメージメーカーで変更した後に上書きしないため）。省くと確かめない')),
  cursor: opt(z.string().describe('続きを読むときに、前の返事の nextCursor を書く')),
  props: z.record(z.any()).describe('設定の欄 { 欄の名前: 値 }。使える欄と値の形は get_catalog の parts[].props（例 ボタン・リンクの noAction: true は、同じ名前のステータスの操作を実行せず移動先へ移るだけ。notice は、押した時に画面を移らずに表示する通知文。移動先の欄 routes・rowTo・colButtons・tabTargets・tabRoutes・tileTargets・lineTargets もここに書く）'),
  to: z.union([
    z.string(),
    obj({ screen: z.union([z.string(), z.number()]).describe('画面の id か名前'), design: opt(z.union([z.string(), z.number()]).describe('ほかの画面設計の画面のとき、その画面設計の id か名前')) }),
    obj({ url: z.string() }),
    obj({ back: z.literal(true).describe('前の画面に戻る') }),
    z.null(),
  ]).describe('ボタン・リンクの移動先: この画面設計の画面（"一覧" か { "screen": "一覧" }）・ほかの画面設計の画面（{ "design": "経費精算", "screen": "精算の入力" }）・URL（{ "url": "https://…" }）・'
    + '前の画面に戻る（{ "back": true }。開いた元によって戻り先が変わる［保存］［キャンセル］など）・null（なし）。'
    + 'ルックアップの項目を置いたアイテム（edit_parts の update）にも書ける（詳細の画面で値を押した時に開く画面。画面か null だけ。なしの時は、ルックアップ元の詳細の画面のうち、検索に使う元の項目を置いた画面）。'
    + 'ルックアップでない入力の項目（文字・数値・ドロップダウン・ラジオボタンなど）を置いたアイテム（edit_parts の update）にも書ける（値移動先: 詳細・一覧の画面で値を押した時の動き。画面・前の画面に戻る・null だけ。値はリンクの見た目になる。押した時の通知文は props の notice。追加・編集の画面では押せない）。'
    + 'グラフにも書ける（押した時に開く元のレポート〔一覧〕の画面。画面・前の画面に戻る・null だけ）'),
  // 移動先（ステータスの操作の after など。v2.1.0 の受入修正）。to と同じ書き方。get_flow などで読んだ { screenId, designId } の形でも書ける
  screenRef: z.union([
    z.string(), z.number(),
    obj({
      screen: opt(z.union([z.string(), z.number()]).describe('画面の id か名前')), design: opt(z.union([z.string(), z.number()]).describe('ほかの画面設計の画面のとき、その画面設計の id か名前')),
      screenId: opt(z.string()), designId: opt(z.string()),
    }),
    z.null(),
  ]).describe('移動先: この画面設計の画面（"一覧" か { "screen": "一覧" }）・ほかの画面設計の画面（{ "design": "経費精算", "screen": "精算の入力" }）・null（なし）'),
  labelPos: z.enum(['top', 'left']).describe('項目名の位置: "top"（入力欄の上）・"left"（入力欄の左）'),
  rows: z.number().int().min(1).max(20).describe('表のサンプルの行数（1〜20）'),
  current: z.string().describe('ステータス表示・進捗バーで、サンプルとして表示するステータス'),
  // 表の見本の値（第 13 段階。q114 の ⑤）
  // null（全部の列を空にする）と、列の値の null（その列を空にする）は v2.1.0 の受入修正
  samples: z.union([z.record(z.union([z.array(z.union([z.string(), z.number(), z.null()])).max(20), z.null()])), z.null()])
    .describe('表のサンプル値 { 列名か列の id: [上の行からの値, …] }（20 行まで）。書いた列だけを変更し、値の数がサンプルの行数より多いときは行を増やす。'
      + '列の値を null にするとその列を空にし、samples を null にすると全部の列を空にする（消した列の値は、自動で外れる）'),
  look: z.enum(LOOKS).describe('見た目: "standard"（標準）・"salesforce"（Salesforce に似せる）・"kintone"（kintone に似せる）。ヘッダーの形と高さ、アイテムの色と枠が変わる'),
  bandTabs: z.array(z.string()).max(BAND_TABS_MAX).describe(`Salesforce の見た目のヘッダーに並べるタブ（文字の配列。${BAND_TABS_MAX} 個まで。空なら「ホーム」と画面設計の名前）`),
  // お客さまポータルのヘッダー（第 16 段階）
  portal: obj({
    site: opt(z.string().nullable().describe('サイトの名前（null・"" なら画面設計の名前）')),
    menu: opt(z.array(z.string()).max(BAND_TABS_MAX).nullable().describe(`メニュー（文字の配列。${BAND_TABS_MAX} 個まで。null・[] ならヘッダーの形が "portal" の画面の名前を並びの順に）`)),
    button: opt(z.string().nullable().describe('右上のボタンの文字（null・"" なら「ログイン」）')),
  }).describe('お客さまポータルのヘッダー（ヘッダーの形が "portal" の画面に描く）。書いた欄だけを変更する'),
  // 小さなウィンドウ（第 16 段階）
  overlay: obj({
    under: opt(z.union([z.string(), z.number(), z.null()]).describe('下に重ねる画面の id か名前（同じ画面設計の、自分でなく、小さなウィンドウでない画面。null・"" でふつうの画面に戻す）')),
    pos: opt(z.enum(WINDOW_POS).describe('ウィンドウの位置: "center"（真ん中。下の画面に灰色をかける）・"bottomRight"（右下）・"right"（右の端。上から下まで）')),
    width: opt(z.number().describe('ウィンドウの幅（240〜画面の幅−32。最初は 640）')),
    height: opt(z.number().describe('ウィンドウの高さ（160〜機器の 1 画面分の高さ−32。最初は 432。右の端のときは使わない）')),
    foot: opt(z.boolean().describe('下のボタンの行（高さ 64）を出す（最初は true）')),
  }),
  style: z.enum(['primary', 'normal']).describe('ボタンの色: "primary"（強調・青）・"normal"（通常・白）'),
  no: z.null().describe('null で赤い番号を外す'),
  // kintone のフィールドの情報（第 13 段階）。テーブルの列は props.columns[].kintone に同じ形で書く
  kintone: z.union([
    obj({
      type: opt(z.string().describe('kintone の種類（get_catalog の kintoneTypes の type。アイテムの種類で選べるものだけ。"" で既定）')),
      code: opt(z.string().describe('フィールドコード（文字・数字・_ だけで、数字で始めない。128 字まで。画面設計の中で重ねない。"" で項目名から作る）')),
      formula: opt(z.string().describe('kintone の書き方の計算式（自動計算の項目だけ。例 "数量 * 単価"）')),
    }),
    z.null(),
  ]).describe('kintone のフィールドの情報。書いた欄だけを変更し、null で外す（read_guide の "kintone"）'),
};
const where = { before: opt(z.union([z.string(), z.number()]).describe('この前に動かす')), after: opt(z.union([z.string(), z.number()]).describe('この後ろに動かす')), index: opt(z.number().int().describe('並べ替えた後の位置（0 がいちばん上）')) };
const rect = { x: opt(z.number()), y: opt(z.number()), w: opt(z.number()), h: opt(z.number()) };
const op = (name, shape, description) => obj({ op: z.literal(name), ...shape }).describe(description);

// ── 並べ方（layout。設計書の 9-3）──
const layoutPart = obj({
  item: opt(S.item.describe('置くデータベースの項目（項目名か id）。その名前の項目がなく type を書いたときは、項目を新しく作って置く')),
  type: opt(z.string().describe('アイテムの種類（get_catalog の parts[].type）。item を書いたときは省ける')),
  label: opt(z.string().describe('見出し・ボタン・説明文などの文字（新しく作る項目なら項目名）')),
  span: opt(z.number().int().min(1).max(4).describe('またぐ列の数（1〜4。2 列の並べ方では 2 で 2 列の幅いっぱい、3・4 列ではその数の列の幅）')),
  sample: opt(z.string().describe('入力欄のサンプル値')),
  placeholder: opt(z.string().describe('入力欄に薄く出す入力のヒント（プレースホルダー）')),
  labelPos: opt(S.labelPos),
  no: opt(S.no),
  props: opt(S.props),
  tableKind: opt(z.enum(TABLE_KINDS).describe('表の中身: "subtable"（テーブル）・"records"（レコード一覧）・"related"（関連レコード一覧）')),
  rows: opt(S.rows),
  samples: opt(S.samples),
  current: opt(S.current),
  style: opt(S.style),
  to: opt(S.to),
  required: opt(z.boolean().describe('新しく作る項目を必須にする')),
  memo: opt(z.string().describe('新しく作る項目のメモ')),
  kintone: opt(S.kintone.describe('項目の kintone のフィールドの情報（新しく作る項目にも、今ある項目にも書ける。read_guide の "kintone"）')),
  allowSameName: opt(z.boolean().describe('同じ名前の項目があっても新しく作る')),
  buttons: opt(z.lazy(() => z.array(layoutPart).min(1)).describe('レコードの見出し（type "recordHead"）の右に重ねて置くボタン（type "button"。layout のアイテムと同じ書き方）')),
});
const alignRow = obj({ align: opt(z.enum(['left', 'center', 'right'])), parts: z.array(layoutPart).min(1) }).describe('列に合わせず横に並べ、左・真ん中・右に寄せる行（ボタンの行）');
// グループ枠の形と縦に重ねる形（第 14 段階）。グループ枠の中にはグループ枠と stack を置けず、stack の中には stack を置けない
const span = opt(z.number().int().min(1).max(4).describe('またぐ列の数（1〜4）'));
const layoutFrame = obj({
  frame: z.string().describe('グループ枠を 1 つ置き、中に rows を並べて入れる（値はグループ名）。高さは中身に合わせる'),
  color: opt(z.enum(FRAME_COLORS).describe('見出しの左のアイコンの色（省くと "blue"。"none" で出さない）')),
  columns: opt(z.number().int().min(1).max(2).describe('グループ枠の中の列の数（1 か 2。省くと 1）')),
  rows: z.array(z.union([z.array(layoutPart).min(1), alignRow])).describe('グループ枠の中に、上から順に置く行（中に何も置かないときは []）'),
  span,
});
const layoutStack = obj({
  stack: z.array(z.union([layoutPart, layoutFrame])).min(1).describe('1 つの列の中に、上から重ねて置くアイテムとグループ枠'),
  span,
}).describe('縦に重ねる形（左右の列が別々の高さになる並び）');
const layoutRow = z.union([
  z.array(z.union([layoutPart, layoutFrame, layoutStack])).min(1).describe('1 行に並べるアイテム・グループ枠・縦に重ねる形（左の列から）'),
  alignRow,
]);
const layout = obj({
  columns: opt(z.number().int().min(1).max(4).describe('列の数（1〜4。2 列はパソコンの画面だけ。3・4 列は列の幅が 160 より狭くなる機器では列を減らす）')),
  rows: z.array(layoutRow).min(1).describe('上から順に置く行'),
}).describe('アイテムの並べ方（read_guide の "layout"）。位置と大きさはモックイメージメーカーが決める');

// ── 項目の操作（edit_items）──
const lookup = obj({
  design: ref('ルックアップ元のデータベース（画面設計の id か名前。一覧にないデータベースは名前）'),
  key: z.string().describe('検索に使う、元のデータベースの項目名'),
  copies: opt(z.array(obj({
    from: z.string().describe('元のデータベースの項目名'),
    to: z.string().describe('コピー先の、この画面設計の項目名'),
    create: opt(z.boolean().describe('コピー先の項目がなければ、同じ名前で新しく作る')),
  })).describe('ほかの項目へのコピー')),
});
const itemFields = {
  required: opt(z.boolean()), memo: opt(z.string()),
  props: opt(S.props.describe('項目の設定の欄（get_catalog の parts[].props と itemProps。テーブルは columns〔列にも kintone を書ける〕、ステータスは states）')),
  kintone: opt(S.kintone),
  allowSameName: opt(z.boolean().describe('同じ名前の項目があってもよい')),
};
const itemOps = z.discriminatedUnion('op', [
  op('add', { type: z.string().describe('項目の種類（get_catalog の itemTypes。例 "text1"・"dropdown"・"table"・"status"）'), name: z.string(), ...itemFields }, 'データベースの項目を追加する（項目一覧のいちばん下。画面には置かない）'),
  op('update', { item: S.item, name: opt(z.string()), type: opt(z.string().describe('入力欄のアイテムの種類のあいだだけで変えられる')), ...itemFields }, '項目を変更する'),
  op('delete', { item: S.item }, '項目を項目一覧から消す（画面のアイテムは、消したときの中身で残る）'),
  op('move', { item: S.item, ...where }, '項目を並べ替える（before・after・index のどれか）'),
  op('lookup', { item: S.item, lookup: z.union([lookup, z.null()]).describe('ルックアップ（null で外す）') }, 'テキスト（1行）・数値の項目にルックアップを付ける・外す'),
  op('import', { from: ref('取り込む元の画面設計の id か名前'), items: z.array(S.item).min(1).describe('取り込む元の項目'), allowSameName: opt(z.boolean()) }, 'ほかの画面設計から項目を取り込む（元の項目と連動したまま。取り込んだ項目はここでは変更できない）'),
  op('unlink', { item: S.item }, '取り込んだ項目と元の項目の連動を解除する（そのときの中身をコピーした、この画面設計だけの項目になる）'),
  op('restore', { item: z.string().describe('項目一覧から消した項目の id') }, '項目一覧から消した項目を戻す（画面にアイテムが残っているときだけ）'),
]);

// ── 画面の操作（edit_screen）──
const screenOps = z.discriminatedUnion('op', [
  op('update', {
    screen: S.screen, name: opt(z.string()), device: opt(z.enum(DEVICES).describe('機器: "pc"・"tablet"・"phone"')), height: opt(z.number().max(MAX_SCREEN_HEIGHT).describe(`画面の高さ（ドット。${MAX_SCREEN_HEIGHT} まで）`)),
    showHeader: opt(z.boolean().describe('ヘッダーを表示する')), tablePos: opt(z.enum(['right', 'bottom']).describe('設定一覧の位置')),
    itemView: opt(z.enum(ITEM_VIEWS).describe('項目の表示: "input"（入力欄で表示。入力欄の枠）・"show"（値だけ表示。値と下の線。詳細の画面に使う）')),
    kind: opt(z.enum(SCREEN_KINDS).describe('画面種別: "list"（一覧）・"add"（追加）・"detail"（詳細）・"edit"（編集）・"home"（ホーム）・"other"（その他）。'
      + '操作確認で、レコード一覧の行（→ 詳細）・［＋］（→ 追加）・鉛筆（→ 編集）・アプリやタブ（→ 一覧）を押した時に移る画面を決める。'
      + '"home" の画面は、Salesforce のアプリのホーム（ダッシュボードなど）に表示する（kintone と標準の見た目では "other" と同じ）')),
    editTo: opt(z.string().nullable().describe('編集移動先: 詳細の画面の帯の鉛筆・［編集］を押した時に移る、画面種別が編集か追加の画面の名前か id（同じ画面設計の画面）。'
      + '画面種別が編集の画面が 2 つ以上ある時、または編集の画面がなく追加の画面が 2 つ以上ある時（kintone はレコードの編集を追加と同じフォームで行う）に使う。'
      + 'null・"" で外す（最初の編集の画面、ない時は最初の追加の画面へ移る）')),
    addTo: opt(z.string().nullable().describe('追加移動先: 一覧・詳細の画面の帯の［＋］・［新規］を押した時に移る、画面種別が追加の画面の名前か id（同じ画面設計の画面）。'
      + '画面種別が追加の画面が 2 つ以上ある時に使う。null・"" で外す（最初の追加の画面へ移る）')),
    overlay: opt(z.union([S.overlay, z.null()]).describe('小さなウィンドウ（ほかの画面の上に開くウィンドウ）にする・位置と大きさを変更する。null でふつうの画面に戻す（アイテムはそのまま）。'
      + '初めて下に重ねる画面を選ぶと、今のアイテムをウィンドウの中の左上へ移す。ウィンドウの画面の機器は、下に重ねる画面と同じ')),
    headerKind: opt(z.enum(HEADER_KINDS).describe('ヘッダーの形: "app"（業務アプリのヘッダー。見た目で決まる）・"portal"（お客さまポータル。高さ 72）。高さが変わると、ヘッダーの下のアイテムと吹き出しをずらす')),
    portalMenu: opt(z.string().describe('お客さまポータルのヘッダーで下線を付けるメニュー（"" なら画面の名前と同じメニュー）')),
  }, '画面の名前・機器・高さ・ヘッダー・ヘッダーの形・設定一覧の位置・項目の表示・画面種別・編集移動先・追加移動先・小さなウィンドウを変更する'),
  op('move', { screen: S.screen, ...where }, '画面を並べ替える'),
  op('delete', { screen: S.screen }, '画面を消す（最後の 1 つは消せない）'),
]);

// ── 部品の操作（edit_parts）──
const partOps = z.discriminatedUnion('op', [
  op('update', {
    part: S.part, label: opt(z.string()), required: opt(z.boolean()), memo: opt(z.string()), props: opt(S.props), style: opt(S.style), to: opt(S.to),
    labelPos: opt(S.labelPos), sample: opt(z.string()), placeholder: opt(z.string()), numbered: opt(z.boolean().describe('赤い番号を付ける・外す')), no: opt(S.no),
    viewers: opt(z.array(z.string()).nullable().describe('表示対象: このアイテムを表示する役割の名前の並び（アプリの役割の名前。例 ["課長"]）。null・[] は全員に表示する。操作確認モードで閲覧者を選ぶと、その役割の表示対象にないアイテムを表示しない')),
    rows: opt(S.rows), samples: opt(S.samples), current: opt(S.current),
  }, 'アイテムを変更する（項目を指すアイテムでは、項目名・必須・メモ・設定は項目に書かれる）'),
  op('move', { part: S.part, ...rect }, 'アイテムの位置と大きさを数で変更する（8 ドットのマス目にそろう）'),
  op('move_by', { parts: z.array(S.part).min(1), dx: opt(z.number()), dy: opt(z.number()) }, 'アイテムをまとめてずらす'),
  op('delete', { part: S.part }, 'アイテムを消す（項目は項目一覧に残る）'),
  op('renumber', {}, '赤い番号を上から下・左から右の順に振り直す'),
  op('align', { parts: z.array(S.part).min(2), how: z.enum(ALIGN_HOW).describe('配置のしかた（最初に書いたアイテムに合わせる）') }, 'アイテムを配置する（左揃え・上揃えなど）・幅や高さを揃える'),
  op('table_kind', { part: S.part, kind: z.enum(TABLE_KINDS) }, '表の中身を変える'),
  op('number', { parts: z.array(S.part).min(1), on: z.boolean() }, '赤い番号をまとめて付ける・外す'),
]);

// ── 吹き出しの操作（edit_callouts）──
const color = z.enum(CALLOUT_COLORS).describe('色: "yellow"・"red"・"blue"・"gray"');
const tip = z.enum(CALLOUT_TIPS).describe('線の先: "dot"（点）・"arrow"（矢印）・"none"（なし）');
const calloutOps = z.discriminatedUnion('op', [
  op('add', { text: z.string(), target: opt(S.part.describe('線で接続するアイテム')), color: opt(color), tip: opt(tip), ...rect }, '吹き出しを追加する（位置を書かなければ、画面の外に置く。接続するアイテムの真ん中が画面の左半分なら左の外、ほかは右の外）'),
  op('update', { callout: z.string().describe('吹き出しの id'), text: opt(z.string()), color: opt(color), tip: opt(tip), target: opt(z.union([S.part, z.null()]).describe('接続するアイテム（null で線を外す）')) }, '吹き出しを変更する'),
  op('move', { callout: z.string(), ...rect }, '吹き出しの位置と大きさを変更する'),
  op('delete', { callout: z.string() }, '吹き出しを消す'),
]);

// ── ステータスと操作（edit_process。第 8 段階）──
const stateRef = (what) => ref(`${what}（ステータスの id か名前）`);
const actionRef = ref('操作の id か名前（同じ名前の操作が 2 つ以上あるときは id）');
const processOps = z.discriminatedUnion('op', [
  op('set_states', { states: z.array(z.string()).min(1).describe('ステータスの名前の並び（上から順に進む）') },
    'ステータスの並びをまとめて書く（同じ名前のステータスは今のものを残す。なくなったステータスを使う操作は消える。ステータスの項目がなければ作る）'),
  op('add_state', { name: z.string(), ...where }, 'ステータスを追加する（既定はいちばん下。ステータスの項目がなければ作る）'),
  op('rename_state', { state: stateRef('名前を変えるステータス'), name: z.string() }, 'ステータスの名前を変える'),
  op('move_state', { state: stateRef('動かすステータス'), ...where }, 'ステータスを並べ替える（before・after・index のどれか）'),
  op('delete_state', { state: stateRef('消すステータス') }, 'ステータスを消す（そのステータスを使う操作も消える。最後の 1 つは消せない）'),
  op('add_action', {
    name: z.string().describe('操作の名前（例 "承認する"）'), from: stateRef('前のステータス'), to: stateRef('次のステータス'),
    role: opt(z.string().describe('操作できる人（例 "上長"）')), cond: opt(z.string().describe('条件（例 "金額が 10 万円まで"）')),
    button: opt(z.string().describe('ボタン名（押すボタンの文字。例 "申請する"）。省くと操作の名前。製品で 1 つのボタンから条件で操作が選ばれる時（［申請する］で「申請する（課長省略）」など）は、それらの操作に同じボタンの文字を書く')),
    auto: opt(z.boolean().describe('自動実行（true の時、製品が自動で進める操作。ほかのアプリの操作や外部のシステムで進み、画面にボタンはない）')),
    after: opt(S.screenRef.describe('実行後移動先（操作を実行した後に移る画面。例 最後の承認の後の一覧の画面）。省くと、ボタンの移動先（なければ同じ画面）')),
  }, '操作（ステータスを進めるボタン）を追加する（いちばん下）'),
  op('update_action', {
    action: actionRef, name: opt(z.string()), from: opt(stateRef('前のステータス')), to: opt(stateRef('次のステータス')), role: opt(z.string()), cond: opt(z.string()),
    button: opt(z.string().describe('ボタン名（押すボタンの文字。"" で外し、操作の名前に戻す）')),
    auto: opt(z.boolean().describe('自動実行（false で外す）')),
    after: opt(S.screenRef.describe('実行後移動先（操作を実行した後に移る画面。null で外す）')),
  }, '操作を変更する'),
  op('move_action', { action: actionRef, ...where }, '操作を並べ替える（before・after・index のどれか）'),
  op('delete_action', { action: actionRef }, '操作を消す'),
]);

// 色の欄（"#rrggbb"。v1.03 段階 D）
const swimHexOf = (what) => z.string().regex(/^#[0-9a-fA-F]{6}$/).describe(`${what}（"#rrggbb"）`);
// ── システムの役割（update_system。第 9 段階）──
const roleOps = z.discriminatedUnion('op', [
  op('add', { name: z.string().describe('役割の名前（例 "申請者"・"上長"・"経理"）'), memo: opt(z.string().describe('役割のメモ')) }, '役割を追加する（いちばん下のレーン）'),
  op('rename', { role: S.role, name: z.string() }, '役割の名前を変える（同じアプリに同じ名前の役割は作れない）'),
  op('set_memo', { role: S.role, memo: z.string() }, '役割のメモを書く'),
  op('move', { role: S.role, to: z.number().int().min(0).describe('動かした後の位置（0 がいちばん上のレーン）') }, '役割（スイムレーン図のレーン）を並べ替える'),
  op('set_color', {
    role: S.role,
    color: z.union([swimHexOf('レーンの見出しの色（レーンの地は、その色を薄くした色）'), obj({ bg: swimHexOf('レーンの地の色'), hd: swimHexOf('見出しの色') }), z.null()])
      .describe('レーンの色。null で標準の色（白基調）に戻す'),
  }, 'レーンの色を変える（v1.03）'),
  op('delete', { role: S.role }, '役割を消す（その役割の工程と、その工程に接続している矢印も消える）'),
]);

// ── スイムレーン（set_swimlane。第 9 段階）──
// 作業の種類。ページの SWIM_KINDS と同じ（test/mcp.test.js で比べる）
const SWIM_KINDS = ['start', 'task', 'input', 'decision', 'doc', 'end'];
// 図の向き（v1.03・q141）。ページの SWIM_ORIENTS と同じ（test/mcp.test.js で比べる）
const SWIM_ORIENTS = ['horizontal', 'vertical'];
const swimOrient = opt(z.enum(SWIM_ORIENTS).describe('図の向き: "horizontal"（横向き。レーンを上から下へ並べ、工程を左から右へ進める）・"vertical"（縦向き。レーンを左から右へ並べ、工程を上から下へ進める）。' +
  '省くと今の向きのまま。工程の位置はモックイメージメーカーが決める'));
// 画面遷移図の向き（update_design の flowOrientation。v1.05 段階 B・q185 案C）
const flowOrient = opt(z.enum(['horizontal', 'vertical']).describe('画面遷移図の向き: "horizontal"（横向き。つながりの順に左から右へ列を並べる）・"vertical"（縦向き。上から下へ段を並べる）。' +
  '省くと今の向きのまま。向きを変えると、人がドラッグで動かした画面遷移図のボックスの位置は、自動で並べた位置に戻る'));
// 作業の指す先の欄。id か名前か、get_system の返事の形（{ id, name }。id を使う）か null（なし）
const swimRefField = (what) => opt(z.union([z.string(), z.number(), obj({ id: z.string(), name: opt(z.string()) }), z.null()])
  .describe(`${what}（get_system の返事の { id, name } の形も書ける。null はなし）`));
const swimStep = obj({
  key: opt(z.string().describe('この依頼の中で、矢印（edges の from・to）から指すための名前（省くと text）')),
  id: opt(z.string().describe('今ある工程の id（get_system の steps[].id）。書くと同じ id を残し、書かなかった kind・memo・ref・col は今のまま。新しい工程は書かない')),
  role: opt(z.union([z.string(), z.number(), z.null()]).describe('どの役割（レーン）の工程か。役割の id か名前。ない役割は、先に update_system で追加する。roleId を書けば省ける')),
  roleId: opt(z.string().describe('役割の id（get_system の steps[].roleId）。role と両方を書くときは、同じ役割を指すこと')),
  kind: opt(z.enum(SWIM_KINDS).describe('工程の種類: "start"（始まり）・"task"（作業。既定）・"input"（システムへの入力）・"decision"（判断）・"doc"（書類）・"end"（終わり）')),
  text: z.string().describe('工程の文（例 "出張申請書を書く"）'),
  memo: opt(z.string()),
  col: opt(z.number().int().min(0).describe('流れの何番目の列か（0 から。横向きの図は左から、縦向きの図は上から）。省くと、今ある工程（id を書いた工程）は今の列のまま、新しい工程は矢印の順からモックイメージメーカーが付ける')),
  ref: opt(z.union([
    obj({
      design: swimRefField('このアプリに入っている画面設計の id か名前'),
      screen: swimRefField('その画面設計の画面の id か名前'),
      state: swimRefField('その画面設計のステータスの id か名前'),
    }),
    z.null(),
  ]).describe('この工程で使う画面設計・画面・ステータス（null で外す）。今ある工程の今と同じ指す先（get_system で読んだまま）は、そのまま残す')),
  // 見た目（v1.03 段階 D）。省くと今のまま、null で標準に戻す
  color: opt(z.union([swimHexOf('塗りの色。色見本は 青 #dbeafe・緑 #dcfce7・黄 #fef9c3・赤 #fee2e2・紫 #ede9fe・グレー #e5e7eb'), z.null()])
    .describe('工程の塗りの色。stroke を省くと、枠はその色に合う色。省くと今のまま、null で標準の色')),
  stroke: opt(z.union([swimHexOf('枠の色'), z.null()]).describe('工程の枠の色。省くと今のまま（color を書いたときは color に合う色）')),
  dashed: opt(z.union([z.boolean(), z.null()]).describe('枠を点線にする（省略できる工程など）。省くと今のまま')),
  fontSize: opt(z.union([z.number().int().min(6).max(48), z.null()]).describe('文字の大きさ（6〜48。標準は 12）。省くと今のまま、null で標準')),
  textAlign: opt(z.union([z.enum(['left', 'center', 'right']), z.null()]).describe('文字の揃え（標準は "center"）。省くと今のまま、null で標準')),
});
const swimEdge = obj({
  id: opt(z.string().describe('今ある矢印の id（get_system の edges[].id）。書くと、その矢印の id のまま元・先・文字を変更する。' +
    '書かなくても、同じ「元 → 先」の矢印が今あれば、その id をそのまま使う。新しい矢印は書かない')),
  from: z.string().describe('矢印の元の工程（key か id か文字）'),
  to: z.string().describe('矢印の先の工程（key か id か文字）'),
  label: opt(z.string().describe('矢印の文字（例 "差し戻し"）。省くと、今の矢印の文字のまま（新しい矢印は文字なし）')),
  dashed: opt(z.union([z.boolean(), z.null()]).describe('線を灰色の点線にする（省略できる流れなど。戻る流れの橙の点線はモックイメージメーカーが付ける）。省くと今のまま（v1.03）')),
});

// ── 業務フロー図（list_business_flows・get_business_flow・set_business_flow。v2.0.0 #v2-5）──
// 工程の形は swimStep と同じで、ref はリンク先（システム・アプリ・画面設計・画面・ステータス）。get_business_flow の工程の src（元にした MPD の工程）は、
// 読んだまま送り直せるように受け付ける（読み捨てる。src は id で書いた工程に残る）
const bizRef = opt(z.union([
  obj({
    target: swimRefField('システムの名前（"kintone"・"Salesforce" など。get_catalog の targets）'),
    app: swimRefField('アプリの id か名前（target を書くと、そのシステムのアプリ）'),
    design: swimRefField('画面設計の id か名前（app を書くとそのアプリの画面設計、target だけならそのシステムの画面設計）'),
    screen: swimRefField('その画面設計の画面の id か名前'),
    state: swimRefField('その画面設計のステータスの id か名前'),
  }),
  z.null(),
]).describe('工程のリンク先（null で外す）。今ある工程の今と同じリンク先（get_business_flow で読んだまま）は、そのまま残す'));
const bizStep = swimStep.extend({
  role: opt(z.union([z.string(), z.number(), z.null()]).describe('どの役割（レーン）の工程か。今ある役割の id か名前（役割を追加するツールはない）。roleId を書けば省ける')),
  ref: bizRef,
  src: opt(z.any().describe('get_business_flow の src（読み捨てる）')),
});
const bizLink = obj({
  step: z.union([z.string(), z.number()]).describe('工程の id か文字（get_business_flow の steps[].id・text）'),
  ref: z.union([bizRef.unwrap(), z.null()]).describe('工程のリンク先（{ target, app, design, screen, state }。null で外す）'),
});
const bizInputs = {
  list: { query: opt(z.string().describe('名前に含まれる文字')), trashed: opt(z.boolean().describe('ごみ箱にある業務フロー図も返す')), cursor: S.cursor },
  get: { flow: ref('業務フロー図の id か名前'), cursor: S.cursor },
  set: {
    flow: ref('業務フロー図の id か名前'), expect: S.expect,
    name: opt(z.string().describe('業務フロー図の名前（省くと今のまま）')),
    description: opt(z.union([z.string(), z.null()]).describe('業務フロー図の説明（省くと今のまま）')),
    steps: opt(z.array(bizStep).describe('工程の並び（今の工程を全部置き換える。get_business_flow で読んだ工程は、そのまま渡せる。links と一緒には書かない）')),
    edges: opt(z.array(swimEdge).describe('矢印の並び（steps と一緒に書く。省くと、今の矢印のうち両端の工程が残っているものを残す）')),
    links: opt(z.array(bizLink).min(1).describe('リンク先だけを変える工程の並び（書いた工程のリンク先を置き換える。steps と一緒には書かない）')),
    orientation: swimOrient,
  },
};

// ── 資料の置き場（list_materials・read_material・swimlane_from_bdm。第 9 段階の後半。export_bdm は第 11 段階）──
// 入力の形の欄（mcp-tools.js の read・write が obj で包み、知らない欄を断る）。ファイルの場所を受け取る欄は作らない（設計書の 1-4）
const materialInputs = {
  list: { system: S.system, cursor: S.cursor },
  read: {
    system: S.system, material: S.material, cursor: S.cursor,
    pages: opt(z.array(z.number().int().min(1)).min(1).max(3).describe('PDF の資料で、ページ画像がほしいページの番号（1〜3 個。例 [3, 5]）。指定したページのページ画像だけを返す（文字は返さない）。'
      + '文字を読んで、図・表・様式のページだと分かった時に使う。cursor と一緒には使えない')),
  },
  swimlaneFromBdm: {
    system: S.system, material: S.material, expect: S.expect,
    replace: opt(z.boolean().describe('今のスイムレーン図に工程があるとき、置き換えてよいか。人に確かめてから true を書く（省くと、今の図に工程があれば断る）')),
  },
  exportBdm: { system: S.system, material: S.material },
};

const opsOf = (union) => z.array(union).min(1).describe('操作の並び（まとめて 1 回の変更になる）');

// ── 設計ノート（get_notes・update_notes・set_stage。第 10 段階の前半）──
// 段階の鍵と進み具合。ページの NOTE_STAGES・NOTE_STATES と同じ（test/mcp.test.js で比べる）。
// set_stage の todo（まだ）は、ページが「前の段階を直すときは review に戻す」の文で断る（その文を AI に届けるため、入口の形では断らない）
const NOTE_STAGES = ['read', 'flow', 'items', 'screens', 'docs'];
const NOTE_STATES = ['todo', 'doing', 'review', 'done', 'skipped'];
const noteStage = z.enum(NOTE_STAGES).describe('段階: "read"（① 資料から読み取る）・"flow"（② 業務の流れ）・"items"（③ データベースの項目）・"screens"（④ 画面）・"docs"（⑤ アプリ設計書と出力）');
const noteRow = (what) => z.string().describe(`${what}の行の id（get_notes の id）`);
const noteOps = z.discriminatedUnion('op', [
  op('set_findings', { text: z.string().describe('読み取ったことの全体（8000 字まで。空の文で消す）') },
    '① で資料から読み取ったこと（業務の要約・登場人物・今の手順・様式ごとの欄の一覧）を書く（今の文を全部置き換える。追記するときは get_notes で読んだ文に続けて書く）'),
  op('set_memo', { text: z.string().describe('メモの全体（8000 字まで。空の文で消す）') }, 'メモを書く（今の文を全部置き換える）'),
  op('add_decision', {
    stage: noteStage, text: z.string().describe('決めたこと'),
    reason: opt(z.string().describe('理由（理念・概要の文を判断に使ったときは、そのことも書く）')),
  }, '決めたことと理由の行を追加する'),
  op('edit_decision', { id: noteRow('決めたこと'), stage: opt(noteStage), text: opt(z.string()), reason: opt(z.string()) }, '決めたことの行を変更する（書いた欄だけ変える）'),
  op('remove_decision', { id: noteRow('決めたこと') }, '決めたことの行を消す'),
  op('add_question', { stage: noteStage, text: z.string().describe('まだ決まっていないこと（資料でわからないこと・人に聞きたいこと）') }, 'まだ決まっていないことの行を追加する'),
  op('edit_question', { id: noteRow('まだ決まっていないこと'), stage: opt(noteStage), text: opt(z.string()) }, 'まだ決まっていないことの行を変更する（書いた欄だけ変える。答えは answer_question で書く）'),
  op('answer_question', { id: noteRow('まだ決まっていないこと'), answer: z.string().describe('人の答え（空の文にすると、まだ決まっていないことに戻る）') },
    'まだ決まっていないことに、人の答えを書く（人の答えで決まったとき）'),
  op('remove_question', { id: noteRow('まだ決まっていないこと') }, 'まだ決まっていないことの行を消す'),
]);
// 入力の形の欄（materialInputs と同じく、mcp-tools.js の read・write が obj で包み、知らない欄を断る）
const noteInputs = {
  get: { system: S.system, cursor: S.cursor },
  update: { system: S.system, expect: S.expect, ops: opsOf(noteOps) },
  stage: {
    system: S.system, stage: noteStage,
    state: z.enum(NOTE_STATES).describe('進捗: "doing"（作業中）・"review"（確認待ち）・"done"（確認済み）・"skipped"（確認を飛ばした）。"todo"（未着手）には戻せない（断る。前の段階を変更するときは "review" に戻す）'),
    expect: S.expect,
  },
};

// AI メモリに登録する（register_memory。v2.2.0）。字数・適用範囲・根拠・上限は main（ai-memory-runs.js）が確かめ、断る理由を日本語で返す
const memoryInputs = {
  kind: z.string().describe('"rule"（決まり）か "word"（語の置き換え）'),
  evidence: z.string().describe('根拠にした指示文。今回送られた指示文から、根拠になる部分をそのまま写す（言い換えない。4 字以上）。決まりを登録する時は、決まりの言葉をすべて含む部分にする。モックイメージメーカーが、指示文に含まれるかを照合する'),
  scope: opt(z.string().describe('kind が "rule" の時の適用範囲: "common"（共通）・"screen"（画面）・"item"（データベースの項目）・"diagram"（図）・"text"（説明文）')),
  text: opt(z.string().describe('kind が "rule" の時の決まり（200 字まで）。その文だけを読んで分かるように、今回送られた指示文にある言葉だけで書く（指示文にない漢字・カタカナ・英数字の言葉があると断る。「今後」のような時期の言葉と、適用範囲の名前は使ってよい）。例「金額の項目は税込にする。」')),
  conflictsWith: opt(z.array(z.string()).describe('kind が "rule" の時に、内容が矛盾する今の決まりの id（指示文に添えた「利用者の決まり」の id）の並び。適用範囲が同じか「共通」の有効な決まりだけを、3 件まで。利用者が残す方を選ぶまで、新しい決まりを適用する')),
  from: opt(z.string().describe('kind が "word" の時の、直す前の語（指示文にある誤表記。60 字まで）')),
  to: opt(z.string().describe('kind が "word" の時の、直した後の語（開いている画面設計にある画面名か項目名。60 字まで）')),
};

// prompts（mcp-server.js の registerPrompt）の引数の形。args は mcp-guide.js の PROMPTS の { 名前: { required, description } }。引数は文字だけ
const promptArgs = (args) => Object.fromEntries(Object.entries(args).map(([k, a]) => [k, (a.required ? z.string() : z.string().optional()).describe(a.description)]));

module.exports = {
  z, obj, S, layout, itemOps: opsOf(itemOps), screenOps: opsOf(screenOps), partOps: opsOf(partOps), calloutOps: opsOf(calloutOps), processOps: opsOf(processOps),
  roleOps: opsOf(roleOps), swimSteps: z.array(swimStep).describe('工程の並び（今のスイムレーン図の工程を全部置き換える。空の並びで工程を全部消す）'),
  swimEdges: z.array(swimEdge).describe('矢印の並び（今の矢印を全部置き換える。省くと、今の矢印のうち両端の工程が残っているものを残す。[] で全部消す）'),
  swimOrient,
  flowOrient,
  materialInputs, noteInputs, bizInputs, memoryInputs, promptArgs, DEVICES, LOOKS, ITEM_VIEWS, TABLE_KINDS, FRAME_COLORS, CALLOUT_COLORS, CALLOUT_TIPS, ALIGN_HOW, MAX_SCREEN_HEIGHT, SWIM_KINDS, SWIM_ORIENTS, NOTE_STAGES, NOTE_STATES,
  WINDOW_POS, HEADER_KINDS,
};
