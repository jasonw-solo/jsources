export const meta = {
  id: 'chengguo.short',
  name: '橙果短剧',
  version: '0.1.1',
  protocol: 1,
  kind: 'source',
  description: '橙果短剧站内容源（首页、频道、详情与分集播放）。',
  author: 'local',
  mature: true,
  linkDomains: [
    'm.chengguodj.com',
    'chengguodj.com',
    'hls.ohjzmm.cn',
    'tx-vv.doudou520.online',
  ],
  defaultHeaders: { Referer: 'https://m.chengguodj.com/' },
};

// 主域 chengguodj.com 实测首页 8~22s、常见直接超时；m 子域是同一后端的移动版，
// 页面结构与接口一致，实测 2~4.5s（见 docs/ORIGINS.md）。
const ORIGIN = 'https://m.chengguodj.com';
const TIMEOUT_MS = 20000;
const PLAYBACK_CACHE_SEC = 300;
const MAX_TITLE = 200;
const MAX_DESC = 5000;
const MAX_TAG = 30;
const MAX_TAGS = 20;

// 站点封面为 AES-128-CBC/Pkcs7 加密，宿主用 aes-cbc 变换在取回后解密。
const IMG_KEY = 'ZjVkOTY1ZGY3NTMzNjI3MA==';
const IMG_IV = 'OTdiNjAzOTRhYmMyZmJlMQ==';
const IMG_TRANSFORM = { type: 'aes-cbc', key: IMG_KEY, iv: IMG_IV };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  + ' (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

const FALLBACK_CATEGORIES = [
  { id: '/yuanchuang', label: '橙果原创' },
  { id: '/mogai', label: 'AI魔改' },
  { id: '/aiduanju', label: 'AI短剧' },
];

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
  let text = value.trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)) text = text.replace(' ', 'T') + '+08:00';
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function makeImage(obj) {
  if (!obj) return undefined;
  const url = typeof obj === 'string' ? obj : obj.url;
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return undefined;
  const encrypted = typeof obj === 'object' ? obj.encrypted !== false : false;
  if (encrypted) {
    return {
      url: url,
      transform: { type: IMG_TRANSFORM.type, key: IMG_TRANSFORM.key, iv: IMG_TRANSFORM.iv },
    };
  }
  return url;
}


// 把 Nuxt 的 devalue 结构（数组 + 索引引用）还原成普通对象。
function readNuxt(html) {
  const m = /<script[^>]*\bid="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) return null;
  let data;
  try {
    data = JSON.parse(m[1]);
  } catch (err) {
    return null;
  }
  if (!Array.isArray(data)) return null;

  const memo = new Map();
  function parse(i, depth) {
    if (typeof i !== 'number') return i;
    if (depth > 16) return undefined;
    if (memo.has(i)) return memo.get(i);
    const v = data[i];
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) {
      if (v[0] === 'ShallowReactive' || v[0] === 'Reactive' || v[0] === 'Ref') {
        const wrapped = parse(v[1], depth + 1);
        memo.set(i, wrapped);
        return wrapped;
      }
      const arr = [];
      memo.set(i, arr);
      for (const x of v) arr.push(parse(x, depth + 1));
      return arr;
    }
    const obj = {};
    memo.set(i, obj);
    for (const k of Object.keys(v)) obj[k] = parse(v[k], depth + 1);
    return obj;
  }

  let start = 0;
  if (data[1] && typeof data[1] === 'object' && typeof data[1].data === 'number') {
    start = data[1].data;
  }
  return parse(start, 0);
}

function findData(payload, pred) {
  if (!payload || typeof payload !== 'object') return null;
  const keys = Object.keys(payload);
  for (const key of keys) {
    const v = payload[key];
    if (!v || typeof v !== 'object') continue;
    if (v.data && typeof v.data === 'object' && pred(v.data)) return v.data;
    if (pred(v)) return v;
  }
  return null;
}

