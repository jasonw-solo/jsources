export const meta = {
  id: 'banana.short',
  name: '香蕉短剧',
  version: '0.1.0',
  protocol: 1,
  kind: 'source',
  description: '香蕉短剧公开接口内容源（首页推荐、搜索、详情与首集播放）。',
  author: 'local',
  mature: true,
  linkDomains: [
    'jn34.com',
    'xjai9.com',
    'xjai7.com',
    '58bk.vip',
    'xch6.vip',
    'et01.vip',
    'be24.vip',
    '1sry.vip',
    'mediacms.pyvtsq.cn',
    'xj-media.pyvtsq.cn',
    'pyvtsq.cn',
    'zdgwmw.cn',
    'zhidexr.com',
    'frqfwn.cn',
    'xonyok.cn',
    'yfvopp.cn',
    'wtayty.cn',
    'oscoet.cn',
    'hwinfa.cn',
    'jormzz.cn',
    'aavfna.cn',
    'zsjrob.cn',
    'nxvcvh.cn',
  ],
};

const DEFAULT_ORIGIN = 'https://xjai9.com';
const API_TIMEOUT_MS = 20000;
const MAX_TITLE = 200;
const MAX_DESC = 5000;
const MAX_TAG = 30;
const MAX_TAGS = 20;
const FEED_LIMIT = 50;
const SEARCH_LIMIT = 30;

// 入口页 jn34.com 只列出线路；API 与内容均在各线路域名下。
const ENDPOINTS = [
  { id: 'xjai9', label: '线路一 xjai9.com', url: 'https://xjai9.com' },
  { id: 'xjai7', label: '线路二 xjai7.com', url: 'https://xjai7.com' },
  { id: 'bk58', label: '线路三 58bk.vip', url: 'https://58bk.vip' },
  { id: 'xch6', label: '线路四 xch6.vip', url: 'https://xch6.vip' },
  { id: 'et01', label: '线路五 et01.vip', url: 'https://et01.vip' },
  { id: 'be24', label: '线路六 be24.vip', url: 'https://be24.vip' },
  { id: '1sry', label: '线路七 1sry.vip', url: 'https://1sry.vip' },
];

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  + ' (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

function apiUrl(hg, path) {
  let origin = DEFAULT_ORIGIN;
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
  const text = value.trim();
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

// 封面/图片为明文直链（无 Referer 也可取），无需解密变换。
function imageUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const url = raw.trim();
  return /^https:\/\//i.test(url) ? url : undefined;
}

function toTags(value) {
  if (!Array.isArray(value)) return undefined;
  const tags = [];
  for (const row of value) {
    const name = typeof row === 'string' ? row.trim() : (row && typeof row.name === 'string' ? row.name.trim() : '');
    if (!name || tags.indexOf(name) !== -1) continue;
    tags.push(name.slice(0, MAX_TAG));
    if (tags.length >= MAX_TAGS) break;
  }
  return tags.length ? tags : undefined;
}

// feeds 推荐项 -> MediaItem。play 字段含首集直链地址。
function toItem(row) {
  if (!row || typeof row !== 'object') return null;
  const id = row.id === undefined || row.id === null ? '' : String(row.id);
  const title = clipText(row.title, MAX_TITLE);
  if (!id || !title) return null;
  const item = { id, title, type: 'short' };
  const cover = imageUrl(row.cover_url);
  if (cover) item.cover = cover;
  const description = clipText(row.description || row.subtitle, MAX_DESC);
  if (description) item.description = description;
  const tags = toTags(row.tags);
  if (tags) item.tags = tags;
  const episodeCount = toNumber(row.episode_count);
  if (episodeCount !== undefined) item.episodeCount = episodeCount;
  if (typeof row.serial_status === 'string') {
    item.status = row.serial_status === 'serializing' ? 'ongoing' : 'finished';
  }
  const updated = toMillis(row.source_updated_at || row.updated_at);
  if (updated !== undefined) item.publishedAt = updated;
  const score = toNumber(row.score);
  if (score !== undefined) item.score = score;
  const play = row.play;
  if (play && play.media && typeof play.media.manifest_url === 'string' && play.media.manifest_url) {
    item.entryEpisodeId = String(play.episode_id || play.episode_number || '');
  }
  if (row.commerce && typeof row.commerce.charge_type === 'string' && row.commerce.charge_type !== 'free') {
    item.locked = true;
    item.lockReason = '后续分集需账号登录解锁';
  }
  return item;
}

