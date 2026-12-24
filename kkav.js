export const meta = {
  id: 'kkav.source',
  name: 'KKAV',
  version: '0.1.4',
  protocol: 1,
  kind: 'source',
  description: 'KKAV 短视频内容源（入口跳板自动解析、首页分区、分类、搜索、详情与播放）。',
  author: 'local',
  mature: true,
  linkDomains: [
    '28hcrb.com',
    'www.28hcrb.com',
    'qhkjapp.com',
    'xinghun1.com',
    'aisheji8.com',
  ],
};

// 发布页本身即最新站点域名（页面用 window.location.hostname 生成入口）；域名会轮换，插件运行时解析。
const ENTRY_URL = 'https://www.28hcrb.com/index.htm';
const DEFAULT_ORIGIN = 'https://www.28hcrb.com';
const MEDIA_BASE = 'https://h1.qhkjapp.com';
const COVER_BASE = 'https://ddd.aisheji8.com';
const API_TIMEOUT_MS = 20000;
const MAX_TITLE = 200;
const MAX_TAG = 30;
const API_KEY = 'Mumu2026#';

let resolvedOrigin = '';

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
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = Date.parse(value.trim().replace(' ', 'T'));
  return Number.isFinite(parsed) ? parsed : undefined;
}

// ENC3：base64url 数据体 + FNV1a(key|nonce) 作种子的 xorshift32 流，每 4 字节刷新一次。
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64ToBytes(input) {
  let s = String(input || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  while (s.length % 4) s += '=';
  const out = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s.charAt(i);
    if (ch === '=') break;
    const v = B64_ALPHABET.indexOf(ch);
    if (v < 0) continue;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 255);
      buffer &= (1 << bits) - 1;
    }
  }
  return out;
}