async function fetchHtml(hg, path, ctx) {
  const url = ORIGIN + (path.startsWith('/') ? path : '/' + path);
  const res = await hg.http.fetch({
    url: url,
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

async function fetchPayload(hg, path, ctx) {
  const html = await fetchHtml(hg, path, ctx);
  const payload = readNuxt(html);
  if (!payload) throw new hg.PluginError('UPSTREAM_CHANGED', '页面数据未找到');
  return payload;
}

function toTags(row) {
  const tags = [];
  if (row.channel && typeof row.channel.name === 'string') {
    const name = clipText(row.channel.name, MAX_TAG);
    if (name) tags.push(name);
  }
  if (Array.isArray(row.tags)) {
    for (const item of row.tags) {
      const name = clipText(item && item.name, MAX_TAG);
      if (name && tags.indexOf(name) === -1) tags.push(name);
      if (tags.length >= MAX_TAGS) break;
    }
  }
  return tags.length ? tags : undefined;
}

function toItem(row) {
  if (!row || typeof row !== 'object') return null;
  const slug = clipText(row.slug, 128);
  const title = clipText(row.title, MAX_TITLE);
  if (!slug || !title) return null;
  const item = { id: slug, title: title, type: 'short' };
  const cover = makeImage(row.cover);
  if (cover) item.cover = cover;
  const description = clipText(row.intro || row.description, MAX_DESC);
  if (description) item.description = description;
  const tags = toTags(row);
  if (tags) item.tags = tags;

  const status = row.serial_status || row.status;
  if (status === 'finished' || status === 'completed') item.status = 'finished';
  else if (status === 'ongoing') item.status = 'ongoing';

  const episodeCount = toNumber(row.published_episode_count);
  if (episodeCount !== undefined) item.episodeCount = episodeCount;
  else {
    const latest = toNumber(row.latest_episode_number);
    if (latest !== undefined) item.episodeCount = latest;
  }
  const total = toNumber(row.total_episode_count !== undefined ? row.total_episode_count : row.total_episodes);
  if (total !== undefined) item.totalEpisodes = total;

  if (row.is_original) item.badge = '原创';

  const stats = {};
  const hot = toNumber(row.heat_7d !== undefined ? row.heat_7d : row.views);
  if (hot !== undefined) stats.hot = hot;
  if (row.engagement && typeof row.engagement === 'object') {
    const likes = toNumber(row.engagement.likes);
    if (likes !== undefined) stats.likes = likes;
    const comments = toNumber(row.engagement.comments);
    if (comments !== undefined) stats.comments = comments;
  }
  if (Object.keys(stats).length) item.stats = stats;

  const publishedAt = toMillis(row.published_at);
  if (publishedAt !== undefined) item.publishedAt = publishedAt;

  const entry = toNumber(row.play_episode_number !== undefined ? row.play_episode_number : row.latest_episode_number);
  if (entry !== undefined && entry > 0) item.entryEpisodeId = String(entry);
  return item;
}

function itemsOf(data) {
  if (!data || !Array.isArray(data.items)) return [];
  const items = [];
  for (const row of data.items) {
    const item = toItem(row);
    if (item) items.push(item);
    if (items.length >= 100) break;
  }
  return items;
}

function expiresAtOf(streamUrl) {
  const m = /[?&]auth_key=(\d{9,12})-/i.exec(streamUrl);
  if (!m) return undefined;
  const seconds = Number(m[1]);
  if (!Number.isFinite(seconds) || seconds < 1000000000) return undefined;
  return seconds * 1000 + PLAYBACK_CACHE_SEC * 1000;
}

function sectionOf(id, title, layout, items) {
  return { id: id, title: title, layout: layout, imageAspect: 'portrait', items: items, more: false };
}

export default function (hg) {
  return {
    home: {
      async getSections(_params, ctx) {
        const payload = await fetchPayload(hg, '/', ctx);
        const data = findData(payload, function (d) {
          return d.hot || d.featured || d.freshest;
        });
        if (!data) throw new hg.PluginError('UPSTREAM_CHANGED', '首页数据未找到');

        const sections = [];
        if (data.hot && Array.isArray(data.hot.items)) {
          const items = itemsOf(data.hot);
          if (items.length) sections.push(sectionOf('hot', '热门推荐', 'row', items));
        }
        if (data.featured && Array.isArray(data.featured.items)) {
          const items = itemsOf(data.featured);
          if (items.length) sections.push(sectionOf('featured', '精选短剧', 'row', items));
        }
        if (data.freshest && Array.isArray(data.freshest.items)) {
          const items = itemsOf(data.freshest);
          if (items.length) sections.push(sectionOf('freshest', '最新上线', 'grid', items));
        }
        if (Array.isArray(data.channel_sections)) {
          for (const section of data.channel_sections) {
            if (!section || !Array.isArray(section.items)) continue;
            const items = itemsOf(section);
            if (!items.length) continue;
            sections.push(sectionOf('ch:' + (section.code || section.route), section.name, 'row', items));
          }
        }
        return { items: sections, next: null };
      },
    },

    catalog: {
      async getCategories(_params, ctx) {
        try {
          const payload = await fetchPayload(hg, '/', ctx);
          const data = findData(payload, function (d) {
            return Array.isArray(d.channel_sections) && d.channel_sections.length > 0;
          });
          if (data) {
            const categories = [];
            for (const section of data.channel_sections) {
              const route = clipText(section && section.route, 64);
              const label = clipText(section && section.name, MAX_TITLE);
              if (route && /^\/[a-z0-9-]{1,64}$/i.test(route) && label) {
                categories.push({ id: route, label: label });
              }
            }
            if (categories.length) return categories;
          }
        } catch (err) {
          hg.log.warn('频道列表加载失败', err && err.code ? err.code : 'UNKNOWN');
        }
        return FALLBACK_CATEGORIES.map(function (row) {
          return { id: row.id, label: row.label };
        });
      },

      async list(params, ctx) {
        const categoryId = params && typeof params.categoryId === 'string' ? params.categoryId.trim() : '';
        if (!/^\/[a-z0-9-]{1,64}$/i.test(categoryId)) {
          throw new hg.PluginError('INVALID_ARGUMENT', '分类标识不合法');
        }
        // 站点的频道分页由加密接口提供，SSR 页面只渲染第一页，因此不再返回 next 以免重复。
        const payload = await fetchPayload(hg, categoryId, ctx);
        const data = findData(payload, function (d) {
          return Array.isArray(d.items) && d.pagination && typeof d.pagination === 'object';
        });
        if (!data) throw new hg.PluginError('UPSTREAM_CHANGED', '频道数据未找到');
        return { items: itemsOf(data), next: null, total: toNumber(data.pagination.total) };
      },
    },

    media: {
      async getDetail(params, ctx) {
        const slug = params && params.id !== undefined && params.id !== null ? String(params.id) : '';
        if (!/^[a-z0-9-]{1,128}$/i.test(slug)) throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
        const payload = await fetchPayload(hg, '/drama/' + slug, ctx);
        const data = findData(payload, function (d) {
          return d.slug && Array.isArray(d.episodes);
        });
        if (!data) throw new hg.PluginError('UPSTREAM_CHANGED', '作品数据未找到');
        const item = toItem(data);
        if (!item) throw new hg.PluginError('UPSTREAM_CHANGED', '作品数据结构已变化');

        const episodes = [];
        let index = 0;
        for (const row of data.episodes) {
          if (!row || typeof row !== 'object') continue;
          const number = toNumber(row.number);
          if (number === undefined || number <= 0) continue;
          index += 1;
          const episode = {
            id: String(number),
            index: index,
            episodeNumber: number,
            label: String(number),
          };
          const epTitle = clipText(row.title, MAX_TITLE);
          if (epTitle && epTitle !== String(number)) episode.title = epTitle;
          const duration = toNumber(row.duration_seconds);
          if (duration !== undefined && duration > 0) episode.durationSec = duration;
          episodes.push(episode);
        }
        if (!episodes.length) throw new hg.PluginError('NOT_FOUND', '该作品暂无可用分集');

        return Object.assign({}, item, {
          playlists: [{ id: 'main', label: '正片', kind: 'main', episodes: episodes }],
        });
      },

      async resolvePlayback(params, ctx) {
        const mediaId = params && params.mediaId !== undefined ? String(params.mediaId) : '';
        const episodeId = params && params.episodeId !== undefined ? String(params.episodeId) : '';
        if (!/^[a-z0-9-]{1,128}$/i.test(mediaId)) throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
        if (!/^\d{1,6}$/.test(episodeId)) throw new hg.PluginError('INVALID_ARGUMENT', '分集标识不合法');

        const formats = hg.env && hg.env.media ? hg.env.media.formats : null;
        if (Array.isArray(formats) && formats.length && formats.indexOf('hls') === -1) {
          throw new hg.PluginError('UNSUPPORTED', '当前播放路径不支持 HLS');
        }

        const payload = await fetchPayload(hg, '/play/' + mediaId + '/' + episodeId, ctx);
        const data = findData(payload, function (d) {
          return d.media && typeof d.media.source_url === 'string';
        });
        if (!data) throw new hg.PluginError('UPSTREAM_CHANGED', '播放数据未找到');
        const url = data.media.source_url;
        if (!/^https:\/\//i.test(url)) throw new hg.PluginError('CONTENT_LOCKED', '当前分集暂无可播放地址');

        const info = {
          streams: [{ kind: 'media', format: 'hls', url: url, label: '默认' }],
        };
        const expiresAt = expiresAtOf(url);
        if (expiresAt !== undefined) info.expiresAt = expiresAt;
        return info;
      },

      matchUrl(params) {
        const url = params && typeof params.url === 'string' ? params.url.trim() : '';
        const play = /^https?:\/\/(?:m\.)?chengguodj\.com\/play\/([a-z0-9-]{1,128})\/(\d{1,6})(?:[/?#]|$)/i.exec(url);
        if (play) return { mediaId: play[1], episodeId: play[2] };
        const drama = /^https?:\/\/(?:m\.)?chengguodj\.com\/drama\/([a-z0-9-]{1,128})(?:[/?#]|$)/i.exec(url);
        if (drama) return { mediaId: drama[1] };
        return null;
      },
    },
  };
}