async function request(hg, path, ctx, init) {
  const options = init ? Object.assign({}, init) : {};
  options.url = apiUrl(hg, path);
  options.responseType = 'json';
  options.timeoutMs = API_TIMEOUT_MS;
  options.credentials = 'omit';
  if (ctx && ctx.signal) options.signal = ctx.signal;
  const res = await hg.http.fetch(options);
  if (!res.ok) {
    hg.log.warn('上游请求失败', String(res.status), options.method || 'GET', path.split('?')[0]);
    if (res.status === 404) throw new hg.PluginError('NOT_FOUND', '内容不存在或已下架');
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

function pageCursor(cursor) {
  const page = Math.floor(Number(cursor));
  return Number.isFinite(page) && page > 1 ? page : 1;
}

// 从 feeds 推荐流中按 drama id 查找首集播放地址。
async function firstEpisodePlay(hg, dramaId, ctx) {
  const path = '/api/feeds/recommended?limit=' + FEED_LIMIT;
  const data = await request(hg, path, ctx);
  const items = data && data.data && Array.isArray(data.data.items) ? data.data.items : [];
  for (const row of items) {
    if (!row || row.id !== dramaId) continue;
    const play = row.play;
    if (play && play.media && typeof play.media.manifest_url === 'string' && play.media.manifest_url) {
      return {
        url: play.media.manifest_url,
        expiresAt: toMillis(play.media.expires_at),
        episodeId: String(play.episode_id || ''),
      };
    }
    return null;
  }
  return null;
}

export default function (hg) {
  return {
    home: {
      async getSections(_params, ctx) {
        const data = await request(hg, '/api/feeds/recommended?limit=' + FEED_LIMIT, ctx);
        const rows = data && data.data && Array.isArray(data.data.items) ? data.data.items : [];
        const items = [];
        for (const row of rows) {
          const it = toItem(row);
          if (it) items.push(it);
          if (items.length >= 30) break;
        }
        return {
          items: items.length
            ? [{ id: 'recommended', title: '为你推荐', layout: 'grid', imageAspect: 'portrait', items: items, more: true }]
            : [],
          next: null,
        };
      },

      async listSection(params, ctx) {
        const sectionId = params && params.sectionId;
        if (sectionId !== 'recommended') throw new hg.PluginError('NOT_FOUND', '未知首页分区');
        const data = await request(hg, '/api/feeds/recommended?limit=' + FEED_LIMIT, ctx);
        const rows = data && data.data && Array.isArray(data.data.items) ? data.data.items : [];
        const items = [];
        for (const row of rows) {
          const it = toItem(row);
          if (it) items.push(it);
          if (items.length >= 100) break;
        }
        const nextCursor = data && data.data && data.data.next_cursor;
        return { items: items, next: nextCursor ? String(nextCursor) : null };
      },
    },

    search: {
      async search(params, ctx) {
        const query = typeof (params && params.query) === 'string' ? params.query.trim() : '';
        if (!query) return { items: [], next: null };
        const path = '/api/search?q=' + encodeURIComponent(query) + '&limit=' + SEARCH_LIMIT;
        const data = await request(hg, path, ctx);
        const rows = data && data.data && Array.isArray(data.data.items) ? data.data.items : [];
        const items = [];
        for (const row of rows) {
          const it = toItem(row);
          if (it) items.push(it);
          if (items.length >= 100) break;
        }
        const nextCursor = data && data.data && data.data.next_cursor;
        return { items: items, next: nextCursor ? String(nextCursor) : null };
      },
    },

    catalog: {
      async getCategories(_params, ctx) {
        // 上游无分类浏览；仅提供推荐入口。
        return [{ id: 'recommended', label: '为你推荐' }];
      },

      async list(params, ctx) {
        const categoryId = typeof (params && params.categoryId) === 'string' ? params.categoryId.trim() : '';
        if (categoryId && categoryId !== 'recommended') {
          throw new hg.PluginError('NOT_FOUND', '未知分类');
        }
        const data = await request(hg, '/api/feeds/recommended?limit=' + FEED_LIMIT, ctx);
        const rows = data && data.data && Array.isArray(data.data.items) ? data.data.items : [];
        const items = [];
        for (const row of rows) {
          const it = toItem(row);
          if (it) items.push(it);
          if (items.length >= 100) break;
        }
        const nextCursor = data && data.data && data.data.next_cursor;
        return { items: items, next: nextCursor ? String(nextCursor) : null };
      },
    },

    media: {
      async getDetail(params, ctx) {
        const id = params && params.id !== undefined && params.id !== null ? String(params.id) : '';
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
          throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
        }
        const [dramaRes, catalogRes] = await Promise.all([
          request(hg, '/api/dramas/' + encodeURIComponent(id), ctx),
          request(hg, '/api/v1/commerce/catalog/' + encodeURIComponent(id), ctx),
        ]);
        const drama = dramaRes && dramaRes.data ? dramaRes.data : null;
        const catalog = catalogRes && catalogRes.data && catalogRes.data.catalog ? catalogRes.data.catalog : null;
        if (!drama || !catalog) throw new hg.PluginError('UPSTREAM_CHANGED', '作品数据结构已变化');
        const item = toItem(drama);
        if (!item) throw new hg.PluginError('UPSTREAM_CHANGED', '作品数据结构已变化');
        const rows = Array.isArray(catalog.episodes) ? catalog.episodes : [];
        const episodes = [];
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const epNum = toNumber(row.episode_number);
          if (epNum === undefined || epNum < 0) continue;
          const episode = {
            id: String(row.id || epNum),
            index: episodes.length + 1,
            episodeNumber: epNum,
            label: String(epNum),
          };
          const title = clipText(row.title, MAX_TITLE);
          if (title) episode.title = title;
          const duration = toNumber(row.duration_seconds);
          if (duration !== undefined) episode.durationSec = duration;
          // 仅首集匿名可播；后续分集需账号登录（本插件未实现登录）。
          if (epNum > 1 || row.is_first !== true) {
            episode.locked = true;
            episode.lockReason = '后续分集需账号登录解锁';
          }
          episodes.push(episode);
        }
        if (!episodes.length) throw new hg.PluginError('NOT_FOUND', '该作品暂无可用分集');
        return Object.assign({}, item, {
          playlists: [{ id: 'main', label: '正片', kind: 'main', episodes }],
        });
      },

      async resolvePlayback(params, ctx) {
        const mediaId = params && params.mediaId !== undefined ? String(params.mediaId) : '';
        const episodeId = params && params.episodeId !== undefined ? String(params.episodeId) : '';
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(mediaId)) {
          throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
        }
        const formats = hg.env && hg.env.media ? hg.env.media.formats : null;
        if (Array.isArray(formats) && formats.length && formats.indexOf('hls') === -1) {
          throw new hg.PluginError('UNSUPPORTED', '当前播放路径不支持 HLS');
        }
        // 仅首集可通过推荐流匿名取得直链；后续分集需登录会话（/api/playback/sessions，本插件未实现）。
        const play = await firstEpisodePlay(hg, mediaId, ctx);
        if (!play || !play.episodeId || (episodeId && play.episodeId !== episodeId)) {
          throw new hg.PluginError('AUTH_REQUIRED', '该分集需账号登录解锁，本插件未实现登录');
        }
        const info = {
          streams: [{ kind: 'media', format: 'hls', url: play.url, label: '默认' }],
        };
        if (play.expiresAt !== undefined) info.expiresAt = play.expiresAt;
        return info;
      },

      matchUrl(params) {
        const url = params && typeof params.url === 'string' ? params.url.trim() : '';
        const m = /^https?:\/\/[^/]+\/dramas\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(url);
        if (!m) return null;
        return { mediaId: m[1] };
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