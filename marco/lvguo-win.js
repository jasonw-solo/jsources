/**
 * 绿果短剧 — MarcoMovie 桌面端（Windows / iOS / macOS）async 脚本源
 *
 * 桌面端 req 是 async，返回 Promise<{code,url,headers,content}>（js_source_host.dart:1034），
 * 宿主会 await 脚本方法的返回值，因此这里全部 async/await。
 * 接口说明见 lvguo-spider.js（Android 同步版）。
 */

var LV_VERSION = '1.2.1';
var LV_ORIGIN = 'https://www.lvguodj.com';
// 桌面端单次调用预算 12s；取流要连发 token + play-url 两次请求。
// 单请求 3s 对抖动源太紧，放宽到 5s；LV_BUDGET 兜住整次调用，超预算就降级为空而不是整体失败。
var LV_TIMEOUT = 5000;
var LV_BUDGET = 10500;
var LV_DEAD = 0;
var LV_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  + ' (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
var LV_MAIN = '绿果短剧';
var LV_PAGE_SIZE = 20;
var LV_GENRES = ['魔创', '魔改', '午夜', '漫剧'];
var LV_HIDDEN_GENRES = {};
var LV_CATEGORIES = null;
var LV_CATEGORIES_AT = 0;
var LV_CACHE_TTL = 300000;
var LV_TOKEN = '';
var LV_TOKEN_AT = 0;
var LV_TOKEN_TTL = 2592000;

var LV_GLOBAL = typeof globalThis !== 'undefined'
  ? globalThis
  : (function () { return this; })();

function lvLog(msg) {
  try {
    if (typeof log === 'function') log('[lvguo] ' + msg);
  } catch (e) { /* 忽略 */ }
}

function lvNow() { return (new Date()).getTime(); }

function lvBegin() { LV_DEAD = lvNow() + LV_BUDGET; }

// 剩余预算内可等待的时间；不足 500ms 直接放弃，别再发新请求。
function lvWait(want) {
  var left = LV_DEAD ? LV_DEAD - lvNow() : LV_BUDGET;
  var cap = want && want < left ? want : left;
  return cap >= 500 ? cap : 0;
}

function lvText(value, max) {
  if (value === undefined || value === null) return '';
  var text = String(value).replace(/^\s+|\s+$/g, '');
  if (!text) return '';
  return text.length > max ? text.substring(0, max) : text;
}

function lvNum(value) {
  if (value === undefined || value === null || value === '') return undefined;
  var n = Number(value);
  return isFinite(n) ? n : undefined;
}

function lvInt(value, fallback) {
  var n = parseInt(value, 10);
  return isFinite(n) && n > 0 ? n : fallback;
}

function lvIsArray(value) {
  return Object.prototype.toString.call(value) === '[object Array]';
}

