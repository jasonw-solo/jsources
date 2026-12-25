/**
 * 911爆料网 — MarcoMovie 桌面端（Windows / iOS / macOS）async 脚本源
 *
 * 桌面端 req 是 async，返回 Promise<{code,url,headers,content}>（js_source_host.dart:1034），
 * 宿主会 await 脚本方法的返回值，因此这里全部 async/await。
 * 站点结构与选择器说明见 bl911-spider.js（Android 同步版）。
 */

var BT_VERSION = '1.2.1';
var BT_ORIGIN = 'https://d9altmxkp5q0i.cloudfront.net';
var BT_FALLBACK = 'https://blw66.com';
// 主域 blw66.com 在本机多次实测直接 URLError/12s 超时（能返回时还常是政府反诈拦截页），
// CloudFront 是完整镜像且 2.2~2.3s / 303KB，故默认走镜像、主域降为备用线路。
// 桌面端单次调用预算 12s；单请求 5s，BT_BUDGET 兜住整次调用，超预算就降级为空而不是整体失败。
var BT_TIMEOUT = 5000;
var BT_FALLBACK_TIMEOUT = 5000;
var BT_BUDGET = 10500;
var BT_DEAD = 0;
var BT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  + ' (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
var BT_MAIN = '911爆料网';
var BT_PAGE_SIZE = 15;
var BT_MAX_CARDS = 60;
var BT_MAX_VIDEOS = 48;
var BT_FALLBACK_TRIED = false;

var BT_CATEGORIES = [
  { id: 'jrgb', name: '今日吃瓜' },
  { id: 'blqw', name: '猎奇吃瓜' },
  { id: 'mjmsjb', name: '世界杯黑料' },
  { id: 'rlph', name: '黑料排行' },
  { id: 'zqbb', name: '世界杯宝贝' },
  { id: 'ssdbl', name: '热点吃瓜' },
  { id: 'hjsq', name: '海角社区' },
  { id: 'mrds', name: '每日大赛' },
  { id: 'xyss', name: '校园吃瓜' },
  { id: 'mxhl', name: '明星吃瓜' },
  { id: 'whbl', name: '网红黑料' },
  { id: 'bgzq', name: '反差爆料' },
  { id: 'fljq', name: '福利视频' },
  { id: 'crfys', name: '午夜剧场' },
  { id: 'thjx', name: '探花经典' },
  { id: 'dmhv', name: '动漫天堂' },
  { id: 'slec', name: '影视床戏' },
  { id: 'zksr', name: 'SM专区' },
  { id: 'crlz', name: '网黄专辑' },
  { id: 'ntll', name: '男男女女' },
  { id: 'rmgb', name: '911独家爆料' },
  { id: 'tksm', name: '偷窥泄密' },
  { id: 'kpzj', name: '看片专辑' },
  { id: 'aidj', name: 'AI短剧' },
  { id: 'sgpjs', name: '水果派解说' },
  { id: 'shijiebei', name: '优先投放区' },
  { id: 'sports-live', name: '体育直播' }
];

var BT_GLOBAL = typeof globalThis !== 'undefined'
  ? globalThis
  : (function () { return this; })();

function btLog(msg) {
  try {
    if (typeof log === 'function') log('[911] ' + msg);
  } catch (e) { /* 忽略 */ }
}

function btNow() { return (new Date()).getTime(); }

function btBegin() { BT_DEAD = btNow() + BT_BUDGET; }

// 剩余预算内可等待的时间；不足 500ms 直接放弃，别再发新请求。
function btWait(want) {
  var left = BT_DEAD ? BT_DEAD - btNow() : BT_BUDGET;
  var cap = want && want < left ? want : left;
  return cap >= 500 ? cap : 0;
}

function btClip(value, max) {
  if (value === undefined || value === null) return '';
  var text = String(value).replace(/^\s+|\s+$/g, '').replace(/\s+/g, ' ');
  if (!text) return '';
  return text.length > max ? text.substring(0, max) : text;
}

function btInt(value, fallback) {
  var n = parseInt(value, 10);
  return isFinite(n) && n > 0 ? n : fallback;
}

