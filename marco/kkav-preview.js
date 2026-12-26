/**
 * KKAV — MarcoMovie 桌面端 preview 脚本源（preview 订阅通道专用）
 *
 * 与 kkav-win.js 的差异：单请求超时 8s、单方法预算 11s、空列表诊断条目。
 *
 * 桌面端 req 是 async，返回 Promise<{code,url,headers,content}>（js_source_host.dart:1034），
 * 宿主会 await 脚本方法的返回值，因此这里全部 async/await。
 * 站点结构与选择器说明见 kkav-spider.js（Android 同步版）。
 */

var KK_VERSION = '1.2.3';
// 站点域名按天轮换：这里放当前有效域名，失效时再解析导航页的 url2.push 自愈。
var KK_ORIGIN = 'https://www.75trfy.com';
// 导航页本身也会换域名，单个入口挂掉就没有候选了，因此列两个永久入口。
var KK_NAVS = [
  'https://nnss88.com/',
  'https://www.28hcrb.com/index.htm'
];
// 已确认可用的站点：导航页全不可达时逐个验证兜底。
var KK_KNOWN = [
  'https://www.75trfy.com',
  'https://www.28hcrb.com'
];
var KK_TUPATH = 'https://ddd.aisheji8.com/data/';
// 桌面端单次调用预算 12s；首页要 config.js + home.htm 两次串行，详情页还要 config.js。
// 单请求 3s 对轮换域名太紧，放宽到 5s；KK_BUDGET 兜住整次调用。
var KK_TIMEOUT = 8000;
var KK_BUDGET = 11000;
var KK_DIAG = '';
var KK_DEAD = 0;
var KK_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  + ' (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
var KK_MAIN = 'KKAV';
var KK_MAX_PAGE = 60;
var KK_FULL_HINT = 25;
var KK_CACHE_TTL = 300000;

var KK_CONF = null;
var KK_CONF_AT = 0;
var KK_CONF_ORIGIN = '';

var KK_GLOBAL = typeof globalThis !== 'undefined'
  ? globalThis
  : (function () { return this; })();

function kkLog(msg) {
  try {
    if (typeof log === 'function') log('[kkav] ' + msg);
  } catch (e) { /* 忽略 */ }
}

function kkNow() { return (new Date()).getTime(); }

function kkBegin() { KK_DEAD = kkNow() + KK_BUDGET; }

// 剩余预算内可等待的时间；不足 500ms 直接放弃，别再发新请求。
function kkWait(want) {
  var left = KK_DEAD ? KK_DEAD - kkNow() : KK_BUDGET;
  var cap = want && want < left ? want : left;
  return cap >= 500 ? cap : 0;
}

function kkClip(value, max) {
  if (value === undefined || value === null) return '';
  var text = String(value).replace(/^\s+|\s+$/g, '').replace(/\s+/g, ' ');
  if (!text) return '';
  return text.length > max ? text.substring(0, max) : text;
}

function kkNum(value) {
  if (value === undefined || value === null || value === '') return undefined;
  var n = Number(value);
  return isFinite(n) ? n : undefined;
}

function kkInt(value, fallback) {
  var n = parseInt(value, 10);
  return isFinite(n) && n > 0 ? n : fallback;
}

function kkIsArray(value) {
  return Object.prototype.toString.call(value) === '[object Array]';
}

function kkDecodeEntities(text) {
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

function kkStripTags(html) {
  var body = String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return kkDecodeEntities(body).replace(/\s+/g, ' ');
}

var KK_ENCODED_RE = /decodeURIComponent\(\s*"([^"]+)"\s*(?:\.replace\([^)]*\))?\s*\)/i;

function kkPickEncoded(text) {
  var m = KK_ENCODED_RE.exec(String(text || ''));
  return m ? m[1] : '';
}

function kkDecodeUrlText(raw) {
  var text = String(raw === undefined || raw === null ? '' : raw).replace(/\+/g, ' ');
  try {
    return decodeURIComponent(text);
  } catch (e) {
    return text;
  }
}

