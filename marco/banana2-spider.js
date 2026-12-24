/**
 * 香蕉短剧2 — MarcoMovie Android（同步）脚本源
 *
 * 站点形态（SSR HTML，主站 xjduanju.com）：
 *   GET  /                                    首页轮播 + 若干 「xj-sec」 分区
 *   GET  /ai-duanju/ /ai-manju/ /ai-huanlian/ /ai-mogai/   分类（分页 /ai-duanju/2/）
 *   GET  /detail/{slug}/                      详情（h1、og:*、page-data、分集网格）
 *   GET  /video/{slug}/[ep-K/]                播放页（video#player 带 data-id/data-chapter-id）
 *   POST /api/web/content/{contentId}/play    取流（HLS）
 *   GET  /search/{kw}                         搜索（单页）
 *
 * 卡片封面 data-enc-src 指向加密 .bnc；同一路径在 cdn.kubokjcdn.com 有明文 .jpg。
 * 分集网格按 DOM 顺序给出真实播放路径（可能出现 ep-K 偏移），因此播放串用 ep-{seq} 回查 href。
 * 桌面端请用 banana2-win.js。
 */

var B2_VERSION = '1.0.0';
var B2_ORIGIN = 'https://xjduanju.com';
var B2_IMG = 'https://cdn.kubokjcdn.com';
var B2_TIMEOUT = 5000;
var B2_HOME_TTL = 120000;
var B2_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  + ' (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
var B2_MAIN = '香蕉短剧2';
var B2_MAX_ITEMS = 100;
var B2_MAX_TAGS = 8;
var B2_LOCK = '当前分集暂不可播放';

var B2_CATS = [
  { id: 'ai-duanju', name: 'AI短剧' },
  { id: 'ai-manju', name: 'AI漫剧' },
  { id: 'ai-huanlian', name: 'AI换脸' },
  { id: 'ai-mogai', name: 'AI魔改' }
];

var B2_HOME_HTML = '';
var B2_HOME_AT = 0;
// slug -> { rows: [{seq, href, number}], at }，供播放时按序号还原真实播放路径。
var B2_GRIDS = {};
// slug -> { id: 19 位内容 id, at }
var B2_IDS = {};

var B2_SLUG_RE = /^[A-Za-z0-9_-]{1,64}$/;
var B2_UID_RE = /^\d{10,20}$/;

var B2_GLOBAL = typeof globalThis !== 'undefined'
  ? globalThis
  : (function () { return this; })();

function b2Log(msg) {
  try {
    if (typeof log === 'function') log('[banana2] ' + msg);
  } catch (e) { /* 忽略 */ }
}

function b2Now() { return (new Date()).getTime(); }

