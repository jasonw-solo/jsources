/**
 * 橙果短剧 — MarcoMovie 桌面端 preview 脚本源（preview 订阅通道专用）
 *
 * 与 chengguo-win.js 的差异：单请求超时 8s、单方法预算 11s（慢网络下不空列表）。
 *
 * 桌面端 req 是 async，返回 Promise<{code,url,headers,content}>（js_source_host.dart:1034），
 * 宿主会 await 脚本方法的返回值，因此这里全部 async/await。
 * 站点结构与页面字段说明见 chengguo-spider.js（Android 同步版）。
 */

var CG_VERSION = '1.2.2';
// 主域 chengguodj.com 实测首页 8~22s（同一份 312KB SSR 页面，常见直接超时）；
// m 子域是同一后端的移动版，首页 2.8s、分类 1.9~4.5s、详情 2.1~3.4s、播放 2.2~2.3s，
// Nuxt 数据结构与主域一致，因此默认走 m 子域。
var CG_ORIGIN = 'https://m.chengguodj.com';
// 桌面端单次调用预算 12s；单请求 5s + 并发双路（同 URL 冗余重试）+ BT_BUDGET 兜底。
var CG_TIMEOUT = 8000;
var CG_BUDGET = 11000;
var CG_DEAD = 0;
var CG_HOME_TTL = 120000;
var CG_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  + ' (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
var CG_MAIN = '橙果短剧';
var CG_MAX_ITEMS = 60;
var CG_MAX_EPISODES = 200;

var CG_CATEGORIES = [
  { id: 'cg:yuanchuang', name: '橙果原创', slug: 'yuanchuang' },
  { id: 'cg:aiduanju', name: 'AI短剧', slug: 'aiduanju' },
  { id: 'cg:manju', name: 'AI漫剧', slug: 'manju' },
  { id: 'cg:mogai', name: 'AI魔改', slug: 'mogai' }
];

var CG_HOME_HTML = '';
var CG_HOME_AT = 0;

var CG_GLOBAL = typeof globalThis !== 'undefined'
  ? globalThis
  : (function () { return this; })();

function cgLog(msg) {
  try {
    if (typeof log === 'function') log('[chengguo] ' + msg);
  } catch (e) { /* 忽略 */ }
}

function cgNow() { return (new Date()).getTime(); }

function cgBegin() { CG_DEAD = cgNow() + CG_BUDGET; }

// 剩余预算内可等待的时间；不足 500ms 直接放弃，别再发新请求。
function cgWait(want) {
  var left = CG_DEAD ? CG_DEAD - cgNow() : CG_BUDGET;
  var cap = want && want < left ? want : left;
  return cap >= 500 ? cap : 0;
}

function cgClip(value, max) {
  if (value === undefined || value === null) return '';
  var text = String(value).replace(/^\s+|\s+$/g, '').replace(/\s+/g, ' ');
  if (!text) return '';
  return text.length > max ? text.substring(0, max) : text;
}

function cgNum(value) {
  if (value === undefined || value === null || value === '') return undefined;
  var n = Number(value);
  return isFinite(n) ? n : undefined;
}

function cgIsArray(value) {
  return Object.prototype.toString.call(value) === '[object Array]';
}

function cgHostFn() {
  var fn = null;
  try {
    if (typeof req === 'function') fn = req;
  } catch (e) { fn = null; }
  if (!fn) {
    try {
      if (typeof request === 'function') fn = request;
    } catch (e) { fn = null; }
  }
  return fn;
}

async function cgFetch(url, init) {
  var fn = cgHostFn();
  if (!fn) return { code: 0, body: '' };
  var opts = init || {};
  var headers = opts.headers || {};
  headers['User-Agent'] = headers['User-Agent'] || CG_UA;
  headers['Referer'] = headers['Referer'] || (CG_ORIGIN + '/');
  headers.Accept = headers.Accept || 'text/html,application/xhtml+xml';
  opts.headers = headers;
  opts.method = opts.method || 'GET';
  var wait = cgWait(opts.timeout || CG_TIMEOUT);
  if (!wait) return { code: 0, body: '' };
  opts.timeout = wait;
  var raw = null;
  try {
    raw = await fn(url, opts);
  } catch (e) {
    cgLog('请求异常 ' + e);
    return { code: 0, body: '' };
  }
  var code = 0;
  if (raw && typeof raw === 'object') {
    var n = Number(raw.code);
    code = isFinite(n) ? n : 0;
    if (typeof raw.content === 'string') raw = raw.content;
    else if (typeof raw.body === 'string') raw = raw.body;
    else raw = '';
  }
  return { code: code, body: typeof raw === 'string' ? raw : '' };
}

