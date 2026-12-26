/**
 * 香蕉短剧 — MarcoMovie Android（同步）脚本源
 *
 * 站点形态（来自 plugins/banana/banana.js，JSON 公开接口）：
 *   GET  /api/feeds/recommended?limit=50[&cursor=]     推荐流（含 commerce.charge_type）
 *   GET  /api/search?q=&limit=30                       搜索
 *   GET  /api/dramas/{uuid}                            作品
 *   GET  /api/v1/commerce/catalog/{uuid}               分集目录 + access[].can_play
 *   POST /api/guest-sessions {device_id}               匿名游客凭据（不涉及账号）
 *   POST /api/playback/sessions {episode_id}           取流（需 Bearer 游客凭据）
 *
 * 9 条线路域名互为镜像（发布页 3 条在前 + 历史 6 条兜底），站点会换域名：请求失败时依次换线路并记住可用线路。
 * 付费分集只做标注（can_play=false → 标签带「付费」），取流时上游 403 如实上报，不做绕过。
 *
 * 宿主差异：Android req() 对象 body 会被编码成表单，因此 JSON 请求一律传字符串并自带
 * Content-Type。桌面端请用 banana-win.js。
 */

var BN_VERSION = '1.0.1';
var BN_TIMEOUT = 4000;
var BN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  + ' (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
var BN_MAIN = '香蕉短剧';
var BN_LIMIT = 50;
var BN_MAX_ITEMS = 60;
var BN_SEARCH_LIMIT = 30;
var BN_FREE_PAGES = 2;
var BN_FREE_ITEMS = 40;
var BN_LOCK = '该集需付费观看';

var BN_HOSTS = [
  'https://lsj43.xyz',
  'https://liaz.xyz',
  'https://xjai7.com',
  'https://xjai9.com',
  'https://58bk.vip',
  'https://xch6.vip',
  'https://et01.vip',
  'https://be24.vip',
  'https://1sry.vip'
];
var BN_HOST_INDEX = 0;
var BN_TOKEN = '';
var BN_TOKEN_AT = 0;
var BN_DEVICE = '';

var BN_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

var BN_GLOBAL = typeof globalThis !== 'undefined'
  ? globalThis
  : (function () { return this; })();

function bnLog(msg) {
  try {
    if (typeof log === 'function') log('[banana] ' + msg);
  } catch (e) { /* 忽略 */ }
}

function bnClip(value, max) {
  if (value === undefined || value === null) return '';
  var text = String(value).replace(/^\s+|\s+$/g, '').replace(/\s+/g, ' ');
  if (!text) return '';
  return text.length > max ? text.substring(0, max) : text;
}

function bnNum(value) {
  if (value === undefined || value === null || value === '') return undefined;
  var n = Number(value);
  return isFinite(n) ? n : undefined;
}

function bnIsArray(value) {
  return Object.prototype.toString.call(value) === '[object Array]';
}