function kkHostFn() {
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

var KK_B64_TABLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function kkBase64Bytes(b64) {
  if (typeof b64 !== 'string' || !b64) return null;
  var out = [];
  var buf = 0;
  var bits = 0;
  for (var i = 0; i < b64.length; i++) {
    var ch = b64.charAt(i);
    if (ch === '=') break;
    var v = KK_B64_TABLE.indexOf(ch);
    if (v < 0) continue;
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 0xff);
    }
  }
  return out;
}

function kkUtf8Text(bytes) {
  if (!bytes || !bytes.length) return '';
  try {
    if (typeof TextDecoder === 'function') {
      return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
    }
  } catch (e) { /* 回落到手动解码 */ }
  var out = '';
  var i = 0;
  while (i < bytes.length) {
    var c = bytes[i++];
    if (c < 0x80) { out += String.fromCharCode(c); continue; }
    var extra = c >= 0xf0 ? 3 : c >= 0xe0 ? 2 : c >= 0xc0 ? 1 : 0;
    if (!extra) { out += '\ufffd'; continue; }
    var cp = extra === 3 ? c & 0x07 : extra === 2 ? c & 0x0f : c & 0x1f;
    for (var k = 0; k < extra; k++) {
      var b = bytes[i++];
      if (b === undefined) { cp = 0xfffd; break; }
      cp = (cp << 6) | (b & 0x3f);
    }
    if (cp < 0x10000) {
      out += String.fromCharCode(cp);
    } else {
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

// 宿主未解压 gzip 时，utf8.decode(allowMalformed) 会产出大量 U+FFFD。
// 本站首页强制 gzip（Accept-Encoding: identity 也照发），所以这个分支是必需路径。
function kkLooksGarbled(body) {
  return typeof body === 'string' && body.length > 0 && body.indexOf('\ufffd') >= 0;
}

function kkCloneOpts(opts) {
  var out = {};
  for (var k in opts) {
    if (Object.prototype.hasOwnProperty.call(opts, k)) out[k] = opts[k];
  }
  return out;
}

// 取原始字节并以 DecompressionStream 解 gzip；不支持的环境返回空串。
async function kkFetchGzip(url, opts) {
  var fn = kkHostFn();
  if (!fn) return '';
  var o = kkCloneOpts(opts);
  o.buffer = 2;
  o.timeout = kkWait(o.timeout || KK_TIMEOUT);
  if (!o.timeout) return '';
  var raw = null;
  try {
    raw = await fn(url, o);
  } catch (e) {
    return '';
  }
  var b64 = '';
  if (raw && typeof raw === 'object') {
    if (typeof raw.content === 'string') b64 = raw.content;
    else if (typeof raw.body === 'string') b64 = raw.body;
  } else if (typeof raw === 'string') {
    b64 = raw;
  }
  var bytes = kkBase64Bytes(b64);
  if (!bytes || bytes.length < 3) return '';
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream !== 'function' ||
        typeof Blob !== 'function' || typeof Response !== 'function') {
      return '';
    }
    try {
      var ds = new DecompressionStream('gzip');
      var stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(ds);
      var buf = await new Response(stream).arrayBuffer();
      return kkUtf8Text(Array.prototype.slice.call(new Uint8Array(buf)));
    } catch (e) {
      return '';
    }
  }
  return kkUtf8Text(bytes);
}

async function kkFetch(url, init) {
  var fn = kkHostFn();
  if (!fn) return { code: 0, body: '' };
  var opts = init || {};
  var headers = opts.headers || {};
  headers['User-Agent'] = headers['User-Agent'] || KK_UA;
  headers.Accept = headers.Accept
    || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
  opts.headers = headers;
  opts.method = opts.method || 'GET';
  var wait = kkWait(opts.timeout || KK_TIMEOUT);
  if (!wait) return { code: 0, body: '' };
  opts.timeout = wait;
  var raw = null;
  try {
    raw = await fn(url, opts);
  } catch (e) {
    kkLog('请求异常 ' + e);
    return { code: 0, body: '' };
  }
  var code = 0;
  if (raw && typeof raw === 'object') {
    var parsed = kkNum(raw.code);
    code = parsed === undefined ? 0 : parsed;
    if (typeof raw.content === 'string') raw = raw.content;
    else if (typeof raw.body === 'string') raw = raw.body;
    else raw = '';
  }
  var body = typeof raw === 'string' ? raw : '';
  if (kkLooksGarbled(body)) {
    kkLog('content 疑似未解压的 gzip，按字节重取');
    var fixed = await kkFetchGzip(url, opts);
    if (fixed && !kkLooksGarbled(fixed)) body = fixed;
  }
  return { code: code, body: body };
}

function kkCollectDomains(text, out) {
  var re = /url2\.push\(\s*["']([^"']+)["']\s*\)/g;
  var m;
  while ((m = re.exec(String(text || '')))) {
    var parts = String(m[1]).split(',');
    for (var i = 0; i < parts.length; i++) {
      var domain = parts[i].replace(/^\s+|\s+$/g, '').toLowerCase();
      if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain) && out.indexOf(domain) === -1) {
        out.push(domain);
      }
    }
  }
}