// 上游首页约 312KB，慢网络下单次可能 6~7s，且约一半请求直接超时。
// 并发发 2 路取先成功者，最多 2 轮；总耗时仍由 CG_BUDGET 兜底。
function cgFirstBody(path) {
  return new Promise(function (resolve) {
    var total = 2;
    var left = total;
    var settled = false;
    function finish(body) {
      if (settled) return;
      settled = true;
      resolve(body || '');
    }
    for (var i = 0; i < total; i++) {
      (function () {
        cgFetch(CG_ORIGIN + path).then(function (res) {
          if (res && res.body && !settled) { finish(res.body); return; }
          left -= 1;
          if (left === 0) finish('');
        }, function () {
          left -= 1;
          if (left === 0) finish('');
        });
      })();
    }
  });
}

async function cgPage(path) {
  for (var round = 0; round < 2; round++) {
    if (!cgWait(CG_TIMEOUT)) break;
    var body = await cgFirstBody(path);
    if (body) return body;
  }
  return '';
}

async function cgHomePage() {
  if (CG_HOME_HTML && cgNow() - CG_HOME_AT < CG_HOME_TTL) return CG_HOME_HTML;
  var html = await cgPage('/');
  if (html) {
    CG_HOME_HTML = html;
    CG_HOME_AT = cgNow();
  }
  return html;
}

var CG_NUXT_RE = /<script[^>]*\bid="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i;
var CG_WRAP = /^(ShallowReactive|Reactive|Ref)$/;

// Nuxt 的 devalue 结构是「数组 + 下标引用」，这里按下标还原成普通对象。
function cgReadNuxt(html) {
  var m = CG_NUXT_RE.exec(String(html || ''));
  if (!m) return null;
  var data = null;
  try {
    data = JSON.parse(m[1]);
  } catch (e) {
    return null;
  }
  if (!cgIsArray(data)) return null;
  var memoIdx = [];
  var memoVal = [];

  function parse(i, depth) {
    if (typeof i !== 'number') return i;
    if (depth > 16) return undefined;
    for (var k = 0; k < memoIdx.length; k++) {
      if (memoIdx[k] === i) return memoVal[k];
    }
    var v = data[i];
    if (v === null || typeof v !== 'object') return v;
    var slot = memoIdx.length;
    memoIdx.push(i);
    memoVal.push(undefined);
    if (cgIsArray(v)) {
      if (v.length === 2 && typeof v[0] === 'string' && CG_WRAP.test(v[0])) {
        var wrapped = parse(v[1], depth + 1);
        memoVal[slot] = wrapped;
        return wrapped;
      }
      var arr = [];
      memoVal[slot] = arr;
      for (var a = 0; a < v.length; a++) arr.push(parse(v[a], depth + 1));
      return arr;
    }
    var obj = {};
    memoVal[slot] = obj;
    for (var key in v) {
      if (!Object.prototype.hasOwnProperty.call(v, key)) continue;
      obj[key] = parse(v[key], depth + 1);
    }
    return obj;
  }

  var start = 0;
  if (data[1] && typeof data[1] === 'object' && typeof data[1].data === 'number') {
    start = data[1].data;
  }
  return parse(start, 0);
}

function cgDataKind(v) {
  if (!v || typeof v !== 'object' || cgIsArray(v)) return 0;
  // 播放页同时带作品详情与 media，media 更具体，优先命中。
  if (v.media && typeof v.media === 'object') return 4;
  if (v.slug && cgIsArray(v.episodes)) return 3;
  // 分类页同时带 hot 与 items，items+pagination 才是列表本身，先判定。
  if (cgIsArray(v.items) && v.pagination) return 2;
  if (v.hot || v.featured || v.freshest || cgIsArray(v.channel_sections)) return 1;
  return 0;
}

