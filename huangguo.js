export const meta = {
  id: 'huangguo.short',
  name: '黄果短剧',
  version: '0.1.7',
  protocol: 1,
  kind: 'source',
  description: '黄果短剧公开接口内容源（单文件 HPP 插件，含首页、搜索、分类、详情与分集播放）。',
  author: 'local',
  mature: true,
  linkDomains: [
    'thu.urmzmurai.cc',
    'pku.urmzmurai.cc',
    'fdu.urmzmurai.cc',
    'sjtu.urmzmurai.cc',
    'zju.urmzmurai.cc',
    'nju.urmzmurai.cc',
    'xmu.urmzmurai.cc',
    'sysu.urmzmurai.cc',
    'whu.urmzmurai.cc',
    'jlu.urmzmurai.cc',
    'scu.urmzmurai.cc',
    'ruc.urmzmurai.cc',
    'bnu.urmzmurai.cc',
    'nku.urmzmurai.cc',
    'tju.urmzmurai.cc',
    'sdu.urmzmurai.cc',
    'hust.urmzmurai.cc',
    'xjtu.urmzmurai.cc',
    'hit.urmzmurai.cc',
    'thu.neczdwfwj.cc',
    'pku.neczdwfwj.cc',
    'fdu.neczdwfwj.cc',
    'sjtu.neczdwfwj.cc',
    'zju.neczdwfwj.cc',
    'nju.neczdwfwj.cc',
    'xmu.neczdwfwj.cc',
    'sysu.neczdwfwj.cc',
    'whu.neczdwfwj.cc',
    'jlu.neczdwfwj.cc',
    'scu.neczdwfwj.cc',
    'ruc.neczdwfwj.cc',
    'bnu.neczdwfwj.cc',
    'nku.neczdwfwj.cc',
    'tju.neczdwfwj.cc',
    'sdu.neczdwfwj.cc',
    'hust.neczdwfwj.cc',
    'xjtu.neczdwfwj.cc',
    'hit.neczdwfwj.cc',
    'd2f1636icqru0f.cloudfront.net',
    'd2prlw64zv3q3a.cloudfront.net',
  ],
};

const DEFAULT_ORIGIN = 'https://thu.urmzmurai.cc';
// 图床域名随站点部署整体轮换（jshdwz.cn → hfdqcn.cn，最近一次实测为 2026-12-24 轮换到 xafakw.cn），静态值只作兜底；
// 运行时从公开的 /api/site/config 读 webp.hosts 校正，避免再次换域名后整站封面失效。
const PICTURE_ORIGIN = 'https://pic.xafakw.cn';
const PICTURE_HOSTS = [
  'pic.xafakw.cn', 'new.xafakw.cn', 'new2.xafakw.cn', 'image.xafakw.cn',
  'pic.hfdqcn.cn', 'new.hfdqcn.cn', 'new2.hfdqcn.cn', 'image.hfdqcn.cn',
  'pic.jshdwz.cn', 'new.jshdwz.cn', 'new2.jshdwz.cn', 'image.jshdwz.cn',
  'pic.aluxvl.cn', 'huangguoai.com',
];
const PICTURE_CONFIG_RETRY_MS = 300000;
const pictureHosts = PICTURE_HOSTS.slice();
let pictureOrigin = PICTURE_ORIGIN;
let pictureConfigLoaded = false;
let pictureConfigTask = null;
let pictureConfigRetryAt = 0;
// 图床封面为 AES-128-CBC/Pkcs7 密文（站点 crypto-image-protocol.js 公开的解码协议），交宿主原生解密。
// key/iv 为 Base64 编码的 16 字节 ASCII。
const IMG_TRANSFORM = {
  type: 'aes-cbc',
  key: 'ZjVkOTY1ZGY3NTMzNjI3MA==',
  iv: 'OTdiNjAzOTRhYmMyZmJlMQ==',
};
const API_TIMEOUT_MS = 20000;
const PLAYBACK_CACHE_SEC = 300;
const MAX_TITLE = 200;
const MAX_DESC = 5000;
const MAX_TAG = 30;
const MAX_TAGS = 20;

