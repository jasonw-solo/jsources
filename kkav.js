export const meta = {
  id: 'kkav.source',
  name: 'KKAV',
  version: '0.1.8',
  protocol: 1,
  kind: 'source',
  description: 'KKAV 短视频内容源（PC 模板站：首页分区、分类、搜索、详情与多线路播放）。',
  author: 'local',
  mature: true,
  linkDomains: [
    'nnss88.com',
    'www.nnss88.com',
    '75trfy.com',
    'www.75trfy.com',
    '28hcrb.com',
    'www.28hcrb.com',
    'qhkjapp.com',
    'xinghun1.com',
    'aisheji8.com',
    'gszy12348.com',
    'owukm.com',
    'mm7878.com',
  ],
};

// 站点域名会轮换：导航页用 eval(decodeURIComponent('url2.push("域名")')) 列出当日可用站，
// 按天轮换、同天内随机。插件运行时解析导航页，再验证 /home.htm 是否真能出列表。
const NAV_URLS = [
  'https://nnss88.com/',                // 永久导航页
  'https://www.28hcrb.com/index.htm',   // 旧入口（现已同样指向导航页）
];
// 已确认可用的站点：导航页解析失败时逐个验证兜底。
const KNOWN_ORIGINS = [
  'https://www.75trfy.com',
  'https://www.28hcrb.com',
];
const DEFAULT_ORIGIN = 'https://www.75trfy.com';
const DEFAULT_TUPATH = 'https://ddd.aisheji8.com/data/';
const TIMEOUT_MS = 20000;
const MAX_TITLE = 200;
const MAX_TAG = 30;
const CONFIG_TTL_MS = 300000;
const PAGE_FULL_HINT = 25;
// 封面是图床上的 txt，交给宿主按需取回后由 transformResource 还原，插件不在列表阶段联网。
const COVER_DIR = 'cover_64_2/';
const COVER_TRANSFORM = 'cover64';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  + ' (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let resolvedOrigin = '';
let cachedConfig = null;
let cachedConfigOrigin = '';

const FALLBACK_CONFIG = {
  tupath: DEFAULT_TUPATH,
  m3u8path1: '',
  m3u8path2: '',
  av1path1: '',
  av1path2: '',
  downpath: '',
  isUseAv1: '0',
  useH264Bitrate: '2000',
};

function clipText(value, max) {
  if (typeof value !== 'string') return undefined;
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text) return undefined;
  return text.length > max ? text.slice(0, max) : text;
}

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function joinUrl(base, path) {
  const prefix = String(base || '').trim();
  const suffix = String(path || '').trim();
  if (!suffix) return '';
  if (/^https?:\/\//i.test(suffix)) return suffix;
  if (!prefix) return suffix;
  if (/\/$/.test(prefix)) return prefix + (suffix.charAt(0) === '/' ? suffix.slice(1) : suffix);
  return prefix + (suffix.charAt(0) === '/' ? suffix : '/' + suffix);
}

// 页面标题用 decodeURIComponent("...".replace(/\+/g,'%20')) 生成。
const ENCODED_RE = /decodeURIComponent\(\s*"([^"]+)"\s*(?:\.replace\([^)]*\))?\s*\)/i;

function pickEncoded(text) {
  const m = ENCODED_RE.exec(String(text || ''));
  return m ? m[1] : '';
}

function decodeUrlText(raw) {
  const text = String(raw === undefined || raw === null ? '' : raw).replace(/\+/g, ' ');
  try {
    return decodeURIComponent(text);
  } catch (err) {
    return text;
  }
}