function utf8Decode(bytes) {
  let text = '';
  let i = 0;
  while (i < bytes.length) {
    const b1 = bytes[i];
    i += 1;
    if (b1 < 0x80) {
      text += String.fromCharCode(b1);
    } else if (b1 >= 0xc0 && b1 < 0xe0) {
      const b2 = bytes[i]; i += 1;
      text += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
    } else if (b1 >= 0xe0 && b1 < 0xf0) {
      const b2 = bytes[i]; i += 1;
      const b3 = bytes[i]; i += 1;
      text += String.fromCharCode(((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
    } else if (b1 >= 0xf0) {
      const b2 = bytes[i]; i += 1;
      const b3 = bytes[i]; i += 1;
      const b4 = bytes[i]; i += 1;
      let cp = ((b1 & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f);
      cp -= 0x10000;
      text += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return text;
}

function fnv1a(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i) & 255;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0 || 2166136261;
}

function xorshift32(value) {
  let t = value >>> 0;
  t ^= (t << 13) >>> 0; t >>>= 0;
  t ^= t >>> 17; t >>>= 0;
  t ^= (t << 5) >>> 0; t >>>= 0;
  return t >>> 0;
}

function decryptEnvelope(env) {
  const nonce = String(env && env.n ? env.n : '');
  const raw = base64ToBytes(env ? env.d : '');
  if (!nonce || !raw.length) throw new Error('Invalid ENC3 envelope');
  const seed = fnv1a(API_KEY + '|' + nonce);
  const out = new Array(raw.length);
  let state = seed;
  let stream = 0;
  for (let i = 0; i < raw.length; i += 1) {
    if ((i & 3) === 0) {
      state = xorshift32(state);
      stream = state;
    }
    out[i] = raw[i] ^ ((stream >>> (8 * (i & 3))) & 255);
  }
  return JSON.parse(utf8Decode(out));
}

function decodePayload(hg, text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new hg.PluginError('UPSTREAM_CHANGED', '上游响应为空或格式已变化');
  }
  let env;
  try {
    env = JSON.parse(text);
  } catch (err) {
    throw new hg.PluginError('UPSTREAM_CHANGED', '上游响应不是合法 JSON');
  }
  if (env && typeof env === 'object' && env.enc === 3 && typeof env.d === 'string') {
    try {
      return decryptEnvelope(env);
    } catch (err) {
      throw new hg.PluginError('UPSTREAM_CHANGED', '上游响应解密失败');
    }
  }
  if (env && typeof env === 'object' && env.enc) {
    throw new hg.PluginError('UPSTREAM_CHANGED', '不支持的响应加密类型');
  }
  return env;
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

function isEntryHost(origin) {
  return /^https?:\/\/(?:www\.)?28hcrb\.com/i.test(String(origin || ''));
}

// 入口与主站同域时无需再解析跳板（否则每次都要多发一次发布页请求）。
function sameOriginHost(a, b) {
  const host = function (u) {
    const m = /^https?:\/\/([^/]+)/i.exec(String(u || ''));
    return m ? m[1].toLowerCase().replace(/^www\./, '') : '';
  };
  return host(a) !== '' && host(a) === host(b);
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

async function requestText(hg, url, ctx) {
  const res = await hg.http.fetch({
    url: url,
    method: 'GET',
    responseType: 'text',
    charset: 'utf-8',
    credentials: 'omit',
    timeoutMs: API_TIMEOUT_MS,
    headers: {
      Accept: 'application/json, text/plain, */*',
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'
        + ' AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    },
    signal: ctx && ctx.signal ? ctx.signal : undefined,
  });
  if (!res || !res.ok) {
    const status = res && res.status ? res.status : 0;
    hg.log.warn('KKAV 上游请求失败', String(status));
    if (status === 404) throw new hg.PluginError('NOT_FOUND', '内容不存在或已下架');
    throw new hg.PluginError('UPSTREAM_ERROR', '上游请求失败（HTTP ' + status + '）', {
      retryable: status >= 500,
    });
  }
  return typeof res.data === 'string' ? res.data : '';
}

async function entryOrigin(hg, ctx) {
  try {
    const html = await requestText(hg, ENTRY_URL, ctx);
    // 发布页用 window.location.hostname 生成入口，说明页面所在域名即最新站点。
    if (/LockDomain\s*=\s*window\.location\.hostname/i.test(html)) {
      const m = /^(https?:\/\/[^/]+)/i.exec(ENTRY_URL);
      if (m) return m[1];
    }
    const domains = parseJumpDomains(html);
    if (domains.length) return 'https://www.' + domains[0];
  } catch (err) {
    /* 入口不可达时回退默认域名 */
  }
  return DEFAULT_ORIGIN;
}

async function resolveOrigin(hg, ctx) {
  if (resolvedOrigin) return resolvedOrigin;
  const endpoint = currentEndpointOrigin(hg);
  if (endpoint && (!isEntryHost(endpoint) || sameOriginHost(endpoint, DEFAULT_ORIGIN))) {
    resolvedOrigin = endpoint;
    return resolvedOrigin;
  }
  resolvedOrigin = await entryOrigin(hg, ctx);
  return resolvedOrigin;
}

async function apiRequest(hg, path, ctx) {
  const origin = await resolveOrigin(hg, ctx);
  const text = await requestText(hg, origin + '/api' + path, ctx);
  return decodePayload(hg, text);
}

function rewriteCover(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  let url = raw.trim();
  if (url.startsWith('//')) url = 'https:' + url;
  // 列表接口仍返回已停服的旧图床，详情接口给出新图床；按同一路径改写。
  const legacy = /^https?:\/\/sq\.2277ww\.com(\/cover\/.*)$/i.exec(url);
  if (legacy) return COVER_BASE + '/data' + legacy[1];
  return url;
}

function unwrapCoverText(text) {
  const raw = String(text || '').trim().replace(/^\uFEFF/, '').trim();
  if (!raw) return '';
  const idx = raw.indexOf('base64,');
  if (idx < 0) return '';
  const head = raw.slice(0, idx);
  const type = /image\/([a-z0-9]+)/i.exec(head);
  const ext = type ? type[1].toLowerCase() : 'jpeg';
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
    : ext === 'png' ? 'image/png'
      : ext === 'webp' ? 'image/webp'
        : ext === 'gif' ? 'image/gif' : 'image/jpeg';
  const data = raw.slice(idx + 7).replace(/\\/g, '/').replace(/\s+/g, '');
  if (data.length < 64 || !/^[A-Za-z0-9+/=]+$/.test(data)) return '';
  return 'data:' + mime + ';base64,' + data;
}

async function resolveCover(hg, raw, ctx) {
  const url = rewriteCover(raw);
  if (!url) return undefined;
  if (/cover_64_2/i.test(url) || /\.txt(?:$|[?#])/i.test(url)) {
    try {
      const body = await requestText(hg, url, ctx);
      const dataUri = unwrapCoverText(body);
      if (dataUri) return dataUri;
    } catch (err) {
      hg.log.warn('KKAV 封面解包失败', url.split('?')[0]);
    }
  }
  return url;
}

async function toItem(hg, movie, ctx) {
  if (!movie || typeof movie !== 'object') return null;
  const id = String(movie.movieid === undefined || movie.movieid === null ? '' : movie.movieid).trim();
  if (!/^\d{1,20}$/.test(id)) return null;
  const title = clipText(String(movie.Topic || movie.Title || ''), MAX_TITLE);
  if (!title) return null;
  const item = { id: id, title: title, type: 'short', entryEpisodeId: id };
  const cover = await resolveCover(hg, movie.smallpic, ctx);
  if (cover) item.cover = cover;
  const duration = toNumber(movie.timesize);
  if (duration !== undefined) item.durationSec = duration;
  const publishedAt = toMillis(movie.time1 || movie.UpdateTime);
  if (publishedAt !== undefined) item.publishedAt = publishedAt;
  return item;
}

async function mapMovies(hg, rows, ctx) {
  const items = [];
  if (!Array.isArray(rows)) return items;
  for (const row of rows) {
    const item = await toItem(hg, row, ctx);
    if (!item) continue;
    items.push(item);
    if (items.length >= 100) break;
  }
  return items;
}

function pageOf(cursor) {
  const n = Number.parseInt(String(cursor || ''), 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

async function fetchList(hg, params, ctx) {
  const page = pageOf(params.cursor);
  const pageSize = params.pageSize || 20;
  let path = '/movie/list?page=' + page + '&pageSize=' + pageSize;
  if (params.tagid) path += '&tagid=' + encodeURIComponent(params.tagid);
  if (params.childid) path += '&tagCateChildId=' + encodeURIComponent(params.childid);
  if (params.keyword) path += '&keyword=' + encodeURIComponent(params.keyword);
  const body = await apiRequest(hg, path, ctx);
  if (!body || body.code !== 0) {
    throw new hg.PluginError('UPSTREAM_ERROR', clipText(body && body.msg, MAX_TITLE) || '上游返回异常');
  }
  const items = await mapMovies(hg, body.data, ctx);
  const total = toNumber(body.total);
  const respPage = toNumber(body.page) || page;
  const respSize = toNumber(body.pageSize) || pageSize;
  let next = null;
  if (total !== undefined && respPage * respSize < total) next = String(respPage + 1);
  return { items: items, next: next, total: total };
}

async function fetchDetail(hg, id, ctx) {
  if (!/^\d{1,20}$/.test(id)) throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
  const body = await apiRequest(hg, '/movie/' + encodeURIComponent(id), ctx);
  if (!body || body.code !== 0 || !body.data || typeof body.data !== 'object') {
    throw new hg.PluginError('NOT_FOUND', '内容不存在或已下架');
  }
  return body.data;
}

function mediaUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  const value = raw.trim();
  if (value.startsWith('//')) return 'https:' + value;
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith('/')) return MEDIA_BASE + value;
  return MEDIA_BASE + '/' + value;
}

// 同一影片常同时下发 H.264 主/备、AV1/H.265、MP4 主/备 多条来源；
// 按 URL 去重后作为可切换线路，默认取第一条可用（HLS 优先）。
function streamCandidates(data) {
  const out = [];
  const seen = {};
  function push(id, label, format, raw) {
    const url = mediaUrl(raw);
    if (!url || seen[url]) return;
    seen[url] = true;
    out.push({ id: id, label: label, format: format, url: url });
  }
  push('h264-1', '线路 1（H.264 主）', 'hls', data.h264m3u8url);
  push('h264-2', '线路 2（H.264 备）', 'hls', data.h264m3u8url2);
  push('av1', '线路 3（AV1）', 'hls', data.av1m3u8url);
  push('h265', '线路 4（H.265）', 'hls', data.h265m3u8url);
  push('mp4-1', '线路 5（MP4 主）', 'mp4', data.h264mp4url);
  push('mp4-2', '线路 6（MP4 备）', 'mp4', data.h264mp4url2);
  return out;
}

function detailItem(hg, data, id) {
  const item = {
    id: id,
    title: clipText(String(data.Topic || data.Title || ''), MAX_TITLE) || '未命名',
    type: 'short',
    entryEpisodeId: id,
  };
  const tags = [];
  const tagName = clipText(String(data.tagname || ''), MAX_TAG);
  if (tagName) tags.push(tagName);
  if (tags.length) item.tags = tags;
  const duration = toNumber(data.timesize);
  if (duration !== undefined) item.durationSec = duration;
  const publishedAt = toMillis(data.release_date || data.UpdateTime);
  if (publishedAt !== undefined) item.publishedAt = publishedAt;
  const description = clipText(String(data.path1 || ''), 5000);
  if (description) item.description = description;
  return item;
}

export default function (hg) {
  return {
    home: {
      async getSections(_params, ctx) {
        const body = await apiRequest(hg, '/movie/home_sections?pageSize=40', ctx);
        if (!body || body.code !== 0) {
          throw new hg.PluginError('UPSTREAM_ERROR', clipText(body && body.msg, MAX_TITLE) || '首页接口异常');
        }
        const sections = [];
        for (const row of Array.isArray(body.data) ? body.data : []) {
          const items = await mapMovies(hg, row && row.movies, ctx);
          if (!items.length) continue;
          sections.push({
            id: 'tag:' + String(row.tagid),
            title: clipText(String(row.tagname || ''), MAX_TITLE) || '推荐',
            layout: 'grid',
            imageAspect: 'landscape',
            items: items,
            more: true,
          });
        }
        return { items: sections, next: null };
      },

      async listSection(params, ctx) {
        const sectionId = params && typeof params.sectionId === 'string' ? params.sectionId.trim() : '';
        const m = /^tag:(\d+)$/.exec(sectionId);
        if (!m) throw new hg.PluginError('NOT_FOUND', '未知首页分区');
        return fetchList(hg, {
          cursor: params && params.cursor,
          pageSize: 20,
          tagid: m[1],
        }, ctx);
      },
    },

    search: {
      async search(params, ctx) {
        const query = params && typeof params.query === 'string' ? params.query.trim() : '';
        if (!query) return { items: [], next: null };
        return fetchList(hg, {
          cursor: params && params.cursor,
          pageSize: 20,
          keyword: query,
        }, ctx);
      },
    },

    catalog: {
      async getCategories(_params, ctx) {
        const body = await apiRequest(hg, '/movie/tags', ctx);
        const categories = [];
        const seen = {};
        for (const group of body && body.code === 0 && Array.isArray(body.data) ? body.data : []) {
          const groupName = clipText(String(group.categoryShow || group.category || ''), MAX_TAG) || '分类';
          for (const tag of Array.isArray(group.tags) ? group.tags : []) {
            const rawId = tag && tag.id !== undefined && tag.id !== null ? String(tag.id) : '';
            if (!/^\d+$/.test(rawId) || seen[rawId]) continue;
            const name = clipText(String(tag.name || ''), MAX_TAG);
            if (!name) continue;
            seen[rawId] = true;
            categories.push({ id: 'tag:' + rawId, label: groupName + ' · ' + name });
          }
        }
        return categories;
      },

      async list(params, ctx) {
        const categoryId = params && typeof params.categoryId === 'string' ? params.categoryId.trim() : '';
        const m = /^tag:(\d+)$/.exec(categoryId);
        if (!m) throw new hg.PluginError('NOT_FOUND', '未知分类');
        return fetchList(hg, {
          cursor: params && params.cursor,
          pageSize: 20,
          tagid: m[1],
        }, ctx);
      },
    },

    media: {
      async getDetail(params, ctx) {
        const id = params && params.id !== undefined && params.id !== null ? String(params.id).trim() : '';
        const data = await fetchDetail(hg, id, ctx);
        const item = detailItem(hg, data, id);
        const cover = await resolveCover(hg, data.smallpic, ctx);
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
        if (!/^\d{1,20}$/.test(mediaId)) throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
        const episodeId = params && params.episodeId !== undefined ? String(params.episodeId).trim() : '';
        if (episodeId && !/^\d{1,20}$/.test(episodeId)) {
          throw new hg.PluginError('INVALID_ARGUMENT', '分集标识不合法');
        }
        const formats = hg.env && hg.env.media ? hg.env.media.formats : null;
        const data = await fetchDetail(hg, mediaId, ctx);
        const candidates = streamCandidates(data);
        if (!candidates.length) throw new hg.PluginError('CONTENT_LOCKED', '当前内容暂无可用播放地址');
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
        const info = {
          streams: [{ kind: 'media', format: chosen.format, url: chosen.url, label: chosen.label }],
          servers: usable.map(function (row) { return { id: row.id, label: row.label }; }),
        };
        const duration = toNumber(data.timesize);
        if (duration !== undefined) info.durationSec = duration;
        return info;
      },

      matchUrl(params) {
        const url = params && typeof params.url === 'string' ? params.url.trim() : '';
        if (!url) return null;
        let m = null;
        if (/\/pages\/movie\/detail/i.test(url)) {
          m = /[?&]id=([^&#]+)/i.exec(url);
        }
        if (!m) m = /\/movie\/([^/?#]+)/i.exec(url);
        if (!m) m = /\/movie\/([^/?#]+)/i.exec(url);
        if (!m) return null;
        let id = m[1];
        try {
          id = decodeURIComponent(id);
        } catch (err) {
          /* 保留原值 */
        }
        if (!/^\d{1,20}$/.test(id)) return null;
        return { mediaId: id };
      },
    },

    endpoints: {
      list() {
        return [
          { id: 'main', label: '主站 28hcrb.com', url: DEFAULT_ORIGIN },

        ];
      },
    },
  };
}