// 固定线路：第一项为默认。id 与 origin 均唯一。
const ENDPOINTS = [
  { id: 'thu-urmzmurai', label: '线路 1 thu.urmzmurai.cc', url: 'https://thu.urmzmurai.cc' },
  { id: 'pku-urmzmurai', label: '线路 2 pku.urmzmurai.cc', url: 'https://pku.urmzmurai.cc' },
  { id: 'fdu-urmzmurai', label: '线路 3 fdu.urmzmurai.cc', url: 'https://fdu.urmzmurai.cc' },
  { id: 'sjtu-urmzmurai', label: '线路 4 sjtu.urmzmurai.cc', url: 'https://sjtu.urmzmurai.cc' },
  { id: 'zju-urmzmurai', label: '线路 5 zju.urmzmurai.cc', url: 'https://zju.urmzmurai.cc' },
  { id: 'nju-urmzmurai', label: '线路 6 nju.urmzmurai.cc', url: 'https://nju.urmzmurai.cc' },
  { id: 'xmu-urmzmurai', label: '线路 7 xmu.urmzmurai.cc', url: 'https://xmu.urmzmurai.cc' },
  { id: 'sysu-urmzmurai', label: '线路 8 sysu.urmzmurai.cc', url: 'https://sysu.urmzmurai.cc' },
  { id: 'whu-urmzmurai', label: '线路 9 whu.urmzmurai.cc', url: 'https://whu.urmzmurai.cc' },
  { id: 'jlu-urmzmurai', label: '线路 10 jlu.urmzmurai.cc', url: 'https://jlu.urmzmurai.cc' },
  { id: 'scu-urmzmurai', label: '线路 11 scu.urmzmurai.cc', url: 'https://scu.urmzmurai.cc' },
  { id: 'ruc-urmzmurai', label: '线路 12 ruc.urmzmurai.cc', url: 'https://ruc.urmzmurai.cc' },
  { id: 'bnu-urmzmurai', label: '线路 13 bnu.urmzmurai.cc', url: 'https://bnu.urmzmurai.cc' },
  { id: 'nku-urmzmurai', label: '线路 14 nku.urmzmurai.cc', url: 'https://nku.urmzmurai.cc' },
  { id: 'tju-urmzmurai', label: '线路 15 tju.urmzmurai.cc', url: 'https://tju.urmzmurai.cc' },
  { id: 'sdu-urmzmurai', label: '线路 16 sdu.urmzmurai.cc', url: 'https://sdu.urmzmurai.cc' },
  { id: 'hust-urmzmurai', label: '线路 17 hust.urmzmurai.cc', url: 'https://hust.urmzmurai.cc' },
  { id: 'xjtu-urmzmurai', label: '线路 18 xjtu.urmzmurai.cc', url: 'https://xjtu.urmzmurai.cc' },
  { id: 'hit-urmzmurai', label: '线路 19 hit.urmzmurai.cc', url: 'https://hit.urmzmurai.cc' },
  { id: 'thu-neczdwfwj', label: '线路 20 thu.neczdwfwj.cc', url: 'https://thu.neczdwfwj.cc' },
  { id: 'pku-neczdwfwj', label: '线路 21 pku.neczdwfwj.cc', url: 'https://pku.neczdwfwj.cc' },
  { id: 'fdu-neczdwfwj', label: '线路 22 fdu.neczdwfwj.cc', url: 'https://fdu.neczdwfwj.cc' },
  { id: 'sjtu-neczdwfwj', label: '线路 23 sjtu.neczdwfwj.cc', url: 'https://sjtu.neczdwfwj.cc' },
  { id: 'zju-neczdwfwj', label: '线路 24 zju.neczdwfwj.cc', url: 'https://zju.neczdwfwj.cc' },
  { id: 'nju-neczdwfwj', label: '线路 25 nju.neczdwfwj.cc', url: 'https://nju.neczdwfwj.cc' },
  { id: 'xmu-neczdwfwj', label: '线路 26 xmu.neczdwfwj.cc', url: 'https://xmu.neczdwfwj.cc' },
  { id: 'sysu-neczdwfwj', label: '线路 27 sysu.neczdwfwj.cc', url: 'https://sysu.neczdwfwj.cc' },
  { id: 'whu-neczdwfwj', label: '线路 28 whu.neczdwfwj.cc', url: 'https://whu.neczdwfwj.cc' },
  { id: 'jlu-neczdwfwj', label: '线路 29 jlu.neczdwfwj.cc', url: 'https://jlu.neczdwfwj.cc' },
  { id: 'scu-neczdwfwj', label: '线路 30 scu.neczdwfwj.cc', url: 'https://scu.neczdwfwj.cc' },
  { id: 'ruc-neczdwfwj', label: '线路 31 ruc.neczdwfwj.cc', url: 'https://ruc.neczdwfwj.cc' },
  { id: 'bnu-neczdwfwj', label: '线路 32 bnu.neczdwfwj.cc', url: 'https://bnu.neczdwfwj.cc' },
  { id: 'nku-neczdwfwj', label: '线路 33 nku.neczdwfwj.cc', url: 'https://nku.neczdwfwj.cc' },
  { id: 'tju-neczdwfwj', label: '线路 34 tju.neczdwfwj.cc', url: 'https://tju.neczdwfwj.cc' },
  { id: 'sdu-neczdwfwj', label: '线路 35 sdu.neczdwfwj.cc', url: 'https://sdu.neczdwfwj.cc' },
  { id: 'hust-neczdwfwj', label: '线路 36 hust.neczdwfwj.cc', url: 'https://hust.neczdwfwj.cc' },
  { id: 'xjtu-neczdwfwj', label: '线路 37 xjtu.neczdwfwj.cc', url: 'https://xjtu.neczdwfwj.cc' },
  { id: 'hit-neczdwfwj', label: '线路 38 hit.neczdwfwj.cc', url: 'https://hit.neczdwfwj.cc' },
  { id: 'cf-a', label: '永久高速线路 A', url: 'https://d2f1636icqru0f.cloudfront.net' },
  { id: 'cf-b', label: '永久高速线路 B', url: 'https://d2prlw64zv3q3a.cloudfront.net' },
];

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
  const text = value.trim();
  if (!text) return undefined;
  return text.length > max ? text.slice(0, max) : text;
}

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function toTags(value) {
  if (!Array.isArray(value)) return undefined;
  const tags = [];
  for (const row of value) {
    if (typeof row !== 'string' || !row.trim()) continue;
    tags.push(row.trim().slice(0, MAX_TAG));
    if (tags.length >= MAX_TAGS) break;
  }
  return tags.length ? tags : undefined;
}