function kkJumpDomains(html) {
  var out = [];
  var re = /decodeURIComponent\(\s*'([^']+)'\s*\)/g;
  var hit;
  while ((hit = re.exec(html))) {
    try {
      kkCollectDomains(decodeURIComponent(hit[1]), out);
    } catch (e) { /* 跳过无法解码的片段 */ }
  }
  kkCollectDomains(html, out);
  return out;
}

// 站群失效时返回的是一个只有 url2.push + location.href 的纯跳转页（约 2KB）。
// 只判断 body 是否为空会把跳转页当正常页面返回，列表就全是空的（2026-12 首页即如此）。
function kkIsJumpPage(html) {
  var text = String(html || '');
  if (!text) return false;
  if (/decodeURIComponent\(\s*['"]url2/i.test(text)) return true;
  if (/var\s+url2\s*=\s*new\s+Array/.test(text)) return true;
  if (/LockDomain\s*=\s*window\.location\.hostname/i.test(text)) return true;
  return false;
}

function kkJumpOrigins(html) {
  var domains = kkJumpDomains(html);
  var out = [];
  for (var i = 0; i < domains.length; i++) {
    var origin = 'https://www.' + domains[i];
    if (out.indexOf(origin) === -1) out.push(origin);
  }
  return out;
}

// 依次尝试：本次拿到的跳转页 → 各导航页解析出的域名 → 已确认站点。谁给出真页面就切到谁。
async function kkFollowJump(html, path) {
  var origins = kkJumpOrigins(html);
  for (var n = 0; n < KK_NAVS.length; n++) {
    if (!kkWait()) break;
    var extra = kkJumpOrigins((await kkFetch(KK_NAVS[n])).body);
    for (var k = 0; k < extra.length; k++) {
      if (origins.indexOf(extra[k]) === -1) origins.push(extra[k]);
    }
  }
  for (var m = 0; m < KK_KNOWN.length; m++) {
    if (origins.indexOf(KK_KNOWN[m]) === -1) origins.push(KK_KNOWN[m]);
  }
  for (var j = 0; j < origins.length; j++) {
    if (!kkWait()) break;
    var origin = origins[j];
    var body = (await kkFetch(origin + path)).body;
    if (body && !kkIsJumpPage(body)) {
      if (KK_ORIGIN !== origin) {
        KK_ORIGIN = origin;
        KK_CONF = null;
        kkLog('切换域名 ' + origin);
      }
      return body;
    }
  }
  return '';
}


async function kkPage(path) {
  var html = (await kkFetch(KK_ORIGIN + path)).body;
  if (html && !kkIsJumpPage(html)) return html;
  return kkFollowJump(html, path);
}

// config.js 是凯撒位移 3 位的混淆脚本，HLS / 图床 / MP4 主机都写在里面。
function kkCaesar(text) {
  var out = '';
  for (var i = 0; i < text.length; i++) {
    var code = text.charCodeAt(i);
    out += code >= 3 ? String.fromCharCode(code - 3) : text.charAt(i);
  }
  return out;
}

async function kkConfig(force) {
  var now = kkNow();
  if (!force && KK_CONF && now - KK_CONF_AT < KK_CACHE_TTL && KK_CONF_ORIGIN === KK_ORIGIN) {
    return KK_CONF;
  }
  var conf = {
    tupath: KK_TUPATH,
    m3u8path1: '',
    m3u8path2: '',
    av1path1: '',
    av1path2: '',
    downpath: '',
    isUseAv1: '0',
  };
  var raw = await kkPage('/js/config.js');
  if (!raw || raw.length < 200) {
    return conf;
  }
  var plain = kkCaesar(raw);
  var pick = function (name) {
    var m = new RegExp('var\\s+' + name + '\\s*=\\s*"([^"]*)"').exec(plain);
    return m ? m[1].replace(/^\s+|\s+$/g, '') : '';
  };
  conf.tupath = pick('tupath') || KK_TUPATH;
  conf.m3u8path1 = pick('m3u8path1');
  conf.m3u8path2 = pick('m3u8path2');
  conf.av1path1 = pick('av1m3u8path1');
  conf.av1path2 = pick('av1m3u8path2');
  conf.downpath = pick('downpath');
  conf.isUseAv1 = pick('isUseAv1') || '0';
  KK_CONF = conf;
  KK_CONF_AT = now;
  KK_CONF_ORIGIN = KK_ORIGIN;
  return conf;
}

// 按 div/section 嵌套层级配对，切出顶层块（正则无法正确处理嵌套）。
function kkSplitBlocks(html, tagName, classPattern) {
  var blocks = [];
  var openRe = classPattern
    ? new RegExp('<' + tagName + '\\b[^>]*class="[^"]*(?:' + classPattern + ')[^"]*"[^>]*>', 'gi')
    : new RegExp('<' + tagName + '\\b[^>]*>', 'gi');
  var tagRe = new RegExp('<(\\/?)' + tagName + '\\b[^>]*>', 'gi');
  var pos = 0;
  while (pos < html.length) {
    openRe.lastIndex = pos;
    var m = openRe.exec(html);
    if (!m) break;
    var depth = 0;
    var i = m.index;
    var closed = false;
    while (i < html.length) {
      tagRe.lastIndex = i;
      var t = tagRe.exec(html);
      if (!t) break;
      depth += t[1] ? -1 : 1;
      i = t.index + t[0].length;
      if (depth === 0) { closed = true; break; }
    }
    blocks.push(html.substring(m.index, closed ? i : html.length));
    pos = closed ? i : html.length;
  }
  return blocks;
}

function kkTitleOf(block) {
  var m = /<h4\b[^>]*av_data_title[^>]*>([\s\S]*?)<\/h4>/i.exec(block);
  if (!m) return '';
  var encoded = kkPickEncoded(m[1]);
  if (encoded) return kkClip(kkDecodeUrlText(encoded), 200);
  var plain = kkClip(kkStripTags(m[1]), 200);
  if (/%[0-9A-Fa-f]{2}/.test(plain)) return kkClip(kkDecodeUrlText(plain), 200);
  return plain;
}

function kkCards(html, limit) {
  var list = [];
  var seen = {};
  var blocks = kkSplitBlocks(String(html || ''), 'div', 'cell video-listing');
  for (var i = 0; i < blocks.length; i++) {
    var block = blocks[i];
    var link = /\/htm\/play(\d{1,10})\/(\d{1,20})\.htm/.exec(block);
    if (!link) continue;
    var id = link[1] + '|' + link[2];
    if (seen[id]) continue;
    var title = kkTitleOf(block);
    if (!title) continue;
    seen[id] = 1;
    var vod = { vod_id: id, vod_name: title };
    var resolution = /resolution_description[^>]*>\s*([0-9]{3,4}[PpKk])/.exec(block);
    var duration = /duration_format[^>]*>\s*(\d{1,3}):(\d{2}):(\d{2})/.exec(block);
    if (resolution) vod.vod_remarks = resolution[1].toUpperCase();
    else if (duration) {
      vod.vod_remarks = duration[1] + ':' + duration[2] + ':' + duration[3];
    }
    list.push(vod);
    if (limit && list.length >= limit) break;
  }
  return list;
}

async function kkMenu() {
  var list = [];
  var script = await kkPage('/js/menu.js');
  if (!script || script.length < 100) return list;
  var re = /href="\/htms\/list(\d{1,10})\/1\.htm"[^>]*>([^<]{1,60})<\/a>/g;
  var seen = {};
  var m;
  while ((m = re.exec(script))) {
    var tagId = m[1];
    if (seen[tagId]) continue;
    var name = kkClip(kkDecodeEntities(m[2]), 60);
    if (!name) continue;
    seen[tagId] = 1;
    list.push({ id: tagId, name: name });
    if (list.length >= 100) break;
  }
  return list;
}

function kkDetailTitle(html) {
  var h1 = /<h1\b[^>]*>[\s\S]{0,400}?decodeURIComponent\(\s*"([^"]+)"\s*(?:\.replace\([^)]*\))?\s*\)/i.exec(html);
  if (h1) return kkClip(kkDecodeUrlText(h1[1]), 200);
  var encoded = kkPickEncoded(html);
  if (encoded) return kkClip(kkDecodeUrlText(encoded), 200);
  var t = /<title>([\s\S]*?)<\/title>/i.exec(html);
  return t ? kkClip(kkStripTags(t[1]), 200) : '';
}

function kkStreams(html) {
  var stream = /setm3u8\(\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*'([^']*)'\s*\)/.exec(html);
  var download = /showline\(\s*"([^"]+)"\s*\)/.exec(html);
  return {
    av1: stream ? stream[1].replace(/^\s+|\s+$/g, '') : '',
    h264: stream ? stream[2].replace(/^\s+|\s+$/g, '') : '',
    h264hq: stream ? stream[3].replace(/^\s+|\s+$/g, '') : '',
    mp4: download ? download[1].replace(/^\s+|\s+$/g, '') : '',
  };
}