function bnHostFn() {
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

// 9 条线路互为镜像：从当前线路开始逐个试，成功即记住该线路。
function bnFetch(path, init) {
  var fn = bnHostFn();
  if (!fn) return { code: 0, body: '' };
  var opts0 = init || {};
  var headers0 = opts0.headers || {};
  for (var i = 0; i < BN_HOSTS.length; i++) {
    var idx = (BN_HOST_INDEX + i) % BN_HOSTS.length;
    var opts = {
      method: opts0.method || 'GET',
      timeout: opts0.timeout || BN_TIMEOUT,
      headers: {
        'User-Agent': BN_UA,
        Accept: headers0.Accept || 'application/json',
        Referer: BN_HOSTS[idx] + '/'
      }
    };
    if (headers0['Content-Type']) opts.headers['Content-Type'] = headers0['Content-Type'];
    if (headers0.Authorization) opts.headers.Authorization = headers0.Authorization;
    if (opts0.body !== undefined && opts0.body !== null) opts.body = opts0.body;
    var raw = null;
    try {
      raw = fn(BN_HOSTS[idx] + path, opts);
    } catch (e) {
      raw = null;
    }
    var code = 0;
    var body = '';
    if (raw && typeof raw === 'object') {
      var n = Number(raw.code);
      code = isFinite(n) ? n : 0;
      if (typeof raw.content === 'string') body = raw.content;
      else if (typeof raw.body === 'string') body = raw.body;
    } else if (typeof raw === 'string') {
      body = raw;
    }
    if (body) {
      BN_HOST_INDEX = idx;
      return { code: code, body: body };
    }
  }
  return { code: 0, body: '' };
}

function bnJson(path, init) {
  var res = bnFetch(path, init);
  if (!res.body) return null;
  try {
    var data = JSON.parse(res.body);
    return data && typeof data === 'object' ? data : null;
  } catch (e) {
    return null;
  }
}

function bnRemarks(row) {
  var parts = [];
  if (row.commerce && typeof row.commerce.charge_type === 'string'
      && row.commerce.charge_type !== 'free') {
    parts.push('付费');
  }
  var eps = bnNum(row.episode_count);
  if (eps !== undefined && eps > 0) {
    parts.push(row.serial_status === 'serializing' ? '更新至' + eps + '集' : '全' + eps + '集');
  }
  return parts.join(' · ');
}

function bnTags(row) {
  var out = [];
  var groups = [row.tags, row.categories];
  for (var g = 0; g < groups.length; g++) {
    var list = groups[g];
    if (!bnIsArray(list)) continue;
    for (var i = 0; i < list.length && out.length < 8; i++) {
      var item = list[i];
      var name = typeof item === 'string' ? bnClip(item, 20) : bnClip(item && item.name, 20);
      if (name && out.indexOf(name) === -1) out.push(name);
    }
  }
  return out;
}

function bnItem(row) {
  if (!row || typeof row !== 'object') return null;
  var id = row.id === undefined || row.id === null ? '' : String(row.id);
  var title = bnClip(row.title, 200);
  if (!id || !title) return null;
  var vod = { vod_id: id, vod_name: title };
  var remarks = bnRemarks(row);
  if (remarks) vod.vod_remarks = remarks;
  var cover = bnClip(row.cover_url, 400);
  if (/^https?:\/\//i.test(cover)) vod.vod_pic = cover;
  var tags = bnTags(row);
  if (tags.length) vod.vod_tag_name = tags.join(' ');
  return vod;
}

function bnFeed(cursor) {
  var path = '/api/feeds/recommended?limit=' + BN_LIMIT;
  if (cursor) path += '&cursor=' + encodeURIComponent(String(cursor));
  var body = bnJson(path);
  var data = body && body.data ? body.data : null;
  if (!data) return { rows: [], next: null };
  return {
    rows: bnIsArray(data.items) ? data.items : [],
    next: data.next_cursor ? String(data.next_cursor) : null
  };
}

function bnIsFree(row) {
  return !!(row && row.commerce && row.commerce.charge_type === 'free');
}

function bnCollectFree(cursor, maxPages, maxItems) {
  var items = [];
  var seen = {};
  var next = cursor || null;
  var pageNo = 0;
  while (pageNo < maxPages) {
    var page = bnFeed(next);
    if (!page.rows.length) break;
    pageNo += 1;
    for (var i = 0; i < page.rows.length; i++) {
      if (!bnIsFree(page.rows[i])) continue;
      var vod = bnItem(page.rows[i]);
      if (vod && !seen[vod.vod_id]) {
        seen[vod.vod_id] = 1;
        items.push(vod);
      }
      if (items.length >= maxItems) break;
    }
    var prev = next;
    next = page.next;
    if (items.length >= maxItems || !next || next === prev) break;
  }
  return items;
}

function bnDevice() {
  if (BN_DEVICE) return BN_DEVICE;
  var hex = '0123456789abcdef';
  var raw = '';
  for (var i = 0; i < 32; i++) raw += hex.charAt(Math.floor(Math.random() * 16));
  raw = raw.substring(0, 12) + '4' + raw.substring(13, 16)
    + ((parseInt(raw.charAt(16), 16) & 3) | 8).toString(16) + raw.substring(17);
  BN_DEVICE = raw.substring(0, 8) + '-' + raw.substring(8, 12) + '-' + raw.substring(12, 16)
    + '-' + raw.substring(16, 20) + '-' + raw.substring(20);
  return BN_DEVICE;
}

// 游客会话只换匿名凭据，不涉及账号登录，也不解锁任何需要付费的分集。
function bnToken(force) {
  var now = (new Date()).getTime();
  if (!force && BN_TOKEN && now < BN_TOKEN_AT) return BN_TOKEN;
  var body = bnJson('/api/guest-sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: bnDevice() })
  });
  var data = body && body.data ? body.data : null;
  if (!data || typeof data.access_token !== 'string' || !data.access_token) return '';
  BN_TOKEN = data.access_token;
  var exp = Date.parse(String(data.expires_at || ''));
  var ttl = isFinite(exp) ? Math.max(60, Math.floor((exp - now) / 1000) - 60) : 600;
  BN_TOKEN_AT = now + ttl * 1000;
  return BN_TOKEN;
}

function bnSession(episodeId, token) {
  var body = bnJson('/api/playback/sessions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token
    },
    body: JSON.stringify({ episode_id: episodeId })
  });
  var data = body && body.data ? body.data : null;
  var media = data && data.media && typeof data.media === 'object' ? data.media : null;
  var error = body && body.error && typeof body.error === 'object' ? body.error : null;
  return {
    url: media && typeof media.manifest_url === 'string' ? media.manifest_url : '',
    code: error && typeof error.code === 'string' ? error.code : ''
  };
}