// 页面数据挂在 payload 某个节点下（payload[x].data）；平铺的 payload 自身也要参与比较，
// 否则分类页会被 payload 里的 hot 块顶掉。详情页带「相关作品」列表，按字段专属度排序。
function cgFindData(payload) {
  if (!payload || typeof payload !== 'object') return null;
  var best = payload;
  var bestKind = cgDataKind(payload);
  for (var key in payload) {
    if (!Object.prototype.hasOwnProperty.call(payload, key)) continue;
    var v = payload[key];
    if (!v || typeof v !== 'object') continue;
    var cand = v.data && typeof v.data === 'object' ? v.data : v;
    var kind = cgDataKind(cand);
    if (kind > bestKind) {
      best = cand;
      bestKind = kind;
    }
    if (bestKind === 4) break;
  }
  return bestKind ? best : null;
}

async function cgPayload(path) {
  var html = await cgPage(path);
  if (!html) return null;
  var payload = cgReadNuxt(html);
  if (!payload) {
    cgLog('页面无 __NUXT_DATA__ ' + path.split('?')[0]);
    return null;
  }
  return cgFindData(payload);
}

function cgRemarks(row) {
  var total = cgNum(row.total_episode_count);
  var published = cgNum(row.published_episode_count);
  var status = row.serial_status;
  if (status === 'finished' || status === 'completed') {
    var done = total !== undefined ? total : published;
    return done !== undefined ? '全' + done + '集' : '已完结';
  }
  if (published !== undefined && published > 0) return '更新至' + published + '集';
  if (total !== undefined && total > 0) return '共' + total + '集';
  return '';
}

function cgTags(row) {
  var tags = [];
  if (row.channel && typeof row.channel.name === 'string') {
    var name = cgClip(row.channel.name, 20);
    if (name) tags.push(name);
  }
  if (cgIsArray(row.tags)) {
    for (var i = 0; i < row.tags.length && tags.length < 8; i++) {
      var item = row.tags[i];
      var tag = cgClip(item && item.name, 20);
      if (tag && tags.indexOf(tag) === -1) tags.push(tag);
    }
  }
  return tags;
}

function cgItem(row) {
  if (!row || typeof row !== 'object') return null;
  var slug = cgClip(row.slug, 128);
  var title = cgClip(row.title, 200);
  if (!slug || !title) return null;
  var vod = { vod_id: slug, vod_name: title };
  var remarks = cgRemarks(row);
  if (remarks) vod.vod_remarks = remarks;
  var tags = cgTags(row);
  if (tags.length) vod.vod_tag_name = tags.join(' ');
  return vod;
}