function lvImg(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  var url = raw.replace(/^\s+|\s+$/g, '');
  if (url.indexOf('//') === 0) url = 'https:' + url;
  if (!/^https?:\/\//i.test(url)) return '';
  return url.split('#')[0];
}

function lvPushTag(tags, raw) {
  var name = lvText(raw, 30);
  if (!name || tags.indexOf(name) !== -1) return;
  tags.push(name);
}

function lvTags(row) {
  var tags = [];
  if (row && typeof row.category === 'string') lvPushTag(tags, row.category);
  var raw = row && row.tags;
  if (lvIsArray(raw)) {
    for (var i = 0; i < raw.length; i++) {
      lvPushTag(tags, typeof raw[i] === 'string' ? raw[i] : (raw[i] && raw[i].name));
      if (tags.length >= 20) break;
    }
  } else if (typeof raw === 'string') {
    var parts = raw.split(/[,，、]/);
    for (var j = 0; j < parts.length; j++) {
      lvPushTag(tags, parts[j]);
      if (tags.length >= 20) break;
    }
  }
  return tags;
}

function lvVod(row) {
  if (!row || typeof row !== 'object') return null;
  var id = row.id === undefined || row.id === null ? '' : String(row.id);
  var title = lvText(row.title, 200);
  if (!id || !title) return null;
  var vod = { vod_id: id, vod_name: title };
  var pic = lvImg(row.cover_url);
  if (pic) vod.vod_pic = pic;
  var desc = lvText(row.description, 5000);
  if (desc) vod.vod_content = desc;
  var tags = lvTags(row);
  if (tags.length) vod.vod_class = tags.join(',');
  var total = lvNum(row.episode_count);
  if (total === undefined) total = lvNum(row.total_episodes);
  if (total !== undefined && total > 0) vod.vod_remarks = '共' + total + '集';
  var cast = row.cast_names;
  if (lvIsArray(cast)) {
    var names = [];
    for (var c = 0; c < cast.length && names.length < 8; c++) {
      var n = lvText(cast[c], 40);
      if (n && names.indexOf(n) === -1) names.push(n);
    }
    if (names.length) vod.vod_actor = names.join(',');
  }
  var views = lvNum(row.total_views);
  if (views !== undefined) vod.vod_hits = String(views);
  return vod;
}

function lvHostFn() {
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

async function lvRaw(path, init) {
  var fn = lvHostFn();
  if (!fn) return { code: 0, body: '' };
  var opts = init || {};
  var headers = opts.headers || {};
  headers['User-Agent'] = headers['User-Agent'] || LV_UA;
  headers.Accept = headers.Accept || 'application/json';
  opts.headers = headers;
  opts.method = opts.method || 'GET';
  var wait = lvWait(opts.timeout || LV_TIMEOUT);
  if (!wait) return { code: 0, body: '' };
  opts.timeout = wait;
  var raw = null;
  try {
    raw = await fn(LV_ORIGIN + path, opts);
  } catch (e) {
    lvLog('请求异常 ' + e);
    return { code: 0, body: '' };
  }
  var code = 0;
  if (raw && typeof raw === 'object') {
    var parsed = lvNum(raw.code);
    code = parsed === undefined ? 0 : parsed;
    if (typeof raw.content === 'string') raw = raw.content;
    else if (typeof raw.body === 'string') raw = raw.body;
    else raw = '';
  }
  return { code: code, body: typeof raw === 'string' ? raw : '' };
}

async function lvJson(path, init) {
  var res = await lvRaw(path, init);
  if (!res.body) return null;
  try {
    return JSON.parse(res.body);
  } catch (e) {
    return null;
  }
}

async function lvListBody(path) {
  var body = await lvJson(path);
  if (!body || typeof body !== 'object') return null;
  return body;
}

function lvRowsOf(body) {
  return body && lvIsArray(body.data) ? body.data : [];
}

function lvFeedVods(body) {
  var rows = lvRowsOf(body);
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (!row || typeof row !== 'object') continue;
    var vod = lvVod(row.drama);
    if (!vod) continue;
    var ep = row.episode && typeof row.episode === 'object' ? row.episode : null;
    if (ep && ep.id !== undefined) vod.vod_id = String(vod.vod_id) + '|' + String(ep.id);
    list.push(vod);
    if (list.length >= 100) break;
  }
  return list;
}

function lvListVods(body) {
  var rows = lvRowsOf(body);
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var vod = lvVod(rows[i]);
    if (vod) list.push(vod);
    if (list.length >= 100) break;
  }
  return list;
}

async function lvCategories(force) {
  var now = lvNow();
  if (!force && LV_CATEGORIES && now - LV_CATEGORIES_AT < LV_CACHE_TTL) return LV_CATEGORIES;
  var names = [];
  var body = await lvJson('/api/v1/dramas/filters');
  var dims = body && body.data && lvIsArray(body.data.dimensions) ? body.data.dimensions : [];
  for (var i = 0; i < dims.length; i++) {
    var dim = dims[i];
    if (!dim || dim.code !== 'genre' || !lvIsArray(dim.tags)) continue;
    for (var j = 0; j < dim.tags.length; j++) {
      var name = lvText(dim.tags[j] && dim.tags[j].name, 200);
      if (name && names.indexOf(name) === -1 && !LV_HIDDEN_GENRES[name]) names.push(name);
    }
  }
  if (!names.length) {
    for (var k = 0; k < LV_GENRES.length; k++) names.push(LV_GENRES[k]);
  }
  var list = [];
  for (var m = 0; m < names.length; m++) {
    list.push({ type_id: 'c_' + names[m], type_name: names[m] });
  }
  LV_CATEGORIES = list;
  LV_CATEGORIES_AT = now;
  return list;
}