function bnDetailOne(id) {
  var dramaBody = bnJson('/api/dramas/' + encodeURIComponent(id));
  var catalogBody = bnJson('/api/v1/commerce/catalog/' + encodeURIComponent(id));
  var drama = dramaBody && dramaBody.data ? dramaBody.data : null;
  var data = catalogBody && catalogBody.data ? catalogBody.data : null;
  var catalog = data && data.catalog && typeof data.catalog === 'object' ? data.catalog : null;
  if (!drama || !catalog) return null;
  var vod = bnItem(drama);
  if (!vod) return null;
  vod.vod_id = id;
  var intro = bnClip(drama.description, 800);
  if (intro) vod.vod_content = intro;
  var access = {};
  if (data.access && bnIsArray(data.access)) {
    for (var a = 0; a < data.access.length; a++) {
      var row = data.access[a];
      if (row && row.episode_id !== undefined && row.episode_id !== null) {
        access[String(row.episode_id)] = row;
      }
    }
  }
  var eps = bnIsArray(catalog.episodes) ? catalog.episodes : [];
  var urls = [];
  for (var i = 0; i < eps.length; i++) {
    var ep = eps[i];
    if (!ep || typeof ep !== 'object') continue;
    var num = bnNum(ep.episode_number);
    var epId = ep.id === undefined || ep.id === null ? '' : String(ep.id);
    if (!epId) continue;
    var acc = access[epId];
    var can = acc && typeof acc.can_play === 'boolean' ? acc.can_play : (ep.is_first === true);
    var label = '第' + (num !== undefined ? num : (i + 1)) + '集';
    if (!can) label += '（付费）';
    urls.push(label + '$' + id + '|' + epId);
  }
  if (urls.length) {
    vod.vod_play_from = BN_MAIN;
    vod.vod_play_url = urls.join('#');
  }
  return vod;
}

function bnDetail(ids) {
  var list = [];
  var parts = String(ids === undefined || ids === null ? '' : ids).split(',');
  for (var i = 0; i < parts.length; i++) {
    var id = bnClip(parts[i], 64);
    if (!BN_UUID_RE.test(id)) continue;
    var vod = bnDetailOne(id);
    if (vod) list.push(vod);
  }
  return { list: list };
}

function bnPlay(id) {
  var parts = String(id === undefined || id === null ? '' : id).split('|');
  var mediaId = bnClip(parts[0], 64);
  var epId = bnClip(parts[1], 64);
  if (!BN_UUID_RE.test(mediaId) || !BN_UUID_RE.test(epId)) {
    return { parse: 0, jx: 0, url: '', msg: '分集标识不合法' };
  }
  var token = bnToken(false);
  if (!token) return { parse: 0, jx: 0, url: '', msg: '获取游客凭据失败' };
  var res = bnSession(epId, token);
  if (!res.url && !res.code) {
    // 凭据可能已在上游失效：强制换一次再试。
    var again = bnToken(true);
    if (again && again !== token) res = bnSession(epId, again);
  }
  if (!res.url) {
    return {
      parse: 0, jx: 0, url: '',
      msg: res.code === 'PAYMENT_REQUIRED' ? BN_LOCK : '上游拒绝访问该分集'
    };
  }
  return {
    parse: 0,
    jx: 0,
    url: res.url,
    header: { 'User-Agent': BN_UA, Referer: BN_HOSTS[BN_HOST_INDEX] + '/' }
  };
}

function bnHome() {
  return {
    class: [
      { type_id: 'bn:recommended', type_name: '为你推荐' },
      { type_id: 'bn:free', type_name: '免费专区' }
    ],
    filters: {}
  };
}

function bnHomeVod() {
  var page = bnFeed(null);
  var list = [];
  var seen = {};
  for (var i = 0; i < page.rows.length && list.length < BN_MAX_ITEMS; i++) {
    var vod = bnItem(page.rows[i]);
    if (!vod || seen[vod.vod_id]) continue;
    seen[vod.vod_id] = 1;
    list.push(vod);
  }
  return { list: list };
}

