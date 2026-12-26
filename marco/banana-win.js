/**
 * 香蕉短剧 — MarcoMovie 桌面端（Windows / iOS / macOS）async 脚本源
 *
 * 桌面端 req 是 async，返回 Promise<{code,url,headers,content}>（js_source_host.dart:1034），
 * 宿主会 await 脚本方法的返回值，因此这里全部 async/await。
 * 站点接口与字段说明见 banana-spider.js（Android 同步版）。
 *
 * 付费分集只做标注（can_play=false → 标签带「付费」），取流时上游 403 如实上报，不做绕过。
 */

var BW_VERSION = '1.2.2';
// 桌面端单次调用预算 12s；接口实测 0.3–0.8s。发布页（https://jn34.com/ 的 home-config.js）
// 给出 3 条线路，历史域名多数已失效，但站点会轮换域名、旧域名偶尔复活，因此保留作最后兜底。
// 单请求放宽到 5s，改用「每批并发 3 路取先成功」，并用 BW_BUDGET 兜住整次调用。
var BW_TIMEOUT = 5000;
var BW_BUDGET = 10500;
var BW_DEAD = 0;
var BW_BATCH = 3;
var BW_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  + ' (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
var BW_MAIN = '香蕉短剧';
var BW_LIMIT = 50;
var BW_MAX_ITEMS = 60;
var BW_SEARCH_LIMIT = 30;
var BW_FREE_PAGES = 2;
var BW_FREE_ITEMS = 40;
var BW_LOCK = '该集需付费观看';
// 详情需要 2 个请求；批量查详情时限制条数，避免超出单次调用预算。
var BW_MAX_DETAIL = 2;