function kkJoin(base, rel) {
  var prefix = String(base === undefined || base === null ? '' : base).replace(/^\s+|\s+$/g, '');
  var suffix = String(rel === undefined || rel === null ? '' : rel).replace(/^\s+|\s+$/g, '');
  if (!suffix) return '';
  if (/^https?:\/\//i.test(suffix)) return suffix;
  if (!prefix) return '';
  if (prefix.charAt(prefix.length - 1) !== '/') prefix += '/';
  return prefix + suffix.replace(/^\/+/, '');
}

// 线路顺序与插件一致：AV1（站点开关）、H.264 普通/极速/高清、AV1 兜底、MP4。
function kkSources(info, conf) {
  var rows = [];
  var seen = {};
  function push(id, label, url) {
    if (!url || !/^https?:\/\//i.test(url) || seen[url]) return;
    seen[url] = 1;
    rows.push({ id: id, label: label, url: url });
  }
  var h264 = info.h264 || '';
  var av1 = info.av1 || '';
  var useAv1 = String(conf.isUseAv1 || '0') !== '0';
  if (useAv1 && av1) {
    push('av1-1', 'AV1普通', kkJoin(conf.av1path1, av1 + 'index.m3u8'));
    push('av1-2', 'AV1极速', kkJoin(conf.av1path2, av1 + 'index.m3u8'));
  }
  if (h264) {
    push('h264-1', 'H264普通', kkJoin(conf.m3u8path1, h264 + 'index.m3u8'));
    push('h264-2', 'H264极速', kkJoin(conf.m3u8path2, h264 + 'index.m3u8'));
  }
  if (info.h264hq) {
    push('h264-hq', 'H264高清', kkJoin(conf.m3u8path1, info.h264hq + 'index.m3u8'));
  }
  if (!useAv1 && av1) {
    push('av1-1', 'AV1', kkJoin(conf.av1path1, av1 + 'index.m3u8'));
  }
  if (info.mp4) push('mp4', 'MP4直连', kkJoin(conf.downpath, info.mp4));
  return rows;
}

function kkParseId(raw) {
  var parts = String(raw === undefined || raw === null ? '' : raw).split('|');
  var tagId = (parts[0] || '').replace(/[^0-9]/g, '');
  var movieId = (parts[1] || '').replace(/[^0-9]/g, '');
  if (!tagId || !movieId) return null;
  return { tagId: tagId, movieId: movieId, lineId: parts[2] || '' };
}

async function kkHome() {
  var cls = [{ type_id: 'home', type_name: '推荐' }];
  var menu = await kkMenu();
  for (var i = 0; i < menu.length; i++) {
    cls.push({ type_id: 'tag:' + menu[i].id, type_name: menu[i].name });
  }
  return { class: cls, filters: {} };
}

async function kkHomeVod() {
  var html = await kkPage('/home.htm');
  var list = kkCards(html, KK_MAX_PAGE);
  if (!list.length) {
    var alt = kkCards(await kkPage('/htms/list26/1.htm'), KK_MAX_PAGE);
    if (alt.length) list = alt;
  }
  if (!list.length) {
    // preview 通道专用：完全没数据时留一条可见诊断，用户截图即可定位是
    // 「域名取不到」还是「取到了但解析不到卡片」。
    // 正式订阅仍用 kkav-win.js，不受影响。
    KK_DIAG = 'origin=' + KK_ORIGIN + ' len=' + (html ? html.length : 0);
    list.push({ vod_id: 'diag', vod_name: '[诊断] KKAV 无数据 ' + KK_DIAG });
  }
  return { list: list };
}

async function kkCategory(tid, pg) {
  var page = kkInt(pg, 1);
  var id = tid === undefined || tid === null ? '' : String(tid);
  var path = '';
  if (id === '' || id === 'home') {
    path = '/home.htm';
  } else {
    var m = /^(?:tag:)?(\d{1,10})$/.exec(id);
    if (!m) return { list: [], page: page, pagecount: page, limit: 0 };
    path = '/htms/list' + m[1] + '/' + page + '.htm';
  }
  var list = kkCards(await kkPage(path), KK_MAX_PAGE);
  var pagecount = list.length >= KK_FULL_HINT ? page + 1 : page;
  return { list: list, page: page, pagecount: pagecount, limit: list.length };
}

async function kkSearch(wd, quick, pg) {
  var word = kkClip(wd, 100);
  var page = kkInt(pg, 1);
  if (!word) return { list: [], page: page, pagecount: page, limit: 0 };
  var path = '/list.jsp?tagid=&tj=&s=' + encodeURIComponent(word) + '&page=' + page;
  var list = kkCards(await kkPage(path), KK_MAX_PAGE);
  var pagecount = list.length >= KK_FULL_HINT ? page + 1 : page;
  return { list: list, page: page, pagecount: pagecount, limit: list.length };
}

async function kkDetail(ids) {
  var list = [];
  var parts = String(ids === undefined || ids === null ? '' : ids).split(',');
  for (var i = 0; i < parts.length; i++) {
    var parsed = kkParseId(kkClip(parts[i], 80));
    if (!parsed) continue;
    var html = await kkPage('/htm/play' + parsed.tagId + '/' + parsed.movieId + '.htm');
    if (!html) continue;
    var vod = {
      vod_id: parsed.tagId + '|' + parsed.movieId,
      vod_name: kkDetailTitle(html) || (parsed.tagId + '|' + parsed.movieId),
    };
    var rows = kkSources(kkStreams(html), await kkConfig(false));
    if (rows.length) {
      var from = [];
      var urls = [];
      for (var j = 0; j < rows.length; j++) {
        from.push(rows[j].label);
        urls.push('正片$' + parsed.tagId + '|' + parsed.movieId + '|' + rows[j].id);
      }
      vod.vod_play_from = from.join('$$$');
      vod.vod_play_url = urls.join('$$$');
    }
    list.push(vod);
  }
  return { list: list };
}

async function kkPlay(id) {
  var parsed = kkParseId(kkClip(id, 80));
  if (!parsed) return { parse: 0, jx: 0, url: '', msg: '作品标识不合法' };
  var html = await kkPage('/htm/play' + parsed.tagId + '/' + parsed.movieId + '.htm');
  if (!html) return { parse: 0, jx: 0, url: '', msg: '详情页读取失败' };
  var rows = kkSources(kkStreams(html), await kkConfig(false));
  if (!rows.length) return { parse: 0, jx: 0, url: '', msg: '当前内容暂无可用播放地址' };
  var chosen = rows[0];
  if (parsed.lineId) {
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].id === parsed.lineId) { chosen = rows[i]; break; }
    }
  }
  return { parse: 0, jx: 0, url: chosen.url, header: { 'User-Agent': KK_UA } };
}