function decodeEntities(text) {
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

function stripTags(html) {
  const body = String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(body);
}

function currentEndpointOrigin(hg) {
  try {
    const cur = hg.endpoint && hg.endpoint.current;
    const raw = cur && typeof cur.url === 'string' ? cur.url.trim() : '';
    if (!raw) return '';
    const m = /^(https?:\/\/[^/]+)/i.exec(raw);
    return m ? m[1] : '';
  } catch (err) {
    return '';
  }
}

// 导航页域名本身不是站点，必须解析出真实域名后才能抓列表。
function isNavHost(origin) {
  return /^https?:\/\/(?:www\.)?(?:nnss88|28hcrb)\.com/i.test(String(origin || ''));
}

function originOf(url) {
  const m = /^(https?:\/\/[^/]+)/i.exec(String(url || ''));
  return m ? m[1].replace(/\/+$/, '') : '';
}

function parseJumpDomains(html) {
  const domains = [];
  const push = function (value) {
    String(value || '').split(',').forEach(function (part) {
      const domain = part.trim().toLowerCase();
      if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain) && domains.indexOf(domain) === -1) {
        domains.push(domain);
      }
    });
  };
  const collect = function (plain) {
    const re = /url2\.push\(\s*["']([^"']+)["']\s*\)/g;
    let m;
    while ((m = re.exec(plain))) push(m[1]);
  };
  const encoded = /decodeURIComponent\(\s*'([^']+)'\s*\)/g;
  let hit;
  while ((hit = encoded.exec(html))) {
    try {
      collect(decodeURIComponent(hit[1]));
    } catch (err) {
      /* 跳过无法解码的片段 */
    }
  }
  collect(html);
  return domains;
}

async function fetchText(hg, url, ctx) {
  const res = await hg.http.fetch({
    url: url,
    method: 'GET',
    responseType: 'text',
    charset: 'utf-8',
    credentials: 'omit',
    timeoutMs: TIMEOUT_MS,
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'User-Agent': UA,
    },
    signal: ctx && ctx.signal ? ctx.signal : undefined,
  });
  if (!res || !res.ok) {
    const status = res && res.status ? res.status : 0;
    hg.log.warn('KKAV 上游请求失败', String(status), String(url).split('?')[0]);
    if (status === 404) throw new hg.PluginError('NOT_FOUND', '内容不存在或已下架');
    throw new hg.PluginError('UPSTREAM_ERROR', '上游请求失败（HTTP ' + status + '）', {
      retryable: status >= 500,
    });
  }
  return typeof res.data === 'string' ? res.data : '';
}

// 真站点判定：首页必须含列表卡片，否则说明拿到的是导航页或停站页。
async function originUsable(hg, origin, ctx) {
  try {
    const html = await fetchText(hg, origin + '/home.htm', ctx);
    return /cell\s+video-listing/.test(html) || /section-content/.test(html);
  } catch (err) {
    return false;
  }
}

async function entryOrigin(hg, ctx) {
  const candidates = [];
  const add = function (origin) {
    const norm = originOf(origin);
    if (norm && candidates.indexOf(norm) === -1) candidates.push(norm);
  };
  for (const nav of NAV_URLS) {
    try {
      const html = await fetchText(hg, nav, ctx);
      // 发布页用 window.location.hostname 生成入口，说明页面所在域名即最新站点。
      if (/LockDomain\s*=\s*window\.location\.hostname/i.test(html)) add(nav);
      const domains = parseJumpDomains(html);
      for (const domain of domains) add('https://www.' + domain.replace(/^www\./i, ''));
    } catch (err) {
      /* 导航页不可达时继续下一个 */
    }
    if (candidates.length) break;
  }
  for (const origin of KNOWN_ORIGINS) add(origin);
  for (const origin of candidates) {
    if (await originUsable(hg, origin, ctx)) return origin;
  }
  return DEFAULT_ORIGIN;
}

async function resolveOrigin(hg, ctx) {
  if (resolvedOrigin) return resolvedOrigin;
  const endpoint = currentEndpointOrigin(hg);
  // 用户指定的是真实站点（非导航页）时直接用；导航页域名必须解析出真实站点。
  if (endpoint && !isNavHost(endpoint)) {
    resolvedOrigin = endpoint;
    return resolvedOrigin;
  }
  resolvedOrigin = await entryOrigin(hg, ctx);
  return resolvedOrigin;
}