function bnCategory(tid, pg) {
  var page = bnNum(pg) === undefined ? 1 : parseInt(pg, 10);
  if (!isFinite(page) || page < 1) page = 1;
  var id = tid === undefined || tid === null ? '' : String(tid);
  if (id === 'bn:free' || id === 'free') {
    // 免费剧只能本地筛出，一页最多翻两次上游游标，不跟随宿主翻页。
    return { list: bnCollectFree(null, BN_FREE_PAGES, BN_FREE_ITEMS), page: 1, pagecount: 1, limit: 0 };
  }
  if (id !== '' && id !== 'bn:recommended' && id !== 'recommended') {
    return { list: [], page: page, pagecount: page, limit: 0 };
  }
  var feed = bnFeed(null);
  var list = [];
  for (var i = 0; i < feed.rows.length && list.length < BN_MAX_ITEMS; i++) {
    var vod = bnItem(feed.rows[i]);
    if (vod) list.push(vod);
  }
  return { list: list, page: 1, pagecount: 1, limit: list.length };
}

function bnSearch(wd, quick, pg) {
  var word = bnClip(wd, 60);
  var page = bnNum(pg) === undefined ? 1 : parseInt(pg, 10);
  if (!isFinite(page) || page < 1) page = 1;
  if (!word) return { list: [], page: page, pagecount: page, limit: 0 };
  var body = bnJson('/api/search?q=' + encodeURIComponent(word) + '&limit=' + BN_SEARCH_LIMIT);
  var data = body && body.data ? body.data : null;
  var rows = data && bnIsArray(data.items) ? data.items : [];
  var list = [];
  var seen = {};
  for (var i = 0; i < rows.length; i++) {
    var vod = bnItem(rows[i]);
    if (!vod || seen[vod.vod_id]) continue;
    seen[vod.vod_id] = 1;
    list.push(vod);
  }
  return { list: list, page: 1, pagecount: 1, limit: list.length };
}

function bnToString(value) {
  try {
    return JSON.stringify(value);
  } catch (e) {
    return '{"list":[]}';
  }
}

function bnUseHost(host) {
  if (typeof host !== 'string' || !/^https:\/\//i.test(host)) return false;
  var base = host.replace(/\/+$/, '');
  var idx = BN_HOSTS.indexOf(base);
  if (idx >= 0) BN_HOST_INDEX = idx;
  else {
    BN_HOSTS.unshift(base);
    BN_HOST_INDEX = 0;
  }
  return true;
}

function init(cfg) {
  try {
    var ext = cfg && typeof cfg === 'object' && cfg.ext !== undefined ? cfg.ext : cfg;
    if (ext && typeof ext === 'object') {
      bnUseHost(ext.host);
    } else if (typeof ext === 'string' && ext) {
      var obj = JSON.parse(ext);
      if (obj && typeof obj === 'object') bnUseHost(obj.host);
    }
  } catch (e) { /* ext 不是 JSON 时忽略 */ }
  return '';
}

function homeContent(filter) { return bnToString(bnHome()); }
function home(filter) { return homeContent(filter); }
function homeVod() { return bnToString(bnHomeVod()); }
function categoryContent(tid, pg, filter, extend) { return bnToString(bnCategory(tid, pg)); }
function detailContent(ids) { return bnToString(bnDetail(ids)); }
function searchContent(wd, quick, pg) { return bnToString(bnSearch(wd, quick, pg)); }
function playerContent(flag, id) { return bnToString(bnPlay(id)); }

function category(tid, pg, filter, extend) { return categoryContent(tid, pg, filter, extend); }
function detail(ids) { return detailContent(ids); }
function search(wd, quick, pg) { return searchContent(wd, quick, pg); }
function play(flag, id) { return playerContent(flag, id); }

var BN_SPIDER = {
  init: init, home: home, homeContent: homeContent, homeVod: homeVod,
  category: category, categoryContent: categoryContent,
  detail: detail, detailContent: detailContent,
  search: search, searchContent: searchContent,
  play: play, playerContent: playerContent
};

if (typeof module !== 'undefined' && module && typeof module === 'object') {
  try { module.exports = BN_SPIDER; } catch (e) { /* 隔离环境忽略 */ }
}
if (typeof globalThis !== 'undefined') {
  try { globalThis.__JS_SPIDER__ = BN_SPIDER; } catch (e) { /* 忽略 */ }
}
try {
  if (typeof __jsEvalReturn === 'function') {
    __jsEvalReturn(function () { return BN_SPIDER; });
  }
} catch (e) { /* 非 CatVod 环境忽略 */ }

BN_GLOBAL.init = init;
BN_GLOBAL.homeContent = homeContent;
BN_GLOBAL.home = home;
BN_GLOBAL.homeVod = homeVod;
BN_GLOBAL.categoryContent = categoryContent;
BN_GLOBAL.detailContent = detailContent;
BN_GLOBAL.searchContent = searchContent;
BN_GLOBAL.playerContent = playerContent;