async function lvHome() {
  var cls = [{ type_id: 'feed', type_name: '为你推荐' }];
  var extra = await lvCategories(false);
  for (var i = 0; i < extra.length; i++) cls.push(extra[i]);
  return { class: cls, filters: {} };
}

async function lvHomeVod() {
  return { list: lvFeedVods(await lvListBody('/api/v1/feed/home')) };
}

function lvPageCount(page, total) {
  if (total === undefined || total <= 0) return page;
  var pages = Math.ceil(total / LV_PAGE_SIZE);
  return pages > 0 ? pages : page;
}

async function lvCategory(tid, pg) {
  var page = lvInt(pg, 1);
  var id = tid === undefined || tid === null ? '' : String(tid);
  if (id === 'feed' || id === '') {
    var feed = await lvListBody('/api/v1/feed/home');
    var feedList = lvFeedVods(feed);
    return { list: feedList, page: page, pagecount: page, limit: feedList.length };
  }
  var genre = id.indexOf('c_') === 0 ? id.substring(2) : id;
  if (!genre) return { list: [], page: page, pagecount: page, limit: 0 };
  var path = '/api/v1/dramas?category=' + encodeURIComponent(genre)
    + '&page=' + page + '&limit=' + LV_PAGE_SIZE + '&sort=new';
  var body = await lvListBody(path);
  var list = lvListVods(body);
  var total = lvNum(body && body.total);
  var result = { list: list, page: page, pagecount: lvPageCount(page, total), limit: list.length };
  if (total !== undefined) result.total = total;
  return result;
}

async function lvSearch(wd, quick, pg) {
  var word = lvText(wd, 100);
  var page = lvInt(pg, 1);
  if (!word) return { list: [], page: page, pagecount: page, limit: 0 };
  var path = '/api/v1/dramas?q=' + encodeURIComponent(word)
    + '&page=' + page + '&limit=' + LV_PAGE_SIZE + '&sort=new';
  var body = await lvListBody(path);
  var list = lvListVods(body);
  var total = lvNum(body && body.total);
  var result = { list: list, page: page, pagecount: lvPageCount(page, total), limit: list.length };
  if (total !== undefined) result.total = total;
  return result;
}

function lvMergeEpisodes(rows, extra) {
  var out = [];
  var seenNum = {};
  var seenId = {};
  function add(row) {
    if (!row || typeof row !== 'object') return;
    var num = lvNum(row.episode_number);
    var id = row.id === undefined || row.id === null ? '' : String(row.id);
    var numKey = num === undefined ? '' : 'n' + num;
    var idKey = id ? 'i' + id : '';
    if ((numKey && seenNum[numKey]) || (idKey && seenId[idKey])) return;
    if (numKey) seenNum[numKey] = 1;
    if (idKey) seenId[idKey] = 1;
    out.push(row);
  }
  var i;
  for (i = 0; i < rows.length; i++) add(rows[i]);
  for (i = 0; i < extra.length; i++) add(extra[i]);
  return out;
}

function lvSortedEpisodes(rows) {
  var copy = rows.slice(0);
  copy.sort(function (a, b) {
    var x = lvNum(a && a.episode_number);
    var y = lvNum(b && b.episode_number);
    return (x === undefined ? 0 : x) - (y === undefined ? 0 : y);
  });
  return copy;
}

function lvEpisodeBroken(row) {
  if (typeof row.status === 'string' && row.status !== 'published') return true;
  if (typeof row.transcode_status === 'string' && row.transcode_status !== 'ready') return true;
  if (row.has_video === false) return true;
  if (row.is_free === false) return true;
  return false;
}

