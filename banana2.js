export const meta = {
  id: 'banana2.short',
  name: '香蕉短剧2',
  version: '0.1.2',
  protocol: 1,
  kind: 'source',
  description: '香蕉短剧2（xjduanju.com）内容源（首页、搜索、分类、详情与分集播放）。',
  author: 'local',
  mature: true,
  linkDomains: [
    'xjduanju.com',
    'cdn.kubokjcdn.com',
    'ksx6ea.kuiuoi.com',
  ],
};

const DEFAULT_ORIGIN = 'https://xjduanju.com';
const IMAGE_ORIGIN = 'https://cdn.kubokjcdn.com';
const API_TIMEOUT_MS = 20000;
const MAX_TITLE = 200;
const MAX_DESC = 5000;
const MAX_TAG = 30;
const MAX_TAGS = 20;
const DETAIL_CACHE_MS = 3600 * 1000;

// 分类页均为静态 SSR 列表，分页格式不统一，统一跟随页面 rel="next" 链接。
const CATEGORIES = [
  { id: 'ai-duanju', label: 'AI短剧', path: '/ai-duanju/' },
  { id: 'ai-manju', label: 'AI漫剧', path: '/ai-manju/' },
  { id: 'ai-huanlian', label: 'AI换脸', path: '/ai-huanlian/' },
  { id: 'ai-mogai', label: 'AI魔改', path: '/ai-mogai/' },
];

const SLUG_RE = /^[A-Za-z0-9_-]{1,64}$/;

// 详情页 slug -> 数字内容 id；仅缓存字符串，不持有宿主节点。
const detailCache = new Map();
// 详情页分集网格缓存（slug -> 网格行），供播放时按序号还原真实播放路径。
const gridCache = new Map();

function originOf(hg) {
  let origin = DEFAULT_ORIGIN;
  try {
    const current = hg.endpoint && hg.endpoint.current;
    if (current && typeof current.url === 'string' && /^https:\/\//i.test(current.url)) {
      origin = current.url.replace(/\/+$/, '');
    }
  } catch (err) {
    /* 初始化阶段可能尚无当前线路，回退默认 origin */
  }
  return origin;
}