function cgItemsOf(data, limit) {
  var out = [];
  if (!data) return out;
  var seen = {};
  var groups = [data.hot, data.featured, data.freshest];
  if (cgIsArray(data.channel_sections)) {
    for (var s = 0; s < data.channel_sections.length; s++) {
      groups.push(data.channel_sections[s]);
    }
  }
  for (var g = 0; g < groups.length; g++) {
    var sec = groups[g];
    if (!sec || !cgIsArray(sec.items)) continue;
    for (var i = 0; i < sec.items.length; i++) {
      var vod = cgItem(sec.items[i]);
      if (!vod || seen[vod.vod_id]) continue;
      seen[vod.vod_id] = 1;
      out.push(vod);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

function cgSlugOf(tid) {
  var id = tid === undefined || tid === null ? '' : String(tid);
  if (id.indexOf('cg:') === 0) id = id.substring(3);
  id = id.replace(/^\/+|\/+$/g, '');
  if (!/^[a-z0-9-]{1,32}$/i.test(id)) return '';
  return id;
}

function cgEpisodeLabel(number, title, index) {
  var n = cgNum(number);
  var label = n !== undefined && n > 0 ? String(n) : String(index + 1);
  var text = '第' + label + '集';
  var extra = cgClip(title, 40);
  // 上游分集标题本身就是「第N集」，避免拼成「第1集 第1集」。
  if (extra && extra !== label && !new RegExp('^第?' + label + '[集话期]$').test(extra)) {
    text = text + ' ' + extra;
  }
  return text.replace(/[#$]/g, ' ');
}

async function cgDetailOne(slug) {
  var data = await cgPayload('/drama/' + slug);
  if (!data) return null;
  var vod = cgItem(data);
  if (!vod) return null;
  var intro = cgClip(data.intro || data.description, 800);
  if (intro) vod.vod_content = intro;
  if (data.is_original) vod.vod_remarks = (vod.vod_remarks ? vod.vod_remarks + ' · ' : '') + '原创';
  var eps = [];
  if (cgIsArray(data.episodes)) {
    for (var i = 0; i < data.episodes.length && eps.length < CG_MAX_EPISODES; i++) {
      var row = data.episodes[i];
      if (!row || typeof row !== 'object') continue;
      var number = cgNum(row.number);
      if (number === undefined || number <= 0) continue;
      eps.push(cgEpisodeLabel(number, row.title, eps.length) + '$' + slug + '|' + number);
    }
  }
  if (eps.length) {
    vod.vod_play_from = CG_MAIN;
    vod.vod_play_url = eps.join('#');
  }
  return vod;
}

async function cgDetail(ids) {
  var list = [];
  var parts = String(ids === undefined || ids === null ? '' : ids).split(',');
  for (var i = 0; i < parts.length; i++) {
    var slug = cgClip(parts[i], 128);
    if (!/^[a-z0-9-]{1,128}$/i.test(slug)) continue;
    var vod = await cgDetailOne(slug);
    if (vod) list.push(vod);
  }
  return { list: list };
}

async function cgPlay(id) {
  var parts = String(id === undefined || id === null ? '' : id).split('|');
  var slug = cgClip(parts[0], 128);
  var number = cgClip(parts[1], 8).replace(/[^0-9]/g, '');
  if (!/^[a-z0-9-]{1,128}$/i.test(slug)) {
    return { parse: 0, jx: 0, url: '', msg: '作品标识不合法' };
  }
  if (!number) return { parse: 0, jx: 0, url: '', msg: '分集标识不合法' };
  var data = await cgPayload('/play/' + slug + '/' + number);
  if (!data || !data.media || typeof data.media !== 'object') {
    return { parse: 0, jx: 0, url: '', msg: '播放页读取失败' };
  }
  var url = typeof data.media.source_url === 'string' ? data.media.source_url : '';
  if (!/^https:\/\//i.test(url)) {
    return { parse: 0, jx: 0, url: '', msg: '当前分集暂无可播放地址' };
  }
  return {
    parse: 0,
    jx: 0,
    url: url,
    header: { 'User-Agent': CG_UA, 'Referer': CG_ORIGIN + '/' }
  };
}

async function cgHome() {
  var cls = [];
  var seen = {};
  try {
    var data = cgFindData(cgReadNuxt(await cgHomePage()));
    if (data && cgIsArray(data.channel_sections)) {
      for (var i = 0; i < data.channel_sections.length; i++) {
        var sec = data.channel_sections[i];
        if (!sec || typeof sec !== 'object') continue;
        var route = cgSlugOf(sec.route);
        var name = cgClip(sec.name, 20);
        if (!route || !name || seen[route]) continue;
        seen[route] = 1;
        cls.push({ type_id: 'cg:' + route, type_name: name });
      }
    }
  } catch (e) { /* 频道取失败时用内置表 */ }
  if (!cls.length) {
    for (var j = 0; j < CG_CATEGORIES.length; j++) {
      cls.push({ type_id: CG_CATEGORIES[j].id, type_name: CG_CATEGORIES[j].name });
    }
  }
  return { class: cls, filters: {} };
}

async function cgHomeVod() {
  var data = cgFindData(cgReadNuxt(await cgHomePage()));
  if (!data) return { list: [] };
  return { list: cgItemsOf(data, CG_MAX_ITEMS) };
}

async function cgCategory(tid, pg) {
  var page = parseInt(pg, 10);
  if (!isFinite(page) || page < 1) page = 1;
  var slug = cgSlugOf(tid);
  if (!slug) return { list: [], page: page, pagecount: page, limit: 0 };
  var path = page <= 1 ? '/' + slug : '/' + slug + '/page-' + page;
  var data = await cgPayload(path);
  if (!data) return { list: [], page: page, pagecount: page, limit: 0 };
  var list = [];
  if (cgIsArray(data.items)) {
    for (var i = 0; i < data.items.length && list.length < CG_MAX_ITEMS; i++) {
      var vod = cgItem(data.items[i]);
      if (vod) list.push(vod);
    }
  }
  var totalPages = data.pagination && cgNum(data.pagination.total_pages);
  var pagecount = page;
  if (totalPages !== undefined && totalPages > 0) pagecount = totalPages;
  else if (data.pagination && data.pagination.next_route) pagecount = page + 1;
  return { list: list, page: page, pagecount: pagecount, limit: list.length };
}

async function cgSearch(wd, quick, pg) {
  var page = parseInt(pg, 10);
  if (!isFinite(page) || page < 1) page = 1;
  return { list: [], page: page, pagecount: page, limit: 0, msg: '该站不支持搜索' };
}

function cgToString(value) {
  try {
    return JSON.stringify(value);
  } catch (e) {
    return '{"list":[]}';
  }
}

function cgUseHost(host) {
  if (typeof host === 'string' && /^https:\/\//i.test(host)) {
    CG_ORIGIN = host.replace(/\/+$/, '');
    CG_HOME_HTML = '';
    CG_HOME_AT = 0;
    return true;
  }
  return false;
}

function init(cfg) {
  try {
    var ext = cfg && typeof cfg === 'object' && cfg.ext !== undefined ? cfg.ext : cfg;
    if (ext && typeof ext === 'object') {
      cgUseHost(ext.host);
    } else if (typeof ext === 'string' && ext) {
      var obj = JSON.parse(ext);
      if (obj && typeof obj === 'object') cgUseHost(obj.host);
    }
  } catch (e) { /* ext 不是 JSON 时忽略 */ }
  return '';
}

async function homeContent(filter) { cgBegin(); return cgToString(await cgHome()); }
async function home(filter) { return homeContent(filter); }
async function homeVod() { cgBegin(); return cgToString(await cgHomeVod()); }
async function categoryContent(tid, pg, filter, extend) { cgBegin(); return cgToString(await cgCategory(tid, pg)); }
async function detailContent(ids) { cgBegin(); return cgToString(await cgDetail(ids)); }
async function searchContent(wd, quick, pg) { cgBegin(); return cgToString(await cgSearch(wd, quick, pg)); }
async function playerContent(flag, id) { cgBegin(); return cgToString(await cgPlay(id)); }

async function category(tid, pg, filter, extend) { return categoryContent(tid, pg, filter, extend); }
async function detail(ids) { return detailContent(ids); }
async function search(wd, quick, pg) { return searchContent(wd, quick, pg); }
async function play(flag, id) { return playerContent(flag, id); }

var CG_SPIDER = {
  init: init, home: home, homeContent: homeContent, homeVod: homeVod,
  category: category, categoryContent: categoryContent,
  detail: detail, detailContent: detailContent,
  search: search, searchContent: searchContent,
  play: play, playerContent: playerContent
};

if (typeof module !== 'undefined' && module && typeof module === 'object') {
  try { module.exports = CG_SPIDER; } catch (e) { /* 隔离环境忽略 */ }
}
if (typeof globalThis !== 'undefined') {
  try { globalThis.__JS_SPIDER__ = CG_SPIDER; } catch (e) { /* 忽略 */ }
}
try {
  if (typeof __jsEvalReturn === 'function') {
    __jsEvalReturn(function () { return CG_SPIDER; });
  }
} catch (e) { /* 非 CatVod 环境忽略 */ }

CG_GLOBAL.init = init;
CG_GLOBAL.homeContent = homeContent;
CG_GLOBAL.home = home;
CG_GLOBAL.homeVod = homeVod;
CG_GLOBAL.categoryContent = categoryContent;
CG_GLOBAL.detailContent = detailContent;
CG_GLOBAL.searchContent = searchContent;
CG_GLOBAL.playerContent = playerContent;