function lvPlayUrl(dramaId, rows) {
  var parts = [];
  var eps = lvSortedEpisodes(rows);
  for (var i = 0; i < eps.length; i++) {
    var row = eps[i];
    if (!row || typeof row !== 'object') continue;
    var num = lvNum(row.episode_number);
    if (num === undefined || num < 0) continue;
    var epId = row.id === undefined || row.id === null ? String(num) : String(row.id);
    var label = lvText(row.title, 40) || ('第' + num + '集');
    label = label.replace(/[#$]/g, ' ');
    var locked = lvEpisodeBroken(row) ? '1' : '0';
    parts.push(label + '$' + dramaId + '|' + epId + '|' + locked);
  }
  return parts.join('#');
}

async function lvDetail(ids) {
  var list = [];
  var parts = String(ids === undefined || ids === null ? '' : ids).split(',');
  for (var i = 0; i < parts.length; i++) {
    var raw = lvText(parts[i], 80);
    var dramaId = raw.split('|')[0].replace(/[^0-9]/g, '');
    if (!dramaId) continue;
    var body = await lvJson('/api/v1/dramas/' + encodeURIComponent(dramaId));
    var data = body && body.data && typeof body.data === 'object' ? body.data : null;
    if (!data) continue;
    var vod = lvVod(data) || { vod_id: dramaId, vod_name: dramaId };
    vod.vod_id = dramaId;
    var rows = lvIsArray(data.episodes) ? data.episodes.slice(0) : [];
    var expected = lvNum(data.episode_count);
    if (expected === undefined) expected = lvNum(data.total_episodes);
    if (!rows.length || (expected !== undefined && rows.length < expected)) {
      var eps = await lvJson('/api/v1/dramas/' + encodeURIComponent(dramaId) + '/episodes');
      var extra = eps && lvIsArray(eps.data) ? eps.data : [];
      if (extra.length) rows = lvMergeEpisodes(rows, extra);
    }
    var playUrl = lvPlayUrl(dramaId, rows);
    if (playUrl) {
      vod.vod_play_from = LV_MAIN;
      vod.vod_play_url = playUrl;
    }
    list.push(vod);
  }
  return { list: list };
}

async function lvAgeToken(force) {
  var now = lvNow();
  if (!force && LV_TOKEN && now < LV_TOKEN_AT) return LV_TOKEN;
  var res = await lvRaw('/api/v1/age/confirm', {
    method: 'POST',
    body: '{}',
    headers: { 'Content-Type': 'application/json' }
  });
  var body = null;
  try {
    body = res.body ? JSON.parse(res.body) : null;
  } catch (e) {
    body = null;
  }
  var data = body && body.data && typeof body.data === 'object' ? body.data : null;
  var token = data && typeof data.token === 'string' ? data.token : '';
  if (!token) {
    lvLog('年龄校验失败 ' + res.code);
    return '';
  }
  LV_TOKEN = token;
  var ttl = lvNum(data.expires_in);
  if (ttl === undefined || ttl < 600) ttl = LV_TOKEN_TTL;
  LV_TOKEN_AT = now + (ttl - 300) * 1000;
  return token;
}

async function lvPlay(id) {
  var parts = String(id === undefined || id === null ? '' : id).split('|');
  var dramaId = (parts[0] || '').replace(/[^0-9]/g, '');
  var epId = (parts[1] || '').replace(/[^0-9]/g, '');
  if (parts[2] === '1') return { parse: 0, jx: 0, url: '', msg: '该分集当前不可播放' };
  if (!dramaId || !epId) return { parse: 0, jx: 0, url: '' };
  var token = await lvAgeToken(false);
  if (!token) return { parse: 0, jx: 0, url: '', msg: '年龄校验失败，无法取流' };
  var path = '/api/v1/dramas/' + dramaId + '/episodes/' + epId + '/play-url';
  var res = await lvRaw(path, { headers: { 'X-Age-Token': token } });
  if (res.code === 401 || res.code === 403) {
    token = await lvAgeToken(true);
    if (!token) return { parse: 0, jx: 0, url: '', msg: '年龄校验失败，无法取流' };
    res = await lvRaw(path, { headers: { 'X-Age-Token': token } });
  }
  var body = null;
  try {
    body = res.body ? JSON.parse(res.body) : null;
  } catch (e) {
    body = null;
  }
  var data = body && body.data && typeof body.data === 'object' ? body.data : null;
  var url = data && typeof data.url === 'string' ? data.url : '';
  if (!/^https:\/\//i.test(url)) {
    if (res.code === 402) return { parse: 0, jx: 0, url: '', msg: '该分集需付费解锁' };
    lvLog('未取到播放地址 ' + dramaId + '#' + epId);
    return { parse: 0, jx: 0, url: '', msg: '当前分集暂无可用地址' };
  }
  return { parse: 0, jx: 0, url: url, header: { 'User-Agent': LV_UA } };
}

function lvToString(value) {
  try {
    return JSON.stringify(value);
  } catch (e) {
    return '{"list":[]}';
  }
}

function lvUseHost(host) {
  if (typeof host === 'string' && /^https:\/\//i.test(host)) {
    LV_ORIGIN = host.replace(/\/+$/, '');
    LV_CATEGORIES = null;
    return true;
  }
  return false;
}

async function init(cfg) {
  try {
    var ext = cfg && typeof cfg === 'object' && cfg.ext !== undefined ? cfg.ext : cfg;
    if (ext && typeof ext === 'object') {
      lvUseHost(ext.host);
    } else if (typeof ext === 'string' && ext) {
      var obj = JSON.parse(ext);
      if (obj && typeof obj === 'object') lvUseHost(obj.host);
    }
  } catch (e) { /* ext 不是 JSON 时忽略 */ }
  return '';
}

async function homeContent(filter) { lvBegin(); return lvToString(await lvHome()); }
async function home(filter) { return await homeContent(filter); }
async function homeVod() { lvBegin(); return lvToString(await lvHomeVod()); }
async function categoryContent(tid, pg, filter, extend) { lvBegin(); return lvToString(await lvCategory(tid, pg)); }
async function detailContent(ids) { lvBegin(); return lvToString(await lvDetail(ids)); }
async function searchContent(wd, quick, pg) { lvBegin(); return lvToString(await lvSearch(wd, quick, pg)); }
async function playerContent(flag, id) { lvBegin(); return lvToString(await lvPlay(id)); }

async function category(tid, pg, filter, extend) { return await categoryContent(tid, pg, filter, extend); }
async function detail(ids) { return await detailContent(ids); }
async function search(wd, quick, pg) { return await searchContent(wd, quick, pg); }
async function play(flag, id) { return await playerContent(flag, id); }

var LV_SPIDER = {
  init: init, home: home, homeContent: homeContent, homeVod: homeVod,
  category: category, categoryContent: categoryContent,
  detail: detail, detailContent: detailContent,
  search: search, searchContent: searchContent,
  play: play, playerContent: playerContent
};

if (typeof module !== 'undefined' && module && typeof module === 'object') {
  try { module.exports = LV_SPIDER; } catch (e) { /* 隔离环境忽略 */ }
}
if (typeof globalThis !== 'undefined') {
  try { globalThis.__JS_SPIDER__ = LV_SPIDER; } catch (e) { /* 忽略 */ }
}
try {
  if (typeof __jsEvalReturn === 'function') {
    __jsEvalReturn(function () { return LV_SPIDER; });
  }
} catch (e) { /* 非 CatVod 环境忽略 */ }

LV_GLOBAL.init = init;
LV_GLOBAL.homeContent = homeContent;
LV_GLOBAL.home = home;
LV_GLOBAL.homeVod = homeVod;
LV_GLOBAL.categoryContent = categoryContent;
LV_GLOBAL.detailContent = detailContent;
LV_GLOBAL.searchContent = searchContent;
LV_GLOBAL.playerContent = playerContent;