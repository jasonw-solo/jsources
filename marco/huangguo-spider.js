/**
 * 黄果短剧 TVBox / MarcoMovie csp 数据源
 *
 * 由 marco/build.py 从 plugins/huangguo/huangguo.js 的接口约定整理而来：
 *   GET  /api/home/latest?page=N         最新上架
 *   GET  /api/home/recommends?page=N     为你推荐
 *   GET  /api/site/categories/video      分类
 *   GET  /api/videos/category/{route}?page=N
 *   GET  /api/search?q=&page=N
 *   GET  /api/videos/{id}                详情（含 episodes）
 *   POST /api/videos/{id}/episodes/{ep}/playback  取流
 *
 * 约束：
 * - 只用 ES5 语法（TVBox 内置引擎不一定支持 ES6）。
 * - 网络依赖宿主注入的全局 req(url, options)，同步返回字符串。
 * - 封面是 AES-128-CBC 密文（单张约 3.5 MB，需站点私有协议解码），
 *   客户端无法直出，因此不填 vod_pic，由客户端显示默认占位图。
 */

var HG_VERSION = '1.0.2';
// 发布页 https://huang-guo.pages.dev/ 的全量线路（19 子域 x 2 主域 + 2 条 CloudFront）。
// 不保证每条都通，但域名会轮换；串行探测有预算消耗，因此单次最多试 HG_MAX_TRY 条，
// 用户可用 ext.host 指定任意一条（排到首位）。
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
// Android 宿主的脚本执行有整体时间预算，串行试多个线路时单请求不能等太久，
// 否则还没试到可用线路就被宿主掐断，界面表现为「分类暂无内容」。
var HG_TIMEOUT = 8000;
var HG_PAGE_SIZE = 20;
var HG_CACHE_TTL = 300000;
// 上次成功的线路优先，避免每次从第一条不可用线路开始等。
var HG_HOST_HINT = '';
// 单次调用最多串行试几条：提示线路 + 其余顺序，避免 40 条把宿主预算耗光。
var HG_MAX_TRY = 5;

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

// 上游 description 是富文本，去掉标签与常见实体后再交给客户端。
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

function hgReq(url, options) {
  var fn = null;
  try {
    if (typeof req === 'function') fn = req;
  } catch (e) { fn = null; }
  if (!fn) {
    try {
      if (typeof request === 'function') fn = request;
    } catch (e) { fn = null; }
  }
  if (!fn) {
    hgLog('宿主未提供 req()，无法联网');
    return '';
  }
  var opts = options || {};
  var headers = opts.headers || {};
  headers['User-Agent'] = headers['User-Agent'] || HG_UA;
  opts.headers = headers;
  opts.method = opts.method || 'GET';
  opts.timeout = opts.timeout || HG_TIMEOUT;
  var raw = '';
  try {
    raw = fn(url, opts);
  } catch (e) {
    hgLog('请求异常 ' + e);
    return '';
  }
  if (raw && typeof raw === 'object') raw = raw.content || raw.body || raw.data || '';
  return typeof raw === 'string' ? raw : '';
}

// 依次尝试各线路（上次成功的排在首位）；只有 status=1 的响应才算命中，避免把错误页当内容。
function hgApi(path, init) {
  var lastMsg = '';
  var order = [];
  var i;
  for (i = 0; i < HG_HOSTS.length; i++) {
    if (HG_HOST_HINT && HG_HOSTS[i] === HG_HOST_HINT) order.push(HG_HOSTS[i]);
  }
  for (i = 0; i < HG_HOSTS.length; i++) {
    if (!HG_HOST_HINT || HG_HOSTS[i] !== HG_HOST_HINT) order.push(HG_HOSTS[i]);
  }
  var limit = order.length < HG_MAX_TRY ? order.length : HG_MAX_TRY;
  for (i = 0; i < limit; i++) {
    var body = hgReq(order[i] + path, init);
    if (!body) continue;
    var obj = null;
    try {
      obj = JSON.parse(body);
    } catch (e) {
      obj = null;
    }
    if (!obj) continue;
    if (Number(obj.status) === 1) {
      HG_HOST_HINT = order[i];
      return obj.data || {};
    }
    lastMsg = hgText(obj.msg, 60) || lastMsg;
    if (/不存在|无效|不可播放|已下架|已下线/.test(lastMsg)) return null;
  }
  if (lastMsg) hgLog('上游失败 ' + path.split('?')[0] + ' ' + lastMsg);
  return null;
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
  // 上游没给分页信息时，按「本页是否满页」推断还有没有下一页。
  return { pagecount: count >= HG_PAGE_SIZE ? page + 1 : page, total: undefined };
}

