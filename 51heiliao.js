export const meta = {
  id: 'hl51.chigua',
  name: '51黑料网',
  version: '0.1.3',
  protocol: 1,
  kind: 'source',
  description: '51黑料网图文吃瓜资讯源（首页分区、栏目分页、搜索、正文与文内视频）。',
  author: 'local',
  mature: true,
  linkDomains: ['jm.y4fnkm.cc', 'ym.je43cj.cc'],
};

const ORIGIN = 'https://jm.y4fnkm.cc';
// 站点文章 id 是 19 位纯数字，超过 2^53，宿主若按数值处理会丢精度并请求到 404 页。
// 统一加非数字前缀，保证宿主原样按字符串回传。
const ID_PREFIX = 'h';
function itemIdOf(raw) { return ID_PREFIX + String(raw); }
function rawIdOf(id) { return String(id == null ? '' : id).replace(/^h/, ''); }
const CDN = 'https://53terg.oshaeo.com';
const TIMEOUT_MS = 20000;
const MAX_TITLE = 200;
const MAX_DESC = 5000;
const MAX_TAG = 30;
const MAX_TAGS = 20;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  + ' (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

const ENDPOINTS = [
  { id: 'jm', label: '线路一 jm.y4fnkm.cc', url: 'https://jm.y4fnkm.cc' },
  { id: 'ym', label: '线路二 ym.je43cj.cc', url: 'https://ym.je43cj.cc' },
];

// 栏目 slug 与名称取自各栏目页 <h1>；分页为 /category/{slug}/{page}/。
const CATEGORIES = [
  { id: 'rmdg', label: '热门大瓜' },
  { id: 'newUpdate', label: '今日吃瓜' },
  { id: 'whmx', label: '网红明星' },
  { id: 'shsj', label: '社会事件' },
  { id: 'tqzj', label: '偷情抓奸' },
  { id: 'xsxy', label: '学生校园' },
  { id: 'snsn', label: '骚男骚女' },
  { id: 'hwcg', label: '海外吃瓜' },
  { id: 'hjll', label: '海角乱伦' },
  { id: 'flkp', label: '福利看片' },
  { id: 'fcmg', label: '反差母狗' },
  { id: 'qqbk', label: '奇趣百科' },
];

const HOME_SECTIONS = [
  { id: 'latest', title: '最新爆料', path: '/' },
  { id: 'rmdg', title: '热门大瓜', path: '/category/rmdg/' },
  { id: 'newUpdate', title: '今日吃瓜', path: '/category/newUpdate/' },
];

function apiUrl(hg, path) {
  let origin = ORIGIN;
  try {
    const cur = hg.endpoint && hg.endpoint.current;
    if (cur && typeof cur.url === 'string' && /^https:\/\//i.test(cur.url)) {
      origin = cur.url.replace(/\/+$/, '');
    }
  } catch (err) {
    /* 初始化阶段回退默认线路 */
  }
  return origin + (path.startsWith('/') ? path : '/' + path);
}

function clipText(value, max) {
  if (typeof value !== 'string') return undefined;
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text) return undefined;
  return text.length > max ? text.slice(0, max) : text;
}

function textOf(node) {
  return node ? node.text() : '';
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripTags(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// 属性值里的 &quot; / &amp; 需要自行解码，宿主只给原始属性字符串。
function decodeEntities(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function absoluteUrl(raw, base) {
  const url = String(raw || '').trim();
  if (!url) return '';
  if (/^(data:|blob:)/i.test(url)) return url;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.indexOf('//') === 0) return 'https:' + url;
  const origin = String(base || CDN).replace(/\/+$/, '');
  return origin + (url.charAt(0) === '/' ? url : '/' + url);
}

function pickId(params, keys) {
  if (!params || typeof params !== 'object') return '';
  for (const key of keys) {
    const value = params[key];
    if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
  }
  return '';
}

function parsePage(cursor) {
  const page = Math.floor(Number(cursor));
  return Number.isFinite(page) && page > 1 ? page : 1;
}

function toMillis(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1000000000000 ? value : value * 1000;
  }
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const text = value.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(text);
  if (m) {
    return Date.UTC(
      Number(m[1]), Number(m[2]) - 1, Number(m[3]),
      Number(m[4]) - 8, Number(m[5]), Number(m[6] || 0),
    );
  }
  m = /^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(text);
  if (m) {
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0) - 8 * 3600 * 1000;
  }
  return undefined;
}

