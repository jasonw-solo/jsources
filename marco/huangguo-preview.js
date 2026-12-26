/**
 * 黄果短剧 — MarcoMovie 桌面端 preview 脚本源（preview 订阅通道专用）
 *
 * 与 huangguo-win.js 的差异：单请求超时 8s、单方法预算 11s，首页多一个
 * 「宿主诊断」分类（验证 req 字节保真 / data URI / JS 引擎能力）。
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

var HG_VERSION = '1.2.3';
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
var HG_TIMEOUT = 8000;
var HG_BUDGET = 11000;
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
    { type_id: 'recommends', type_name: '为你推荐' },
    { type_id: 'hgdiag', type_name: '宿主诊断' }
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
  if (id === 'hgdiag') {
    var diag = await hgDiagProbe();
    return { list: diag, page: 1, pagecount: 1, limit: diag.length, total: diag.length };
  }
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
  var diagId = String(ids === undefined || ids === null ? '' : ids);
  if (diagId.indexOf('hgdiag') === 0) {
    return {
      list: [{
        vod_id: 'hgdiag_image',
        vod_name: '[诊断] data URI 详情',
        vod_pic: HG_DIAG_IMAGE,
        vod_content: '详情页能看到棋盘格，说明宿主支持 data: URI 封面。'
      }]
    };
  }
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

/* ===== preview 通道专用：宿主能力诊断（huangguo-win.js 不包含这段） ===== */

// 下面四项决定「详情页补封面」方案能否落地，点进首页「宿主诊断」分类即可看到：
//   [1] JS 引擎：Uint8Array / atob / TextDecoder 是否可用（决定能否纯 JS 做 AES + base64）
//   [2] req 字节：宿主 req() 取回二进制时是否逐字节保真（被 UTF-8 解码就会大量出现 U+FFFD）
//   [3] data URI：列表与详情里各挂一张 data:image/png，肉眼能看见就说明宿主支持
//   [4] 请求头：宿主是否把 content-length / content-type 透出给脚本
var HG_DIAG_IMAGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAPAAAACMCAIAAADN17N/AAACFElEQVR42u3cMQ0AIAxFwSphRgT+gwjEsHZh7FIuqYCXn5sbZ86iG2sXnWbNrwtDawba0JqBhkMz0HBoBloz0IbWDLShNQMNh2ag4dAMtGagDa0ZaENrBhoOzUDDoRlozUAbWjPQhtYMNByagdasGWjNQBtaM9CG1gw0HJqB1qwZaM1AG1oz0IbWDDQcmoHWrDmBNofmTs1Aawba0JqBhkMz0HBoBloz0IbWDLShNQMNh2ag4dAMtGagDa0ZaENrBhoOzUDDoRlozUAbWjPQhtYMNByagYZDM9CagTa0ZqANrRloODQDrVkz0JqBNrRmoA2tGWg4NAOtWXMGbQ7N/kMbWjPQcGgGGg7NQGsG2tCagTa0ZqDh0Aw0HJqB1gy0oTUDbWjNQMOhGWg4NAOtGWhDawba0JqBhkMz0Jo1A60ZaENrBtrQmoGGQzPQmjUDrRloQ2sG2tCagYZDM9CaNQOtuStoc2j2H9rQmoGGQzPQcGgGWjPQhtYMtKE1Aw2HZqDh0Ay0ZqANrRloQ2sGGg7NQMOhGWjNQBtaM9CG1gw0HJqB1qwZaM1AG1oz0IbWDDQcmoHWrBlozUAbWjPQhtYMNByagdasGWjNXUGbQ7P/0IbWDDQcmoGGQzPQmoE2tGagDa0ZaDg0Aw2HZqA1A21ozUAbWjPQhtYMNByagdasGWjNQBtaM9CG1gw0HJqBhkMz0Jq1Aq36i+YLvNwdaTZNviQAAAABJRU5ErkJggg==';
var HG_DIAG_URL = 'https://pic.xafakw.cn/upload_01/upload/20261226/2026122621303652044.jpeg';
var HG_DIAG_LEN = 200976;
var HG_DIAG_HEAD = [79, 232, 151, 164, 94, 119, 215, 210];

