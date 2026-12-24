export const meta = {
  id: 'lvguo.short',
  name: '绿果短剧',
  version: '0.1.1',
  protocol: 1,
  kind: 'source',
  description: '绿果短剧公开接口内容源（首页推荐、搜索、分类、详情与分集播放）。',
  author: 'local',
  mature: true,
  linkDomains: [
    'www.lvguodj.com',
    'lvguodj.com',
    'cdn.lvguodj.com',
  ],
};

const DEFAULT_ORIGIN = 'https://www.lvguodj.com';
const API_TIMEOUT_MS = 20000;
const PLAY_TIMEOUT_MS = 30000;
const PAGE_SIZE = 20;
const SEARCH_LIMIT = 20;
const MAX_TITLE = 200;
const MAX_DESC = 5000;
const MAX_TAG = 30;
const MAX_TAGS = 20;
const AGE_TOKEN_MARGIN_SEC = 300;
// 上游仅对播放地址接口做年龄门校验；匿名 POST 一次即可取得 30 天有效令牌。
const AGE_TOKEN_FALLBACK_SEC = 2592000;

const SORTS = [
  { id: 'new', label: '最新' },
  { id: 'hot', label: '最热' },
  { id: 'updated', label: '最近更新' },
];

const FALLBACK_CATEGORIES = ['魔创', '魔改', '午夜', '漫剧'];

// 令牌与详情只放在模块内存，不落盘；宿主重载后重新获取。
let ageToken = '';
let ageTokenExpireAt = 0;

function apiUrl(hg, path) {
  let origin = DEFAULT_ORIGIN;
  try {
    const current = hg.endpoint && hg.endpoint.current;
    if (current && typeof current.url === 'string' && /^https:\/\//i.test(current.url)) {
      origin = current.url.replace(/\/+$/, '');
    }
  } catch (err) {
    /* 初始化阶段可能尚无当前线路，回退默认 origin */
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

function toMillis(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1000000000000 ? value : value * 1000;
  }
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = Date.parse(value.trim());
  return Number.isFinite(parsed) ? parsed : undefined;
}

// 站点封面/头像为明文直链（cdn.lvguodj.com），无需解密变换。
function imageUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  let url = raw.trim();
  if (url.startsWith('//')) url = 'https:' + url;
  if (!/^https?:\/\//i.test(url)) return undefined;
  return url.split('#')[0];
}

function pushTag(tags, raw) {
  const name = clipText(raw, MAX_TAG);
  if (!name || tags.indexOf(name) !== -1) return;
  tags.push(name);
}

// tags 字段是逗号分隔的字符串，category 为体裁；两者合并去重。
function toTags(row) {
  const tags = [];
  if (row && typeof row.category === 'string') pushTag(tags, row.category);
  const raw = row && row.tags;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      pushTag(tags, typeof item === 'string' ? item : (item && item.name));
      if (tags.length >= MAX_TAGS) break;
    }
  } else if (typeof raw === 'string') {
    const parts = raw.split(/[,，、]/);
    for (const part of parts) {
      pushTag(tags, part);
      if (tags.length >= MAX_TAGS) break;
    }
  }
  return tags.length ? tags : undefined;
}

function toItem(row, entryEpisodeId) {
  if (!row || typeof row !== 'object') return null;
  const id = row.id === undefined || row.id === null ? '' : String(row.id);
  const title = clipText(row.title, MAX_TITLE);
  if (!id || !title) return null;
  const item = { id, title, type: 'short' };
  const cover = imageUrl(row.cover_url);
  if (cover) item.cover = cover;
  const description = clipText(row.description, MAX_DESC);
  if (description) item.description = description;
  const tags = toTags(row);
  if (tags) item.tags = tags;
  const episodeCount = toNumber(row.episode_count);
  if (episodeCount !== undefined) item.episodeCount = episodeCount;
  else {
    const total = toNumber(row.total_episodes);
    if (total !== undefined) item.episodeCount = total;
  }
  const publishedAt = toMillis(row.created_at);
  if (publishedAt !== undefined) item.publishedAt = publishedAt;
  const updatedAt = toMillis(row.updated_at);
  if (updatedAt !== undefined) item.updatedAt = updatedAt;
  const views = toNumber(row.total_views);
  if (views !== undefined) item.stats = { hot: views };
  if (typeof row.creator_nickname === 'string' && row.creator_nickname.trim()) {
    const author = { id: String(row.creator_id === undefined ? '' : row.creator_id), name: clipText(row.creator_nickname, MAX_TITLE) };
    if (!author.id) delete author.id;
    const avatar = imageUrl(row.creator_avatar);
    if (avatar) author.avatar = avatar;
    item.author = author;
  }
  if (entryEpisodeId) item.entryEpisodeId = String(entryEpisodeId);
  return item;
}