async function fetchHtml(hg, path, ctx) {
  const origin = await resolveOrigin(hg, ctx);
  const html = await fetchText(hg, origin + path, ctx);
  if (typeof html !== 'string' || html.length < 300) {
    throw new hg.PluginError('UPSTREAM_CHANGED', '上游页面结构已变化');
  }
  return html;
}

// config.js 是凯撒位移 3 位的混淆脚本，站点把图床与 HLS 主机都放在这里。
function caesarDecode(text) {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    out += code >= 3 ? String.fromCharCode(code - 3) : text.charAt(i);
  }
  return out;
}

async function loadConfig(hg, ctx) {
  const origin = await resolveOrigin(hg, ctx);
  if (cachedConfig && cachedConfigOrigin === origin
    && Date.now() - cachedConfig.at < CONFIG_TTL_MS) {
    return cachedConfig;
  }
  const raw = await fetchText(hg, origin + '/js/config.js', ctx);
  if (!raw || raw.length < 200) {
    throw new hg.PluginError('UPSTREAM_CHANGED', '站点配置读取失败');
  }
  const plain = caesarDecode(raw);
  const pick = function (name) {
    const m = new RegExp('var\\s+' + name + '\\s*=\\s*"([^"]*)"').exec(plain);
    return m ? m[1].trim() : '';
  };
  const conf = {
    at: Date.now(),
    tupath: pick('tupath') || DEFAULT_TUPATH,
    m3u8path1: pick('m3u8path1'),
    m3u8path2: pick('m3u8path2'),
    av1path1: pick('av1m3u8path1'),
    av1path2: pick('av1m3u8path2'),
    downpath: pick('downpath'),
    isUseAv1: pick('isUseAv1') || '0',
    useH264Bitrate: pick('UseH264Bitrate') || '2000',
  };
  cachedConfig = conf;
  cachedConfigOrigin = origin;
  return conf;
}

async function safeConfig(hg, ctx) {
  try {
    return await loadConfig(hg, ctx);
  } catch (err) {
    return FALLBACK_CONFIG;
  }
}

// 按 div/section 嵌套层级配对，切出顶层块（正则无法正确处理嵌套）。
function splitBlocks(html, tagName, classPattern) {
  const blocks = [];
  const openRe = classPattern
    ? new RegExp('<' + tagName + '\\b[^>]*class="[^"]*(?:' + classPattern + ')[^"]*"[^>]*>', 'gi')
    : new RegExp('<' + tagName + '\\b[^>]*>', 'gi');
  const tagRe = new RegExp('<(\\/?)' + tagName + '\\b[^>]*>', 'gi');
  let pos = 0;
  while (pos < html.length) {
    openRe.lastIndex = pos;
    const m = openRe.exec(html);
    if (!m) break;
    let depth = 0;
    let i = m.index;
    let closed = false;
    while (i < html.length) {
      tagRe.lastIndex = i;
      const t = tagRe.exec(html);
      if (!t) break;
      depth += t[1] ? -1 : 1;
      i = t.index + t[0].length;
      if (depth === 0) {
        closed = true;
        break;
      }
    }
    blocks.push(html.slice(m.index, closed ? i : html.length));
    pos = closed ? i : html.length;
  }
  return blocks;
}

// 封面由 fetchMultipleCover(['smallpic138-{id}|{covername}',...]) 异步填充。
// 真实地址是图床 {tupath}cover_64_2/{covername}.txt，内容是一段 base64 data URI 文本。
function collectCovers(html, tupath) {
  const out = {};
  const base = tupath || DEFAULT_TUPATH;
  const blockRe = /fetchMultipleCover\(\s*\[([\s\S]*?)\]\s*,\s*tupath\s*\)/g;
  let block;
  while ((block = blockRe.exec(html))) {
    const rowRe = /'smallpic\d*-(\d+)\|([^']+)'/g;
    let row;
    while ((row = rowRe.exec(block[1]))) {
      if (!row[2]) continue;
      out[row[1]] = joinUrl(base, COVER_DIR + row[2].replace(/^\/+/, '') + '.txt');
    }
  }
  return out;
}