async function hgDiagRaw(url) {
  var fn = hgHostFn();
  if (!fn) return { err: '宿主未提供 req()' };
  var opts = {
    headers: { 'User-Agent': HG_UA, 'Accept': '*/*' },
    method: 'GET',
    timeout: HG_TIMEOUT
  };
  try {
    var raw = await fn(url, opts);
    if (raw && typeof raw === 'object') {
      var headers = raw.headers;
      var content = typeof raw.content === 'string' ? raw.content
        : typeof raw.body === 'string' ? raw.body
        : typeof raw.data === 'string' ? raw.data : '';
      return {
        code: raw.code,
        headers: headers && typeof headers === 'object' ? headers : {},
        content: content
      };
    }
    return { code: 200, headers: {}, content: typeof raw === 'string' ? raw : '' };
  } catch (e) {
    return { err: String(e) };
  }
}

function hgDiagEngine() {
  var g = HG_GLOBAL;
  var out = [];
  function f(n, v) { out.push(n + '=' + (v ? '1' : '0')); }
  f('U8', typeof g.Uint8Array === 'function');
  f('U8C', typeof g.Uint8ClampedArray === 'function');
  f('AB', typeof g.ArrayBuffer === 'function');
  f('atob', typeof g.atob === 'function');
  f('btoa', typeof g.btoa === 'function');
  f('TD', typeof g.TextDecoder === 'function');
  f('TE', typeof g.TextEncoder === 'function');
  return out.join(' ');
}

function hgDiagHeaders(headers) {
  if (!headers || typeof headers !== 'object') return '无';
  var keys = ['content-length', 'Content-Length', 'content-type', 'Content-Type',
    'content-encoding', 'Content-Encoding'];
  var out = [];
  for (var i = 0; i < keys.length; i++) {
    var v = headers[keys[i]];
    if (v !== undefined && v !== null && String(v)) out.push(keys[i].toLowerCase() + '=' + hgText(v, 24));
  }
  return out.length ? out.join(' ') : '无相关键';
}

async function hgDiagProbe() {
  var rows = [];
  var engine = hgDiagEngine();

  var r = await hgDiagRaw(HG_DIAG_URL);
  var bytesText;
  var headersText;
  if (r && r.content) {
    var s = r.content;
    var len = s.length;
    var bad = 0;
    var maxCode = 0;
    var head = [];
    for (var i = 0; i < len; i++) {
      var c = s.charCodeAt(i);
      if (c === 65533) bad++;
      if (c > maxCode) maxCode = c;
      if (i < 8) head.push(c);
    }
    var exact = len === HG_DIAG_LEN;
    if (exact) {
      for (var j = 0; j < 8; j++) {
        if (head[j] !== HG_DIAG_HEAD[j]) { exact = false; break; }
      }
    }
    bytesText = 'len=' + len + '/' + HG_DIAG_LEN
      + ' 首4=' + head.slice(0, 4).join(',')
      + ' FFFD=' + bad + ' max=' + maxCode
      + ' 保真=' + (exact ? 'YES' : 'NO');
    headersText = hgDiagHeaders(r.headers);
  } else {
    bytesText = '请求失败 ' + (r ? (r.err || ('code=' + r.code)) : '无响应');
    headersText = '不可用';
  }

  hgLog('diag engine ' + engine);
  hgLog('diag bytes ' + bytesText);
  hgLog('diag headers ' + headersText);

  rows.push({ vod_id: 'hgdiag_engine', vod_name: '[1] 引擎 ' + engine, vod_remarks: 'JS 能力' });
  rows.push({ vod_id: 'hgdiag_bytes', vod_name: '[2] 字节 ' + bytesText, vod_remarks: 'req 保真' });
  rows.push({
    vod_id: 'hgdiag_image',
    vod_name: '[3] 看见棋盘格 = 支持 data URI',
    vod_pic: HG_DIAG_IMAGE,
    vod_remarks: 'dataURI'
  });
  rows.push({ vod_id: 'hgdiag_headers', vod_name: '[4] 请求头 ' + headersText, vod_remarks: '响应头' });
  return rows;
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