export const meta = {
  id: 'banana.short',
  name: '香蕉短剧',
  version: '0.1.1',
  protocol: 1,
  kind: 'source',
  description: '香蕉短剧公开接口内容源（首页推荐、免费专区、搜索、详情与播放）。',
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
const FREE_SECTION_ID = 'free';
const FREE_HOME_MIN = 8;
const FREE_HOME_PAGES = 2;
const FREE_HOME_ITEMS = 24;
const FREE_LIST_PAGES = 2;
const FREE_LIST_ITEMS = 40;
const GUEST_TOKEN_FALLBACK_SEC = 600;
const GUEST_TOKEN_MARGIN_SEC = 60;
const LOCK_REASON = '该集需付费观看';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    item.badge = '付费';
  }
  return item;
}

function isFreeRow(row) {
  const commerce = row && row.commerce;
  return !!commerce && commerce.charge_type === 'free';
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

function emptyFeedPage() {
  return { rows: [], next: null };
}

// 上游 feeds 无服务端付费过滤，只能翻页后在本地筛出免费剧。
async function feedPage(hg, ctx, cursor) {
  const path = '/api/feeds/recommended?limit=' + FEED_LIMIT
    + (cursor ? '&cursor=' + encodeURIComponent(String(cursor)) : '');
  const res = await hg.http.fetch({
    url: apiUrl(hg, path),
    responseType: 'json',
    timeoutMs: API_TIMEOUT_MS,
    credentials: 'omit',
    signal: ctx && ctx.signal ? ctx.signal : undefined,
  });
  if (!res.ok || !res.data || typeof res.data !== 'object') {
    hg.log.warn('推荐流请求失败', String(res.status));
    return emptyFeedPage();
  }
  const payload = res.data.data;
  if (!payload || typeof payload !== 'object') return emptyFeedPage();
  return {
    rows: Array.isArray(payload.items) ? payload.items : [],
    next: payload.next_cursor ? String(payload.next_cursor) : null,
  };
}

async function collectFree(hg, ctx, cursor, maxPages, maxItems) {
  const items = [];
  const seen = {};
  let next = cursor ? String(cursor) : null;
  let pageNo = 0;
  while (pageNo < maxPages) {
    const page = await feedPage(hg, ctx, next);
    if (!page.rows.length) return { items: items, next: null };
    pageNo += 1;
    for (const row of page.rows) {
      if (!isFreeRow(row)) continue;
      const it = toItem(row);
      if (it && !seen[it.id]) {
        seen[it.id] = true;
        items.push(it);
      }
      if (items.length >= maxItems) break;
    }
    const prev = next;
    next = page.next;
    if (items.length >= maxItems || !next || next === prev) break;
  }
  return { items: items, next: next };
}

let guestToken = '';
let guestTokenExpireAt = 0;
let guestDeviceId = '';

function deviceId(hg) {
  if (guestDeviceId) return guestDeviceId;
  try {
    guestDeviceId = hg.crypto.randomUUID();
  } catch (err) {
    guestDeviceId = '00000000-0000-4000-8000-' + String(Date.now()).slice(-12).padStart(12, '0');
  }
  return guestDeviceId;
}

// 游客会话只换取匿名凭据，不涉及账号登录，也不解锁任何需要付费的分集。
async function ensureGuestToken(hg, ctx, force) {
  const now = Date.now();
  if (!force && guestToken && now < guestTokenExpireAt) return guestToken;
  const res = await hg.http.fetch({
    url: apiUrl(hg, '/api/guest-sessions'),
    method: 'POST',
    body: { json: { device_id: deviceId(hg) } },
    responseType: 'json',
    timeoutMs: API_TIMEOUT_MS,
    credentials: 'omit',
    signal: ctx && ctx.signal ? ctx.signal : undefined,
  });
  const data = res && res.ok && res.data && typeof res.data === 'object' ? res.data.data : null;
  if (!data || typeof data.access_token !== 'string' || !data.access_token) {
    throw new hg.PluginError('UPSTREAM_ERROR', '获取游客凭据失败', { retryable: true });
  }
  guestToken = data.access_token;
  const expiresAt = toMillis(data.expires_at);
  const ttlSec = expiresAt !== undefined
    ? Math.max(60, Math.floor((expiresAt - now) / 1000) - GUEST_TOKEN_MARGIN_SEC)
    : GUEST_TOKEN_FALLBACK_SEC;
  guestTokenExpireAt = now + ttlSec * 1000;
  return guestToken;
}

async function openPlaybackSession(hg, episodeId, ctx, forceToken) {
  const token = await ensureGuestToken(hg, ctx, forceToken);
  const res = await hg.http.fetch({
    url: apiUrl(hg, '/api/playback/sessions'),
    method: 'POST',
    headers: { Accept: 'application/json', Authorization: 'Bearer ' + token },
    body: { json: { episode_id: episodeId } },
    responseType: 'json',
    timeoutMs: API_TIMEOUT_MS,
    credentials: 'omit',
    signal: ctx && ctx.signal ? ctx.signal : undefined,
  });
  const body = res && res.data && typeof res.data === 'object' ? res.data : null;
  const data = body && body.data && typeof body.data === 'object' ? body.data : null;
  const media = data && data.media && typeof data.media === 'object' ? data.media : null;
  const error = body && body.error && typeof body.error === 'object' ? body.error : null;
  return {
    status: res ? res.status : 0,
    code: error && typeof error.code === 'string' ? error.code : '',
    dramaId: data && data.drama_id !== undefined && data.drama_id !== null ? String(data.drama_id) : '',
    url: media && typeof media.manifest_url === 'string' ? media.manifest_url : '',
    expiresAt: toMillis(media && media.expires_at),
  };
}

export default function (hg) {
  return {
    home: {
      async getSections(_params, ctx) {
        const first = await feedPage(hg, ctx, null);
        const sections = [];
        const recommended = [];
        for (const row of first.rows) {
          const it = toItem(row);
          if (it) recommended.push(it);
          if (recommended.length >= 30) break;
        }
        if (recommended.length) {
          sections.push({
            id: 'recommended', title: '为你推荐', layout: 'grid',
            imageAspect: 'portrait', items: recommended, more: true,
          });
        }
        // 免费条目只能本地筛出；第一页不够时最多再翻一页，避免拖慢首页。
        const free = [];
        const seenFree = {};
        for (const row of first.rows) {
          if (!isFreeRow(row)) continue;
          const it = toItem(row);
          if (it && !seenFree[it.id]) {
            seenFree[it.id] = true;
            free.push(it);
          }
          if (free.length >= FREE_HOME_ITEMS) break;
        }
        let cursor = first.next;
        let pageNo = 1;
        while (pageNo < FREE_HOME_PAGES && free.length < FREE_HOME_MIN && cursor) {
          const page = await feedPage(hg, ctx, cursor);
          if (!page.rows.length) break;
          pageNo += 1;
          for (const row of page.rows) {
            if (!isFreeRow(row)) continue;
            const it = toItem(row);
            if (it && !seenFree[it.id]) {
              seenFree[it.id] = true;
              free.push(it);
            }
            if (free.length >= FREE_HOME_ITEMS) break;
          }
          if (page.next === cursor) break;
          cursor = page.next;
        }
        if (free.length) {
          sections.push({
            id: FREE_SECTION_ID, title: '免费专区', layout: 'grid',
            imageAspect: 'portrait', items: free, more: true,
          });
        }
        return { items: sections, next: null };
      },

      async listSection(params, ctx) {
        const sectionId = params && params.sectionId;
        const cursor = params && params.cursor ? String(params.cursor) : null;
        if (sectionId === FREE_SECTION_ID) {
          return collectFree(hg, ctx, cursor, FREE_LIST_PAGES, FREE_LIST_ITEMS);
        }
        if (sectionId !== 'recommended') throw new hg.PluginError('NOT_FOUND', '未知首页分区');
        const page = await feedPage(hg, ctx, cursor);
        const items = [];
        for (const row of page.rows) {
          const it = toItem(row);
          if (it) items.push(it);
          if (items.length >= 100) break;
        }
        return { items: items, next: page.next };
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
        // 上游无分类浏览；提供推荐与免费两个入口。
        return [
          { id: 'recommended', label: '为你推荐' },
          { id: FREE_SECTION_ID, label: '免费专区' },
        ];
      },

      async list(params, ctx) {
        const categoryId = typeof (params && params.categoryId) === 'string' ? params.categoryId.trim() : '';
        const cursor = params && params.cursor ? String(params.cursor) : null;
        if (categoryId === FREE_SECTION_ID) {
          return collectFree(hg, ctx, cursor, FREE_LIST_PAGES, FREE_LIST_ITEMS);
        }
        if (categoryId && categoryId !== 'recommended') {
          throw new hg.PluginError('NOT_FOUND', '未知分类');
        }
        const page = await feedPage(hg, ctx, cursor);
        const items = [];
        for (const row of page.rows) {
          const it = toItem(row);
          if (it) items.push(it);
          if (items.length >= 100) break;
        }
        return { items: items, next: page.next };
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
        // access 由上游按分集给出 can_play（匿名即可取得），比集号推断更可靠。
        const accessRows = catalogRes && catalogRes.data && Array.isArray(catalogRes.data.access)
          ? catalogRes.data.access : null;
        const accessMap = {};
        if (accessRows) {
          for (const row of accessRows) {
            if (row && typeof row === 'object' && row.episode_id !== undefined && row.episode_id !== null) {
              accessMap[String(row.episode_id)] = row;
            }
          }
        }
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
          // 上游对需付费的分集返回 can_play=false（首集免费也为 false 之外的显式值）。
          const access = accessMap[episode.id];
          const playable = access && typeof access.can_play === 'boolean'
            ? access.can_play
            : row.is_first === true;
          if (!playable) {
            episode.locked = true;
            episode.lockReason = LOCK_REASON;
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
        if (!UUID_RE.test(mediaId)) {
          throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
        }
        if (!UUID_RE.test(episodeId)) {
          throw new hg.PluginError('INVALID_ARGUMENT', '分集标识不合法');
        }
        const formats = hg.env && hg.env.media ? hg.env.media.formats : null;
        if (Array.isArray(formats) && formats.length && formats.indexOf('hls') === -1) {
          throw new hg.PluginError('UNSUPPORTED', '当前播放路径不支持 HLS');
        }
        // 播放会话只发匿名游客凭据；上游对需要付费的分集返回 403，插件如实上报。
        let session = await openPlaybackSession(hg, episodeId, ctx, false);
        if (session.status === 401) session = await openPlaybackSession(hg, episodeId, ctx, true);
        if (session.status === 403) {
          if (session.code === 'PAYMENT_REQUIRED') throw new hg.PluginError('CONTENT_LOCKED', LOCK_REASON);
          throw new hg.PluginError('CONTENT_LOCKED', '上游拒绝访问该分集（HTTP 403）');
        }
        if (session.status === 404 || session.status === 410) {
          throw new hg.PluginError('NOT_FOUND', '该分集不存在或已下架');
        }
        if (!session.url) {
          hg.log.warn('播放会话未返回地址', String(session.status));
          throw new hg.PluginError('UPSTREAM_CHANGED', '上游未返回可播放地址');
        }
        if (session.dramaId && session.dramaId !== mediaId) {
          throw new hg.PluginError('NOT_FOUND', '该分集不属于指定作品');
        }
        const info = {
          streams: [{ kind: 'media', format: 'hls', url: session.url, label: '默认' }],
        };
        if (session.expiresAt !== undefined) info.expiresAt = session.expiresAt;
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