// 上游已下线的分类 route（/api/videos/category/{route} 回 status=0「分类不存在」），
// 首页不再展示，避免点进去必然是空列表。上游若恢复，把对应 route 从这里删掉即可。
var HG_HIDDEN_ROUTES = { 'ai-mogai': 1, 'ai-huanlian': 1 };

function hgCategories() {
  var now = hgNow();
  if (HG_CATEGORIES && now - HG_CATEGORIES_AT < HG_CACHE_TTL) return HG_CATEGORIES;
  var data = hgApi('/api/site/categories/video');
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
  // 全部被隐藏时保留原列表，避免上游改版后首页一个分类都没有。
  if (visible.length) list = visible;
  HG_CATEGORIES = list;
  HG_CATEGORIES_AT = now;
  return list;
}

function hgHome() {
  var cls = [
    { type_id: 'latest', type_name: '最新上架' },
    { type_id: 'recommends', type_name: '为你推荐' }
  ];
  var extra = hgCategories();
  for (var i = 0; i < extra.length; i++) cls.push(extra[i]);
  return { class: cls, filters: {} };
}

function hgHomeVod() {
  var data = hgApi('/api/home/latest?page=1');
  return { list: hgItems(data) };
}

function hgCategory(tid, pg) {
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
  var data = hgApi(path);
  var list = hgItems(data);
  var info = hgPageInfo(page, data, list.length);
  var result = {
    list: list,
    page: page,
    pagecount: info.pagecount,
    limit: list.length
  };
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

function hgDetail(ids) {
  var list = [];
  var parts = String(ids === undefined || ids === null ? '' : ids).split(',');
  for (var i = 0; i < parts.length; i++) {
    var id = hgText(parts[i], 40).replace(/[^0-9]/g, '');
    if (!id) continue;
    var data = hgApi('/api/videos/' + id);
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

function hgSearch(wd, quick, pg) {
  var word = hgText(wd, 100);
  var page = hgInt(pg, 1);
  if (!word) return { list: [], page: page, pagecount: page, limit: 0, total: 0 };
  var data = hgApi('/api/search?q=' + encodeURIComponent(word) + '&page=' + page);
  var list = hgItems(data);
  var info = hgPageInfo(page, data, list.length);
  var result = { list: list, page: page, pagecount: info.pagecount, limit: list.length };
  if (info.total !== undefined) result.total = info.total;
  return result;
}

function hgPlayer(flag, id) {
  var parts = String(id === undefined || id === null ? '' : id).split('|');
  var mediaId = parts[0] || '';
  var epNum = parts[1] || '';
  if (parts[2] === '1') return { parse: 0, jx: 0, url: '', msg: '该分集当前不可播放' };
  if (!/^\d+$/.test(mediaId) || !/^\d+$/.test(epNum)) {
    return { parse: 0, jx: 0, url: '' };
  }
  var path = '/api/videos/' + mediaId + '/episodes/' + epNum + '/playback';
  var data = hgApi(path, {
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
  return {
    parse: 0,
    jx: 0,
    url: url,
    header: { 'User-Agent': HG_UA }
  };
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

// 宿主可能传 JSON 字符串（TVBox/Marco flus 全名源）或对象（部分 JS 宿主）。
function init(cfg) {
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

function homeContent(filter) {
  return hgToString(hgHome());
}

function home(filter) {
  return homeContent(filter);
}

function homeVod() {
  return hgToString(hgHomeVod());
}

function categoryContent(tid, pg, filter, extend) {
  return hgToString(hgCategory(tid, pg));
}

function detailContent(ids) {
  return hgToString(hgDetail(ids));
}

function searchContent(wd, quick, pg) {
  return hgToString(hgSearch(wd, quick, pg));
}

function playerContent(flag, id) {
  return hgToString(hgPlayer(flag, id));
}

// 短名与全名同时提供：宿主用哪一套都能调到（见 MarcoMovie js-spider-compatibility）。
function category(tid, pg, filter, extend) {
  return categoryContent(tid, pg, filter, extend);
}

function detail(ids) {
  return detailContent(ids);
}

function search(wd, quick, pg) {
  return searchContent(wd, quick, pg);
}

function play(flag, id, vip) {
  return playerContent(flag, id);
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

// 三套导出兜底：
// 1) CommonJS（MarcoMovie 的 new Function(module, exports, require, ...) 加载器）
// 2) globalThis.__JS_SPIDER__（宿主 bootstrap 预留的全局槽位）
// 3) __jsEvalReturn（CatVod / FongMi 老式脚本约定）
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