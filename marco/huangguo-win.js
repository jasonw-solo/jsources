/**
 * 黄果短剧 — MarcoMovie 桌面端（Windows / iOS / macOS）async 脚本源
 *
 * 与 huangguo-spider.js 的区别（2026-12-24 在 MarcoMovie 源码核实）：
 *   flutter/lib/core/js_source_host.dart:1034
 *     globalThis.req = async (url, options) => JSON.parse(await sendMessage('request', ...))
 *   桌面端 req() 返回 Promise<{code, url, headers, content}>，同步写法拿到的是 Promise
 *   对象，取不到 content，首页/分类必然为空（界面显示「没有符合筛选条件的影片」）。
 *   桌面端宿主会 await 脚本方法的返回值（js_source_host.dart:990-997），因此这里全部用
 *   async/await，并对多条线路做分批并发探测（单次调用预算 12s，串行 40 条必然超）。
 *
 * Android 端不要用这个文件：android bootstrap.js 的 req 是同步函数，await 无法推进。
 * Android 用 huangguo-spider.js（同步版）。
 */

var HG_VERSION = '1.2.2';
// 线路取自发布页 https://huang-guo.pages.dev/ 的 publish.js：19 个子域 x 2 个主域 + 2 条 CloudFront。
// 发布页写明不保证每条都通，但域名会轮换，所以全部内置：默认从第 1 条起分批竞速，
// 用户也可以用 ext.host 指定任意一条（指定的排到首位，其余保留兜底）。
var HG_HOSTS = [
  'https://thu.urmzmurai.cc',
  'https://pku.urmzmurai.cc',
  'https://fdu.urmzmurai.cc',
  'https://sjtu.urmzmurai.cc',
  'https://zju.urmzmurai.cc',
  'https://nju.urmzmurai.cc',
  'https://xmu.urmzmurai.cc',
  'https://sysu.urmzmurai.cc',
  'https://whu.urmzmurai.cc',
  'https://jlu.urmzmurai.cc',
  'https://scu.urmzmurai.cc',
  'https://ruc.urmzmurai.cc',
  'https://bnu.urmzmurai.cc',
  'https://nku.urmzmurai.cc',
  'https://tju.urmzmurai.cc',
  'https://sdu.urmzmurai.cc',
  'https://hust.urmzmurai.cc',
  'https://xjtu.urmzmurai.cc',
  'https://hit.urmzmurai.cc',
  'https://thu.neczdwfwj.cc',
  'https://pku.neczdwfwj.cc',
  'https://fdu.neczdwfwj.cc',
  'https://sjtu.neczdwfwj.cc',
  'https://zju.neczdwfwj.cc',
  'https://nju.neczdwfwj.cc',
  'https://xmu.neczdwfwj.cc',
  'https://sysu.neczdwfwj.cc',
  'https://whu.neczdwfwj.cc',
  'https://jlu.neczdwfwj.cc',
  'https://scu.neczdwfwj.cc',
  'https://ruc.neczdwfwj.cc',
  'https://bnu.neczdwfwj.cc',
  'https://nku.neczdwfwj.cc',
  'https://tju.neczdwfwj.cc',
  'https://sdu.neczdwfwj.cc',
  'https://hust.neczdwfwj.cc',
  'https://xjtu.neczdwfwj.cc',
  'https://hit.neczdwfwj.cc',
  'https://d2f1636icqru0f.cloudfront.net',
  'https://d2prlw64zv3q3a.cloudfront.net'
];
var HG_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  + ' (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
// 桌面端单次脚本调用预算 12s（js_source_host.dart:232）。
// 上游抖动时单请求 3s 太短，放宽到 5s；再用 HG_BUDGET 兜住整个方法，
// 免得慢源把总耗时拖过预算被宿主掐断（那样连空列表都返回不了）。
var HG_TIMEOUT = 5000;
var HG_BUDGET = 10500;
var HG_DEAD = 0;
var HG_BATCH = 6;
var HG_PAGE_SIZE = 20;
var HG_CACHE_TTL = 300000;
var HG_HOST_HINT = '';