async function request(hg, path, ctx, init) {
  const options = init ? Object.assign({}, init) : {};
  options.url = apiUrl(hg, path);
  options.responseType = 'json';
  options.timeoutMs = API_TIMEOUT_MS;
  // 公开接口按匿名请求处理，避免宿主携带站点 Cookie 触发风控。
  options.credentials = 'omit';
  if (ctx && ctx.signal) options.signal = ctx.signal;
  const res = await hg.http.fetch(options);
  if (!res.ok) {
    const safePath = path.split('?')[0];
    hg.log.warn('上游请求失败', String(res.status), options.method || 'GET', safePath);
    if (res.status === 404) throw new hg.PluginError('NOT_FOUND', '内容不存在或已下架');
    if (res.status === 401 || res.status === 403) {
      throw new hg.PluginError('AUTH_REQUIRED', '上游要求年龄校验或登录');
    }
    if (res.status === 402) throw new hg.PluginError('CONTENT_LOCKED', '该内容需付费解锁');
    throw new hg.PluginError('UPSTREAM_ERROR', '上游请求失败（HTTP ' + res.status + '）', {
      retryable: res.status >= 500,
    });
  }
  const body = res.data;
  if (!body || typeof body !== 'object') {
    throw new hg.PluginError('UPSTREAM_CHANGED', '上游响应结构已变化');
  }
  return body;
}

async function ensureAgeToken(hg, ctx, force) {
  const now = Date.now();
  if (!force && ageToken && now < ageTokenExpireAt) return ageToken;
  const res = await hg.http.fetch({
    url: apiUrl(hg, '/api/v1/age/confirm'),
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: '{}',
    responseType: 'json',
    timeoutMs: API_TIMEOUT_MS,
    credentials: 'omit',
    signal: ctx && ctx.signal ? ctx.signal : undefined,
  });
  if (!res.ok || !res.data || typeof res.data !== 'object' || !res.data.data || !res.data.data.token) {
    throw new hg.PluginError('AUTH_REQUIRED', '年龄校验失败，无法获取播放凭据');
  }
  const data = res.data.data;
  ageToken = String(data.token);
  const ttl = toNumber(data.expires_in) || AGE_TOKEN_FALLBACK_SEC;
  const usable = Math.max(60, ttl - AGE_TOKEN_MARGIN_SEC);
  ageTokenExpireAt = Date.now() + usable * 1000;
  return ageToken;
}

// 播放地址接口需要 X-Age-Token；令牌失效时重新确认一次再重试。
async function playUrl(hg, dramaId, episodeId, ctx) {
  let token = await ensureAgeToken(hg, ctx, false);
  let lastStatus = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await hg.http.fetch({
      url: apiUrl(hg, '/api/v1/dramas/' + encodeURIComponent(dramaId)
        + '/episodes/' + encodeURIComponent(episodeId) + '/play-url'),
      method: 'GET',
      headers: { Accept: 'application/json', 'X-Age-Token': token },
      responseType: 'json',
      timeoutMs: PLAY_TIMEOUT_MS,
      credentials: 'omit',
      retry: 1,
      signal: ctx && ctx.signal ? ctx.signal : undefined,
    });
    lastStatus = res.status;
    if (res.status === 401 || res.status === 403) {
      token = await ensureAgeToken(hg, ctx, true);
      continue;
    }
    if (!res.ok) break;
    const data = res.data && typeof res.data === 'object' ? res.data.data : null;
    const url = data && typeof data.url === 'string' ? data.url : '';
    if (!/^https:\/\//i.test(url)) break;
    return { url, expiresIn: toNumber(data.expires_in) };
  }
  if (lastStatus === 401 || lastStatus === 403) {
    throw new hg.PluginError('AUTH_REQUIRED', '上游拒绝年龄校验，无法取得播放地址');
  }
  if (lastStatus === 402) throw new hg.PluginError('CONTENT_LOCKED', '该分集需付费解锁');
  if (lastStatus === 404) throw new hg.PluginError('NOT_FOUND', '分集不存在或已下架');
  throw new hg.PluginError('CONTENT_LOCKED', '当前分集暂无可用播放地址');
}

function pageCursor(cursor) {
  const page = Math.floor(Number(cursor));
  return Number.isFinite(page) && page > 1 ? page : 1;
}

function nextPage(page, total) {
  if (total === undefined) return null;
  return page * PAGE_SIZE < total ? String(page + 1) : null;
}

