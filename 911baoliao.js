export const meta = {
  id: 'bl911',
  name: '911爆料网',
  version: '1.0.3',
  protocol: 1,
  kind: 'source',
  description: '911爆料网（吃瓜爆料、网红黑料）：图文文章列表与详情，以及帖子内嵌视频（DPlayer HLS）的分类、搜索、播放。封面按站点前端的 AES-CBC 图片协议解密。站点常换 CloudFront 地址，可在线路中切换或刷新。',
  author: 'local',
  mature: true,
  linkDomains: [
    'blw66.com',
    'd1k1nd82ice0a7.cloudfront.net',
    'd9altmxkp5q0i.cloudfront.net',
    'pic.vojggi.cn',
    'pic.xyhthw.cn',
    'op.orwebn.cn',
    'op.micgqv.cn',
    'op.mlqqin.cn',
    'op.rfcbyf.cn',
  ],
  defaultHeaders: { Referer: 'https://blw66.com/' },
};

const ORIGIN = 'https://blw66.com';
const TIMEOUT_MS = 20000;
const MAX_TITLE = 200;
const MAX_DESC = 5000;
const MAX_TAG = 30;
const MAX_TAGS = 20;
const PAGE_SIZE = 15;

// 站点图片为 AES-128-CBC/Pkcs7 加密，宿主用 aes-cbc 变换在取回后解密。
const IMG_KEY = 'ZjVkOTY1ZGY3NTMzNjI3MA==';
const IMG_IV = 'OTdiNjAzOTRhYmMyZmJlMQ==';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  + ' (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

// 站点常换 CloudFront 地址，提供多条线路供宿主选择或刷新。
const ENDPOINTS = [
  { id: 'main', label: 'CloudFront 主线', url: 'https://d1k1nd82ice0a7.cloudfront.net' },
  { id: 'amz', label: '亚马逊直连', url: 'https://d9altmxkp5q0i.cloudfront.net' },
  { id: 'blw66', label: '永久网站 blw66.com', url: 'https://blw66.com' },
];

// 一级栏目（取自如站导航 category-parent 列表）。分页为 /category/{slug}/{page}/。
const CATEGORIES = [
  { id: 'jrgb', label: '今日吃瓜' },
  { id: 'blqw', label: '猎奇吃瓜' },
  { id: 'mjmsjb', label: '世界杯黑料' },
  { id: 'rlph', label: '黑料排行' },
  { id: 'zqbb', label: '世界杯宝贝' },
  { id: 'ssdbl', label: '热点吃瓜' },
  { id: 'hjsq', label: '海角社区' },
  { id: 'mrds', label: '每日大赛' },
  { id: 'xyss', label: '校园吃瓜' },
  { id: 'mxhl', label: '明星吃瓜' },
  { id: 'whbl', label: '网红黑料' },
  { id: 'bgzq', label: '反差爆料' },
  { id: 'fljq', label: '福利视频' },
  { id: 'crfys', label: '午夜剧场' },
  { id: 'thjx', label: '探花经典' },
  { id: 'dmhv', label: '动漫天堂' },
  { id: 'slec', label: '影视床戏' },
  { id: 'zksr', label: 'SM专区' },
  { id: 'crlz', label: '网黄专辑' },
  { id: 'ntll', label: '男男女女' },
  { id: 'rmgb', label: '911独家爆料' },
  { id: 'tksm', label: '偷窥泄密' },
  { id: 'kpzj', label: '看片专辑' },
  { id: 'aidj', label: 'AI短剧' },
  { id: 'sgpjs', label: '水果派解说' },
  { id: 'shijiebei', label: '优先投放区' },
  { id: 'sports-live', label: '体育直播' },
];

const HOME_SECTIONS = [
  { id: 'latest', title: '最新爆料', path: '/' },
  { id: 'jrgb', title: '今日吃瓜', path: '/category/jrgb/' },
  { id: 'fljq', title: '福利视频', path: '/category/fljq/' },
];

function apiUrl(hg, path) {
  let origin = ORIGIN;
  try {
    const cur = hg.endpoint && hg.endpoint.current;
    if (cur && typeof cur.url === 'string' && /^https:\/\//i.test(cur.url)) {
      origin = cur.url.replace(/\/+$/, '');
    }
  } catch (err) {
    /* 初始化阶段回退默认 origin */
  }
  return origin + (path.startsWith('/') ? path : '/' + path);
}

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