var HG_MAIN = '黄果短剧';
var HG_CACHE = {};
var HG_CATEGORIES = null;
var HG_CATEGORIES_AT = 0;

var HG_GLOBAL = typeof globalThis !== 'undefined'
  ? globalThis
  : (function () { return this; })();

function hgLog(msg) {
  try {
    if (typeof log === 'function') log('[huangguo] ' + msg);
  } catch (e) { /* 忽略 */ }
}

function hgNow() {
  return (new Date()).getTime();
}

function hgBegin() { HG_DEAD = hgNow() + HG_BUDGET; }

// 剩余预算内可等待的时间；不足 500ms 直接放弃，别再发新请求。
function hgWait(want) {
  var left = HG_DEAD ? HG_DEAD - hgNow() : HG_BUDGET;
  var cap = want && want < left ? want : left;
  return cap >= 500 ? cap : 0;
}

function hgText(value, max) {
  if (value === undefined || value === null) return '';
  var text = String(value).replace(/^\s+|\s+$/g, '');
  if (!text) return '';
  return text.length > max ? text.substring(0, max) : text;
}

function hgNum(value) {
  if (value === undefined || value === null || value === '') return undefined;
  var n = Number(value);
  return isFinite(n) ? n : undefined;
}

function hgInt(value, fallback) {
  var n = parseInt(value, 10);
  return isFinite(n) && n > 0 ? n : fallback;
}

function hgIsArray(value) {
  return Object.prototype.toString.call(value) === '[object Array]';
}

function hgPlain(value, max) {
  var text = hgText(value, max || 5000);
  if (!text) return '';
  text = text.replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
  return text.replace(/[ \t]+/g, ' ').replace(/^\s+|\s+$/g, '');
}

function hgTags(value) {
  var out = [];
  if (hgIsArray(value)) {
    for (var i = 0; i < value.length; i++) {
      var name = typeof value[i] === 'string' ? hgText(value[i], 30) : '';
      if (name && out.indexOf(name) === -1) out.push(name);
      if (out.length >= 8) break;
    }
  } else if (typeof value === 'string') {
    var parts = value.split(',');
    for (var j = 0; j < parts.length; j++) {
      var tag = hgText(parts[j], 30);
      if (tag && out.indexOf(tag) === -1) out.push(tag);
      if (out.length >= 8) break;
    }
  }
  return out;
}