function b2HostFn() {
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

function b2Fetch(path, init) {
  var fn = b2HostFn();
  if (!fn) return { code: 0, body: '' };
  var opts0 = init || {};
  var headers0 = opts0.headers || {};
  var url = /^https?:\/\//i.test(path) ? path : B2_ORIGIN + path;
  var opts = {
    method: opts0.method || 'GET',
    timeout: opts0.timeout || B2_TIMEOUT,
    headers: {
      'User-Agent': B2_UA,
      Accept: headers0.Accept || 'text/html,application/xhtml+xml',
      Referer: B2_ORIGIN + '/'
    }
  };
  if (headers0['Content-Type']) opts.headers['Content-Type'] = headers0['Content-Type'];
  if (opts0.body !== undefined && opts0.body !== null) opts.body = opts0.body;
  var raw = null;
  try {
    raw = fn(url, opts);
  } catch (e) {
    b2Log('请求异常 ' + e);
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

function b2Path(url) {
  var text = String(url === undefined || url === null ? '' : url);
  var m = /^https?:\/\/[^/]+(\/.*)$/i.exec(text);
  if (m) return m[1];
  if (text && text.charAt(0) === '/') return text;
  return '/' + text;
}

function b2Clip(value, max) {
  if (value === undefined || value === null) return '';
  var text = String(value).replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;/g, "'")
    .replace(/^\s+|\s+$/g, '').replace(/\s+/g, ' ');
  if (!text) return '';
  return text.length > max ? text.substring(0, max) : text;
}

function b2Num(value) {
  if (value === undefined || value === null || value === '') return undefined;
  var n = Number(value);
  return isFinite(n) ? n : undefined;
}

// 从标签字符串取属性值（属性顺序任意，支持双引号/单引号/无引号）。
function b2Attr(tag, name) {
  var re = new RegExp('\\b' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i');
  var m = re.exec(tag);
  if (!m) return '';
  if (m[2] !== undefined) return m[2];
  if (m[3] !== undefined) return m[3];
  return m[4] === undefined ? '' : m[4];
}

// 从 from（起始标签之后）开始按同名标签配平，返回闭合标签结束位置；未闭合则返回 html.length。
function b2Close(html, from, tagName) {
  var probe = new RegExp('<(/?)' + tagName + '\\b[^>]*>', 'gi');
  probe.lastIndex = from;
  var depth = 1;
  var m = probe.exec(html);
  while (m) {
    depth += m[1] ? -1 : 1;
    if (depth <= 0) return m.index + m[0].length;
    m = probe.exec(html);
  }
  return html.length;
}

// 找所有 class 含 className 的元素，返回 [{tag, inner, html}]（按出现顺序，最多 limit 个）。
function b2Elems(html, tagName, className, limit) {
  var out = [];
  var open = new RegExp('<' + tagName + '\\b[^>]*class\\s*=\\s*"[^"]*\\b' + className
    + '\\b[^"]*"[^>]*>', 'gi');
  var m = open.exec(html);
  while (m) {
    var end = b2Close(html, m.index + m[0].length, tagName);
    out.push({
      tag: m[0],
      inner: html.substring(m.index + m[0].length, end),
      html: html.substring(m.index, end)
    });
    if (limit && out.length >= limit) return out;
    open.lastIndex = end;
    m = open.exec(html);
  }
  return out;
}

function b2First(html, tagName, className, limit) {
  var list = b2Elems(html, tagName, className, 1);
  return list.length ? list[0] : null;
}

function b2FirstText(html, tagName, className, max) {
  var el = b2First(html, tagName, className, 1);
  return el ? b2Clip(el.inner, max) : '';
}

// data-enc-src 指向加密 .bnc；同路径在 cdn.kubokjcdn.com 有明文 .jpg。
function b2Cover(raw) {
  var url = b2Clip(raw, 400);
  if (!url) return '';
  if (url.indexOf('//') === 0) url = 'https:' + url;
  if (url.charAt(0) === '/') return '';
  if (!/^https?:\/\//i.test(url)) return '';
  if (/placeholder\.svg|image-broken|assets\/img\//i.test(url)) return '';
  var clean = url.split('#')[0].split('?')[0];
  if (/\.bnc$/i.test(clean)) {
    var m = /^https?:\/\/[^/]+(\/.*)$/i.exec(clean);
    if (!m) return '';
    return B2_IMG + m[1].replace(/\.bnc$/i, '.jpg');
  }
  if (!/\.(jpe?g|png|webp|gif)$/i.test(clean)) return '';
  return clean;
}

function b2Meta(html, attr, key) {
  var re = new RegExp('<meta\\b[^>]*' + attr + '\\s*=\\s*"[^"]*' + key + '[^"]*"[^>]*>', 'i');
  var m = re.exec(html);
  if (m) return b2Attr(m[0], 'content');
  var re2 = new RegExp('<meta\\b[^>]*content\\s*=\\s*"([^"]*)"[^>]*' + attr + '\\s*=\\s*"'
    + key + '"', 'i');
  var m2 = re2.exec(html);
  return m2 ? m2[1] : '';
}

function b2EpMeta(text) {
  var raw = String(text || '');
  var m = /(?:全|共|更新至)\s*(\d+)\s*集/.exec(raw);
  return {
    count: m ? Number(m[1]) : undefined,
    ongoing: /更新至/.test(raw)
  };
}

function b2Card(block) {
  var linkRe = /<a\b[^>]*href\s*=\s*"\/detail\/([A-Za-z0-9_-]{1,64})\/?"[^>]*>/i;
  var m = linkRe.exec(block);
  if (!m || !B2_SLUG_RE.test(m[1])) return null;
  var slug = m[1];
  var title = b2Clip(b2Attr(m[0], 'aria-label'), 200);
  if (!title) title = b2FirstText(block, 'h3', 'xj-dcard__title', 200);
  if (!title) title = b2FirstText(block, 'h3', 'xj-vcard__title', 200);
  if (!title) title = b2Clip(b2Meta(block, 'itemprop', 'name'), 200);
  if (!title) return null;
  var vod = { vod_id: slug, vod_name: title };
  var pic = b2Cover(b2CoverRaw(block));
  if (pic) vod.vod_pic = pic;
  var desc = b2FirstText(block, 'p', 'xj-dcard__desc', 200);
  if (!desc) desc = b2FirstText(block, 'p', 'xj-vcard__desc', 200);
  if (desc) vod.vod_content = desc;
  var tags = [];
  var tagList = b2Elems(block, 'a', 'xj-dcard__tag', B2_MAX_TAGS);
  if (!tagList.length) tagList = b2Elems(block, 'a', 'xj-tag', B2_MAX_TAGS);
  for (var i = 0; i < tagList.length; i++) {
    var name = b2Clip(tagList[i].inner, 20);
    if (name && tags.indexOf(name) === -1) tags.push(name);
  }
  if (tags.length) vod.vod_tag_name = tags.join(' ');
  var epsText = b2FirstText(block, 'span', 'xj-dcard__eps', 40);
  if (!epsText) epsText = b2FirstText(block, 'span', 'xj-vcard__ep', 40);
  if (epsText) {
    var meta = b2EpMeta(epsText);
    if (meta.count !== undefined) {
      vod.vod_remarks = (meta.ongoing ? '更新至' : '全') + meta.count + '集';
    }
  }
  if (!vod.vod_remarks) {
    var badge = b2FirstText(block, 'span', 'xj-dcard__badge', 20);
    if (badge) vod.vod_remarks = badge;
  }
  return vod;
}

function b2CoverRaw(block) {
  var imgs = [];
  var re = /<img\b[^>]*>/gi;
  var m = re.exec(block);
  while (m) {
    imgs.push(m[0]);
    m = re.exec(block);
  }
  for (var i = 0; i < imgs.length; i++) {
    var url = b2Attr(imgs[i], 'data-enc-src') || b2Attr(imgs[i], 'data-src')
      || b2Attr(imgs[i], 'src');
    if (url && !/placeholder\.svg/i.test(url)) return url;
  }
  return '';
}

function b2Cards(html) {
  var list = [];
  var seen = {};
  var blocks = b2Elems(html, 'div', 'xj-(?:d|v)card', B2_MAX_ITEMS * 3);
  for (var i = 0; i < blocks.length && list.length < B2_MAX_ITEMS; i++) {
    var vod = b2Card(blocks[i].html);
    if (!vod || seen[vod.vod_id]) continue;
    seen[vod.vod_id] = 1;
    list.push(vod);
  }
  return list;
}

function b2Next(html, exclude) {
  var href = '';
  var re = /<link\b[^>]*>/gi;
  var m = re.exec(html);
  while (m) {
    if (/\brel\s*=\s*"next"/i.test(m[0])) { href = b2Attr(m[0], 'href'); break; }
    m = re.exec(html);
  }
  if (!href) {
    var are = /<a\b[^>]*\brel\s*=\s*"next"[^>]*>/i.exec(html);
    if (are) href = b2Attr(are[0], 'href');
  }
  if (!href || href === exclude) return '';
  return b2Path(href);
}

function b2HomePage() {
  if (B2_HOME_HTML && b2Now() - B2_HOME_AT < B2_HOME_TTL) return B2_HOME_HTML;
  var html = b2Fetch('/').body;
  if (html) {
    B2_HOME_HTML = html;
    B2_HOME_AT = b2Now();
  }
  return html;
}

function b2Home() {
  var classList = [
    { type_id: 'b2:recommend', type_name: '精选推荐' },
    { type_id: 'b2:newest', type_name: '最近上新' }
  ];
  for (var i = 0; i < B2_CATS.length; i++) {
    classList.push({ type_id: 'b2:' + B2_CATS[i].id, type_name: B2_CATS[i].name });
  }
  return { class: classList, filters: {} };
}

function b2HomeVod() {
  var html = b2HomePage();
  if (!html) return { list: [] };
  var hero = b2First(html, 'section', 'xj-hero', 1);
  var list = [];
  var seen = {};
  if (hero) {
    var slides = b2Elems(hero.html, 'div', 'xj-hero__slide', 30);
    for (var s = 0; s < slides.length; s++) {
      var link = /<a\b[^>]*href\s*=\s*"\/detail\/([A-Za-z0-9_-]{1,64})\/?"[^>]*>/i
        .exec(slides[s].html);
      if (!link) continue;
      var title = b2Clip(b2Attr(link[0], 'aria-label'), 200);
      if (!title || seen[link[1]]) continue;
      seen[link[1]] = 1;
      var vod = { vod_id: link[1], vod_name: title };
      var pic = b2Cover(b2CoverRaw(slides[s].html));
      if (pic) vod.vod_pic = pic;
      list.push(vod);
    }
  }
  var cards = b2Cards(html);
  for (var i = 0; i < cards.length && list.length < B2_MAX_ITEMS; i++) {
    if (seen[cards[i].vod_id]) continue;
    seen[cards[i].vod_id] = 1;
    list.push(cards[i]);
  }
  return { list: list };
}

function b2CatPath(tid, page) {
  var id = String(tid || '');
  if (id === 'b2:recommend' || id === 'recommend') {
    return { path: '/recommend', paged: false };
  }
  if (id === 'b2:newest' || id === 'newest') {
    return { path: '/newest', paged: false };
  }
  var slug = id.indexOf('b2:') === 0 ? id.substring(3) : id;
  for (var i = 0; i < B2_CATS.length; i++) {
    if (B2_CATS[i].id !== slug) continue;
    if (page <= 1) return { path: '/' + slug + '/', paged: true };
    return { path: '/' + slug + '/' + page + '/', paged: true };
  }
  return null;
}

function b2Category(tid, pg) {
  var page = b2Num(pg) === undefined ? 1 : parseInt(pg, 10);
  if (!isFinite(page) || page < 1) page = 1;
  var target = b2CatPath(tid, page);
  if (!target) return { list: [], page: page, pagecount: page, limit: 0 };
  var html = b2Fetch(target.path).body;
  if (!html) return { list: [], page: page, pagecount: page, limit: 0 };
  var list = b2Cards(html);
  var pagecount = page;
  if (target.paged && b2Next(html, target.path)) pagecount = page + 1;
  return { list: list, page: page, pagecount: pagecount, limit: list.length };
}

function b2Search(wd, quick, pg) {
  var word = b2Clip(wd, 60);
  var page = b2Num(pg) === undefined ? 1 : parseInt(pg, 10);
  if (!isFinite(page) || page < 1) page = 1;
  if (!word || page > 1) return { list: [], page: page, pagecount: page, limit: 0 };
  var html = b2Fetch('/search/' + encodeURIComponent(word)).body;
  if (!html) return { list: [], page: 1, pagecount: 1, limit: 0 };
  var list = b2Cards(html);
  return { list: list, page: 1, pagecount: 1, limit: list.length };
}

// 详情页 page-data 是 JSON；19 位数字 id 超出安全整数范围，解析前先加引号。
function b2PageData(html) {
  var m = /<script[^>]*\bid="page-data"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) return null;
  var text = m[1].replace(/(:\s*)(-?\d{16,})(?=\s*[,}\]])/g, '$1"$2"');
  try {
    var data = JSON.parse(text);
    return data && typeof data === 'object' ? data : null;
  } catch (e) {
    return null;
  }
}

// 分集网格按 DOM 顺序给出真实播放路径（/video/{slug}/ 或 /video/{slug}/ep-K/）。
function b2Grid(html) {
  var rows = [];
  var seen = {};
  var list = b2Elems(html, 'a', 'xj-vintro__ep', 400);
  for (var i = 0; i < list.length; i++) {
    var href = b2Attr(list[i].tag, 'href');
    if (!href || seen[href]) continue;
    seen[href] = 1;
    var seq = rows.length + 1;
    var number = 0;
    var chained = /\/ep-(\d+)\/?(?:[?#]|$)/.exec(href);
    if (chained) number = Number(chained[1]);
    if (!number) {
      var text = b2Clip(list[i].inner, 40);
      var plain = /(\d{1,4})/.exec(text);
      if (plain) number = Number(plain[1]);
    }
    rows.push({ seq: seq, href: href, number: number || seq });
  }
  return rows;
}

function b2GridOf(slug) {
  var cached = B2_GRIDS[slug];
  if (cached && b2Now() - cached.at < 3600000) return cached.rows;
  var html = b2Fetch('/detail/' + encodeURIComponent(slug) + '/').body;
  if (!html) return [];
  var rows = b2Grid(html);
  var data = b2PageData(html);
  if (data && data.id !== undefined && data.id !== null) {
    var cid = String(data.id);
    if (B2_UID_RE.test(cid)) B2_IDS[slug] = { id: cid, at: b2Now() };
  }
  if (rows.length) B2_GRIDS[slug] = { rows: rows, at: b2Now() };
  return rows;
}

function b2Detail(ids) {
  var parts = String(ids === undefined || ids === null ? '' : ids).split(',');
  var list = [];
  for (var p = 0; p < parts.length && p < 2; p++) {
    var slug = b2Clip(parts[p], 64);
    if (!B2_SLUG_RE.test(slug)) continue;
    var html = b2Fetch('/detail/' + encodeURIComponent(slug) + '/').body;
    if (!html) continue;
    var vod = b2DetailOne(slug, html);
    if (vod) list.push(vod);
  }
  return { list: list };
}

function b2DetailOne(slug, html) {
  var title = b2FirstText(html, 'h1', 'xj-vintro__title', 200);
  if (!title) title = b2FirstText(html, 'h1', 'title', 200);
  if (!title) title = b2Clip(b2Meta(html, 'property', 'og:title'), 200);
  if (!title) return null;
  var vod = { vod_id: slug, vod_name: title };

  var poster = b2First(html, 'div', 'xj-vintro__poster', 1);
  var pic = poster ? b2Cover(b2CoverRaw(poster.html)) : '';
  if (!pic) pic = b2Cover(b2Meta(html, 'property', 'og:image'));
  if (pic) vod.vod_pic = pic;

  var intro = b2Meta(html, 'property', 'og:description');
  if (!intro) intro = b2Meta(html, 'name', 'description');
  var desc = b2Clip(intro, 800)
    .replace(/^《[^》]*》/, '')
    .replace(/在线高清观看[，,]\s*尽在[^。.]*[。.]?/g, '')
    .replace(/^[，,。\s]+/, '');
  desc = b2Clip(desc, 800);
  if (desc) vod.vod_content = desc;

  var tags = [];
  var raw = (b2Meta(html, 'itemprop', 'keywords') + ',' + b2Meta(html, 'itemprop', 'genre'))
    .split(/[,，]/);
  for (var t = 0; t < raw.length && tags.length < B2_MAX_TAGS; t++) {
    var name = b2Clip(raw[t], 20);
    if (name && tags.indexOf(name) === -1) tags.push(name);
  }
  if (tags.length) vod.vod_tag_name = tags.join(' ');

  var data = b2PageData(html);
  var contentId = data && data.id !== undefined && data.id !== null ? String(data.id) : '';
  if (B2_UID_RE.test(contentId)) B2_IDS[slug] = { id: contentId, at: b2Now() };

  var urls = [];
  var rows = b2Grid(html);
  if (rows.length) {
    B2_GRIDS[slug] = { rows: rows, at: b2Now() };
    for (var r = 0; r < rows.length; r++) {
      urls.push('第' + rows[r].number + '集$' + slug + '|ep-' + rows[r].seq);
    }
  } else {
    // 部分作品只有 page-data.player_episodes（19 位分集 id 可直接当 chapter_id）。
    var eps = data && data.player_episodes;
    if (eps && typeof eps === 'object' && typeof eps.length === 'number') {
      for (var e = 0; e < eps.length; e++) {
        var row = eps[e];
        if (!row || typeof row !== 'object') continue;
        var epId = row.id === undefined || row.id === null ? '' : String(row.id);
        if (!B2_UID_RE.test(epId)) continue;
        urls.push('第' + (urls.length + 1) + '集$' + slug + '|' + epId);
      }
    }
  }
  if (!urls.length) return null;
  vod.vod_play_from = B2_MAIN;
  vod.vod_play_url = urls.join('#');
  return vod;
}

function b2PlayPage(href) {
  var html = b2Fetch(b2Path(href)).body;
  if (!html) return null;
  var m = /<video\b[^>]*\bid\s*=\s*"player"[^>]*>/i.exec(html)
    || /<video\b[^>]*data-chapter-id[^>]*>/i.exec(html);
  if (!m) return null;
  var id = b2Attr(m[0], 'data-id');
  var chapter = b2Attr(m[0], 'data-chapter-id');
  if (!B2_UID_RE.test(id) || !B2_UID_RE.test(chapter)) return null;
  return { id: id, chapter: chapter };
}

function b2Play(id) {
  var parts = String(id === undefined || id === null ? '' : id).split('|');
  var slug = b2Clip(parts[0], 64);
  var ep = b2Clip(parts[1], 64);
  if (!B2_SLUG_RE.test(slug)) {
    return { parse: 0, jx: 0, url: '', msg: '作品标识不合法' };
  }
  var contentId = '';
  var chapterId = '';
  var chained = /^ep-(\d{1,4})$/.exec(ep);
  if (chained) {
    var seq = Number(chained[1]);
    var rows = b2GridOf(slug);
    if (!seq || seq > rows.length) {
      return { parse: 0, jx: 0, url: '', msg: '分集标识不合法' };
    }
    var found = b2PlayPage(rows[seq - 1].href);
    if (!found) return { parse: 0, jx: 0, url: '', msg: '播放页解析失败' };
    contentId = found.id;
    chapterId = found.chapter;
  } else if (B2_UID_RE.test(ep)) {
    // 旧式 19 位分集 id：直接作为 chapter_id，内容 id 从详情页 page-data 取。
    var cache = B2_IDS[slug];
    if (cache && b2Now() - cache.at < 3600000) contentId = cache.id;
    else {
      b2GridOf(slug);
      contentId = B2_IDS[slug] ? B2_IDS[slug].id : '';
    }
    if (!contentId) return { parse: 0, jx: 0, url: '', msg: '作品标识解析失败' };
    chapterId = ep;
  } else {
    return { parse: 0, jx: 0, url: '', msg: '分集标识不合法' };
  }

  var res = b2Fetch('/api/web/content/' + encodeURIComponent(contentId) + '/play', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ chapter_id: chapterId })
  });
  if (!res.body) return { parse: 0, jx: 0, url: '', msg: '播放接口请求失败' };
  var body = null;
  try {
    body = JSON.parse(res.body);
  } catch (e) {
    body = null;
  }
  if (!body || typeof body !== 'object') {
    return { parse: 0, jx: 0, url: '', msg: '播放接口响应异常' };
  }
  if (body.code !== 0) {
    return { parse: 0, jx: 0, url: '', msg: b2Clip(body.msg, 60) || B2_LOCK };
  }
  var data = body.data && typeof body.data === 'object' ? body.data : null;
  var sources = data && typeof data.sources.length === 'number' ? data.sources : [];
  var url = '';
  for (var i = 0; i < sources.length; i++) {
    var row = sources[i];
    if (!row || typeof row.url !== 'string') continue;
    if (!/^https:\/\//i.test(row.url) || !/\.m3u8(?:$|[?#])/i.test(row.url)) continue;
    url = row.url;
    break;
  }
  if (!url) return { parse: 0, jx: 0, url: '', msg: B2_LOCK };
  return {
    parse: 0,
    jx: 0,
    url: url,
    header: { 'User-Agent': B2_UA, Referer: B2_ORIGIN + '/' }
  };
}

function b2ToString(value) {
  try {
    return JSON.stringify(value);
  } catch (e) {
    return '{"list":[]}';
  }
}

function b2UseOrigin(host) {
  if (typeof host !== 'string' || !/^https:\/\//i.test(host)) return false;
  B2_ORIGIN = host.replace(/\/+$/, '');
  B2_HOME_HTML = '';
  B2_HOME_AT = 0;
  B2_GRIDS = {};
  B2_IDS = {};
  return true;
}

function init(cfg) {
  try {
    var ext = cfg && typeof cfg === 'object' && cfg.ext !== undefined ? cfg.ext : cfg;
    if (ext && typeof ext === 'object') {
      b2UseOrigin(ext.host);
    } else if (typeof ext === 'string' && ext) {
      var obj = JSON.parse(ext);
      if (obj && typeof obj === 'object') b2UseOrigin(obj.host);
    }
  } catch (e) { /* ext 不是 JSON 时忽略 */ }
  return '';
}

function homeContent(filter) { return b2ToString(b2Home()); }
function home(filter) { return homeContent(filter); }
function homeVod() { return b2ToString(b2HomeVod()); }
function categoryContent(tid, pg, filter, extend) { return b2ToString(b2Category(tid, pg)); }
function detailContent(ids) { return b2ToString(b2Detail(ids)); }
function searchContent(wd, quick, pg) { return b2ToString(b2Search(wd, quick, pg)); }
function playerContent(flag, id) { return b2ToString(b2Play(id)); }

function category(tid, pg, filter, extend) { return categoryContent(tid, pg, filter, extend); }
function detail(ids) { return detailContent(ids); }
function search(wd, quick, pg) { return searchContent(wd, quick, pg); }
function play(flag, id) { return playerContent(flag, id); }

var B2_SPIDER = {
  init: init, home: home, homeContent: homeContent, homeVod: homeVod,
  category: category, categoryContent: categoryContent,
  detail: detail, detailContent: detailContent,
  search: search, searchContent: searchContent,
  play: play, playerContent: playerContent
};

if (typeof module !== 'undefined' && module && typeof module === 'object') {
  try { module.exports = B2_SPIDER; } catch (e) { /* 隔离环境忽略 */ }
}
if (typeof globalThis !== 'undefined') {
  try { globalThis.__JS_SPIDER__ = B2_SPIDER; } catch (e) { /* 忽略 */ }
}
try {
  if (typeof __jsEvalReturn === 'function') {
    __jsEvalReturn(function () { return B2_SPIDER; });
  }
} catch (e) { /* 非 CatVod 环境忽略 */ }

B2_GLOBAL.init = init;
B2_GLOBAL.homeContent = homeContent;
B2_GLOBAL.home = home;
B2_GLOBAL.homeVod = homeVod;
B2_GLOBAL.categoryContent = categoryContent;
B2_GLOBAL.detailContent = detailContent;
B2_GLOBAL.searchContent = searchContent;
B2_GLOBAL.playerContent = playerContent;