function findCategory(categoryId) {
  const id = typeof categoryId === 'string' ? categoryId.trim() : '';
  if (!id) return null;
  for (const row of CATEGORIES) {
    if (row.id === id) return row;
  }
  return null;
}

async function fetchText(hg, url, ctx, label) {
  const res = await hg.http.fetch({
    url: url,
    responseType: 'text',
    charset: 'utf-8',
    credentials: 'omit',
    timeoutMs: TIMEOUT_MS,
    headers: { Accept: 'text/html,application/xhtml+xml', 'User-Agent': UA },
    signal: ctx && ctx.signal ? ctx.signal : undefined,
  });
  if (!res.ok) {
    hg.log.warn('上游请求失败', String(res.status), label || String(url).split('?')[0]);
    if (res.status === 404) throw new hg.PluginError('NOT_FOUND', '内容不存在或已下架');
    throw new hg.PluginError('UPSTREAM_ERROR', '上游请求失败（HTTP ' + res.status + '）', {
      retryable: res.status >= 500,
    });
  }
  if (typeof res.data !== 'string' || !res.data) {
    throw new hg.PluginError('UPSTREAM_CHANGED', '上游返回内容为空');
  }
  return res.data;
}

function fetchHtml(hg, path, ctx) {
  return fetchText(hg, apiUrl(hg, path), ctx, path);
}

// 列表卡片：<a href="/archives/{id}/"><div class="post-card" data-banner="封面">…
function listItemOf(card) {
  const anchor = card.parent();
  const href = anchor ? (anchor.attr('href') || '') : '';
  const m = /\/archives\/(\d{6,20})\/?$/.exec(href);
  if (!m) return null;
  const title = clipText(textOf(card.first('h2.post-card-title')), MAX_TITLE);
  if (!title) return null;

  const item = { id: itemIdOf(m[1]), title: title, mediaId: itemIdOf(m[1]), entryEpisodeId: itemIdOf(m[1]) };
  const banner = decodeEntities(card.attr('data-banner') || '');
  if (/^https:\/\//i.test(banner)) item.cover = { url: banner };

  const dateNode = card.first('span[itemprop="datePublished"]');
  const publishedAt = dateNode ? toMillis(dateNode.attr('content') || textOf(dateNode)) : undefined;
  if (publishedAt !== undefined) item.publishedAt = publishedAt;
  return item;
}

function collectCards(root, limit) {
  const items = [];
  const seen = {};
  const cards = root.select('div.post-card');
  for (const card of cards) {
    const item = listItemOf(card);
    if (!item || seen[item.id]) continue;
    seen[item.id] = 1;
    items.push(item);
    if (limit && items.length >= limit) break;
  }
  return items;
}

function hasNextPage(root) {
  return !!root.first('.page-navigator li.next a');
}

function pagePath(basePath, page) {
  return page > 1 ? basePath + page + '/' : basePath;
}

// 正文懒加载：<div id="article-content" data-url="https://cdn/article/...">
// 返回的 HTML 用 SF_CDN_BASE 占位图床域名，需替换为真实 CDN。
function cleanBodyHtml(raw) {
  let html = String(raw || '').replace(/SF_CDN_BASE/gi, CDN.replace(/\/+$/, ''));
  html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  html = html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  html = html.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '');
  html = html.replace(/<ins\b[^>]*>[\s\S]*?<\/ins>/gi, '');
  html = html.replace(/<form\b[^>]*>[\s\S]*?<\/form>/gi, '');
  html = html.replace(/<a\b[^>]*class="[^"]*btn-app[^"]*"[^>]*>[\s\S]*?<\/a>/gi, '');
  html = html.replace(/<img\b([^>]*)>/gi, function (_all, attrs) {
    const srcMatch = /\ssrc="([^"]*)"/i.exec(attrs);
    const src = srcMatch ? srcMatch[1] : '';
    if (!src) return '';
    const cleaned = attrs
      .replace(/\s(src|data-src|data-href|loading|decoding|fetchpriority|class|style)="[^"]*"/gi, '');
    return '<img src="' + absoluteUrl(src, CDN) + '"' + cleaned + '>';
  });
  html = html.replace(/<(span|div|p)\b[^>]*>\s*<\/\1>/gi, '');
  html = html.replace(/\n{3,}/g, '\n\n');
  return html.trim();
}