function kkToString(value) {
  try {
    return JSON.stringify(value);
  } catch (e) {
    return '{"list":[]}';
  }
}

function kkUseHost(host) {
  if (typeof host === 'string' && /^https:\/\//i.test(host)) {
    KK_ORIGIN = host.replace(/\/+$/, '');
    KK_CONF = null;
    return true;
  }
  return false;
}

function init(cfg) {
  try {
    var ext = cfg && typeof cfg === 'object' && cfg.ext !== undefined ? cfg.ext : cfg;
    if (ext && typeof ext === 'object') {
      kkUseHost(ext.host);
    } else if (typeof ext === 'string' && ext) {
      var obj = JSON.parse(ext);
      if (obj && typeof obj === 'object') kkUseHost(obj.host);
    }
  } catch (e) { /* ext 不是 JSON 时忽略 */ }
  return '';
}

async function homeContent(filter) { kkBegin(); return kkToString(await kkHome()); }
async function home(filter) { return homeContent(filter); }
async function homeVod() { kkBegin(); return kkToString(await kkHomeVod()); }
async function categoryContent(tid, pg, filter, extend) { kkBegin(); return kkToString(await kkCategory(tid, pg)); }
async function detailContent(ids) { kkBegin(); return kkToString(await kkDetail(ids)); }
async function searchContent(wd, quick, pg) { kkBegin(); return kkToString(await kkSearch(wd, quick, pg)); }
async function playerContent(flag, id) { kkBegin(); return kkToString(await kkPlay(id)); }