function textOf(node) {
  return node ? node.text() : '';
}

function toMillis(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1000000000000 ? value : value * 1000;
  }
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const text = value.trim();
  const parsed = Date.parse(text);
  if (Number.isFinite(parsed)) return parsed;
  const m = /^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(text);
  if (m) {
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0) - 8 * 3600 * 1000;
  }
  return undefined;
}

function imageRef(url) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return undefined;
  return { url: url, transform: { type: 'aes-cbc', key: IMG_KEY, iv: IMG_IV } };
}

function pickId(params, keys) {
  if (!params || typeof params !== 'object') return '';
  for (const key of keys) {
    const value = params[key];
    if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
  }
  return '';
}

function findCategory(categoryId) {
  const id = typeof categoryId === 'string' ? categoryId.trim() : '';
  if (!id) return null;
  for (const row of CATEGORIES) {
    if (row.id === id) return row;
  }
  return null;
}

function coverFromArticle(article) {
  if (!article) return undefined;
  const scripts = article.select('script');
  for (const sc of scripts) {
    const t = sc.text();
    const m = /loadBannerDirect\(\s*['"]([^'"]+)['"]/.exec(t);
    if (m && /^https?:\/\//i.test(m[1])) return m[1];
  }
  const bg = article.select('.blog-background')[0];
  if (bg) {
    const style = bg.attr('style') || '';
    const m = /url\(\s*['"]?([^'")]+)['"]?\s*\)/.exec(style);
    if (m && m[1] && m[1].indexOf('placeholder') === -1 && /^https?:\/\//i.test(m[1])) {
      return m[1];
    }
  }
  return undefined;
}

function pushTags(raw, tags) {
  if (typeof raw !== 'string') return;
  const parts = raw.split(/[,，、\/]/);
  for (const part of parts) {
    const name = clipText(part, MAX_TAG);
    if (!name || tags.indexOf(name) !== -1) continue;
    tags.push(name);
    if (tags.length >= MAX_TAGS) break;
  }
}

// 列表卡片的分类写在 .post-card-info 最后一个 span（逗号分隔），不是链接。
function listTags(article) {
  if (!article || !article.select) return undefined;
  const info = article.select('.post-card-info')[0];
  if (!info) return undefined;
  const spans = info.select('span');
  const last = spans[spans.length - 1];
  const tags = [];
  if (last) pushTags(textOf(last), tags);
  return tags.length ? tags : undefined;
}

async function fetchHtml(hg, path, ctx) {
  const res = await hg.http.fetch({
    url: apiUrl(hg, path),
    responseType: 'text',
    charset: 'utf-8',
    credentials: 'omit',
    timeoutMs: TIMEOUT_MS,
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'User-Agent': UA,
    },
    signal: ctx && ctx.signal ? ctx.signal : undefined,
  });
  if (!res.ok) {
    hg.log.warn('上游请求失败', String(res.status), path.split('?')[0]);
    if (res.status === 404) throw new hg.PluginError('NOT_FOUND', '内容不存在或已下架');
    throw new hg.PluginError('UPSTREAM_ERROR', '上游请求失败（HTTP ' + res.status + '）', {
      retryable: res.status >= 500,
    });
  }
  if (typeof res.data !== 'string' || res.data.length < 1000) {
    throw new hg.PluginError('UPSTREAM_CHANGED', '上游页面结构已变化');
  }
  return res.data;
}

function removeSimpleBlocks(html, tag) {
  const re = new RegExp('<' + tag + '\\b[^>]*>[\\s\\S]*?<\\/' + tag + '>', 'gi');
  return html.replace(re, '');
}

// 删除带有指定 class 的 div 及其完整子块（按 div 嵌套层级配对）。
function removeDivBlocks(html, classPattern) {
  let out = '';
  let pos = 0;
  const openRe = new RegExp('<div\\b[^>]*class="[^"]*(?:' + classPattern + ')[^"]*"[^>]*>', 'gi');
  while (pos < html.length) {
    openRe.lastIndex = pos;
    const m = openRe.exec(html);
    if (!m) {
      out += html.slice(pos);
      break;
    }
    out += html.slice(pos, m.index);
    const tagRe = /<(\/?)div\b[^>]*>/gi;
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
    pos = closed ? i : html.length;
  }
  return out;
}

function removeSlotBlocks(html) {
  let out = '';
  let pos = 0;
  const openRe = /<div\b[^>]*data-ssp-slot-id="[^"]*"[^>]*>/gi;
  while (pos < html.length) {
    openRe.lastIndex = pos;
    const m = openRe.exec(html);
    if (!m) {
      out += html.slice(pos);
      break;
    }
    out += html.slice(pos, m.index);
    const tagRe = /<(\/?)div\b[^>]*>/gi;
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
    pos = closed ? i : html.length;
  }
  return out;
}