function btIsArray(value) {
  return Object.prototype.toString.call(value) === '[object Array]';
}

function btDecodeEntities(text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/&#x([0-9a-f]+);/gi, function (_m, hex) {
      return String.fromCharCode(parseInt(hex, 16));
    })
    .replace(/&#(\d+);/g, function (_m, dec) {
      return String.fromCharCode(parseInt(dec, 10));
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function btStripTags(html) {
  var body = String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return btDecodeEntities(body).replace(/\s+/g, ' ');
}

function btHostFn() {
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

async function btFetch(url, init) {
  var fn = btHostFn();
  if (!fn) return { code: 0, body: '' };
  var opts = init || {};
  var headers = opts.headers || {};
  headers['User-Agent'] = headers['User-Agent'] || BT_UA;
  // 默认线路与备用线路不同域，Referer 跟随本次请求的 origin，避免跨域被拒。
  var ref = /^(https?:\/\/[^\/]+)/.exec(String(url));
  headers['Referer'] = headers['Referer'] || (ref ? ref[1] + '/' : BT_ORIGIN + '/');
  headers.Accept = headers.Accept || 'text/html,application/xhtml+xml';
  opts.headers = headers;
  opts.method = opts.method || 'GET';
  var wait = btWait(opts.timeout || BT_TIMEOUT);
  if (!wait) return { code: 0, body: '' };
  opts.timeout = wait;
  var raw = null;
  try {
    raw = await fn(url, opts);
  } catch (e) {
    btLog('请求异常 ' + e);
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

// 主域曾返回政府反诈拦截页（200 + 无列表 HTML），只判断 body 非空会把它当正常页，
// 结果是空列表且永远不切备用线路。这里要求正文出现站点自身的结构标记。
function btPageOk(html) {
  if (!html) return false;
  return /post-card-|post-title|page-navigator|dplayer/.test(html);
}

async function btPage(path) {
  var res = await btFetch(BT_ORIGIN + path);
  if (btPageOk(res.body)) return res.body;
  if (!BT_FALLBACK_TRIED && BT_FALLBACK && BT_ORIGIN !== BT_FALLBACK) {
    BT_FALLBACK_TRIED = true;
    res = await btFetch(BT_FALLBACK + path, { timeout: BT_FALLBACK_TIMEOUT });
    if (btPageOk(res.body)) {
      BT_ORIGIN = BT_FALLBACK;
      btLog('切换备用线路 ' + BT_ORIGIN);
      return res.body;
    }
  }
  return '';
}

// 从 start 处的 div 开标签按嵌套层级配对，取出完整块。
function btDivBlock(html, start) {
  var tagRe = /<(\/?)div\b[^>]*>/gi;
  var depth = 0;
  var i = start;
  var closed = false;
  while (i < html.length) {
    tagRe.lastIndex = i;
    var t = tagRe.exec(html);
    if (!t) break;
    depth += t[1] ? -1 : 1;
    i = t.index + t[0].length;
    if (depth === 0) { closed = true; break; }
  }
  return { text: html.substring(start, closed ? i : html.length), end: closed ? i : html.length };
}

function btCardTitle(block) {
  var m = /<h2\b[^>]*post-card-title[^>]*>([\s\S]*?)<\/h2>/i.exec(block);
  if (!m) return '';
  return btClip(btStripTags(m[1]), 200);
}

// 卡片外层以 id="post-card-{文章id}" 定位，标题在 h2.post-card-title。
function btCards(html, limit) {
  var list = [];
  var seen = {};
  var re = /<div\b[^>]*id="post-card-(\d{1,12})"[^>]*>/gi;
  var pos = 0;
  while (pos < html.length) {
    re.lastIndex = pos;
    var m = re.exec(html);
    if (!m) break;
    var block = btDivBlock(html, m.index);
    pos = block.end > m.index ? block.end : m.index + m[0].length;
    var id = m[1];
    if (seen[id]) continue;
    var title = btCardTitle(block.text);
    if (!title) continue;
    seen[id] = 1;
    list.push({ vod_id: id, vod_name: title });
    if (list.length >= limit) break;
  }
  return list;
}

function btHasNext(html) {
  return /class="[^"]*page-navigator[^"]*"[\s\S]*?(?:class="[^"]*\bnext\b|>\s*下一页)/i.test(html);
}

// 页面属性单引号、双引号都有：data-config 常见单引号包裹的 JSON。
function btAttr(tag, name) {
  var safe = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  var re = new RegExp('\\b' + safe + '\\s*=\\s*(["\'])([\\s\\S]*?)\\1', 'i');
  var m = re.exec(tag);
  return m ? m[2] : '';
}

function btJsonAttr(tag, name) {
  var raw = btAttr(tag, name);
  if (!raw) return null;
  var text = btDecodeEntities(raw);
  try {
    var value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch (e) {
    return null;
  }
}

// 视频线路：video.url 为主线路，video.urls[] 为不同域名的备用线路，video_h265 为 H.265。
function btLines(video, h265) {
  var rows = [];
  var seenUrl = {};
  function add(url, label, id) {
    if (!url || !/^https?:\/\//i.test(url) || seenUrl[url]) return;
    seenUrl[url] = 1;
    rows.push({ id: id, label: label, url: url });
  }
  if (video && typeof video.url === 'string') add(video.url, '默认', 'default');
  if (video && btIsArray(video.urls)) {
    for (var i = 0; i < video.urls.length; i++) {
      var u = video.urls[i] || {};
      add(u.url, btClip(u.name, 30) || ('线路' + (i + 1)),
        btClip(u.id, 30) || ('l' + (i + 1)));
    }
  }
  if (h265 && typeof h265.url === 'string') add(h265.url, 'H.265', 'h265');
  var seenId = {};
  for (var j = 0; j < rows.length; j++) {
    var lid = rows[j].id || ('l' + (j + 1));
    while (seenId[lid]) lid = lid + '_' + j;
    seenId[lid] = 1;
    rows[j].id = lid;
  }
  return rows;
}

// 一篇正文可能内嵌多个 div.dplayer，每个视频算一集（合集帖最多几十个）。
function btVideos(html) {
  var out = [];
  var seen = {};
  var re = /<div\b[^>]*class=["'][^"']*\bdplayer\b[^"']*["'][^>]*>/gi;
  var m;
  while ((m = re.exec(html))) {
    var tag = m[0];
    if (tag.indexOf('data-config=') === -1) continue;
    var cfg = btJsonAttr(tag, 'data-config');
    if (!cfg || !cfg.video) continue;
    var lines = btLines(cfg.video, cfg.video_h265);
    if (!lines.length) continue;
    var vid = btClip(btAttr(tag, 'data-video_id'), 64) || ('v' + (out.length + 1));
    if (seen[vid]) vid = vid + '-' + (out.length + 1);
    seen[vid] = 1;
    var rawTitle = btClip(btAttr(tag, 'data-video_title'), 200);
    var num = /(\d{1,4})\s*$/.exec(rawTitle);
    out.push({ id: vid, title: rawTitle, number: num ? num[1] : '', lines: lines });
    if (out.length >= BT_MAX_VIDEOS) break;
  }
  return out;
}

// 以首个出现的线路 id 定义列顺序；不同集的线路集合可能不完全一致。
function btCols(videos) {
  var cols = [];
  var seen = {};
  for (var i = 0; i < videos.length; i++) {
    var lines = videos[i].lines;
    for (var j = 0; j < lines.length; j++) {
      if (seen[lines[j].id]) continue;
      seen[lines[j].id] = 1;
      cols.push({ id: lines[j].id, label: lines[j].label });
    }
  }
  return cols;
}

function btLineOf(lines, lineId, index) {
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].id === lineId) return lines[i];
  }
  return index < lines.length ? lines[index] : null;
}

function btEpLabel(video, index) {
  var label = btClip(video.number, 20) || ('第' + (index + 1) + '集');
  return label.replace(/[#$]/g, ' ');
}

function btContentText(html) {
  var m = /<div\b[^>]*class="[^"]*post-content[^"]*"[^>]*>/i.exec(html);
  if (!m) return '';
  var block = btDivBlock(html, m.index).text;
  var text = btStripTags(block);
  text = text.replace(/吃瓜地址[^\s]*/g, ' ').replace(/\s+/g, ' ');
  return btClip(text, 800);
}

async function btDetail(ids) {
  var list = [];
  var parts = String(ids === undefined || ids === null ? '' : ids).split(',');
  for (var i = 0; i < parts.length; i++) {
    var id = parts[i].replace(/[^0-9]/g, '');
    if (!id) continue;
    var html = await btPage('/archives/' + id + '/');
    if (!html) continue;
    var h1 = /<h1\b[^>]*post-title[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
    if (!h1) continue;
    var title = btClip(btStripTags(h1[1]), 200);
    if (!title) continue;
    var vod = { vod_id: id, vod_name: title };
    var content = btContentText(html);
    if (content) vod.vod_content = content;
    var author = /<a\b[^>]*href="\/author\/[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(html);
    if (author) {
      var name = btClip(btStripTags(author[1]), 60);
      if (name) vod.vod_actor = name;
    }
    var videos = btVideos(html);
    if (videos.length) {
      var cols = btCols(videos);
      var from = [];
      var urls = [];
      for (var k = 0; k < cols.length; k++) {
        var eps = [];
        for (var v = 0; v < videos.length; v++) {
          var line = btLineOf(videos[v].lines, cols[k].id, k);
          if (!line) continue;
          eps.push(btEpLabel(videos[v], v) + '$' + id + '|' + videos[v].id + '|' + line.id);
        }
        if (!eps.length) continue;
        from.push(cols[k].label);
        urls.push(eps.join('#'));
      }
      if (from.length) {
        vod.vod_play_from = from.join('$$$');
        vod.vod_play_url = urls.join('$$$');
      }
    }
    list.push(vod);
  }
  return { list: list };
}

async function btPlay(id) {
  var parts = String(id === undefined || id === null ? '' : id).split('|');
  var articleId = (parts[0] || '').replace(/[^0-9]/g, '');
  var videoId = parts[1] || '';
  var lineId = parts[2] || '';
  if (!articleId) return { parse: 0, jx: 0, url: '', msg: '作品标识不合法' };
  var html = await btPage('/archives/' + articleId + '/');
  if (!html) return { parse: 0, jx: 0, url: '', msg: '正文页读取失败' };
  var videos = btVideos(html);
  if (!videos.length) return { parse: 0, jx: 0, url: '', msg: '该内容没有视频' };
  var video = videos[0];
  for (var i = 0; i < videos.length; i++) {
    if (videos[i].id === videoId) { video = videos[i]; break; }
  }
  var chosen = video.lines[0];
  for (var j = 0; j < video.lines.length; j++) {
    if (video.lines[j].id === lineId) { chosen = video.lines[j]; break; }
  }
  return {
    parse: 0,
    jx: 0,
    url: chosen.url,
    header: { 'User-Agent': BT_UA, 'Referer': BT_ORIGIN + '/' }
  };
}

function btHome() {
  var cls = [{ type_id: 'latest', type_name: '最新爆料' }];
  for (var i = 0; i < BT_CATEGORIES.length; i++) {
    cls.push({
      type_id: 'cat:' + BT_CATEGORIES[i].id,
      type_name: BT_CATEGORIES[i].name
    });
  }
  return { class: cls, filters: {} };
}

async function btHomeVod() {
  return { list: btCards(await btPage('/'), BT_MAX_CARDS) };
}

async function btCategory(tid, pg) {
  var page = btInt(pg, 1);
  var id = tid === undefined || tid === null ? '' : String(tid);
  var path;
  if (id === '' || id === 'latest' || id === 'home') {
    path = page <= 1 ? '/' : '/page/' + page + '/';
  } else {
    var slug = id.indexOf('cat:') === 0 ? id.substring(4) : id;
    if (!/^[a-z0-9-]{1,32}$/i.test(slug)) {
      return { list: [], page: page, pagecount: page, limit: 0 };
    }
    path = page <= 1
      ? '/category/' + slug + '/'
      : '/category/' + slug + '/' + page + '/';
  }
  var html = await btPage(path);
  var list = btCards(html, BT_MAX_CARDS);
  var pagecount = (list.length >= BT_PAGE_SIZE && btHasNext(html)) ? page + 1 : page;
  return { list: list, page: page, pagecount: pagecount, limit: list.length };
}

async function btSearch(wd, quick, pg) {
  var word = btClip(wd, 100);
  var page = btInt(pg, 1);
  if (!word) return { list: [], page: page, pagecount: page, limit: 0 };
  var base = '/search/' + encodeURIComponent(word) + '/';
  var html = await btPage(page <= 1 ? base : base + page + '/');
  var list = btCards(html, BT_MAX_CARDS);
  var pagecount = (list.length >= BT_PAGE_SIZE && btHasNext(html)) ? page + 1 : page;
  return { list: list, page: page, pagecount: pagecount, limit: list.length };
}

function btToString(value) {
  try {
    return JSON.stringify(value);
  } catch (e) {
    return '{"list":[]}';
  }
}

function btUseHost(host) {
  if (typeof host === 'string' && /^https:\/\//i.test(host)) {
    BT_ORIGIN = host.replace(/\/+$/, '');
    BT_FALLBACK_TRIED = false;
    return true;
  }
  return false;
}

function init(cfg) {
  try {
    var ext = cfg && typeof cfg === 'object' && cfg.ext !== undefined ? cfg.ext : cfg;
    if (ext && typeof ext === 'object') {
      btUseHost(ext.host);
    } else if (typeof ext === 'string' && ext) {
      var obj = JSON.parse(ext);
      if (obj && typeof obj === 'object') btUseHost(obj.host);
    }
  } catch (e) { /* ext 不是 JSON 时忽略 */ }
  return '';
}

async function homeContent(filter) { btBegin(); return btToString(btHome()); }
async function home(filter) { return homeContent(filter); }
async function homeVod() { btBegin(); return btToString(await btHomeVod()); }
async function categoryContent(tid, pg, filter, extend) { btBegin(); return btToString(await btCategory(tid, pg)); }
async function detailContent(ids) { btBegin(); return btToString(await btDetail(ids)); }
async function searchContent(wd, quick, pg) { btBegin(); return btToString(await btSearch(wd, quick, pg)); }
async function playerContent(flag, id) { btBegin(); return btToString(await btPlay(id)); }

function category(tid, pg, filter, extend) { return categoryContent(tid, pg, filter, extend); }
function detail(ids) { return detailContent(ids); }
function search(wd, quick, pg) { return searchContent(wd, quick, pg); }
function play(flag, id) { return playerContent(flag, id); }

var BT_SPIDER = {
  init: init, home: home, homeContent: homeContent, homeVod: homeVod,
  category: category, categoryContent: categoryContent,
  detail: detail, detailContent: detailContent,
  search: search, searchContent: searchContent,
  play: play, playerContent: playerContent
};

if (typeof module !== 'undefined' && module && typeof module === 'object') {
  try { module.exports = BT_SPIDER; } catch (e) { /* 隔离环境忽略 */ }
}
if (typeof globalThis !== 'undefined') {
  try { globalThis.__JS_SPIDER__ = BT_SPIDER; } catch (e) { /* 忽略 */ }
}
try {
  if (typeof __jsEvalReturn === 'function') {
    __jsEvalReturn(function () { return BT_SPIDER; });
  }
} catch (e) { /* 非 CatVod 环境忽略 */ }

BT_GLOBAL.init = init;
BT_GLOBAL.homeContent = homeContent;
BT_GLOBAL.home = home;
BT_GLOBAL.homeVod = homeVod;
BT_GLOBAL.categoryContent = categoryContent;
BT_GLOBAL.detailContent = detailContent;
BT_GLOBAL.searchContent = searchContent;
BT_GLOBAL.playerContent = playerContent;