function category(tid, pg, filter, extend) { return categoryContent(tid, pg, filter, extend); }
function detail(ids) { return detailContent(ids); }
function search(wd, quick, pg) { return searchContent(wd, quick, pg); }
function play(flag, id) { return playerContent(flag, id); }

var KK_SPIDER = {
  init: init, home: home, homeContent: homeContent, homeVod: homeVod,
  category: category, categoryContent: categoryContent,
  detail: detail, detailContent: detailContent,
  search: search, searchContent: searchContent,
  play: play, playerContent: playerContent
};

if (typeof module !== 'undefined' && module && typeof module === 'object') {
  try { module.exports = KK_SPIDER; } catch (e) { /* 隔离环境忽略 */ }
}
if (typeof globalThis !== 'undefined') {
  try { globalThis.__JS_SPIDER__ = KK_SPIDER; } catch (e) { /* 忽略 */ }
}
try {
  if (typeof __jsEvalReturn === 'function') {
    __jsEvalReturn(function () { return KK_SPIDER; });
  }
} catch (e) { /* 非 CatVod 环境忽略 */ }

KK_GLOBAL.init = init;
KK_GLOBAL.homeContent = homeContent;
KK_GLOBAL.home = home;
KK_GLOBAL.homeVod = homeVod;
KK_GLOBAL.categoryContent = categoryContent;
KK_GLOBAL.detailContent = detailContent;
KK_GLOBAL.searchContent = searchContent;
KK_GLOBAL.playerContent = playerContent;