function hgHostFn() {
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

// 桌面端 req 返回 {code, url, headers, content}；兼容直接返回字符串的老宿主。
async function hgReq(url, options) {
  var fn = hgHostFn();
  if (!fn) {
    hgLog('宿主未提供 req()，无法联网');
    return '';
  }
  var opts = options || {};
  var headers = opts.headers || {};
  headers['User-Agent'] = headers['User-Agent'] || HG_UA;
  opts.headers = headers;
  opts.method = opts.method || 'GET';
  var wait = hgWait(opts.timeout || HG_TIMEOUT);
  if (!wait) return '';
  opts.timeout = wait;
  var raw = null;
  try {
    raw = await fn(url, opts);
  } catch (e) {
    hgLog('请求异常 ' + e);
    return '';
  }
  if (raw && typeof raw === 'object') {
    var code = hgNum(raw.code);
    if (code !== undefined && code >= 400) return '';
    if (typeof raw.content === 'string') raw = raw.content;
    else if (typeof raw.body === 'string') raw = raw.body;
    else if (typeof raw.data === 'string') raw = raw.data;
    else raw = '';
  }
  return typeof raw === 'string' ? raw : '';
}

async function hgJson(url, init) {
  var body = await hgReq(url, init);
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch (e) {
    return null;
  }
}

// 上次成功的线路先单独试一次（常态只发一个请求），再按 HG_BATCH 路一批并发竞速；
// 批间受 HG_BUDGET 约束，只有 status=1 的响应才算命中，避免把错误页当内容。
async function hgApi(path, init) {
  var i;
  if (HG_HOST_HINT) {
    var warm = await hgJson(HG_HOST_HINT + path, init);
    if (warm) {
      if (Number(warm.status) === 1) return warm.data || {};
      if (hgGone(warm)) return null;
    }
  }
  var order = [];
  for (i = 0; i < HG_HOSTS.length; i++) {
    if (!HG_HOST_HINT || HG_HOSTS[i] !== HG_HOST_HINT) order.push(HG_HOSTS[i]);
  }
  var lastMsg = '';
  for (var at = 0; at < order.length; at += HG_BATCH) {
    if (!hgWait()) break;
    var batch = [];
    for (i = at; i < at + HG_BATCH && i < order.length; i++) {
      batch.push({ host: order[i], p: hgJson(order[i] + path, init) });
    }
    var results = null;
    try {
      results = await Promise.all(batch.map(function (x) { return x.p; }));
    } catch (e) {
      results = null;
    }
    if (!results) continue;
    for (i = 0; i < results.length; i++) {
      var obj = results[i];
      if (!obj) continue;
      if (Number(obj.status) === 1) {
        HG_HOST_HINT = batch[i].host;
        return obj.data || {};
      }
      if (hgGone(obj)) return null;
      lastMsg = hgText(obj.msg, 60) || lastMsg;
    }
  }
  if (lastMsg) hgLog('上游失败 ' + path.split('?')[0] + ' ' + lastMsg);
  return null;
}

// 上游明确说资源不存在/已下架时换线路也没用，直接结束。
function hgGone(obj) {
  return /不存在|无效|不可播放|已下架|已下线/.test(hgText(obj && obj.msg, 60));
}

function hgVod(row) {
  if (!row || row.id === undefined || row.id === null) return null;
  var name = hgText(row.title, 200);
  if (!name) return null;
  var vod = { vod_id: String(row.id), vod_name: name };
  var total = hgNum(row.episode_count);
  var finished = row.is_finished === true || Number(row.is_finished) === 1;
  if (total !== undefined && total > 0) {
    vod.vod_remarks = (finished ? '全' : '更新至') + total + '集';
  }
  var desc = hgPlain(row.desc || row.description, 5000);
  if (desc) vod.vod_content = desc;
  var score = hgNum(row.score);
  if (score !== undefined && score > 0) vod.vod_douban_score = String(score);
  var tags = hgTags(row.tags);
  if (tags.length) vod.vod_class = tags.join(',');
  if (typeof row.duration === 'number' && row.duration > 0) {
    vod.vod_duration = String(row.duration);
  }
  return vod;
}

function hgItems(data) {
  var out = [];
  if (!data || !hgIsArray(data.items)) return out;
  for (var i = 0; i < data.items.length; i++) {
    var vod = hgVod(data.items[i]);
    if (vod) out.push(vod);
  }
  return out;
}

function hgPageInfo(page, data, count) {
  var pagination = data && data.pagination ? data.pagination : null;
  var pages = hgNum(pagination && pagination.pages);
  if (pages !== undefined && pages > 0) {
    return { pagecount: pages, total: hgNum(pagination.total) };
  }
  var total = hgNum(pagination && pagination.total);
  var size = hgNum(pagination && pagination.size) || HG_PAGE_SIZE;
  if (total !== undefined && total > 0) {
    return { pagecount: Math.ceil(total / size), total: total };
  }
  return { pagecount: count >= HG_PAGE_SIZE ? page + 1 : page, total: undefined };
}

var HG_HIDDEN_ROUTES = { 'ai-mogai': 1, 'ai-huanlian': 1 };

async function hgCategories() {
  var now = hgNow();
  if (HG_CATEGORIES && now - HG_CATEGORIES_AT < HG_CACHE_TTL) return HG_CATEGORIES;
  var data = await hgApi('/api/site/categories/video');
  var list = [];
  var visible = [];
  if (data && hgIsArray(data.items)) {
    for (var i = 0; i < data.items.length; i++) {
      var row = data.items[i];
      var route = hgText(row && row.route, 64);
      var label = hgText(row && row.name, 30);
      if (!route || !label || !/^[a-z0-9-]+$/i.test(route)) continue;
      list.push({ type_id: 'c_' + route, type_name: label });
      if (!HG_HIDDEN_ROUTES[route]) visible.push({ type_id: 'c_' + route, type_name: label });
    }
  }
  if (visible.length) list = visible;
  HG_CATEGORIES = list;
  HG_CATEGORIES_AT = now;
  return list;
}

async function hgHome() {
  var cls = [
    { type_id: 'latest', type_name: '最新上架' },
    { type_id: 'recommends', type_name: '为你推荐' }
  ];
  var extra = await hgCategories();
  for (var i = 0; i < extra.length; i++) cls.push(extra[i]);
  return { class: cls, filters: {} };
}

async function hgHomeVod() {
  var data = await hgApi('/api/home/latest?page=1');
  return { list: hgItems(data) };
}

async function hgCategory(tid, pg) {
  var page = hgInt(pg, 1);
  var id = tid === undefined || tid === null ? '' : String(tid);
  var path = '';
  if (id === 'latest') path = '/api/home/latest?page=' + page;
  else if (id === 'recommends') path = '/api/home/recommends?page=' + page;
  else if (id.indexOf('c_') === 0) {
    var route = id.substring(2);
    if (!/^[a-z0-9-]{1,64}$/i.test(route)) {
      return { list: [], page: page, pagecount: page, limit: 0, total: 0 };
    }
    path = '/api/videos/category/' + route + '?page=' + page;
  } else {
    return { list: [], page: page, pagecount: page, limit: 0, total: 0 };
  }
  var data = await hgApi(path);
  var list = hgItems(data);
  var info = hgPageInfo(page, data, list.length);
  var result = { list: list, page: page, pagecount: info.pagecount, limit: list.length };
  if (info.total !== undefined) result.total = info.total;
  return result;
}

function hgPlayUrl(id, episodes) {
  var parts = [];
  for (var i = 0; i < episodes.length; i++) {
    var ep = episodes[i];
    if (!ep || typeof ep !== 'object') continue;
    var num = hgNum(ep.ep_num);
    if (num === undefined || num < 0) continue;
    var label = hgText(ep.title, 40) || ('第' + num + '集');
    label = label.replace(/[#$]/g, ' ');
    var locked = Number(ep.status) !== 1 ? '1' : '0';
    parts.push(label + '$' + id + '|' + num + '|' + locked);
  }
  return parts.join('#');
}

async function hgDetail(ids) {
  var list = [];
  var parts = String(ids === undefined || ids === null ? '' : ids).split(',');
  for (var i = 0; i < parts.length; i++) {
    var id = hgText(parts[i], 40).replace(/[^0-9]/g, '');
    if (!id) continue;
    var data = await hgApi('/api/videos/' + id);
    if (!data) continue;
    var vod = hgVod(data) || { vod_id: id, vod_name: id };
    var actors = hgTags(data.actors);
    if (actors.length) vod.vod_actor = actors.join(',');
    var episodes = hgIsArray(data.episodes) ? data.episodes : [];
    var playUrl = hgPlayUrl(id, episodes);
    if (playUrl) {
      vod.vod_play_from = HG_MAIN;
      vod.vod_play_url = playUrl;
    }
    list.push(vod);
  }
  return { list: list };
}

async function hgSearch(wd, quick, pg) {
  var word = hgText(wd, 100);
  var page = hgInt(pg, 1);
  if (!word) return { list: [], page: page, pagecount: page, limit: 0, total: 0 };
  var data = await hgApi('/api/search?q=' + encodeURIComponent(word) + '&page=' + page);
  var list = hgItems(data);
  var info = hgPageInfo(page, data, list.length);
  var result = { list: list, page: page, pagecount: info.pagecount, limit: list.length };
  if (info.total !== undefined) result.total = info.total;
  return result;
}

async function hgPlayer(flag, id) {
  var parts = String(id === undefined || id === null ? '' : id).split('|');
  var mediaId = parts[0] || '';
  var epNum = parts[1] || '';
  if (parts[2] === '1') return { parse: 0, jx: 0, url: '', msg: '该分集当前不可播放' };
  if (!/^\d+$/.test(mediaId) || !/^\d+$/.test(epNum)) {
    return { parse: 0, jx: 0, url: '' };
  }
  var path = '/api/videos/' + mediaId + '/episodes/' + epNum + '/playback';
  var data = await hgApi(path, {
    method: 'POST',
    body: '{}',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' }
  });
  var streams = data && data.streams ? data.streams : null;
  var url = streams && typeof streams.main === 'string' ? streams.main : '';
  if (!/^https:\/\//i.test(url)) {
    hgLog('未取到播放地址 ' + mediaId + '#' + epNum);
    return { parse: 0, jx: 0, url: '', msg: '当前分集暂无可用地址' };
  }
  return { parse: 0, jx: 0, url: url, header: { 'User-Agent': HG_UA } };
}

function hgToString(value) {
  try {
    return JSON.stringify(value);
  } catch (e) {
    return '{"list":[]}';
  }
}

function hgUseHost(host) {
  if (typeof host === 'string' && /^https:\/\//i.test(host)) {
    var base = host.replace(/\/+$/, '');
    if (HG_HOSTS.indexOf(base) < 0) HG_HOSTS.unshift(base);
    HG_HOST_HINT = base;
    HG_CATEGORIES = null;
    return true;
  }
  return false;
}

async function init(cfg) {
  try {
    var ext = cfg && typeof cfg === 'object' && cfg.ext !== undefined ? cfg.ext : cfg;
    if (ext && typeof ext === 'object') {
      hgUseHost(ext.host);
    } else if (typeof ext === 'string' && ext) {
      var obj = JSON.parse(ext);
      if (obj && typeof obj === 'object') hgUseHost(obj.host);
    }
  } catch (e) { /* ext 不是 JSON 时忽略 */ }
  return '';
}

async function homeContent(filter) {
  hgBegin();
  return hgToString(await hgHome());
}

async function home(filter) {
  return await homeContent(filter);
}

async function homeVod() {
  hgBegin();
  return hgToString(await hgHomeVod());
}

async function categoryContent(tid, pg, filter, extend) {
  hgBegin();
  return hgToString(await hgCategory(tid, pg));
}

async function detailContent(ids) {
  hgBegin();
  return hgToString(await hgDetail(ids));
}

async function searchContent(wd, quick, pg) {
  hgBegin();
  return hgToString(await hgSearch(wd, quick, pg));
}

async function playerContent(flag, id) {
  hgBegin();
  return hgToString(await hgPlayer(flag, id));
}

async function category(tid, pg, filter, extend) {
  return await categoryContent(tid, pg, filter, extend);
}

async function detail(ids) {
  return await detailContent(ids);
}

async function search(wd, quick, pg) {
  return await searchContent(wd, quick, pg);
}

async function play(flag, id, vip) {
  return await playerContent(flag, id);
}

var HG_SPIDER = {
  init: init,
  home: home,
  homeContent: homeContent,
  homeVod: homeVod,
  category: category,
  categoryContent: categoryContent,
  detail: detail,
  detailContent: detailContent,
  search: search,
  searchContent: searchContent,
  play: play,
  playerContent: playerContent
};

if (typeof module !== 'undefined' && module && typeof module === 'object') {
  try { module.exports = HG_SPIDER; } catch (e) { /* 隔离环境忽略 */ }
}
if (typeof globalThis !== 'undefined') {
  try { globalThis.__JS_SPIDER__ = HG_SPIDER; } catch (e) { /* 忽略 */ }
}
try {
  if (typeof __jsEvalReturn === 'function') {
    __jsEvalReturn(function () { return HG_SPIDER; });
  }
} catch (e) { /* 非 CatVod 环境忽略 */ }

HG_GLOBAL.init = init;
HG_GLOBAL.homeContent = homeContent;
HG_GLOBAL.home = home;
HG_GLOBAL.homeVod = homeVod;
HG_GLOBAL.categoryContent = categoryContent;
HG_GLOBAL.detailContent = detailContent;
HG_GLOBAL.searchContent = searchContent;
HG_GLOBAL.playerContent = playerContent;