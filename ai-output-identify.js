// ai-output-identify.js — 「AI の出力」の直下にある今までの出力ファイルが、どの画面設計・アプリ・システムの出力かを判別する（v2.2.2 の出力ファイルの整理）
//  - 画面設計の HTML と操作確認用 HTML は、中の id で判別する（名前が同じでも、名前を変えた後でも分かる）
//  - PDF・PNG・スイムレーン図は、今のデータから作る出力の名前（ページが渡す catalog）と一致する物が 1 つだけある時に判別する
//  - 同じ名前の別の物の可能性がある時は、判別しない（2 つ以上と一致する・同じ名前の HTML の中に、別の画面設計の id がある・
//    分け先と「旧版」へ移った HTML か、記録ファイルに、同じ名前の別の物の出力がある〔ai-output-namesakes.js〕）
// catalog は [{ name, place: { system, app }, source: { kind, id, output }, part }]。name は番号のないファイルの名前
'use strict';

const path = require('path');
const { readEmbedded } = require('./ai-output-embedded');
const { safeName } = require('./export');

const NUMBER = / \((\d+)\)$/;
const REASONS = {
  ambiguous: '同じ名前の別の画面設計かアプリの出力の可能性があり、判別できません',
  gone: '中に入っている画面設計かシステムが、今のデータにないため、判別できません',
  unknown: '名前が一致する画面設計・アプリ・システムが、今のデータにないため、判別できません',
  unreadable: 'ファイルを読めないため、判別できません',
  blind: '分け先のフォルダを読めないため、同じ名前の別の物の出力でないことを確かめられません',
};

const keyOf = (name) => safeName(name, '').toLowerCase();
const sourceKey = (e) => `${e.source.kind}:${e.source.id}:${e.source.output}:${e.part || ''}`;
// 「名前 (2).pdf」を { plain: '名前.pdf', number: 2 } にする
function splitNumber(name) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  const m = NUMBER.exec(base);
  return m ? { plain: base.slice(0, m.index) + ext, number: Number(m[1]) } : { plain: name, number: 1 };
}

const isText = (v) => typeof v === 'string' && v !== '';
const isEntry = (e) => !!e && isText(e.name) && !!e.place && isText(e.place.system) && (e.place.app === null || isText(e.place.app))
  && !!e.source && ['kind', 'id', 'output'].every((k) => isText(e.source[k])) && (e.part === undefined || isText(e.part));

// 戻り値 readFile(file, name)（直下のファイルの中の id を控える）と、identify(name)（判別する。{ entry, plainName, number } か { reason }）。
// ほかの 5 つ（watchNames・isWatched・readPlaced・addOwner・markUnreadable）は ai-output-namesakes.js が使う
function createIdentifier(catalog) {
  const entries = (Array.isArray(catalog) ? catalog : []).filter(isEntry);
  const byName = new Map();
  entries.forEach((e) => byName.set(keyOf(e.name), [...(byName.get(keyOf(e.name)) || []), e]));
  const htmlOf = (kind, id) => entries.find((e) => e.source.kind === kind && e.source.id === id && e.source.output === (kind === 'design' ? 'html' : 'walkthrough'));
  const inside = new Map(); // ファイルの名前 → 中の id（{ kind, id }）・'unreadable'
  const owners = new Map(); // 番号のない名前 → その名前の出力の持ち主（「design:id」。読めない HTML は '?'）の集まり
  const ownerOf = (e) => `${e.source.kind}:${e.source.id}`;
  const namesOf = (owner) => new Set(entries.filter((e) => ownerOf(e) === owner).map((e) => keyOf(e.name)));
  const hitsOf = (name) => new Map([...(byName.get(keyOf(name)) || []), ...(byName.get(keyOf(splitNumber(name).plain)) || [])].map((e) => [sourceKey(e), e]));
  let watched = new Set(); // 直下のファイルの判別に関係する名前
  let unreadable = false; // 読めない分け先のフォルダがあるか

  function addOwner(name, owner) {
    const key = namesOf(owner).has(keyOf(name)) ? keyOf(name) : keyOf(splitNumber(name).plain);
    owners.set(key, (owners.get(key) || new Set()).add(owner));
  }
  // 名前だけで判別するファイル（HTML のほか）がある時だけ、同じ名前の HTML を調べる
  function watchNames(names) {
    const hits = names.filter((n) => !inside.get(n)).flatMap((n) => [...hitsOf(n).values()]);
    watched = new Set(hits.flatMap((e) => [...namesOf(ownerOf(e))]));
    return watched.size > 0;
  }
  const isWatched = (name) => watched.has(keyOf(name)) || watched.has(keyOf(splitNumber(name).plain));
  async function readPlaced(file, name) {
    const got = await readEmbedded(file).catch(() => 'unreadable');
    if (got === 'unreadable') addOwner(name, '?');
    else if (got) addOwner(name, `${got.kind}:${got.id}`);
  }

  async function readFile(file, name) {
    if (!/\.html?$/i.test(name)) return;
    const got = await readEmbedded(file).catch(() => 'unreadable');
    inside.set(name, got);
    if (got === 'unreadable') addOwner(name, '?');
    else if (got) addOwner(name, `${got.kind}:${got.id}`);
  }

  // 同じ名前の、別の画面設計・アプリの出力があるか
  const hasNamesake = (entry) => [...namesOf(ownerOf(entry))].some((key) => [...(owners.get(key) || [])].some((o) => o !== ownerOf(entry)));

  function identify(name) {
    const { plain, number } = splitNumber(name);
    const found = (entry) => (keyOf(entry.name) === keyOf(name) ? { entry, plainName: name, number: 1 } : { entry, plainName: plain, number });
    const got = inside.get(name);
    if (got === 'unreadable') return { reason: REASONS.unreadable };
    if (got) {
      const entry = htmlOf(got.kind, got.id);
      return entry ? found(entry) : { reason: REASONS.gone };
    }
    const hits = hitsOf(name);
    if (!hits.size) return { reason: REASONS.unknown };
    const [entry] = hits.values();
    if (hits.size > 1 || hasNamesake(entry)) return { reason: REASONS.ambiguous };
    return unreadable ? { reason: REASONS.blind } : found(entry);
  }
  return { readFile, identify, watchNames, isWatched, readPlaced, addOwner, markUnreadable: () => { unreadable = true; } };
}

module.exports = { createIdentifier, sourceKey };