// txt 里是把 "/" 全替换成 "\" 的 data URI，还原后只保留 base64 主体。
function unwrapCoverText(raw) {
  let text = String(raw === undefined || raw === null ? '' : raw);
  if (!text) return '';
  text = text.replace(/^\uFEFF/, '').replace(/\\/g, '/');
  const at = text.indexOf('base64,');
  if (at === -1) return '';
  const mime = /image\/([a-z0-9]+)/i.exec(text.slice(0, at));
  let type = mime ? mime[1].toLowerCase() : 'jpeg';
  if (type === 'jpg') type = 'jpeg';
  const body = text.slice(at + 7).replace(/[^A-Za-z0-9+/=]/g, '');
  if (body.length < 64) return '';
  return 'data:image/' + type + ';base64,' + body;
}

// 插件只给出 txt 地址与变换名，由宿主在渲染封面时取回并调用 transformResource。
// 首页一次有上百条卡片，若在此处批量联网会把 getSections 拖到宿主超时。
function coverRef(url) {
  if (!url) return null;
  return { url: url, transform: { type: 'plugin', name: COVER_TRANSFORM } };
}

function sectionTitle(sectionHtml) {
  const head = /<h2\b[^>]*>[\s\S]*?<div\s+class="t"[^>]*>([\s\S]*?)<\/div>/i.exec(sectionHtml);
  if (!head) return '';
  const encoded = pickEncoded(head[1]);
  if (encoded) return clipText(decodeUrlText(encoded), MAX_TITLE) || '';
  return clipText(stripTags(head[1]), MAX_TITLE) || '';
}

function cardTitle(block) {
  const h4 = /<h4\b[^>]*av_data_title[^>]*>([\s\S]*?)<\/h4>/i.exec(block);
  if (!h4) return '';
  const encoded = pickEncoded(h4[1]);
  if (encoded) return clipText(decodeUrlText(encoded), MAX_TITLE) || '';
  return clipText(stripTags(h4[1]), MAX_TITLE) || '';
}

function cardItem(block, coverMap) {
  const link = /\/htm\/play(\d{1,10})\/(\d{1,20})\.htm/.exec(block);
  if (!link) return null;
  const tagId = link[1];
  const movieId = link[2];
  const title = cardTitle(block);
  if (!title) return null;
  const id = tagId + '/' + movieId;
  const item = { id: id, title: title, type: 'short', mediaId: id, entryEpisodeId: id };
  const cover = coverRef(coverMap[movieId]);
  if (cover) item.cover = cover;
  const duration = /duration_format[^>]*>\s*(\d{1,3}):(\d{2}):(\d{2})/.exec(block);
  if (duration) {
    item.durationSec = toNumber(duration[1]) * 3600
      + toNumber(duration[2]) * 60 + toNumber(duration[3]);
  }
  const date = /video-date[^>]*>\s*(\d{4})[^\d](\d{1,2})[^\d](\d{1,2})/.exec(block);
  if (date) {
    const mm = ('0' + date[2]).slice(-2);
    const dd = ('0' + date[3]).slice(-2);
    const at = Date.parse(date[1] + '-' + mm + '-' + dd + 'T00:00:00');
    if (Number.isFinite(at)) item.publishedAt = at;
  }
  const resolution = /resolution_description[^>]*>\s*([0-9]{3,4}[PpKk])</.exec(block);
  if (resolution) item.tags = [resolution[1].toUpperCase()];
  return item;
}

function parseCards(html, coverMap, limit) {
  const items = [];
  const seen = {};
  for (const block of splitBlocks(html, 'div', 'cell video-listing')) {
    const item = cardItem(block, coverMap);
    if (!item || seen[item.id]) continue;
    seen[item.id] = 1;
    items.push(item);
    if (limit && items.length >= limit) break;
  }
  return items;
}