function cleanContent(rawHtml) {
  if (typeof rawHtml !== 'string') return '';
  let html = rawHtml;
  html = removeSimpleBlocks(html, 'script');
  html = removeSimpleBlocks(html, 'style');
  html = removeSimpleBlocks(html, 'ins');
  html = removeSimpleBlocks(html, 'iframe');
  html = removeSimpleBlocks(html, 'template');
  html = removeSlotBlocks(html);
  html = removeDivBlocks(html, 'pgx-slot|article-discussion|article-action-row|article-download|reward-popup');
  html = html.replace(/<span[^>]*id="menu_index_[^"]*"[^>]*>\s*<\/span>/gi, '');
  html = html.replace(/<blockquote\b[^>]*>[\s\S]*?<\/blockquote>/gi, function (block) {
    return /吃瓜地址|回家地址|911|官方app/.test(block) ? '' : block;
  });
  // 正文图片为上游 AES 加密，富文本无法携带解密切换，移除以免显示破图。
  html = html.replace(/<img\b[^>]*>/gi, '');
  html = html.replace(/<p>\s*<\/p>/gi, '');
  html = html.replace(/<div[^>]*>\s*<\/div>/gi, '');
  html = html.replace(/\n{3,}/g, '\n\n');
  return html.trim();
}

function listItemFromCard(card) {
  const cardId = card.attr('id') || '';
  const idMatch = /^post-card-(\d+)$/.exec(cardId);
  if (!idMatch) return null;
  const title = clipText(textOf(card.select('h2.post-card-title')[0]), MAX_TITLE);
  if (!title) return null;
  const direct = card.parent();
  const article = direct && direct.parent() ? direct.parent() : direct;
  const item = { id: idMatch[1], title: title, mediaId: idMatch[1] };
  const cover = coverFromArticle(article);
  if (cover) item.cover = imageRef(cover);
  const tags = listTags(article);
  if (tags) item.tags = tags;
  const published = article ? article.select('[itemprop="datePublished"]')[0] : null;
  const publishedAt = published ? toMillis(published.attr('content') || textOf(published)) : undefined;
  if (publishedAt !== undefined) item.publishedAt = publishedAt;
  return item;
}

function collectCards(root, limit) {
  const items = [];
  const seen = {};
  for (const card of root.select('div.post-card')) {
    const item = listItemFromCard(card);
    if (!item || seen[item.id]) continue;
    seen[item.id] = 1;
    items.push(item);
    if (limit && items.length >= limit) break;
  }
  return items;
}

// 首页/信息流用的媒体条目：文章 id 即作品 id。分集 id 取内嵌视频的 video_id，
// 列表页拿不到，故不设 entryEpisodeId，由宿主取首个播放列表首集。
function toMediaItem(item) {
  const media = { id: item.id, title: item.title, mediaId: item.id };
  if (item.cover) media.cover = item.cover;
  if (item.tags) media.tags = item.tags;
  if (item.publishedAt !== undefined) media.publishedAt = item.publishedAt;
  return media;
}

function parseJsonAttr(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch (err) {
    /* 再尝试反转义后解析 */
  }
  const fixed = raw.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  try {
    return JSON.parse(fixed);
  } catch (err) {
    return null;
  }
}

// 媒体地址 auth_key 首段为秒级时间戳，按此后 5 分钟作为播放信息失效点。
function expiresAtOf(streamUrl) {
  const m = /[?&]auth_key=(\d{9,12})-/i.exec(streamUrl || '');
  if (!m) return undefined;
  const seconds = Number(m[1]);
  if (!Number.isFinite(seconds) || seconds < 1000000000) return undefined;
  return seconds * 1000 + 300 * 1000;
}