var BW_HOSTS = [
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
var BW_HOST_INDEX = 0;
var BW_TOKEN = '';
var BW_TOKEN_AT = 0;
var BW_DEVICE = '';

var BW_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

var BW_GLOBAL = typeof globalThis !== 'undefined'
  ? globalThis
  : (function () { return this; })();

function bwLog(msg) {
  try {
    if (typeof log === 'function') log('[banana-win] ' + msg);
  } catch (e) { /* 忽略 */ }
}

function bwNow() { return (new Date()).getTime(); }

function bwBegin() { BW_DEAD = bwNow() + BW_BUDGET; }

// 剩余预算内可等待的时间；不足 500ms 直接放弃，别再发新请求。
function bwWait(want) {
  var left = BW_DEAD ? BW_DEAD - bwNow() : BW_BUDGET;
  var cap = want && want < left ? want : left;
  return cap >= 500 ? cap : 0;
}

function bwClip(value, max) {
  if (value === undefined || value === null) return '';
  var text = String(value).replace(/^\s+|\s+$/g, '').replace(/\s+/g, ' ');
  if (!text) return '';
  return text.length > max ? text.substring(0, max) : text;
}

function bwNum(value) {
  if (value === undefined || value === null || value === '') return undefined;
  var n = Number(value);
  return isFinite(n) ? n : undefined;
}

function bwIsArray(value) {
  return Object.prototype.toString.call(value) === '[object Array]';
}

function bwHostFn() {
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

// 7 条线路互为镜像。逐条串行最坏 7 x timeout 必然超预算，
// 这里每批并发 3 路、取最先拿到非空 body 的一路，批间受 BW_BUDGET 约束。
async function bwOnce(fn, host, path, init, wait) {
  var opts0 = init || {};
  var headers0 = opts0.headers || {};
  var opts = {
    method: opts0.method || 'GET',
    timeout: wait,
    headers: {
      'User-Agent': BW_UA,
      Accept: headers0.Accept || 'application/json',
      Referer: host + '/'
    }
  };
  if (headers0['Content-Type']) opts.headers['Content-Type'] = headers0['Content-Type'];
  if (headers0.Authorization) opts.headers.Authorization = headers0.Authorization;
  if (opts0.body !== undefined && opts0.body !== null) opts.body = opts0.body;
  var raw = null;
  try {
    raw = await fn(host + path, opts);
  } catch (e) {
    return { code: 0, body: '' };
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
  return { code: code, body: body };
}

// 批内竞速：第一个非空 body 直接胜出，其余请求不再等待结果。
function bwFirst(list) {
  return new Promise(function (resolve) {
    var left = list.length;
    var settled = false;
    function finish(hit) {
      if (settled) return;
      settled = true;
      resolve(hit);
    }
    for (var i = 0; i < list.length; i++) {
      (function (item) {
        item.p.then(function (res) {
          if (!settled && res && res.body) {
            finish({ idx: item.idx, code: res.code, body: res.body });
            return;
          }
          left -= 1;
          if (left === 0) finish(null);
        }, function () {
          left -= 1;
          if (left === 0) finish(null);
        });
      })(list[i]);
    }
  });
}

async function bwFetch(path, init) {
  var fn = bwHostFn();
  if (!fn) return { code: 0, body: '' };
  var attempted = 0;
  while (attempted < BW_HOSTS.length) {
    var wait = bwWait();
    if (!wait) break;
    var batch = [];
    for (var i = 0; i < BW_BATCH && attempted < BW_HOSTS.length; i++, attempted++) {
      var idx = (BW_HOST_INDEX + attempted) % BW_HOSTS.length;
      batch.push({ idx: idx, p: bwOnce(fn, BW_HOSTS[idx], path, init, wait) });
    }
    var hit = await bwFirst(batch);
    if (hit) {
      BW_HOST_INDEX = hit.idx;
      return { code: hit.code, body: hit.body };
    }
  }
  return { code: 0, body: '' };
}

async function bwJson(path, init) {
  var res = await bwFetch(path, init);
  if (!res.body) return null;
  try {
    var data = JSON.parse(res.body);
    return data && typeof data === 'object' ? data : null;
  } catch (e) {
    return null;
  }
}

function bwRemarks(row) {
  var parts = [];
  if (row.commerce && typeof row.commerce.charge_type === 'string'
      && row.commerce.charge_type !== 'free') {
    parts.push('付费');
  }
  var eps = bwNum(row.episode_count);
  if (eps !== undefined && eps > 0) {
    parts.push(row.serial_status === 'serializing' ? '更新至' + eps + '集' : '全' + eps + '集');
  }
  return parts.join(' · ');
}

function bwTags(row) {
  var out = [];
  var groups = [row.tags, row.categories];
  for (var g = 0; g < groups.length; g++) {
    var list = groups[g];
    if (!bwIsArray(list)) continue;
    for (var i = 0; i < list.length && out.length < 8; i++) {
      var item = list[i];
      var name = typeof item === 'string' ? bwClip(item, 20) : bwClip(item && item.name, 20);
      if (name && out.indexOf(name) === -1) out.push(name);
    }
  }
  return out;
}

function bwItem(row) {
  if (!row || typeof row !== 'object') return null;
  var id = row.id === undefined || row.id === null ? '' : String(row.id);
  var title = bwClip(row.title, 200);
  if (!id || !title) return null;
  var vod = { vod_id: id, vod_name: title };
  var remarks = bwRemarks(row);
  if (remarks) vod.vod_remarks = remarks;
  var cover = bwClip(row.cover_url, 400);
  if (/^https?:\/\//i.test(cover)) vod.vod_pic = cover;
  var tags = bwTags(row);
  if (tags.length) vod.vod_tag_name = tags.join(' ');
  return vod;
}

async function bwFeed(cursor) {
  var path = '/api/feeds/recommended?limit=' + BW_LIMIT;
  if (cursor) path += '&cursor=' + encodeURIComponent(String(cursor));
  var body = await bwJson(path);
  var data = body && body.data ? body.data : null;
  if (!data) return { rows: [], next: null };
  return {
    rows: bwIsArray(data.items) ? data.items : [],
    next: data.next_cursor ? String(data.next_cursor) : null
  };
}

function bwIsFree(row) {
  return !!(row && row.commerce && row.commerce.charge_type === 'free');
}

async function bwCollectFree(cursor, maxPages, maxItems) {
  var items = [];
  var seen = {};
  var next = cursor || null;
  var pageNo = 0;
  while (pageNo < maxPages) {
    var page = await bwFeed(next);
    if (!page.rows.length) break;
    pageNo += 1;
    for (var i = 0; i < page.rows.length; i++) {
      if (!bwIsFree(page.rows[i])) continue;
      var vod = bwItem(page.rows[i]);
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

function bwDevice() {
  if (BW_DEVICE) return BW_DEVICE;
  var hex = '0123456789abcdef';
  var raw = '';
  for (var i = 0; i < 32; i++) raw += hex.charAt(Math.floor(Math.random() * 16));
  raw = raw.substring(0, 12) + '4' + raw.substring(13, 16)
    + ((parseInt(raw.charAt(16), 16) & 3) | 8).toString(16) + raw.substring(17);
  BW_DEVICE = raw.substring(0, 8) + '-' + raw.substring(8, 12) + '-' + raw.substring(12, 16)
    + '-' + raw.substring(16, 20) + '-' + raw.substring(20);
  return BW_DEVICE;
}

// 游客会话只换匿名凭据，不涉及账号登录，也不解锁任何需要付费的分集。
async function bwToken(force) {
  var now = (new Date()).getTime();
  if (!force && BW_TOKEN && now < BW_TOKEN_AT) return BW_TOKEN;
  var body = await bwJson('/api/guest-sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: bwDevice() })
  });
  var data = body && body.data ? body.data : null;
  if (!data || typeof data.access_token !== 'string' || !data.access_token) return '';
  BW_TOKEN = data.access_token;
  var exp = Date.parse(String(data.expires_at || ''));
  var ttl = isFinite(exp) ? Math.max(60, Math.floor((exp - now) / 1000) - 60) : 600;
  BW_TOKEN_AT = now + ttl * 1000;
  return BW_TOKEN;
}

async function bwSession(episodeId, token) {
  var body = await bwJson('/api/playback/sessions', {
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

async function bwDetailOne(id) {
  var dramaBody = await bwJson('/api/dramas/' + encodeURIComponent(id));
  var catalogBody = await bwJson('/api/v1/commerce/catalog/' + encodeURIComponent(id));
  var drama = dramaBody && dramaBody.data ? dramaBody.data : null;
  var data = catalogBody && catalogBody.data ? catalogBody.data : null;
  var catalog = data && data.catalog && typeof data.catalog === 'object' ? data.catalog : null;
  if (!drama || !catalog) return null;
  var vod = bwItem(drama);
  if (!vod) return null;
  vod.vod_id = id;
  var intro = bwClip(drama.description, 800);
  if (intro) vod.vod_content = intro;
  var access = {};
  if (data.access && bwIsArray(data.access)) {
    for (var a = 0; a < data.access.length; a++) {
      var row = data.access[a];
      if (row && row.episode_id !== undefined && row.episode_id !== null) {
        access[String(row.episode_id)] = row;
      }
    }
  }
  var eps = bwIsArray(catalog.episodes) ? catalog.episodes : [];
  var urls = [];
  for (var i = 0; i < eps.length; i++) {
    var ep = eps[i];
    if (!ep || typeof ep !== 'object') continue;
    var num = bwNum(ep.episode_number);
    var epId = ep.id === undefined || ep.id === null ? '' : String(ep.id);
    if (!epId) continue;
    var acc = access[epId];
    var can = acc && typeof acc.can_play === 'boolean' ? acc.can_play : (ep.is_first === true);
    var label = '第' + (num !== undefined ? num : (i + 1)) + '集';
    if (!can) label += '（付费）';
    urls.push(label + '$' + id + '|' + epId);
  }
  if (urls.length) {
    vod.vod_play_from = BW_MAIN;
    vod.vod_play_url = urls.join('#');
  }
  return vod;
}

async function bwDetail(ids) {
  var list = [];
  var parts = String(ids === undefined || ids === null ? '' : ids).split(',');
  var tried = 0;
  for (var i = 0; i < parts.length && tried < BW_MAX_DETAIL; i++) {
    var id = bwClip(parts[i], 64);
    if (!BW_UUID_RE.test(id)) continue;
    tried += 1;
    var vod = await bwDetailOne(id);
    if (vod) list.push(vod);
  }
  return { list: list };
}

async function bwPlay(id) {
  var parts = String(id === undefined || id === null ? '' : id).split('|');
  var mediaId = bwClip(parts[0], 64);
  var epId = bwClip(parts[1], 64);
  if (!BW_UUID_RE.test(mediaId) || !BW_UUID_RE.test(epId)) {
    return { parse: 0, jx: 0, url: '', msg: '分集标识不合法' };
  }
  var token = await bwToken(false);
  if (!token) return { parse: 0, jx: 0, url: '', msg: '获取游客凭据失败' };
  var res = await bwSession(epId, token);
  if (!res.url && !res.code) {
    // 凭据可能已在上游失效：强制换一次再试。
    var again = await bwToken(true);
    if (again && again !== token) res = await bwSession(epId, again);
  }
  if (!res.url) {
    return {
      parse: 0, jx: 0, url: '',
      msg: res.code === 'PAYMENT_REQUIRED' ? BW_LOCK : '上游拒绝访问该分集'
    };
  }
  return {
    parse: 0,
    jx: 0,
    url: res.url,
    header: { 'User-Agent': BW_UA, Referer: BW_HOSTS[BW_HOST_INDEX] + '/' }
  };
}

function bwHome() {
  return {
    class: [
      { type_id: 'bn:recommended', type_name: '为你推荐' },
      { type_id: 'bn:free', type_name: '免费专区' }
    ],
    filters: {}
  };
}

async function bwHomeVod() {
  var page = await bwFeed(null);
  var list = [];
  var seen = {};
  for (var i = 0; i < page.rows.length && list.length < BW_MAX_ITEMS; i++) {
    var vod = bwItem(page.rows[i]);
    if (!vod || seen[vod.vod_id]) continue;
    seen[vod.vod_id] = 1;
    list.push(vod);
  }
  return { list: list };
}

async function bwCategory(tid, pg) {
  var page = bwNum(pg) === undefined ? 1 : parseInt(pg, 10);
  if (!isFinite(page) || page < 1) page = 1;
  var id = tid === undefined || tid === null ? '' : String(tid);
  if (id === 'bn:free' || id === 'free') {
    // 免费剧只能本地筛出，一页最多翻两次上游游标，不跟随宿主翻页。
    var free = await bwCollectFree(null, BW_FREE_PAGES, BW_FREE_ITEMS);
    return { list: free, page: 1, pagecount: 1, limit: 0 };
  }
  if (id !== '' && id !== 'bn:recommended' && id !== 'recommended') {
    return { list: [], page: page, pagecount: page, limit: 0 };
  }
  var feed = await bwFeed(null);
  var list = [];
  for (var i = 0; i < feed.rows.length && list.length < BW_MAX_ITEMS; i++) {
    var vod = bwItem(feed.rows[i]);
    if (vod) list.push(vod);
  }
  return { list: list, page: 1, pagecount: 1, limit: list.length };
}

async function bwSearch(wd, quick, pg) {
  var word = bwClip(wd, 60);
  var page = bwNum(pg) === undefined ? 1 : parseInt(pg, 10);
  if (!isFinite(page) || page < 1) page = 1;
  if (!word) return { list: [], page: page, pagecount: page, limit: 0 };
  var body = await bwJson('/api/search?q=' + encodeURIComponent(word) + '&limit=' + BW_SEARCH_LIMIT);
  var data = body && body.data ? body.data : null;
  var rows = data && bwIsArray(data.items) ? data.items : [];
  var list = [];
  var seen = {};
  for (var i = 0; i < rows.length; i++) {
    var vod = bwItem(rows[i]);
    if (!vod || seen[vod.vod_id]) continue;
    seen[vod.vod_id] = 1;
    list.push(vod);
  }
  return { list: list, page: 1, pagecount: 1, limit: list.length };
}

function bwToString(value) {
  try {
    return JSON.stringify(value);
  } catch (e) {
    return '{"list":[]}';
  }
}

function bwUseHost(host) {
  if (typeof host !== 'string' || !/^https:\/\//i.test(host)) return false;
  var base = host.replace(/\/+$/, '');
  var idx = BW_HOSTS.indexOf(base);
  if (idx >= 0) BW_HOST_INDEX = idx;
  else {
    BW_HOSTS.unshift(base);
    BW_HOST_INDEX = 0;
  }
  return true;
}

function init(cfg) {
  try {
    var ext = cfg && typeof cfg === 'object' && cfg.ext !== undefined ? cfg.ext : cfg;
    if (ext && typeof ext === 'object') {
      bwUseHost(ext.host);
    } else if (typeof ext === 'string' && ext) {
      var obj = JSON.parse(ext);
      if (obj && typeof obj === 'object') bwUseHost(obj.host);
    }
  } catch (e) { /* ext 不是 JSON 时忽略 */ }
  return '';
}

async function homeContent(filter) { bwBegin(); return bwToString(bwHome()); }
async function home(filter) { return homeContent(filter); }
async function homeVod() { bwBegin(); return bwToString(await bwHomeVod()); }
async function categoryContent(tid, pg, filter, extend) { bwBegin(); return bwToString(await bwCategory(tid, pg)); }
async function detailContent(ids) { bwBegin(); return bwToString(await bwDetail(ids)); }
async function searchContent(wd, quick, pg) { bwBegin(); return bwToString(await bwSearch(wd, quick, pg)); }
async function playerContent(flag, id) { bwBegin(); return bwToString(await bwPlay(id)); }

async function category(tid, pg, filter, extend) { return categoryContent(tid, pg, filter, extend); }
async function detail(ids) { return detailContent(ids); }
async function search(wd, quick, pg) { return searchContent(wd, quick, pg); }
async function play(flag, id) { return playerContent(flag, id); }

var BW_SPIDER = {
  init: init, home: home, homeContent: homeContent, homeVod: homeVod,
  category: category, categoryContent: categoryContent,
  detail: detail, detailContent: detailContent,
  search: search, searchContent: searchContent,
  play: play, playerContent: playerContent
};

if (typeof module !== 'undefined' && module && typeof module === 'object') {
  try { module.exports = BW_SPIDER; } catch (e) { /* 隔离环境忽略 */ }
}
if (typeof globalThis !== 'undefined') {
  try { globalThis.__JS_SPIDER__ = BW_SPIDER; } catch (e) { /* 忽略 */ }
}
try {
  if (typeof __jsEvalReturn === 'function') {
    __jsEvalReturn(function () { return BW_SPIDER; });
  }
} catch (e) { /* 非 CatVod 环境忽略 */ }

BW_GLOBAL.init = init;
BW_GLOBAL.homeContent = homeContent;
BW_GLOBAL.home = home;
BW_GLOBAL.homeVod = homeVod;
BW_GLOBAL.categoryContent = categoryContent;
BW_GLOBAL.detailContent = detailContent;
BW_GLOBAL.searchContent = searchContent;
BW_GLOBAL.playerContent = playerContent;