function pageOf(cursor) {
  const n = Number.parseInt(String(cursor || ''), 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

async function listPage(hg, path, cursor, ctx) {
  const page = pageOf(cursor);
  const html = await fetchHtml(hg, path, ctx);
  const conf = await safeConfig(hg, ctx);
  const coverMap = collectCovers(html, conf.tupath);
  const items = parseCards(html, coverMap, 60);
  const next = items.length >= PAGE_FULL_HINT ? String(page + 1) : null;
  return { items: items, next: next };
}

function listPath(tagId, page) {
  return '/htms/list' + tagId + '/' + page + '.htm';
}

function searchPath(keyword, page) {
  return '/list.jsp?tagid=&tj=&s=' + encodeURIComponent(keyword) + '&page=' + page;
}

function parsePlayId(raw) {
  const m = /^(\d{1,10})\/(\d{1,20})$/.exec(String(raw === undefined || raw === null ? '' : raw).trim());
  return m ? { tagId: m[1], movieId: m[2] } : null;
}

async function fetchDetailPage(hg, id, ctx) {
  const parsed = parsePlayId(id);
  if (!parsed) throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
  const origin = await resolveOrigin(hg, ctx);
  const path = '/htm/play' + parsed.tagId + '/' + parsed.movieId + '.htm';
  const html = await fetchText(hg, origin + path, ctx);
  if (typeof html !== 'string' || html.length < 1000) {
    throw new hg.PluginError('NOT_FOUND', '内容不存在或已下架');
  }
  return { html: html, parsed: parsed };
}

function parseDetail(html) {
  // 详情页标题：h1 由 document.write 生成，兜底取页面里第一个 decodeURIComponent。
  const h1 = /<h1>[\s\S]{0,400}?decodeURIComponent\(\s*"([^"]+)"\s*(?:\.replace\([^)]*\))?\s*\)/i.exec(html);
  const rawTitle = h1 ? h1[1] : pickEncoded(html);
  const title = rawTitle ? decodeUrlText(rawTitle) : '';
  const stream = /setm3u8\(\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*'([^']*)'\s*\)/.exec(html);
  const download = /showline\(\s*"([^"]+)"\s*\)/.exec(html);
  return {
    title: clipText(title, MAX_TITLE) || '',
    av1: stream ? stream[1].trim() : '',
    h264: stream ? stream[2].trim() : '',
    h264hq: stream ? stream[3].trim() : '',
    mp4: download ? download[1].trim() : '',
  };
}

// 站点线路：普通走 m3u8path1，极速走 m3u8path2（按半小时时间窗自动切换站点自身逻辑）。
function buildSources(info, conf) {
  const rows = [];
  const push = function (id, label, format, url) {
    if (!url) return;
    for (const row of rows) {
      if (row.url === url) return;
    }
    rows.push({ id: id, label: label, format: format, url: url });
  };
  const useAv1 = String(conf.isUseAv1 || '0').trim() !== '0';
  const h264Rel = info.h264 || '';
  const av1Rel = info.av1 || '';

  if (useAv1 && av1Rel) {
    push('av1-1', '线路 1（AV1 普通）', 'hls', joinUrl(conf.av1path1, av1Rel + 'index.m3u8'));
    push('av1-2', '线路 2（AV1 极速）', 'hls', joinUrl(conf.av1path2, av1Rel + 'index.m3u8'));
  }
  push('h264-1', '线路 1（H.264 普通）', 'hls', joinUrl(conf.m3u8path1, h264Rel + 'index.m3u8'));
  push('h264-2', '线路 2（H.264 极速）', 'hls', joinUrl(conf.m3u8path2, h264Rel + 'index.m3u8'));
  if (info.h264hq) {
    push('h264-hq', '线路 3（H.264 高清）', 'hls',
      joinUrl(conf.m3u8path1, info.h264hq + 'index.m3u8'));
  }
  if (!useAv1 && av1Rel) {
    push('av1-1', '线路 4（AV1）', 'hls', joinUrl(conf.av1path1, av1Rel + 'index.m3u8'));
  }
  if (info.mp4) {
    push('mp4', 'MP4 直连', 'mp4', joinUrl(conf.downpath, info.mp4));
  }
  return rows;
}