// feed/home 每条含 drama 与 episode；用 episode.id 作为首页条目的首集入口。
function feedItems(body) {
  const rows = body && Array.isArray(body.data) ? body.data : [];
  const items = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const episode = row.episode && typeof row.episode === 'object' ? row.episode : null;
    const item = toItem(row.drama, episode ? episode.id : undefined);
    if (item) items.push(item);
    if (items.length >= 100) break;
  }
  return items;
}

function listItems(body) {
  const rows = body && Array.isArray(body.data) ? body.data : [];
  const items = [];
  for (const row of rows) {
    const item = toItem(row);
    if (item) items.push(item);
    if (items.length >= 100) break;
  }
  return items;
}

function sortedEpisodes(rows) {
  return rows.slice().sort(function (a, b) {
    const x = toNumber(a && a.episode_number);
    const y = toNumber(b && b.episode_number);
    return (x === undefined ? 0 : x) - (y === undefined ? 0 : y);
  });
}

// 详情内嵌 episodes 可能只含部分分集，/episodes 接口也可能只返回已上架集；
// 按 episode_number 与 id 双键合并去重，避免任一来源缺集导致分集列表变少。
function mergeEpisodeRows(rows, extra) {
  const merged = [];
  const seenNumber = {};
  const seenId = {};
  function add(row) {
    if (!row || typeof row !== 'object') return;
    const num = toNumber(row.episode_number);
    const id = row.id === undefined || row.id === null ? '' : String(row.id);
    const numKey = num === undefined ? '' : 'n' + num;
    const idKey = id ? 'i' + id : '';
    if ((numKey && seenNumber[numKey]) || (idKey && seenId[idKey])) return;
    if (numKey) seenNumber[numKey] = true;
    if (idKey) seenId[idKey] = true;
    merged.push(row);
  }
  for (const row of rows) add(row);
  for (const row of extra) add(row);
  return merged;
}