function absolute(hg, pathOrUrl) {
  if (typeof pathOrUrl !== 'string' || !pathOrUrl.trim()) return '';
  const value = pathOrUrl.trim();
  if (/^https?:\/\//i.test(value)) return value;
  const origin = originOf(hg);
  return origin + (value.startsWith('/') ? value : '/' + value);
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

function toMillis(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1000000000000 ? value : value * 1000;
  }
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = Date.parse(value.trim());
  return Number.isFinite(parsed) ? parsed : undefined;
}

// 卡片封面用 data-enc-src 指向加密 .bnc；同一路径在 cdn.kubokjcdn.com 有明文 .jpg。
function plainCover(hg, raw) {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  let url = raw.trim();
  if (url.startsWith('//')) url = 'https:' + url;
  if (!/^https?:\/\//i.test(url)) {
    if (url.startsWith('/')) url = absolute(hg, url);
    else return undefined;
  }
  if (/placeholder\.svg|image-broken|assets\/img\//i.test(url)) return undefined;
  if (/\.bnc(?:$|[?#])/i.test(url)) {
    const clean = url.split('?')[0].split('#')[0];
    const m = /^https?:\/\/[^/]+(\/.*)$/i.exec(clean);
    if (!m) return undefined;
    return IMAGE_ORIGIN + m[1].replace(/\.bnc$/i, '.jpg');
  }
  return url.split('#')[0];
}


function episodeMeta(text) {
  const raw = String(text || '');
  const count = /(?:全|共|更新至)\s*(\d+)\s*集/.exec(raw);
  return {
    episodeCount: count ? Number(count[1]) : undefined,
    ongoing: /更新至/.test(raw),
  };
}

function tagsOf(node, scope) {
  const tags = [];
  const nodes = node.select(scope);
  for (const item of nodes) {
    const name = clipText(item.text(), MAX_TAG);
    if (!name || tags.indexOf(name) !== -1) continue;
    tags.push(name);
    if (tags.length >= MAX_TAGS) break;
  }
  return tags.length ? tags : undefined;
}

function cardItem(hg, node) {
  if (!node || !node.select) return null;
  const link = node.first('a[href*="/detail/"], a[href*="/video/"]');
  if (!link) return null;
  const href = link.attr('href') || '';
  const m = /\/(?:detail|video)\/([^/?#]+)\/?/.exec(href);
  if (!m || !SLUG_RE.test(m[1])) return null;
  const id = m[1];
  let title = clipText(link.attr('aria-label'), MAX_TITLE);
  if (!title) {
    const heading = node.first('.xj-dcard__title, .xj-vcard__title');
    title = clipText(heading ? heading.text() : '', MAX_TITLE);
  }
  if (!title) return null;
  const item = { id, title, type: 'short' };
  const img = node.first('img');
  if (img) {
    const cover = plainCover(hg, img.attr('data-enc-src') || img.attr('data-src') || img.attr('src'));
    if (cover) item.cover = cover;
  }
  const desc = node.first('.xj-dcard__desc, .xj-vcard__desc');
  const description = clipText(desc ? desc.text() : '', MAX_DESC);
  if (description) item.description = description;
  const tags = tagsOf(node, '.xj-dcard__tag, .xj-vcard__tags a');
  if (tags) item.tags = tags;
  const epsNode = node.first('.xj-dcard__eps, .xj-vcard__ep');
  if (epsNode) {
    const meta = episodeMeta(epsNode.text());
    if (meta.episodeCount !== undefined) item.episodeCount = meta.episodeCount;
    item.status = meta.ongoing ? 'ongoing' : 'finished';
  }
  const badge = node.first('.xj-dcard__badge, .xj-vcard__badge');
  const badgeText = clipText(badge ? badge.text() : '', MAX_TAG);
  if (badgeText) item.badge = badgeText;
  return item;
}

function cardsOf(hg, scope) {
  if (!scope || !scope.select) return [];
  const items = [];
  const seen = {};
  const nodes = scope.select('.xj-dcard, .xj-vcard');
  for (const node of nodes) {
    const item = cardItem(hg, node);
    if (!item || seen[item.id]) continue;
    seen[item.id] = true;
    items.push(item);
    if (items.length >= 100) break;
  }
  return items;
}

async function fetchText(hg, pathOrUrl, ctx) {
  const url = absolute(hg, pathOrUrl);
  const res = await hg.http.fetch({
    url: url,
    responseType: 'text',
    charset: 'utf-8',
    credentials: 'omit',
    timeoutMs: API_TIMEOUT_MS,
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        + ' (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    },
    signal: ctx && ctx.signal ? ctx.signal : undefined,
  });
  if (!res.ok) {
    const safePath = url.split('?')[0].replace(originOf(hg), '');
    hg.log.warn('上游请求失败', String(res.status), safePath);
    if (res.status === 404) throw new hg.PluginError('NOT_FOUND', '内容不存在或已下架');
    throw new hg.PluginError('UPSTREAM_ERROR', '上游请求失败（HTTP ' + res.status + '）', {
      retryable: res.status >= 500,
    });
  }
  if (typeof res.data !== 'string' || !res.data) {
    throw new hg.PluginError('UPSTREAM_CHANGED', '上游响应为空或格式已变化');
  }
  return res.data;
}

function parseDoc(hg, html) {
  const doc = hg.html.parse(html);
  if (!doc) throw new hg.PluginError('UPSTREAM_CHANGED', '上游页面解析失败');
  return doc;
}

function nextLink(doc) {
  const link = doc.first('link[rel="next"]');
  const href = link ? link.attr('href') : '';
  if (typeof href === 'string' && /^https?:\/\//i.test(href)) return href;
  const nav = doc.first('nav.mi-pagination a[rel="next"]');
  const navHref = nav ? nav.attr('href') : '';
  return typeof navHref === 'string' && navHref ? navHref : null;
}

function pageData(doc) {
  let node = doc.first('script#page-data');
  if (!node) {
    const scripts = doc.select('script[type="application/json"]');
    for (const item of scripts) {
      if (item.attr('id') === 'page-data') { node = item; break; }
    }
  }
  if (!node) return null;
  const text = node.text();
  if (!text) return null;
  try {
    // 作品/分集 id 为 19 位整数，超出 JS 安全整数范围；解析前先转成字符串避免精度丢失。
    const safe = text.replace(/(:\s*)(-?\d{16,})(?=\s*[,}\]])/g, '$1"$2"');
    const data = JSON.parse(safe);
    return data && typeof data === 'object' ? data : null;
  } catch (err) {
    return null;
  }
}

// 详情页分集网格始终存在（单集作品也有），是 page-data.player_episodes 之外的第二来源。
// 按 DOM 顺序返回：第 seq 个链接就是第 seq 集，href 才是真实播放路径（可能带 ep-K 偏移）。
function episodeRows(doc) {
  const rows = [];
  const seenHref = {};
  let seq = 0;
  const nodes = doc.select('section.xj-vintro__eps a.xj-vintro__ep');
  for (const node of nodes) {
    const href = node.attr('href') || '';
    if (!href || seenHref[href]) continue;
    seenHref[href] = true;
    seq += 1;
    let number = 0;
    const chained = /\/ep-(\d+)\/?(?:[?#]|$)/.exec(href);
    if (chained) number = Number(chained[1]);
    if (!number) {
      const text = node.text() || '';
      const plain = /(\d{1,4})/.exec(text);
      if (plain) number = Number(plain[1]);
    }
    rows.push({ seq: seq, href: href, number: number });
  }
  return rows;
}

// 播放时按序号取真实播放路径：优先用详情页网格 href，避免把序号直接拼成 ep-N 造成错位。
async function gridRowsOf(hg, slug, ctx) {
  const cached = gridCache.get(slug);
  const now = Date.now();
  if (cached && now - cached.at < DETAIL_CACHE_MS) return cached.rows;
  const doc = parseDoc(hg, await fetchText(hg, '/detail/' + encodeURIComponent(slug) + '/', ctx));
  const rows = episodeRows(doc);
  gridCache.set(slug, { rows: rows, at: now });
  return rows;
}

function metaContent(doc, selector) {
  const node = doc.first(selector);
  return node ? node.attr('content') || '' : '';
}

async function contentIdOf(hg, slug, ctx, force) {
  const cached = detailCache.get(slug);
  const now = Date.now();
  if (!force && cached && now - cached.at < DETAIL_CACHE_MS) return cached.id;
  const html = await fetchText(hg, '/detail/' + encodeURIComponent(slug) + '/', ctx);
  const data = pageData(parseDoc(hg, html));
  const id = data && data.id !== undefined && data.id !== null ? String(data.id) : '';
  if (!/^\d+$/.test(id)) throw new hg.PluginError('UPSTREAM_CHANGED', '作品标识解析失败');
  detailCache.set(slug, { id: id, at: now });
  return id;
}

export default function (hg) {
  return {
    home: {
      async getSections(_params, ctx) {
        const html = await fetchText(hg, '/', ctx);
        const doc = parseDoc(hg, html);
        const sections = [];

        const heroDoc = doc.first('section.xj-hero');
        if (heroDoc) {
          const items = [];
          const seen = {};
          const slides = heroDoc.select('[data-banner-slide]');
          for (const slide of slides) {
            const link = slide.first('a[href*="/detail/"]');
            if (!link) continue;
            const m = /\/detail\/([^/?#]+)\/?/.exec(link.attr('href') || '');
            if (!m || !SLUG_RE.test(m[1]) || seen[m[1]]) continue;
            const title = clipText(link.attr('aria-label'), MAX_TITLE);
            if (!title) continue;
            seen[m[1]] = true;
            const item = { id: m[1], title: title, type: 'short' };
            const img = slide.first('img');
            if (img) {
              const cover = plainCover(hg, img.attr('src') || img.attr('data-enc-src'));
              if (cover) item.cover = cover;
            }
            items.push(item);
            if (items.length >= 20) break;
          }
          if (items.length) {
            sections.push({
              id: 'featured',
              title: '推荐轮播',
              layout: 'banner',
              imageAspect: 'portrait',
              items: items,
            });
          }
        }

        const secs = doc.select('section.xj-sec');
        for (const sec of secs) {
          const heading = sec.first('h2');
          const label = clipText(heading ? heading.text() : '', MAX_TITLE);
          const cards = cardsOf(hg, sec);
          if (!label || !cards.length) continue;
          let id = 'section';
          if (label.indexOf('精选推荐') !== -1) id = 'recommend';
          else if (label.indexOf('最近上新') !== -1) id = 'newest';
          sections.push({
            id: id + ':' + sections.length,
            title: label,
            layout: 'grid',
            imageAspect: 'portrait',
            items: cards,
            more: id !== 'section',
          });
        }

        return { items: sections, next: null };
      },

      async listSection(params, ctx) {
        const sectionId = params && typeof params.sectionId === 'string' ? params.sectionId : '';
        if (sectionId.indexOf('recommend') !== 0 && sectionId.indexOf('newest') !== 0) {
          throw new hg.PluginError('NOT_FOUND', '未知首页分区');
        }
        const cursor = params && params.cursor ? String(params.cursor) : '';
        const path = cursor || (sectionId.indexOf('recommend') === 0 ? '/recommend' : '/newest');
        const doc = parseDoc(hg, await fetchText(hg, path, ctx));
        const cards = cardsOf(hg, doc);
        return { items: cards, next: nextLink(doc) };
      },
    },

    search: {
      async search(params, ctx) {
        const query = typeof (params && params.query) === 'string' ? params.query.trim() : '';
        if (!query) return { items: [], next: null };
        const cursor = params && params.cursor ? String(params.cursor) : '';
        const path = cursor || '/search/' + encodeURIComponent(query);
        const doc = parseDoc(hg, await fetchText(hg, path, ctx));
        const totalNode = doc.first('.mi-pagination__total');
        const totalMatch = totalNode ? /共\s*(\d+)\s*条/.exec(totalNode.text()) : null;
        const total = totalMatch ? Number(totalMatch[1]) : undefined;
        return { items: cardsOf(hg, doc), next: nextLink(doc), total: total };
      },
    },

    catalog: {
      async getCategories(_params, _ctx) {
        return CATEGORIES.map(function (row) {
          return { id: row.id, label: row.label };
        });
      },

      async list(params, ctx) {
        const categoryId = typeof (params && params.categoryId) === 'string' ? params.categoryId.trim() : '';
        const category = CATEGORIES.find(function (row) { return row.id === categoryId; });
        if (!category) throw new hg.PluginError('NOT_FOUND', '未知分类');
        const cursor = params && params.cursor ? String(params.cursor) : '';
        const path = cursor || category.path;
        const doc = parseDoc(hg, await fetchText(hg, path, ctx));
        return { items: cardsOf(hg, doc), next: nextLink(doc) };
      },
    },

    media: {
      async getDetail(params, ctx) {
        const id = params && params.id !== undefined && params.id !== null ? String(params.id) : '';
        if (!SLUG_RE.test(id)) throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
        const html = await fetchText(hg, '/detail/' + encodeURIComponent(id) + '/', ctx);
        const doc = parseDoc(hg, html);
        const data = pageData(doc);
        const contentId = data && data.id !== undefined && data.id !== null ? String(data.id) : '';
        if (/^\d+$/.test(contentId)) detailCache.set(id, { id: contentId, at: Date.now() });

        const h1 = doc.first('h1');
        let title = clipText(h1 ? h1.text() : '', MAX_TITLE);
        if (!title) {
          title = clipText(metaContent(doc, 'meta[property="og:title"]').replace(/\s*-\s*短剧视频在线观看.*$/i, ''),
            MAX_TITLE);
        }
        if (!title) throw new hg.PluginError('UPSTREAM_CHANGED', '作品标题解析失败');

        const item = { id: id, title: title, type: 'short' };
        const poster = doc.first('.xj-vintro__poster img');
        const posterUrl = poster
          ? (poster.attr('data-enc-src') || poster.attr('data-src') || poster.attr('src'))
          : metaContent(doc, 'meta[property="og:image"]');
        const cover = plainCover(hg, posterUrl);
        if (cover) item.cover = cover;

        let description = metaContent(doc, 'meta[property="og:description"]');
        if (!description) description = metaContent(doc, 'meta[name="description"]');
        description = description
          .replace(/^《[^》]*》/, '')
          .replace(/在线高清观看[，,]\s*尽在香蕉短剧[。.]?/g, '')
          .replace(/^[，,。\s]+/, '')
          .trim();
        const desc = clipText(description, MAX_DESC);
        if (desc) item.description = desc;

        const tags = [];
        const keywords = metaContent(doc, 'meta[itemprop="keywords"]').split(/[,，]/);
        const genre = metaContent(doc, 'meta[itemprop="genre"]');
        if (genre) keywords.push(genre);
        for (const raw of keywords) {
          const name = clipText(raw, MAX_TAG);
          if (!name || tags.indexOf(name) !== -1) continue;
          tags.push(name);
          if (tags.length >= MAX_TAGS) break;
        }
        if (tags.length) item.tags = tags;

        const episodes = [];
        const rows = Array.isArray(data.player_episodes) ? data.player_episodes : [];
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const epId = row.id === undefined || row.id === null ? '' : String(row.id);
          if (!/^\d+$/.test(epId)) continue;
          const index = episodes.length + 1;
          const episode = { id: epId, index: index, episodeNumber: index, label: String(index) };
          const label = clipText(row.label, MAX_TAG);
          if (label) episode.label = label;
          const epTitle = clipText(row.title, MAX_TITLE);
          if (epTitle) episode.title = epTitle;
          episodes.push(episode);
        }
        // 单集作品的 page-data 不含 player_episodes；网格比 page-data 更全（如更新追加集）时以网格为准。
        // 网格只提供顺序，真实 chapter id 在播放时按该顺序对应的 href 实时解析。
        const gridRows = episodeRows(doc);
        if (gridRows.length) gridCache.set(id, { rows: gridRows, at: Date.now() });
        if (!episodes.length || gridRows.length > episodes.length) {
          episodes.length = 0;
          for (const row of gridRows) {
            const number = row.number || row.seq;
            episodes.push({
              id: 'ep-' + row.seq,
              index: row.seq,
              episodeNumber: number,
              label: '第' + number + '集',
            });
          }
        }
        if (!episodes.length) throw new hg.PluginError('NOT_FOUND', '该作品暂无可用分集');
        item.episodeCount = episodes.length;
        const numberMeta = metaContent(doc, 'meta[itemprop="numberOfEpisodes"]');
        if (/^\d+$/.test(numberMeta)) item.episodeCount = Number(numberMeta);

        const publishedAt = toMillis(metaContent(doc, 'meta[itemprop="datePublished"]'));
        if (publishedAt !== undefined) item.publishedAt = publishedAt;

        return Object.assign({}, item, {
          playlists: [{ id: 'main', label: '正片', kind: 'main', episodes: episodes }],
        });
      },

      async resolvePlayback(params, ctx) {
        const mediaId = params && params.mediaId !== undefined ? String(params.mediaId) : '';
        const episodeId = params && params.episodeId !== undefined ? String(params.episodeId) : '';
        if (!SLUG_RE.test(mediaId)) throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
        const chained = /^ep-(\d{1,4})$/.exec(episodeId);
        const legacy = /^\d+$/.test(episodeId);
        if (!chained && !legacy) throw new hg.PluginError('INVALID_ARGUMENT', '分集标识不合法');
        const formats = hg.env && hg.env.media ? hg.env.media.formats : null;
        // 空列表表示宿主尚未探测，不能据此拒绝；只有明确不含 hls 时才提前报错。
        if (Array.isArray(formats) && formats.length && formats.indexOf('hls') === -1) {
          throw new hg.PluginError('UNSUPPORTED', '当前播放路径不支持 HLS');
        }
        let contentId = '';
        let chapterId = '';
        if (legacy) {
          // 旧版 page-data 直接给出 19 位分集 id，可当作 chapter_id 使用。
          contentId = await contentIdOf(hg, mediaId, ctx, false);
          chapterId = episodeId;
        } else {
          // 分集网格只保证顺序：第 N 个链接才是第 N 集，真实播放路径由该链接 href 决定
          // （可能是 /video/{slug}/ 或 /video/{slug}/ep-K/，K 与集号不一定相等）。
          const seq = Number(chained[1]);
          const rows = await gridRowsOf(hg, mediaId, ctx);
          if (!seq || seq > rows.length) {
            throw new hg.PluginError('INVALID_ARGUMENT', '分集标识不合法');
          }
          const doc = parseDoc(hg, await fetchText(hg, rows[seq - 1].href, ctx));
          const video = doc.first('video#player') || doc.first('video[data-chapter-id]');
          contentId = video ? String(video.attr('data-id') || '') : '';
          chapterId = video ? String(video.attr('data-chapter-id') || '') : '';
          if (!/^\d+$/.test(contentId) || !/^\d+$/.test(chapterId)) {
            throw new hg.PluginError('UPSTREAM_CHANGED', '播放页分集标识解析失败');
          }
          detailCache.set(mediaId, { id: contentId, at: Date.now() });
        }
        const res = await hg.http.fetch({
          url: absolute(hg, '/api/web/content/' + encodeURIComponent(contentId) + '/play'),
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ chapter_id: chapterId }),
          responseType: 'json',
          timeoutMs: API_TIMEOUT_MS,
          credentials: 'omit',
          signal: ctx && ctx.signal ? ctx.signal : undefined,
        });
        if (!res.ok) {
          hg.log.warn('播放接口失败', String(res.status));
          if (res.status === 404) throw new hg.PluginError('NOT_FOUND', '分集不存在或已下架');
          throw new hg.PluginError('UPSTREAM_ERROR', '播放接口失败（HTTP ' + res.status + '）', {
            retryable: res.status >= 500,
          });
        }
        const body = res.data;
        if (!body || typeof body !== 'object') {
          throw new hg.PluginError('UPSTREAM_CHANGED', '播放接口响应结构已变化');
        }
        if (body.code !== 0) {
          throw new hg.PluginError('CONTENT_LOCKED', clipText(body.msg, MAX_TITLE) || '当前分集暂不可播放');
        }
        const data = body.data && typeof body.data === 'object' ? body.data : null;
        const sources = data && Array.isArray(data.sources) ? data.sources : [];
        const source = sources.find(function (row) {
          return row && typeof row.url === 'string' && /\.m3u8(?:$|[?#])/i.test(row.url);
        });
        if (!source || !/^https:\/\//i.test(source.url)) {
          throw new hg.PluginError('CONTENT_LOCKED', '当前分集暂无可用播放地址');
        }
        const info = {
          streams: [{ kind: 'media', format: 'hls', url: source.url, label: '默认' }],
        };
        const duration = toNumber(data.duration);
        if (duration !== undefined) info.durationSec = duration;
        const expired = /[?&]expired=(\d{9,12})/i.exec(source.url);
        if (expired) info.expiresAt = Number(expired[1]) * 1000;
        return info;
      },

      matchUrl(params) {
        const url = params && typeof params.url === 'string' ? params.url.trim() : '';
        const m = /^https?:\/\/[^/]+\/(?:detail|video)\/([A-Za-z0-9_-]{1,64})(?:[/?#]|$)/i.exec(url);
        if (!m) return null;
        return { mediaId: m[1] };
      },
    },

    endpoints: {
      list() {
        return [{ id: 'xjduanju', label: '主站 xjduanju.com', url: DEFAULT_ORIGIN }];
      },
    },
  };
}