export default function (hg) {
  return {
    home: {
      async getSections(_params, ctx) {
        const html = await fetchHtml(hg, '/home.htm', ctx);
        const conf = await safeConfig(hg, ctx);
        const coverMap = collectCovers(html, conf.tupath);
        const sections = [];
        for (const block of splitBlocks(html, 'section', 'section-content')) {
          const items = parseCards(block, coverMap, 60);
          if (!items.length) continue;
          sections.push({
            id: 'home:' + sections.length,
            title: sectionTitle(block) || '推荐',
            layout: 'grid',
            imageAspect: 'landscape',
            items: items,
            more: true,
          });
          if (sections.length >= 8) break;
        }
        return { items: sections, next: null };
      },

      async listSection(params, ctx) {
        const sectionId = params && typeof params.sectionId === 'string' ? params.sectionId.trim() : '';
        const m = /^home:(\d{1,2})$/.exec(sectionId);
        if (!m) throw new hg.PluginError('NOT_FOUND', '未知首页分区');
        const index = Number(m[1]);
        const html = await fetchHtml(hg, '/home.htm', ctx);
        const conf = await safeConfig(hg, ctx);
        const coverMap = collectCovers(html, conf.tupath);
        const blocks = splitBlocks(html, 'section', 'section-content');
        const picked = blocks[index];
        const items = picked ? parseCards(picked, coverMap, 60) : [];
        if (!items.length) throw new hg.PluginError('NOT_FOUND', '未知首页分区');
        const first = /^(\d{1,10})\//.exec(items[0].id);
        const tagId = first ? first[1] : '1';
        return listPage(hg, listPath(tagId, pageOf(params && params.cursor)), params && params.cursor, ctx);
      },
    },

    search: {
      async search(params, ctx) {
        const query = params && typeof params.query === 'string' ? params.query.trim() : '';
        if (!query) return { items: [], next: null };
        return listPage(hg, searchPath(query, pageOf(params && params.cursor)), params && params.cursor, ctx);
      },
    },

    catalog: {
      async getCategories(_params, ctx) {
        const origin = await resolveOrigin(hg, ctx);
        const script = await fetchText(hg, origin + '/js/menu.js', ctx);
        if (!script || script.length < 200) {
          throw new hg.PluginError('UPSTREAM_CHANGED', '分类脚本结构已变化');
        }
        const categories = [];
        const seen = {};
        const re = /href="\/htms\/list(\d{1,10})\/1\.htm"[^>]*>([^<]{1,60})<\/a>/g;
        let m;
        while ((m = re.exec(script))) {
          const tagId = m[1];
          if (seen[tagId]) continue;
          const name = clipText(decodeEntities(m[2]), MAX_TAG);
          if (!name) continue;
          seen[tagId] = 1;
          categories.push({ id: 'tag:' + tagId, label: name });
          if (categories.length >= 100) break;
        }
        if (!categories.length) throw new hg.PluginError('UPSTREAM_CHANGED', '分类列表为空');
        return categories;
      },

      async list(params, ctx) {
        const categoryId = params && typeof params.categoryId === 'string' ? params.categoryId.trim() : '';
        const m = /^tag:(\d{1,10})$/.exec(categoryId);
        if (!m) throw new hg.PluginError('NOT_FOUND', '未知分类');
        return listPage(hg, listPath(m[1], pageOf(params && params.cursor)), params && params.cursor, ctx);
      },
    },

    media: {
      async getDetail(params, ctx) {
        const id = params && params.id !== undefined && params.id !== null ? String(params.id).trim() : '';
        const parsed = parsePlayId(id);
        if (!parsed) throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
        const page = await fetchDetailPage(hg, id, ctx);
        const info = parseDetail(page.html);
        const item = {
          id: id,
          title: info.title || '未命名',
          type: 'short',
        };
        const conf = await safeConfig(hg, ctx);
        const coverMap = collectCovers(page.html, conf.tupath);
        const cover = coverRef(coverMap[parsed.movieId]);
        if (cover) item.cover = cover;
        return Object.assign({}, item, {
          playlists: [{
            id: 'main',
            label: '正片',
            kind: 'main',
            episodes: [{ id: id, index: 1, episodeNumber: 1, label: '正片' }],
          }],
        });
      },

      async resolvePlayback(params, ctx) {
        const mediaId = params && params.mediaId !== undefined ? String(params.mediaId).trim() : '';
        const parsed = parsePlayId(mediaId);
        if (!parsed) throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
        const episodeId = params && params.episodeId !== undefined ? String(params.episodeId).trim() : '';
        if (episodeId && !parsePlayId(episodeId)) {
          throw new hg.PluginError('INVALID_ARGUMENT', '分集标识不合法');
        }
        const page = await fetchDetailPage(hg, mediaId, ctx);
        const info = parseDetail(page.html);
        const conf = await loadConfig(hg, ctx);
        const candidates = buildSources(info, conf);
        if (!candidates.length) throw new hg.PluginError('CONTENT_LOCKED', '当前内容暂无可用播放地址');

        const formats = hg.env && hg.env.media ? hg.env.media.formats : null;
        const hlsAllowed = !(Array.isArray(formats) && formats.length
          && formats.indexOf('hls') === -1);
        const usable = hlsAllowed
          ? candidates
          : candidates.filter(function (row) { return row.format !== 'hls'; });
        if (!usable.length) throw new hg.PluginError('UNSUPPORTED', '当前播放路径不支持 HLS');

        const serverId = params && params.serverId !== undefined && params.serverId !== null
          ? String(params.serverId) : '';
        let chosen = usable[0];
        if (serverId) {
          chosen = null;
          for (const row of usable) {
            if (row.id === serverId) { chosen = row; break; }
          }
          if (!chosen) throw new hg.PluginError('INVALID_ARGUMENT', '线路标识不合法');
        }
        return {
          streams: [{ kind: 'media', format: chosen.format, url: chosen.url, label: chosen.label }],
          servers: usable.map(function (row) { return { id: row.id, label: row.label }; }),
        };
      },

      matchUrl(params) {
        const url = params && typeof params.url === 'string' ? params.url.trim() : '';
        if (!url) return null;
        let m = /\/htm\/play(\d{1,10})\/(\d{1,20})\.htm/i.exec(url);
        if (m) return { mediaId: m[1] + '/' + m[2] };
        m = /[?&]id=(\d{1,20})/i.exec(url);
        if (m) return { mediaId: '1/' + m[1] };
        m = /\/movie\/(\d{1,20})/i.exec(url);
        if (m) return { mediaId: '1/' + m[1] };
        return null;
      },
    },

    endpoints: {
      list() {
        return [
          { id: 'main', label: '主站（自动解析）', url: DEFAULT_ORIGIN },
        ];
      },
    },

    // 宿主取回封面 txt 后调用这里，把 base64 文本还原成图片字节。
    transformResource(params) {
      const name = params && params.name;
      if (name !== COVER_TRANSFORM) {
        throw new hg.PluginError('INVALID_ARGUMENT', '未知的资源变换');
      }
      const bytes = params && params.data ? params.data : new Uint8Array(0);
      const uri = unwrapCoverText(hg.codec.utf8Decode(bytes));
      const comma = uri.indexOf(',');
      if (comma === -1) throw new hg.PluginError('UPSTREAM_CHANGED', '封面数据无法解析');
      return {
        data: hg.codec.base64Decode(uri.slice(comma + 1)),
        contentType: uri.slice(5, uri.indexOf(';', 5)),
      };
    },
  };
}