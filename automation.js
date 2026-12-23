// automation.js — メインプロセス側の、AI の入口（mcp-server.js）からの頼みの受け口（第 7 段階）
// 役割:
//  - 起動ごとに乱数の名前のパイプ（Windows は名前付きパイプ、ほかは Unix ソケット）と合言葉を作って待ち受け、<userData>/automation.json に書く
//  - つないだ客の最初の 1 行（hello）で合言葉と protocol を確かめる。合言葉が違えば何も返さずに切る
//  - hello で toolset: true を名乗った入口には、hello の返事でツールセット（ツールの一覧と手引き。mcp-toolset.js）を渡す。
//    ツールセットを受け取れない古い入口の版が違う時は、つなぐが、その入口へのすべての返事に注意文を入れる（automation-version.js。2026-12-15 の再発防止）
//  - 頼みは全部の客をまたいで 1 本の列に並べ、1 つずつ onRequest（ページの AI の窓口への橋）に渡し、返事に id を付けて返す
//  - 1 つの頼みに時間切れを付ける（ふつう 60 秒・isSlow の頼み〔出力など〕は 5 分）
//  - AI の出力を、同じ名前のファイルを上書きせずに書く（writeUnique）
// Electron には頼らない（main との結び付けは、後でこのファイルに足す）。やりとりの決まりは automation-protocol.js。
// 設計は AI設計基盤_設計書.md の 7-3・7-5・8-7。ログは環境変数 MIM_AUTOMATION_LOG=1 のときだけ console.error に出す。
'use strict';

const net = require('net');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const P = require('./automation-protocol');
const V = require('./automation-version');

const fsp = fs.promises;
const IS_WIN = process.platform === 'win32';
const CLOSE_GRACE_MS = 1000; // protocol が違うと知らせた後、相手が切るのを待つ時間
const UNIQUE_MAX = 999; // writeUnique で番号を付ける上限
// 頼みの期限は、列に入った時から「時間切れ＋この余り」。入口（automation-client.js）は送った時から「時間切れ＋15 秒」待つので、
// それより短くして、入口が時間切れにした後で頼みを実行しないようにする（書く頼みを AI がやり直して 2 回入るのを防ぐ）
const QUEUE_GRACE_MS = 10000;
const MSG = {
  protocol: 'モックイメージメーカーの版が変わりました。AI のアプリを起動し直してください。',
  timeout: P.TIMEOUT_MESSAGE,
  queueTimeout: 'ほかの依頼を実行していて、順番が来る前に時間切れになりました。この依頼は実行していません。もう一度依頼してください。',
};
const TIMEOUT = Symbol('timeout');
const STOPPED = Symbol('stopped');

const log = (...a) => {
  if (process.env.MIM_AUTOMATION_LOG) console.error('[automation]', ...a);
};
const errText = (err) => String((err && err.message) || err);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const validId = (id) => (typeof id === 'string' && id !== '') || (typeof id === 'number' && Number.isFinite(id));
const failure = (id, code, message) => ({ id, ok: false, error: { code, message } });