export default function (hg) {
  return {
    home: {
      async getSections(_params, ctx) {
        const body = await request(hg, '/api/v1/feed/home', ctx);
        const items = feedItems(body);
        return {
          items: items.length
            ? [{ id: 'feed', title: '为你推荐', layout: 'grid', imageAspect: 'portrait', items: items, more: true }]
            : [],
          next: null,
        };
      },

      async listSection(params, ctx) {
        const sectionId = params && params.sectionId;
        if (sectionId !== 'feed') throw new hg.PluginError('NOT_FOUND', '未知首页分区');
        const cursor = params && params.cursor ? String(params.cursor) : '';
        let path = '/api/v1/feed/home';
        if (cursor) path += '?cursor=' + encodeURIComponent(cursor);
        const body = await request(hg, path, ctx);
        return {
          items: feedItems(body),
          next: body && body.has_more && body.next_cursor ? String(body.next_cursor) : null,
        };
      },
    },

    search: {
      async search(params, ctx) {
        const query = typeof (params && params.query) === 'string' ? params.query.trim() : '';
        if (!query) return { items: [], next: null };
        const page = pageCursor(params && params.cursor);
        const path = '/api/v1/dramas?q=' + encodeURIComponent(query)
          + '&page=' + page + '&limit=' + SEARCH_LIMIT + '&sort=new';
        const body = await request(hg, path, ctx);
        return {
          items: listItems(body),
          next: nextPage(page, toNumber(body.total)),
          total: toNumber(body.total),
        };
      },
    },

    catalog: {
      async getCategories(_params, ctx) {
        let names = [];
        try {
          const body = await request(hg, '/api/v1/dramas/filters', ctx);
          const dimensions = body && body.data && Array.isArray(body.data.dimensions) ? body.data.dimensions : [];
          for (const dim of dimensions) {
            if (!dim || dim.code !== 'genre' || !Array.isArray(dim.tags)) continue;
            for (const tag of dim.tags) {
              const name = clipText(tag && tag.name, MAX_TITLE);
              if (name && names.indexOf(name) === -1) names.push(name);
            }
          }
        } catch (err) {
          hg.log.warn('分类维度加载失败，使用内置分类');
        }
        if (!names.length) names = FALLBACK_CATEGORIES.slice();
        return names.map(function (name) {
          return { id: name, label: name, sorts: SORTS.slice() };
        });
      },

      async list(params, ctx) {
        const categoryId = typeof (params && params.categoryId) === 'string' ? params.categoryId.trim() : '';
        if (!categoryId) throw new hg.PluginError('INVALID_ARGUMENT', '分类标识不合法');
        const page = pageCursor(params && params.cursor);
        let sort = typeof (params && params.sort) === 'string' ? params.sort : 'new';
        if (sort !== 'new' && sort !== 'hot' && sort !== 'updated') sort = 'new';
        const path = '/api/v1/dramas?category=' + encodeURIComponent(categoryId)
          + '&page=' + page + '&limit=' + PAGE_SIZE + '&sort=' + sort;
        const body = await request(hg, path, ctx);
        return {
          items: listItems(body),
          next: nextPage(page, toNumber(body.total)),
          total: toNumber(body.total),
        };
      },
    },

    media: {
      async getDetail(params, ctx) {
        const id = params && params.id !== undefined && params.id !== null ? String(params.id) : '';
        if (!/^\d+$/.test(id)) throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
        const body = await request(hg, '/api/v1/dramas/' + encodeURIComponent(id), ctx);
        const data = body && body.data ? body.data : null;
        const item = toItem(data);
        if (!item) throw new hg.PluginError('UPSTREAM_CHANGED', '作品数据结构已变化');
        let rows = Array.isArray(data.episodes) ? data.episodes : [];
        // 内嵌分集为空或不完整（少于已上架/总集数）时，补取 /episodes 并合并；
        // 接口失败且已有内嵌分集时降级使用内嵌结果，不因补集失败而整体报错。
        const expected = toNumber(data.episode_count) || toNumber(data.total_episodes);
        if (!rows.length || (expected !== undefined && rows.length < expected)) {
          try {
            const epsBody = await request(hg, '/api/v1/dramas/' + encodeURIComponent(id) + '/episodes', ctx);
            const extra = epsBody && Array.isArray(epsBody.data) ? epsBody.data : [];
            rows = mergeEpisodeRows(rows, extra);
          } catch (err) {
            if (!rows.length) throw err;
            hg.log.warn('分集接口补取失败，使用详情内嵌分集', String(err && err.code ? err.code : ''));
          }
        }
        const episodes = [];
        for (const row of sortedEpisodes(rows)) {
          if (!row || typeof row !== 'object') continue;
          const epNum = toNumber(row.episode_number);
          if (epNum === undefined || epNum < 0) continue;
          const epId = String(row.id === undefined ? epNum : row.id);
          const episode = {
            id: epId,
            index: episodes.length + 1,
            episodeNumber: epNum,
            label: String(epNum),
          };
          const title = clipText(row.title, MAX_TITLE);
          if (title) episode.title = title;
          const duration = toNumber(row.duration);
          if (duration !== undefined) episode.durationSec = duration;
          const views = toNumber(row.views);
          if (views !== undefined) episode.stats = { hot: views };
          const broken = (typeof row.status === 'string' && row.status !== 'published')
            || (typeof row.transcode_status === 'string' && row.transcode_status !== 'ready')
            || row.has_video === false;
          if (broken) {
            episode.locked = true;
            episode.lockReason = '当前分集暂不可播放';
          }
          episodes.push(episode);
        }
        if (!episodes.length) throw new hg.PluginError('NOT_FOUND', '该作品暂无可用分集');
        if (episodes.length > (item.episodeCount || 0)) item.episodeCount = episodes.length;
        return Object.assign({}, item, {
          playlists: [{ id: 'main', label: '正片', kind: 'main', episodes }],
        });
      },

      async resolvePlayback(params, ctx) {
        const mediaId = params && params.mediaId !== undefined ? String(params.mediaId) : '';
        const episodeId = params && params.episodeId !== undefined ? String(params.episodeId) : '';
        if (!/^\d+$/.test(mediaId)) throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
        if (!/^\d+$/.test(episodeId)) throw new hg.PluginError('INVALID_ARGUMENT', '分集标识不合法');
        const formats = hg.env && hg.env.media ? hg.env.media.formats : null;
        // 空列表表示宿主尚未探测，不能据此拒绝；只有明确不含 hls 时才提前报错。
        if (Array.isArray(formats) && formats.length && formats.indexOf('hls') === -1) {
          throw new hg.PluginError('UNSUPPORTED', '当前播放路径不支持 HLS');
        }
        const play = await playUrl(hg, mediaId, episodeId, ctx);
        const info = {
          streams: [{ kind: 'media', format: 'hls', url: play.url, label: '默认' }],
        };
        if (play.expiresIn !== undefined) {
          info.expiresAt = Date.now() + play.expiresIn * 1000;
        }
        return info;
      },

      matchUrl(params) {
        const url = params && typeof params.url === 'string' ? params.url.trim() : '';
        const m = /^https?:\/\/[^/]+\/drama\/(\d+)(?:[/?#]|$)/i.exec(url);
        if (!m) return null;
        return { mediaId: m[1] };
      },
    },

    endpoints: {
      list() {
        return [{ id: 'lvguodj', label: '主站 lvguodj.com', url: DEFAULT_ORIGIN }];
      },
    },
  };
}