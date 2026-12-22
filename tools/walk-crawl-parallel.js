// 操作確認用 HTML の巡回（tools/walk-crawl.js）を、複数の処理で同時に行い、結果を 1 つにまとめる（窓を出さない。jsdom。2026-12-21）。
// 1 つのアプリの巡回に 1 時間前後かかるため、描き終えたアプリをすぐに巡回できるように、場所（画面とステータス）ごとに処理を分ける。
// 親の処理が、見つけた場所の待ち行列を持ち、空いた子の処理に 1 つずつ渡す。子の処理は、渡された場所へ中身で直接戻し、押せる所を全部押す。
// 押して見つけた新しい場所は、巡回せずに親へ渡す（同じ場所は、親が 1 度だけ渡す）。
//
// 動かし方（リポジトリの直下で）:
//   node tools/walk-crawl-parallel.js <操作確認用 HTML の場所> [--design=<画面設計>｜--system=<アプリ>] [--jobs=<処理の数>] [--max=<処理ごとの押す回数の上限。既定 200000>] [--json=<JSON の出力先>]
//   --jobs を付けない時は、空いているメモリ（1 つの処理で約 900 MB）と CPU の数から決める（最大 8）
// 出力と終了コードは tools/walk-crawl.js と同じ。押した順の記録（path）も同じ形で JSON に入る
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { fork } = require('child_process');
const { crawler } = require('./walk-crawl-engine');
const { finalizeRaw } = require('./walk-crawl-merge');

const MB_PER_JOB = 900;

// 同時に動かす処理の数（空いているメモリの 8 割を、1 つの処理の量で割る。CPU の数から 1 を引いた数と 8 を超えない）
function jobsFor(given) {
  if (given) return Math.max(1, Number(given));
  const byMem = Math.floor((os.freemem() / 1024 / 1024) * 0.8 / MB_PER_JOB);
  return Math.max(1, Math.min(os.cpus().length - 1, byMem, 8));
}

// 子の処理: 親から渡された場所を巡回する
function child(file, opts) {
  const c = crawler(fs.readFileSync(file, 'utf8'), { ...opts, found: (base) => process.send({ type: 'found', base }) });
  const idle = () => process.send({ type: 'idle', pressed: c.pressed() });
  process.on('message', async (m) => {
    if (m.type === 'start') { await c.start(); idle(); }
    if (m.type === 'work') { await c.work(m.base); idle(); }
    if (m.type === 'finish') process.send({ type: 'raw', raw: c.raw() }, () => process.exit(0));
  });
  c.begin().then(() => process.send({ type: 'ready' }), (e) => { console.error(e); process.exit(1); });
}

// 親の処理: 子の処理を jobs 個動かし、見つけた場所を空いた子に渡す。全部の子が空いて、待ち行列が空になったら、生データを集めて集計する
function crawlParallel(file, { jobs, only = null, maxPress = 200000, progress = () => {} }) {
  return new Promise((resolve, reject) => {
    const workers = [];
    const idle = new Set();
    const queue = [];
    const seen = new Set();
    const pressed = new Map();
    const raws = [];
    let started = false;
    let finishing = false;
    let done = 0;
    const dispatch = () => {
      for (const w of workers) {
        if (!queue.length) break;
        if (idle.has(w)) { idle.delete(w); w.send({ type: 'work', base: queue.shift() }); }
      }
      if (started && !finishing && !queue.length && idle.size === workers.length) { finishing = true; workers.forEach((w) => w.send({ type: 'finish' })); }
    };
    const timer = setInterval(() => progress({ found: seen.size, done, queue: queue.length, busy: workers.length - idle.size, pressed: [...pressed.values()].reduce((n, x) => n + x, 0) }), 60000);
    for (let i = 0; i < jobs; i++) {
      const w = fork(__filename, ['--child', file, JSON.stringify({ only, maxPress })], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
      w.on('message', (m) => {
        if (m.type === 'ready') { if (i === 0) w.send({ type: 'start' }); else { idle.add(w); dispatch(); } return; }
        if (m.type === 'found') { if (!seen.has(m.base.key)) { seen.add(m.base.key); queue.push(m.base); dispatch(); } return; }
        if (m.type === 'idle') { if (i === 0 && !started) started = true; else done += 1; pressed.set(i, m.pressed); idle.add(w); dispatch(); return; }
        if (m.type === 'raw') { raws.push(m.raw); if (raws.length === jobs) { clearInterval(timer); resolve(finalizeRaw(raws, only)); } }
      });
      w.on('exit', (code) => { if (code && raws.length < jobs) { clearInterval(timer); workers.forEach((x) => x.kill()); reject(new Error(`子の処理 ${i} が終了コード ${code} で止まりました`)); } });
      workers.push(w);
    }
  });
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => (args.find((a) => a.startsWith(`--${n}=`)) || '').slice(n.length + 3);
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('使い方: node tools/walk-crawl-parallel.js <操作確認用 HTML の場所> [--design=<画面設計>｜--system=<アプリ>] [--jobs=<処理の数>] [--max=<押す回数の上限>] [--json=<JSON の出力先>]');
    process.exitCode = 2;
    return;
  }
  if (opt('design') && opt('system')) { console.error('--design と --system は、どちらか 1 つだけを付けてください。'); process.exitCode = 2; return; }
  const { summary, faults } = require('./walk-crawl');
  const only = opt('design') ? { design: opt('design') } : opt('system') ? { system: opt('system') } : null;
  const jobs = jobsFor(opt('jobs'));
  const t0 = Date.now();
  const min = () => ((Date.now() - t0) / 60000).toFixed(1);
  console.error(`処理の数: ${jobs}`);
  const r = await crawlParallel(path.resolve(file), {
    jobs, only, ...(opt('max') ? { maxPress: Number(opt('max')) } : {}),
    progress: (p) => console.error(`${min()} 分: 見つけた場所 ${p.found}・巡回した場所 ${p.done}・待ち ${p.queue}・動いている処理 ${p.busy}・押した回数 ${p.pressed}`),
  });
  if (opt('json')) fs.writeFileSync(path.resolve(opt('json')), JSON.stringify(r, null, 2));
  console.log(summary(r));
  console.log(`かかった時間: ${min()} 分（処理の数 ${jobs}）`);
  process.exitCode = faults(r) ? 1 : 0;
}

if (process.argv[2] === '--child') child(process.argv[3], JSON.parse(process.argv[4]));
else if (require.main === module) main().catch((e) => { console.error(e); process.exitCode = 1; });

module.exports = { crawlParallel, jobsFor };