// 合言葉を、かかる時間から中身を推し量られないように比べる（長さが違えば違うとみなす）
function tokenMatches(given, token) {
  if (typeof given !== 'string' || typeof token !== 'string') return false;
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(token, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function removeSocketFile(p) {
  try {
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch (err) {
    log('ソケットのファイルを消せません', errText(err));
  }
}

function listen(srv, pipe) {
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(pipe, () => {
      srv.removeListener('error', reject);
      resolve();
    });
  });
}

// onRequest の返事 { ok, result?, image?, error? } に id を付ける（返事の中の id は使わない）
function answerFor(id, outcome) {
  if (outcome === TIMEOUT) return failure(id, 'timeout', MSG.timeout);
  if ('error' in outcome) return failure(id, 'internal', `モックイメージメーカーの中で失敗しました（${errText(outcome.error)}）。`);
  if (!isPlainObject(outcome.value)) return failure(id, 'internal', 'モックイメージメーカーの中で失敗しました（返事の形が正しくありません）。');
  const { id: _ignored, ...rest } = outcome.value;
  return { id, ...rest, ok: rest.ok === true };
}

// serverName: AI のアプリに登録する名前（注意文に入れる。開発版は mockimagemaker-dev）。
// toolset: hello の返事で入口に渡すツールセットを返す関数（mcp-toolset.js の ownToolset。ないときは渡さない）
function createAutomationServer({
  dir, appVersion, serverName, toolset, onRequest, onClientsChanged, onStatus, isSlow,
  helloTimeoutMs = 5000, requestTimeoutMs = 60000, slowTimeoutMs = 300000, queueGraceMs = QUEUE_GRACE_MS, maxLineBytes = P.MAX_LINE_BYTES,
} = {}) {
  if (!dir) throw new TypeError('dir が要ります。');
  if (typeof onRequest !== 'function') throw new TypeError('onRequest が要ります。');

  let server = null;
  let info = null; // { pipe, token }
  let starting = null;
  const conns = new Set(); // { socket, ready, closing, session, client, timer, entry, versionState, adapts, notice, runKey, readOnly }
  let queue = []; // 待っている頼み { conn, id, tool, args, session, client, queuedAt }（runKey と readOnly は conn のもの）
  let running = null; // 実行中の頼み

  const readyConns = () => [...conns].filter((c) => c.ready);
  // つながっている入口。version・execPath・script は入口が hello で知らせた版と場所（古い入口は null）。
  // versionState は automation-version.js の entryVersionState（'same'・'older'・'newer'・'unknown'）。
  // adapts は、入口がこのアプリのツールセットを受け取って、ツールの一覧を合わせられるか（合わせられない入口の版が違えば、人に対処を頼む）
  const clients = () => readyConns().map((c) => ({
    session: c.session, client: c.client, version: c.entry.version, execPath: c.entry.execPath, script: c.entry.script,
    versionState: c.versionState, adapts: c.adapts,
  }));
  const clientCount = () => readyConns().length;
  const inflight = () => queue.length + (running ? 1 : 0);

  function clientsChanged() {
    if (!onClientsChanged) return;
    try {
      onClientsChanged(clientCount(), clients());
    } catch (err) {
      log('onClientsChanged で失敗しました', errText(err));
    }
  }

  // 版の違う古い入口には、依頼への返事（type のないもの）に注意文を入れる
  function reply(conn, obj) {
    if (conn.notice && obj && obj.type === undefined) obj = V.withVersionNotice(obj, conn.notice);
    try {
      P.sendLine(conn.socket, obj);
    } catch (err) {
      P.sendLine(conn.socket, failure(obj.id, 'internal', `返事を JSON にできませんでした（${errText(err)}）。`));
    }
  }

  function statusInfo() {
    try {
      return onStatus ? onStatus() : {};
    } catch (err) {
      log('onStatus で失敗しました', errText(err));
      return {};
    }
  }

  // ── 頼みの列（全部の客で 1 本。1 つずつ実行する）──────────────
  function timeoutFor(tool) {
    try {
      return isSlow && isSlow(tool) ? slowTimeoutMs : requestTimeoutMs;
    } catch (_) {
      return requestTimeoutMs;
    }
  }

  // 実行してよい時間は「時間切れ」と「列に入った時からの期限までの残り」の短い方。期限を過ぎていれば実行しない
  async function runJob(job) {
    const timeout = timeoutFor(job.tool);
    const limitMs = Math.min(timeout, job.queuedAt + timeout + queueGraceMs - Date.now());
    if (limitMs <= 0) return reply(job.conn, failure(job.id, 'timeout', MSG.queueTimeout));
    let timer;
    const limit = new Promise((resolve) => {
      timer = setTimeout(() => resolve(TIMEOUT), limitMs);
      job.cancel = () => resolve(STOPPED);
    });
    const work = Promise.resolve()
      .then(() => onRequest({ tool: job.tool, args: job.args, session: job.session, client: job.client, validate: job.validate, runKey: job.conn.runKey, readOnly: job.conn.readOnly }))
      .then((value) => ({ value }), (error) => ({ error }));
    const outcome = await Promise.race([work, limit]);
    clearTimeout(timer);
    if (outcome !== STOPPED) reply(job.conn, answerFor(job.id, outcome)); // 客が切れていれば sendLine は何もしない
  }

  // 時間切れのときは、onRequest の終わりを待たずに次へ進む
  function pump() {
    if (running || !queue.length || !server) return;
    const job = queue.shift();
    running = job;
    runJob(job)
      .catch((err) => log('依頼の実行で失敗しました', errText(err)))
      .finally(() => {
        if (running === job) running = null;
        pump();
      });
  }

  // ── つながり ─────────────────────────────────────────────
  function onHello(conn, msg) {
    clearTimeout(conn.timer);
    if (!info || !isPlainObject(msg) || msg.type !== 'hello' || !tokenMatches(msg.token, info.token)) {
      conn.socket.destroy(); // 合言葉が違う・hello の前に頼みが来た: 何も返さずに切る
      return;
    }
    if (msg.protocol !== P.PROTOCOL) {
      reply(conn, { type: 'hello', ok: false, error: { code: 'protocol', message: MSG.protocol } });
      conn.closing = true;
      conn.socket.end();
      conn.timer = setTimeout(() => conn.socket.destroy(), CLOSE_GRACE_MS);
      return;
    }
    conn.ready = true;
    conn.session = msg.session === undefined ? null : msg.session;
    conn.client = msg.client === undefined ? null : msg.client;
    // AI サイドバーから起動した入口が名乗る、送信ごとの番号と、「質問だけ」（読み取り専用）の印（v2.2.0）。番号の照合は onRequest の側で行う
    conn.runKey = typeof msg.runKey === 'string' && P.RUN_KEY_RE.test(msg.runKey) ? msg.runKey : null;
    conn.readOnly = msg.readOnly === true;
    conn.entry = V.entryFromHello(msg);
    conn.versionState = V.entryVersionState(conn.entry.version, appVersion);
    const set = conn.entry.toolset ? toolsetFor() : null;
    conn.adapts = !!set;
    // 注意文は、toolset: true を名乗らない古い入口にだけ入れる（名乗った入口は、受け取れなければ自分で返事の先頭に付ける。mcp-server.js）
    conn.notice = conn.entry.toolset ? '' : V.versionNotice({ entryVersion: conn.entry.version, appVersion, serverName });
    reply(conn, { type: 'hello', ok: true, appVersion, protocol: P.PROTOCOL, ...(set ? { toolset: set } : {}) });
    clientsChanged();
  }

  function toolsetFor() {
    try {
      return toolset ? toolset() || null : null;
    } catch (err) {
      log('ツールセットを作れませんでした', errText(err));
      return null;
    }
  }

  function badRequest(conn, id, message) {
    reply(conn, failure(validId(id) ? id : undefined, 'bad_request', message));
  }

  function onLine(conn, msg) {
    if (conn.closing) return;
    if (!conn.ready) return onHello(conn, msg);
    if (!isPlainObject(msg)) return badRequest(conn, undefined, '依頼の形が正しくありません（JSON のオブジェクトで送ってください）。');
    if (msg.type === 'status') return reply(conn, { type: 'status', ...statusInfo(), clients: clientCount() });
    if (msg.type === 'hello') return badRequest(conn, msg.id, 'あいさつ（hello）はもう済んでいます。');
    if (msg.type !== undefined) return badRequest(conn, msg.id, `知らない type です: ${String(msg.type)}`);
    if (!validId(msg.id)) return badRequest(conn, undefined, '依頼に id がありません。');
    if (typeof msg.tool !== 'string' || !msg.tool) return badRequest(conn, msg.id, '依頼に tool（ツールの名前）がありません。');
    if (msg.args !== undefined && !isPlainObject(msg.args)) return badRequest(conn, msg.id, 'args は JSON のオブジェクトで送ってください。');
    queue.push({
      conn,
      id: msg.id,
      tool: msg.tool,
      args: msg.args || {},
      session: msg.session === undefined ? conn.session : msg.session,
      client: msg.client === undefined ? conn.client : msg.client,
      validate: msg.validate === true, // 入口がアプリのツールセットで動いていて、入力を確かめていない（onRequest の側で確かめる）
      queuedAt: Date.now(),
    });
    pump();
  }

  function onBadLine(conn, err) {
    if (conn.socket.destroyed || conn.closing) return;
    if (!conn.ready) return conn.socket.destroy();
    log('読めない行', errText(err));
    badRequest(conn, undefined, 'JSON として読めない行です。');
  }

  // 切れたら、その客の待っている頼みを列から外す（実行中のものは最後まで実行し、返事は捨てる）
  function onClose(conn) {
    if (!conns.delete(conn)) return;
    clearTimeout(conn.timer);
    queue = queue.filter((j) => j.conn !== conn);
    if (conn.ready) clientsChanged();
  }

  function onConnection(socket) {
    if (!server) return socket.destroy(); // 止めている途中に届いたつながり
    const conn = { socket, ready: false, closing: false, session: null, client: null, timer: null, entry: V.entryFromHello(null), versionState: 'same', adapts: false, notice: '', runKey: null, readOnly: false };
    conns.add(conn);
    socket.on('error', (err) => log('接続の失敗', errText(err)));
    socket.on('close', () => onClose(conn));
    conn.timer = setTimeout(() => socket.destroy(), helloTimeoutMs);
    P.readLines(socket, (msg) => onLine(conn, msg), { maxBytes: maxLineBytes, onError: (err) => onBadLine(conn, err) });
  }

  // ── 始める・止める ────────────────────────────────────────
  async function doStart() {
    const token = P.newToken();
    const pipe = P.pipePathFor(P.newPipeId(), dir);
    await fsp.mkdir(dir, { recursive: true });
    if (!IS_WIN) removeSocketFile(pipe); // 前に落ちたときのソケットが残っていれば消す
    const srv = net.createServer(onConnection);
    await listen(srv, pipe);
    srv.on('error', (err) => log('待ち受けの失敗', errText(err)));
    if (!IS_WIN) {
      try {
        fs.chmodSync(pipe, 0o600); // ほかのユーザーにはつながせない
      } catch (_) { /* 合言葉で守れる */ }
    }
    server = srv;
    info = { pipe, token };
    try {
      await P.writeAutomationFile(dir, { pipe, token, pid: process.pid, appVersion, protocol: P.PROTOCOL, startedAt: new Date().toISOString() });
    } catch (err) {
      await shutdown(); // stop() は starting（この関数）の終わりを待つので、ここでは呼ばない
      throw err;
    }
    return { pipe, token };
  }

  // 始めている途中なら、その終わり（automation.json を書き終えた後）を返す
  function start() {
    if (starting) return starting;
    if (server && info) return Promise.resolve({ ...info });
    starting = doStart().finally(() => { starting = null; });
    return starting;
  }

  // 新しいつながりを断り、今のつながりを全部閉じ、automation.json（自分の pid のときだけ）とソケットのファイルを消す
  async function stop() {
    if (starting) await starting.catch(() => {});
    await shutdown();
  }

  async function shutdown() {
    const srv = server;
    if (!srv) return;
    server = null;
    P.removeAutomationFile(dir, process.pid);
    queue = [];
    if (running && running.cancel) running.cancel();
    const closed = new Promise((resolve) => srv.close(() => resolve()));
    for (const c of conns) c.socket.destroy();
    await closed;
    if (!IS_WIN && info) removeSocketFile(info.pipe);
    info = null;
  }

  return { start, stop, clientCount, inflight, clients };
}

// AI の出力を dir に書く。同じ名前のファイルがあれば「名前 (2).拡張子」「名前 (3).拡張子」… にする（上書きしない）。書いた道を返す。
// name はファイルの名前だけ（フォルダの区切りを含む名前は断る。決めたフォルダの外へ書かないため。設計書 8-7）
async function writeUnique(dir, name, data) {
  if (typeof name !== 'string' || !name || name === '.' || name === '..' || path.basename(name) !== name) {
    throw new Error(`ファイルの名前が正しくありません: ${name}`);
  }
  await fsp.mkdir(dir, { recursive: true });
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  for (let n = 1; n <= UNIQUE_MAX; n++) {
    const file = path.join(dir, n === 1 ? name : `${base} (${n})${ext}`);
    try {
      await fsp.writeFile(file, data, { flag: 'wx' });
      return file;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  throw new Error(`同じ名前のファイルが多すぎて書けません: ${name}`);
}

module.exports = { createAutomationServer, writeUnique };