// 上游时间形如 "2026-12-10 17:45:04"（北京时间），另有秒级时间戳。
function toMillis(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1000000000000 ? value : value * 1000;
  }
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const text = value.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(text);
  if (m) {
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]) - 8, Number(m[5]), Number(m[6]));
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function isPictureHost(host) {
  if (!host) return false;
  if (pictureHosts.indexOf(host) >= 0) return true;
  return /\.(?:jshdwz|hfdqcn)\.cn$/.test(host);
}

// 图床封面统一去掉会过期的 auth_key，再交给宿主做 AES 解密；非图床地址原样保留。
function imageRef(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  let url = raw.trim();
  if (url.startsWith('//')) url = 'https:' + url;
  if (!/^https?:\/\//i.test(url)) {
    if (url.startsWith('/')) url = pictureOrigin + url;
    else return undefined;
  }
  const hostMatch = /^https?:\/\/([^/?#]+)/i.exec(url);
  const host = hostMatch ? hostMatch[1].toLowerCase() : '';
  if (!isPictureHost(host)) return url;
  return {
    url: url.split('?')[0].split('#')[0],
    transform: { type: IMG_TRANSFORM.type, key: IMG_TRANSFORM.key, iv: IMG_TRANSFORM.iv },
  };
}

function toItem(row) {
  if (!row || typeof row !== 'object') return null;
  const id = row.id === undefined || row.id === null ? '' : String(row.id);
  const title = clipText(row.title, MAX_TITLE);
  if (!id || !title) return null;
  const item = { id, title, type: 'short' };
  const cover = imageRef(row.cover);
  if (cover) item.cover = cover;
  // 详情页头部用 backdrop；上游多数条目没有横版图，回退竖版封面，避免详情页头图空白。
  const backdrop = imageRef(row.backdrop || row.cover_landscape || row.cover);
  if (backdrop) item.backdrop = backdrop;
  const description = clipText(row.description || row.desc, MAX_DESC);
  if (description) item.description = description;
  const tags = toTags(row.tags);
  if (tags) item.tags = tags;
  const score = toNumber(row.score);
  if (score !== undefined) item.score = score;
  const episodeCount = toNumber(row.episode_count);
  if (episodeCount !== undefined) item.episodeCount = episodeCount;
  const duration = toNumber(row.duration);
  if (duration !== undefined) item.durationSec = duration;
  if (typeof row.is_finished === 'boolean' || typeof row.is_finished === 'number') {
    item.status = row.is_finished ? 'finished' : 'ongoing';
  }
  const publishedAt = toMillis(row.play_at || row.created_at || row.new_at);
  if (publishedAt !== undefined) item.publishedAt = publishedAt;
  const updatedAt = toMillis(row.last_ep_at);
  if (updatedAt !== undefined) item.updatedAt = updatedAt;
  if (row.is_hot) item.badge = '热播';
  else if (row.is_original) item.badge = '原创';
  const stats = {};
  const hot = toNumber(row.hot);
  if (hot !== undefined) stats.hot = hot;
  const likes = toNumber(row.like_count);
  if (likes !== undefined) stats.likes = likes;
  const favorites = toNumber(row.collect_count);
  if (favorites !== undefined) stats.favorites = favorites;
  const comments = toNumber(row.comment_count);
  if (comments !== undefined) stats.comments = comments;
  if (Object.keys(stats).length) item.stats = stats;
  if (row.author && typeof row.author === 'object') {
    const authorId = row.author.id === undefined ? '' : String(row.author.id);
    const authorName = clipText(row.author.name, MAX_TITLE);
    if (authorId && authorName) {
      const author = { id: authorId, name: authorName };
      const avatar = imageRef(row.author.avatar);
      if (avatar) author.avatar = avatar;
      const followers = toNumber(row.author.followers);
      if (followers !== undefined) author.followers = followers;
      item.author = author;
    }
  }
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
    if (res.status === 410) {
      throw new hg.PluginError('CONTENT_LOCKED', '上游返回 HTTP 410（该分类内容已下线）', {
        retryable: false,
      });
    }
    if (res.status === 404) {
      throw new hg.PluginError('NOT_FOUND', '内容不存在或已下架');
    }
    throw new hg.PluginError('UPSTREAM_ERROR', '上游请求失败（HTTP ' + res.status + '）', {
      retryable: res.status >= 500,
    });
  }
  const body = res.data;
  if (!body || typeof body !== 'object') {
    throw new hg.PluginError('UPSTREAM_CHANGED', '上游响应结构已变化');
  }
  if (Number(body.status) !== 1) {
    const message = clipText(body.msg, MAX_TITLE) || '上游返回失败';
    if (/不存在/.test(message)) throw new hg.PluginError('NOT_FOUND', message);
    if (/无效|不可播放|已下架|已下线/.test(message)) throw new hg.PluginError('CONTENT_LOCKED', message);
    throw new hg.PluginError('UPSTREAM_ERROR', message);
  }
  return body.data;
}

// 站点换图床域名后旧地址会整片失效；每次运行只读一次站点配置，失败按 5 分钟冷却重试。
async function ensurePictureHosts(hg, ctx) {
  if (pictureConfigLoaded) return;
  if (pictureConfigTask) return pictureConfigTask;
  if (Date.now() < pictureConfigRetryAt) return;
  pictureConfigTask = (async function () {
    try {
      const data = await request(hg, '/api/site/config', ctx);
      const webp = data && typeof data.webp === 'object' ? data.webp : null;
      const hosts = webp && Array.isArray(webp.hosts) ? webp.hosts : [];
      let origin = '';
      for (const row of hosts) {
        const host = typeof row === 'string' ? row.trim().toLowerCase() : '';
        if (!host) continue;
        if (pictureHosts.indexOf(host) === -1) pictureHosts.push(host);
        if (!origin && host.indexOf('pic.') === 0) origin = 'https://' + host;
      }
      if (origin) pictureOrigin = origin;
      else if (webp && typeof webp.base === 'string') {
        // 兜底：webp.hosts 里没有 pic.* 时，用 WebP 域名的 origin（同一图床，返回的仍是密文）。
        const m = /^https:\/\/([^/?#]+)/i.exec(webp.base.trim());
        if (m) {
          const baseHost = m[1].toLowerCase();
          pictureOrigin = 'https://' + baseHost;
          if (pictureHosts.indexOf(baseHost) === -1) pictureHosts.push(baseHost);
        }
      }
      pictureConfigLoaded = true;
    } catch (err) {
      pictureConfigRetryAt = Date.now() + PICTURE_CONFIG_RETRY_MS;
      const code = err && typeof err.code === 'string' ? err.code : 'UNKNOWN';
      hg.log.warn('图床配置读取失败', code);
    } finally {
      pictureConfigTask = null;
    }
  })();
  return pictureConfigTask;
}

function nextPage(page, pagination) {
  const current = toNumber(pagination && pagination.page) || page;
  const pages = toNumber(pagination && pagination.pages);
  if (pages !== undefined && pages > 0) {
    return current < pages ? String(current + 1) : null;
  }
  const total = toNumber(pagination && pagination.total);
  const size = toNumber(pagination && pagination.size) || 20;
  if (total !== undefined) {
    return current * size < total ? String(current + 1) : null;
  }
  return null;
}

function pageCursor(cursor) {
  const page = Math.floor(Number(cursor));
  return Number.isFinite(page) && page > 1 ? page : 1;
}

async function optionalSection(hg, path, ctx) {
  try {
    return await request(hg, path, ctx);
  } catch (err) {
    const code = err && typeof err.code === 'string' ? err.code : 'UNKNOWN';
    hg.log.warn('首页分区加载失败', code);
    return null;
  }
}

function itemsOf(data) {
  if (!data || !Array.isArray(data.items)) return [];
  const items = [];
  for (const row of data.items) {
    const item = toItem(row);
    if (item) items.push(item);
  }
  return items.slice(0, 100);
}

// 上游对已下线分类返回 HTTP 410（body.msg 为“内容已下线”），属于正常空态而非线路故障。
function isGoneError(err) {
  if (!err || err.code !== 'CONTENT_LOCKED') return false;
  return /410|下线/.test(String(err.message || ''));
}

// 播放地址 auth_key 首段为秒级时间戳；清单缓存 max-age=300，按此后 5 分钟作为失效点。
function expiresAtOf(streamUrl) {
  const m = /[?&]auth_key=(\d{9,12})-/i.exec(streamUrl);
  if (!m) return undefined;
  const seconds = Number(m[1]);
  if (!Number.isFinite(seconds) || seconds < 1000000000) return undefined;
  return seconds * 1000 + PLAYBACK_CACHE_SEC * 1000;
}

export default function (hg) {
  return {
    home: {
      async getSections(_params, ctx) {
        await ensurePictureHosts(hg, ctx);
        const results = await Promise.all([
          optionalSection(hg, '/api/home/latest?page=1', ctx),
          optionalSection(hg, '/api/home/recommends?page=1', ctx),
        ]);
        const sections = [];
        const latest = itemsOf(results[0]);
        if (latest.length) {
          sections.push({
            id: 'latest',
            title: '最新上架',
            layout: 'grid',
            imageAspect: 'portrait',
            items: latest,
            more: true,
          });
        }
        const recommends = itemsOf(results[1]);
        if (recommends.length) {
          sections.push({
            id: 'recommends',
            title: '为你推荐',
            layout: 'row',
            imageAspect: 'portrait',
            items: recommends,
            more: true,
          });
        }
        return { items: sections, next: null };
      },

      async listSection(params, ctx) {
        await ensurePictureHosts(hg, ctx);
        const sectionId = params && params.sectionId;
        const page = pageCursor(params && params.cursor);
        let path;
        if (sectionId === 'latest') path = '/api/home/latest?page=' + page;
        else if (sectionId === 'recommends') path = '/api/home/recommends?page=' + page;
        else throw new hg.PluginError('NOT_FOUND', '未知首页分区');
        const data = await request(hg, path, ctx);
        return {
          items: itemsOf(data),
          next: nextPage(page, data),
          total: toNumber(data && data.total),
        };
      },
    },

    search: {
      async search(params, ctx) {
        const query = typeof (params && params.query) === 'string' ? params.query.trim() : '';
        if (!query) return { items: [], next: null };
        await ensurePictureHosts(hg, ctx);
        const page = pageCursor(params && params.cursor);
        const path = '/api/search?q=' + encodeURIComponent(query) + '&page=' + page;
        const data = await request(hg, path, ctx);
        return {
          items: itemsOf(data),
          next: nextPage(page, data && data.pagination),
          total: toNumber(data && data.pagination && data.pagination.total),
        };
      },

      async suggest(params, ctx) {
        const query = typeof (params && params.query) === 'string' ? params.query.trim() : '';
        if (!query) return [];
        const data = await request(hg, '/api/search/suggest?q=' + encodeURIComponent(query), ctx);
        const content = data && Array.isArray(data.content) ? data.content : [];
        const words = [];
        const seen = {};
        for (const row of content) {
          const title = row && typeof row.title === 'string' ? row.title.trim() : '';
          if (!title || seen[title]) continue;
          seen[title] = true;
          words.push(title);
          if (words.length >= 10) break;
        }
        return words;
      },

      async trending(_params, ctx) {
        const data = await request(hg, '/api/search/hot', ctx);
        const items = data && Array.isArray(data.items) ? data.items : [];
        const words = [];
        for (const row of items) {
          const word = row && typeof row.word === 'string' ? row.word.trim() : '';
          if (word && words.indexOf(word) === -1) words.push(word);
          if (words.length >= 10) break;
        }
        return words;
      },
    },

    catalog: {
      async getCategories(_params, ctx) {
        const data = await request(hg, '/api/site/categories/video', ctx);
        const items = data && Array.isArray(data.items) ? data.items : [];
        const categories = [];
        for (const row of items) {
          const route = row && typeof row.route === 'string' ? row.route.trim() : '';
          const label = clipText(row && row.name, MAX_TITLE);
          if (!route || !label) continue;
          categories.push({ id: route, label });
        }
        // 上游仍列出全部分类；个别分类（如 AI魔改/AI换脸）内容已下线，进入后会返回空页而非报错。
        return categories;
      },

      async list(params, ctx) {
        const categoryId = typeof (params && params.categoryId) === 'string' ? params.categoryId.trim() : '';
        if (!/^[a-z0-9-]{1,64}$/i.test(categoryId)) {
          throw new hg.PluginError('INVALID_ARGUMENT', '分类标识不合法');
        }
        await ensurePictureHosts(hg, ctx);
        const page = pageCursor(params && params.cursor);
        const path = '/api/videos/category/' + categoryId + '?page=' + page;
        let data;
        try {
          data = await request(hg, path, ctx);
        } catch (err) {
          if (isGoneError(err)) {
            hg.log.warn('分类内容已下线', categoryId);
            return { items: [], next: null, total: 0 };
          }
          throw err;
        }
        return {
          items: itemsOf(data),
          next: nextPage(page, data && data.pagination),
          total: toNumber(data && data.pagination && data.pagination.total),
        };
      },
    },

    media: {
      async getDetail(params, ctx) {
        const id = params && params.id !== undefined && params.id !== null ? String(params.id) : '';
        if (!/^\d+$/.test(id)) throw new hg.PluginError('INVALID_ARGUMENT', '作品标识不合法');
        await ensurePictureHosts(hg, ctx);
        const data = await request(hg, '/api/videos/' + encodeURIComponent(id), ctx);
        const item = toItem(data);
        if (!item) throw new hg.PluginError('UPSTREAM_CHANGED', '作品数据结构已变化');
        const rows = Array.isArray(data.episodes) ? data.episodes : [];
        const episodes = [];
        let index = 0;
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const epNum = toNumber(row.ep_num);
          if (epNum === undefined || epNum < 0) continue;
          index += 1;
          const episode = {
            id: String(epNum),
            index,
            episodeNumber: epNum,
            label: String(epNum),
          };
          const title = clipText(row.title, MAX_TITLE);
          if (title) episode.title = title;
          const duration = toNumber(row.duration);
          if (duration !== undefined) episode.durationSec = duration;
          if (typeof row.status === 'number' && row.status !== 1) {
            episode.locked = true;
            episode.lockReason = '当前分集不可播放';
          }
          episodes.push(episode);
        }
        if (!episodes.length) throw new hg.PluginError('NOT_FOUND', '该作品暂无可用分集');
        const detail = Object.assign({}, item, {
          playlists: [{ id: 'main', label: '正片', kind: 'main', episodes }],
        });
        return detail;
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
        const path = '/api/videos/' + encodeURIComponent(mediaId)
          + '/episodes/' + encodeURIComponent(episodeId) + '/playback';
        const data = await request(hg, path, ctx, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: '{}',
        });
        const streams = data && data.streams && typeof data.streams === 'object' ? data.streams : null;
        const main = streams && typeof streams.main === 'string' ? streams.main : '';
        if (!/^https:\/\//i.test(main)) {
          throw new hg.PluginError('CONTENT_LOCKED', '当前分集暂无可播放地址');
        }
        const info = {
          streams: [{ kind: 'media', format: 'hls', url: main, label: '默认' }],
        };
        const duration = toNumber(data && data.duration);
        if (duration !== undefined) info.durationSec = duration;
        const expiresAt = expiresAtOf(main);
        if (expiresAt !== undefined) info.expiresAt = expiresAt;
        return info;
      },

      matchUrl(params) {
        const url = params && typeof params.url === 'string' ? params.url.trim() : '';
        const m = /^https?:\/\/[^/]+\/video\/(\d+)(?:[/?#]|$)/i.exec(url);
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