function addLine(lines, video, codec, label, id) {
  if (!video || typeof video.url !== 'string') return;
  if (!/^https?:\/\//i.test(video.url)) return;
  for (const item of lines) {
    if (item.url === video.url) return;
  }
  const format = video.type === 'hls' ? 'hls' : 'progressive';
  lines.push({ id: id, url: video.url, format: format, codec: codec, label: label });
}

// 一篇文章可能内嵌多个 div.dplayer（合集帖最多 24 个），每个 dplayer 是独立视频，
// 需各自映射为一集，否则多个视频会被合并、宿主只显示一个。
// 单个视频：video.url 为主线路，video.urls[] 为域名不同的备用线路，video_h265 为 H.265。
function extractVideos(root) {
  if (!root || !root.select) return [];
  const videos = [];
  const seenVideoIds = {};
  for (const node of root.select('div.dplayer')) {
    const cfg = parseJsonAttr(node.attr('data-config'));
    if (!cfg || !cfg.video) continue;
    const lines = [];
    addLine(lines, cfg.video, 'h264', '默认', 'default');
    if (Array.isArray(cfg.video.urls)) {
      for (let i = 0; i < cfg.video.urls.length; i++) {
        const u = cfg.video.urls[i];
        addLine(lines, { url: u.url, type: cfg.video.type }, 'h264',
          u.name || ('线路' + (i + 1)), u.id || ('l' + (i + 1)));
      }
    }
    addLine(lines, cfg.video_h265, 'hevc', 'H.265', 'h265');
    if (!lines.length) continue;
    const seenLineIds = {};
    for (let i = 0; i < lines.length; i++) {
      let lid = lines[i].id || ('l' + (i + 1));
      while (seenLineIds[lid]) lid = lid + '_' + i;
      seenLineIds[lid] = 1;
      lines[i].id = lid;
    }
    const order = videos.length + 1;
    let videoId = clipText(node.attr('data-video_id'), 64) || ('v' + order);
    if (seenVideoIds[videoId]) videoId = videoId + '-' + order;
    seenVideoIds[videoId] = 1;
    const rawTitle = clipText(node.attr('data-video_title'), MAX_TITLE) || '';
    // 站点把同一批视频的重复长描述放在标题前、序号放末尾（如「...爆力打桩006」）；
    // 选集只需末尾序号，否则每集 label 都带一大段相同描述。
    const numMatch = /(\d{1,4})\s*$/.exec(rawTitle);
    videos.push({
      id: videoId,
      title: rawTitle,
      number: numMatch ? numMatch[1] : '',
      lines: lines,
    });
  }
  return videos;
}

function lineToStream(line) {
  return {
    url: line.url,
    kind: 'media',
    format: line.format,
    codec: line.codec,
    label: line.label,
  };
}

function parsePage(cursor) {
  const page = Math.floor(Number(cursor));
  return Number.isFinite(page) && page > 1 ? page : 1;
}

function hasNextPage(root) {
  return !!root.first('.page-navigator .next a') || !!root.first('.page-navigator li.next a');
}

// 文章详情解析，articles.getDetail 与 media.getDetail 共用。
async function fetchArticleDetail(hg, id, ctx) {
  if (!/^\d{1,12}$/.test(id)) throw new hg.PluginError('INVALID_ARGUMENT', '文章标识不合法');
  const html = await fetchHtml(hg, '/archives/' + id + '/', ctx);
  const root = hg.html.parse(html);
  const title = clipText(textOf(root.first('h1.post-title')), MAX_TITLE);
  if (!title) throw new hg.PluginError('UPSTREAM_CHANGED', '文章结构已变化');
  const content = root.first('div.post-content');
  if (!content) throw new hg.PluginError('UPSTREAM_CHANGED', '文章正文缺失');

  const detail = { id: id, title: title, mediaId: id };
  const coverNode = root.first('meta[itemprop="image"]');
  const cover = coverNode ? coverNode.attr('content') : '';
  if (cover) detail.cover = imageRef(cover);

  const authorNode = root.first('ul.post-meta a[href^="/author/"]');
  const authorName = clipText(textOf(authorNode), MAX_TITLE);
  // Author.id 必须为非空字符串（协议要求 id 1–256 字节），否则宿主校验会报「返回值缺少 id」。
  if (authorName) detail.author = { id: 'author', name: authorName };

  const tagNodes = root.select('ul.post-meta a[href^="/category/"]');
  const tags = [];
  for (const node of tagNodes) {
    const tag = clipText(textOf(node), MAX_TAG);
    if (tag && tags.indexOf(tag) === -1) tags.push(tag);
    if (tags.length >= MAX_TAGS) break;
  }
  if (tags.length) detail.tags = tags;

  const timeNode = root.first('ul.post-meta time');
  const publishedAt = timeNode ? toMillis(textOf(timeNode)) : undefined;
  if (publishedAt !== undefined) detail.publishedAt = publishedAt;

  // 文内视频：每个 div.dplayer 是一集；articles 详情保留首个视频的线路作为 streams（≤16）。
  const videos = extractVideos(root);
  if (videos.length) {
    detail.videos = videos;
    detail.streams = videos[0].lines.slice(0, 16).map(lineToStream);
    const expiresAt = expiresAtOf(videos[0].lines[0].url);
    if (expiresAt !== undefined) detail.expiresAt = expiresAt;
  }

  const contentHtml = cleanContent(content.outerHtml());
  if (!contentHtml) throw new hg.PluginError('UPSTREAM_CHANGED', '文章正文为空');
  detail.contentHtml = contentHtml;
  detail.contentText = clipText(content.text(), MAX_DESC);

  return detail;
}

export default function (hg) {
  return {
    home: {
      async getSections(_params, ctx) {
        const sections = [];
        for (const def of HOME_SECTIONS) {
          const html = await fetchHtml(hg, def.path, ctx);
          const root = hg.html.parse(html);
          const cards = collectCards(root, 30);
          if (!cards.length) continue;
          sections.push({
            id: def.id,
            title: def.title,
            layout: 'grid',
            imageAspect: 'portrait',
            items: cards.map(toMediaItem),
          });
        }
        if (!sections.length) throw new hg.PluginError('UPSTREAM_CHANGED', '首页分区缺失');
        return { items: sections };
      },
    },

    catalog: {
      async getCategories() {
        return CATEGORIES.map(function (row) {
          return { id: row.id, label: row.label };
        });
      },

      async list(params, ctx) {
        const category = findCategory(params && params.categoryId);
        if (!category) throw new hg.PluginError('INVALID_ARGUMENT', '分类标识不合法');
        const page = parsePage(params && params.cursor);
        const path = page === 1
          ? '/category/' + category.id + '/'
          : '/category/' + category.id + '/' + page + '/';
        const html = await fetchHtml(hg, path, ctx);
        const root = hg.html.parse(html);
        const items = collectCards(root, 100);
        if (!items.length) throw new hg.PluginError('UPSTREAM_CHANGED', '栏目列表为空');
        return {
          items: items,
          next: hasNextPage(root) && items.length >= PAGE_SIZE ? String(page + 1) : null,
        };
      },
    },

    articles: {
      async list(params, ctx) {
        const category = findCategory(params && params.categoryId);
        if ((params && params.categoryId) && !category) {
          throw new hg.PluginError('INVALID_ARGUMENT', '分类标识不合法');
        }
        const page = parsePage(params && params.cursor);
        const path = category
          ? (page === 1 ? '/category/' + category.id + '/' : '/category/' + category.id + '/' + page + '/')
          : (page === 1 ? '/' : '/page/' + page + '/');
        const html = await fetchHtml(hg, path, ctx);
        const root = hg.html.parse(html);
        const items = collectCards(root, 100);
        if (!items.length) throw new hg.PluginError('UPSTREAM_CHANGED', '列表为空');
        return {
          items: items,
          next: hasNextPage(root) && items.length >= PAGE_SIZE ? String(page + 1) : null,
        };
      },

      async getDetail(params, ctx) {
        const id = pickId(params, ['id', 'articleId', 'mediaId']);
        return await fetchArticleDetail(hg, id, ctx);
      },
    },

    search: {
      async search(params, ctx) {
        const query = params && typeof params.query === 'string' ? params.query.trim() : '';
        if (!query) throw new hg.PluginError('INVALID_ARGUMENT', '搜索关键词为空');
        const page = parsePage(params && params.cursor);
        const base = '/search/' + encodeURIComponent(query) + '/';
        const path = page === 1 ? base : base + page + '/';
        const html = await fetchHtml(hg, path, ctx);
        const root = hg.html.parse(html);
        const items = collectCards(root, 100);
        return {
          items: items,
          next: hasNextPage(root) && items.length >= PAGE_SIZE ? String(page + 1) : null,
        };
      },
    },

    media: {
      async getDetail(params, ctx) {
        const id = pickId(params, ['id', 'articleId', 'mediaId']);
        const detail = await fetchArticleDetail(hg, id, ctx);
        // 每个内嵌视频映射为一集；纯图文文章作为单集并标记不可播放。
        const videos = detail.videos || [];
        const episodes = [];
        if (videos.length) {
          for (let i = 0; i < videos.length; i++) {
            const video = videos[i];
            episodes.push({
              id: video.id,
              index: i + 1,
              episodeNumber: i + 1,
              label: video.number || ('第' + (i + 1) + '集'),
            });
          }
        } else {
          episodes.push({
            id: id,
            index: 1,
            episodeNumber: 1,
            label: '正文',
            locked: true,
            lockReason: '该内容无视频',
          });
        }
        const result = {
          id: detail.id,
          title: detail.title,
          playlists: [{ id: 'main', label: '正文', kind: 'main', episodes: episodes }],
        };
        if (detail.cover !== undefined) result.cover = detail.cover;
        if (detail.contentText) result.description = detail.contentText;
        if (detail.tags) result.tags = detail.tags;
        if (detail.author) result.author = detail.author;
        if (detail.publishedAt !== undefined) result.publishedAt = detail.publishedAt;
        return result;
      },

      async resolvePlayback(params, ctx) {
        const mediaId = pickId(params, ['mediaId', 'id', 'articleId']);
        const episodeId = params && params.episodeId !== undefined ? String(params.episodeId) : '';
        const serverId = params && params.serverId !== undefined ? String(params.serverId) : '';
        const detail = await fetchArticleDetail(hg, mediaId, ctx);
        const videos = detail.videos || [];
        if (!videos.length) throw new hg.PluginError('UNSUPPORTED', '该内容无视频');
        // episodeId 为视频 id；缺失或不匹配（如旧入口）时回退首个视频。
        let video = null;
        for (const row of videos) {
          if (row.id === episodeId) { video = row; break; }
        }
        if (!video) video = videos[0];
        const lines = video.lines;
        let picked = lines[0];
        for (const row of lines) {
          if (row.id === serverId) { picked = row; break; }
        }
        const servers = [];
        for (const row of lines) servers.push({ id: row.id, label: row.label });
        // 同一视频的多条线路作为可切换的 servers；streams 只给当前线路。
        const result = { streams: [lineToStream(picked)], servers: servers };
        const expiresAt = expiresAtOf(picked.url);
        if (expiresAt !== undefined) result.expiresAt = expiresAt;
        return result;
      },

      matchUrl(params) {
        const url = params && typeof params.url === 'string' ? params.url : '';
        const m = /\/archives\/(\d{1,12})\/?/.exec(url);
        return m ? { mediaId: m[1] } : null;
      },
    },

    comments: {
      async list(params, ctx) {
        const target = params && params.target;
        if (!target || target.kind !== 'article') {
          throw new hg.PluginError('UNSUPPORTED', '仅支持文章评论');
        }
        const articleId = pickId(target, ['articleId', 'id']) || pickId(params, ['articleId', 'id']);
        if (!/^\d{1,12}$/.test(articleId)) throw new hg.PluginError('INVALID_ARGUMENT', '文章标识不合法');
        const html = await fetchHtml(hg, '/archives/' + articleId + '/', ctx);
        const root = hg.html.parse(html);
        const nodes = root.select('ol.comment-list > li.comment-body');
        const items = [];
        for (const li of nodes) {
          const cid = (li.attr('id') || '').replace(/^comment-/, '');
          if (!cid) continue;
          const text = clipText(textOf(li.first('.comment-content')), 2000);
          if (!text) continue;
          const name = clipText(textOf(li.first('cite.fn')), 100) || '匿名';
          const comment = { id: cid, author: { id: 'commenter', name: name }, text: text };
          const created = toNumber(li.attr('data-created'));
          if (created !== undefined && created > 0) comment.createdAt = created * 1000;
          const avatar = li.first('img.avatar');
          if (avatar) {
            const src = avatar.attr('src') || '';
            if (/^https:\/\//i.test(src)) comment.author.avatar = src;
          }
          const replies = li.select('ul.children > li.comment-body');
          if (replies.length) comment.replyCount = replies.length;
          items.push(comment);
          if (items.length >= 100) break;
        }
        return { items: items, next: null };
      },
    },

    endpoints: {
      list() {
        return ENDPOINTS.map(function (row) {
          return { id: row.id, label: row.label, url: row.url };
        });
      },
    },
  };
}