function parseVideoUrls(node) {
  if (!node) return [];
  const raw = decodeEntities(node.attr('data-url') || '');
  if (!raw) return [];
  let list;
  try {
    list = JSON.parse(raw);
  } catch (err) {
    return [];
  }
  if (!Array.isArray(list)) list = [list];
  const out = [];
  for (const url of list) {
    if (typeof url === 'string' && /^https?:\/\//i.test(url) && /\.m3u8/i.test(url)) out.push(url);
  }
  return out;
}

const AD_TEXT = /51黑料网|黑料|下载|TG|telegram|版权|转载|福利导航|重要提示|关键词|回家|求瓜|浏览器访问/i;

async function fetchArticleDetail(hg, id, ctx) {
  const rawId = rawIdOf(id);
  if (!/^\d{6,20}$/.test(rawId)) throw new hg.PluginError('INVALID_ARGUMENT', '文章标识不合法');
  const html = await fetchHtml(hg, '/archives/' + rawId + '/', ctx);
  const root = hg.html.parse(html);
  const title = clipText(textOf(root.first('h1.post-title')) || textOf(root.first('h1')), MAX_TITLE);
  if (!title) throw new hg.PluginError('UPSTREAM_CHANGED', '文章标题缺失，页面结构可能已变化');

  const detail = { id: String(id), title: title, mediaId: String(id) };

  const coverNode = root.first('meta[itemprop="image"]');
  const cover = coverNode ? (coverNode.attr('content') || '') : '';
  if (/^https:\/\//i.test(cover)) detail.cover = { url: cover };

  const authorName = clipText(textOf(root.first('ul.post-meta li span')), MAX_TITLE);
  if (authorName) detail.author = { id: 'author', name: authorName };

  const tags = [];
  for (const node of root.select('ul.post-meta a.itags')) {
    const tag = clipText(textOf(node).replace(/[,，\s]+$/, ''), MAX_TAG);
    if (!tag || tags.indexOf(tag) !== -1) continue;
    tags.push(tag);
    if (tags.length >= MAX_TAGS) break;
  }
  if (tags.length) detail.tags = tags;

  let publishedRaw = textOf(root.first('ul.post-meta time'));
  if (!publishedRaw) {
    const dateMeta = root.first('meta[itemprop="datePublished"]');
    publishedRaw = dateMeta ? (dateMeta.attr('content') || '') : '';
  }
  const publishedAt = toMillis(publishedRaw);
  if (publishedAt !== undefined) detail.publishedAt = publishedAt;

  // 详情页 post-content 里同时混有正文引导语、关键词与推广块，只保留正文引导语。
  const lead = [];
  const contentNode = root.first('div.post-content');
  if (contentNode) {
    for (const node of contentNode.select('p')) {
      const text = clipText(textOf(node), MAX_DESC);
      if (!text || AD_TEXT.test(text)) continue;
      lead.push(text);
    }
  }

  let bodyHtml = '';
  const lazyNode = root.first('div#article-content');
  const lazyUrl = lazyNode ? (lazyNode.attr('data-url') || '') : '';
  if (/^https:\/\//i.test(lazyUrl)) {
    try {
      const raw = await fetchText(hg, lazyUrl, ctx, '正文');
      bodyHtml = cleanBodyHtml(raw);
    } catch (err) {
      hg.log.warn('正文加载失败', String(err && err.message ? err.message : err));
    }
  }

  const chunks = [];
  for (const text of lead) chunks.push('<p>' + escapeHtml(text) + '</p>');
  if (bodyHtml) chunks.push(bodyHtml);
  const contentHtml = chunks.join('');
  if (contentHtml) {
    detail.contentHtml = contentHtml;
    detail.contentText = clipText(lead.join(' ') + ' ' + stripTags(bodyHtml), MAX_DESC);
  } else {
    // 慢加载 CDN 偶发不可达时不让整条详情失败：保留标题/封面/标签，正文留空。
    hg.log.warn('正文为空，已降级返回', id);
  }

  // 多视频帖可能出现多个 #article-videos 容器（每容器一个 data-url JSON 数组），
  // 遍历全部容器并按 url 去重合并，避免只取第一个容器导致后续视频丢失。
  const videoUrls = [];
  const seenVideoUrls = {};
  for (const node of root.select('div#article-videos')) {
    for (const url of parseVideoUrls(node)) {
      if (seenVideoUrls[url]) continue;
      seenVideoUrls[url] = true;
      videoUrls.push(url);
    }
  }
  if (videoUrls.length) {
    const streams = [];
    for (let i = 0; i < videoUrls.length; i++) {
      streams.push({ kind: 'media', format: 'hls', url: videoUrls[i], label: '视频 ' + (i + 1) });
    }
    detail.streams = streams;
  }

  return detail;
}

async function fetchListPage(hg, basePath, page, ctx) {
  const html = await fetchHtml(hg, pagePath(basePath, page), ctx);
  const root = hg.html.parse(html);
  return { root: root, items: collectCards(root, 60) };
}

function articlePage(hg, basePath, page, ctx) {
  return fetchListPage(hg, basePath, page, ctx).then(function (result) {
    return {
      items: result.items,
      next: hasNextPage(result.root) && result.items.length ? String(page + 1) : null,
    };
  });
}

export default function (hg) {
  return {
    home: {
      async getSections(_params, ctx) {
        const sections = [];
        for (const def of HOME_SECTIONS) {
          const html = await fetchHtml(hg, def.path, ctx);
          const root = hg.html.parse(html);
          const items = collectCards(root, 24);
          if (!items.length) continue;
          sections.push({
            id: def.id,
            title: def.title,
            layout: 'grid',
            imageAspect: 'portrait',
            items: items,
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
        const result = await fetchListPage(hg, '/category/' + category.id + '/', page, ctx);
        if (!result.items.length) throw new hg.PluginError('UPSTREAM_CHANGED', '栏目列表为空');
        return {
          items: result.items,
          next: hasNextPage(result.root) ? String(page + 1) : null,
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
        const basePath = category ? '/category/' + category.id + '/' : '/';
        const result = await fetchListPage(hg, basePath, page, ctx);
        if (!result.items.length) throw new hg.PluginError('UPSTREAM_CHANGED', '列表为空');
        return {
          items: result.items,
          next: hasNextPage(result.root) ? String(page + 1) : null,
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
        const basePath = '/search/' + encodeURIComponent(query) + '/';
        const result = await fetchListPage(hg, basePath, page, ctx);
        return {
          items: result.items,
          next: hasNextPage(result.root) ? String(page + 1) : null,
        };
      },
    },

    media: {
      async getDetail(params, ctx) {
        const id = pickId(params, ['id', 'articleId', 'mediaId']);
        const detail = await fetchArticleDetail(hg, id, ctx);
        const episodes = [];
        if (detail.streams && detail.streams.length) {
          for (let i = 0; i < detail.streams.length; i++) {
            // 首集沿用 mediaId 作为 episode.id，对齐宿主“条目 id == 首集 id”的约定；其余集用 v2、v3…
            episodes.push({
              id: i === 0 ? detail.id : 'v' + (i + 1),
              index: i + 1,
              episodeNumber: i + 1,
              label: '视频 ' + (i + 1),
            });
          }
        } else {
          episodes.push({ id: detail.id, index: 1, episodeNumber: 1, label: '图文', locked: true, lockReason: '该内容无视频' });
        }
        const result = Object.assign({}, detail, {
          id: detail.id,
          title: detail.title,
          playlists: [{ id: 'main', label: '正文', kind: 'main', episodes: episodes }],
        });
        // MediaDetail 不需要正文与原始流；正文由 articles.getDetail 提供。
        delete result.contentHtml;
        delete result.contentText;
        delete result.streams;
        if (detail.cover !== undefined) result.cover = detail.cover;
        if (detail.contentText) result.description = detail.contentText;
        if (detail.tags) result.tags = detail.tags;
        if (detail.author) result.author = detail.author;
        if (detail.publishedAt !== undefined) result.publishedAt = detail.publishedAt;
        return result;
      },

      async resolvePlayback(params, ctx) {
        const id = pickId(params, ['mediaId', 'id', 'articleId']);
        const detail = await fetchArticleDetail(hg, id, ctx);
        if (!detail.streams || !detail.streams.length) {
          throw new hg.PluginError('UNSUPPORTED', '该内容无视频');
        }
        let index = 0;
        const episodeId = pickId(params, ['episodeId']);
        const m = /^v(\d+)$/.exec(episodeId);
        if (m) {
          index = Number(m[1]) - 1;
          if (index < 0 || index >= detail.streams.length) {
            throw new hg.PluginError('INVALID_ARGUMENT', '视频集标识不合法');
          }
        }
        // 回传 id/mediaId/episodeId，供宿主关联播放会话与条目。
        return {
          id: detail.id,
          mediaId: detail.id,
          episodeId: episodeId || detail.id,
          streams: [detail.streams[index]],
        };
      },

      matchUrl(params) {
        const url = params && typeof params.url === 'string' ? params.url : '';
        const m = /\/archives\/(\d{6,20})\/?/.exec(url);
        return m ? { mediaId: itemIdOf(m[1]) } : null;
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
