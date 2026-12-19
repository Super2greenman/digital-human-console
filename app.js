/* ============================================================
   云动 · 数字人直播控制台 — 前端演示逻辑
   说明：所有推理（TTS / 口型 / 推流）在本 Demo 中用浏览器能力 + 成片素材模拟，
        真实部署时对应 dh-demo 的 MuseTalk / GPT-SoVITS 管线。
   ============================================================ */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const rand = (a, b) => a + Math.random() * (b - a);
const ri = (a, b) => Math.floor(rand(a, b + 1));
const pick = arr => arr[ri(0, arr.length - 1)];
const fmt = n => Math.round(n).toLocaleString('en-US');
const pad2 = n => String(n).padStart(2, '0');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const RATE = 4.4;   // 实测语速：字/秒（用于估算每段与单轮时长）

/* ---------------- 数据 ---------------- */
const PLATFORMS = [
  { id: 'douyin', name: '抖音', color: '#fe2c55', on: true },
  { id: 'shipinhao', name: '视频号', color: '#22c55e', on: true },
  { id: 'xhs', name: '小红书', color: '#ff2442', on: true },
  { id: 'kuaishou', name: '快手', color: '#ff7a00', on: false },
  { id: 'taobao', name: '淘宝', color: '#ff5000', on: false },
  { id: 'jd', name: '京东', color: '#e1251b', on: false },
  { id: 'pdd', name: '拼多多', color: '#e02e24', on: false },
  { id: 'meituan', name: '美团', color: '#ffc300', on: false },
  { id: 'baidu', name: '百度', color: '#4e6ef2', on: false },
];

const SCRIPTS = [
  {
    title: '开场留人',
    text: '欢迎来到直播间，今天推荐这款二十四节气文创礼盒，做工精致，送人特别有面子，喜欢的抓紧下单。',
    tip: '默认',
  },
  {
    title: '卖点讲解',
    text: '这款礼盒一共收录二十四个节气的插画卡片，配手写体节气笺和烫金礼盒，摆在书桌上当装饰也好看。',
    tip: '',
  },
  {
    title: '价格逼单',
    text: '今天直播间到手价一百二十八，买两盒再减二十，前五十单加赠节气书签，喜欢的直接拍一号链接。',
    tip: '',
  },
  {
    title: '售后承诺',
    text: '七天无理由，收到不满意直接退，运费我们承担，发货四十八小时内，江浙沪次日就能到。',
    tip: '',
  },
];

const KB = [
  {
    q: ['多少钱', '价格', '费用', '贵', '便宜', '优惠', '活动', '券'],
    a: '直播间到手价一百二十八，两盒立减二十，前五十单加赠节气书签。',
    doc: '商品详情.md',
    snippet: '二十四节气文创礼盒：日常价 199 元，直播间到手价 128 元；两件立减 20 元；前 50 单赠节气书签。',
  },
  {
    q: ['发货', '多久', '物流', '快递', '到货', '几天'],
    a: '下单后四十八小时内发货，江浙沪次日达，偏远地区三到四天。',
    doc: '发货与物流.md',
    snippet: '现货 48 小时内发出，默认三通一达；江浙沪次日达，偏远地区 3-4 天，支持指定快递。',
  },
  {
    q: ['材质', '什么做的', '材料', '质量', '做工', '尺寸', '规格'],
    a: '礼盒是一千二百克特种纸烫金工艺，卡片三百克珠光纸，尺寸二十六乘十八乘六厘米。',
    doc: '商品详情.md',
    snippet: '外盒 1200g 特种纸 + 烫金；内页 300g 珠光纸；尺寸 26×18×6cm；含 24 张节气卡、1 本节气笺、1 张藏书票。',
  },
  {
    q: ['退', '退款', '售后', '换', '不满意', '坏了'],
    a: '支持七天无理由退换，运费我们承担，收到货不满意直接联系客服。',
    doc: '售后政策.md',
    snippet: '七天无理由退换，质量问题运费商家承担；签收 7 天内可申请，退款 1-3 个工作日到账。',
  },
  {
    q: ['发票', '开票', '报销'],
    a: '支持开电子发票，下单备注抬头和税号，四十八小时内发到邮箱。',
    doc: '售后政策.md',
    snippet: '支持增值税电子普通发票，下单备注抬头 / 税号，48 小时内发送至预留邮箱。',
  },
  {
    q: ['真人', '数字人', 'ai', 'AI', '机器人', '是不是真人'],
    a: '我是 AI 数字人主播，画面和声音都由 AI 生成，商品和售后都是真人团队在负责。',
    doc: '合规说明.md',
    snippet: '本直播间使用 AI 数字人形象与合成语音，画面持续标注「AI 生成 · 虚拟主播」，商品与售后由真人团队承接。',
  },
  {
    q: ['送人', '送礼', '合适', '包装', '礼盒'],
    a: '礼盒自带烫金外盒和棉麻收纳袋，送长辈送同事都拿得出手，还可以代写贺卡。',
    doc: '商品详情.md',
    snippet: '礼盒装含烫金外盒、棉麻收纳袋、贺卡（可代写），适合节日送礼与商务伴手礼。',
  },
];

const DANMU_POOL = [
  ['小满', '好漂亮啊', 'new'], ['不吃香菜', '主播声音好好听', 'fan'], ['阿柚', '已拍一单', 'fan'],
  ['柠檬精', '送人合适吗', ''], ['山月', '这个多少钱', ''], ['七月', '关注了', 'new'],
  ['一只鹿', '能便宜点吗', ''], ['晚风', '发货快吗', 'fan'], ['橘子汽水', '包装好看', ''],
  ['大橘', '有优惠券吗', ''], ['林深', '是真人吗', ''], ['小张', '讲一下材质', 'fan'],
  ['南风', '从哪里发货', ''], ['一颗糖', '刚下单，坐等', 'fan'], ['老陈', '支持开票吗', ''],
  ['圆圆', '第二次回购了', 'fan'], ['清和', '主播讲得好细', ''], ['半糖', '拍两盒更划算吧', ''],
  ['木木', '镜头好清晰', 'new'], ['阿凯', '这个礼盒多大', ''],
];

const QUESTIONS = [
  '这个多少钱', '多久发货', '什么材质的', '可以退吗', '有优惠吗', '能开发票吗', '是真人吗', '送人合适吗',
];

const GOODS = [
  { name: '二十四节气文创礼盒', price: 128, sold: 3824, gmv: 28640, tag: '主推', icon: 'gift' },
  { name: '节气书签（赠品）', price: 0, sold: 1240, gmv: 0, tag: '赠品', icon: 'bookmark' },
  { name: '棉麻收纳袋', price: 29, sold: 862, gmv: 4120, tag: '搭配', icon: 'bag' },
  { name: '手写节气笺 · 单本', price: 39, sold: 1960, gmv: 5660, tag: '加购', icon: 'book' },
];

const VOICES = [
  { name: 'm01b', desc: '克隆音色 · 女声 / 温柔', lang: '中文', on: true, kind: 'sovits' },
  { name: 'm01', desc: '克隆音色 · 同说话人旧版权重', lang: '中文', on: false, kind: 'sovits' },
  { name: '云希', desc: '系统音色 · 男声 / 沉稳', lang: '中文', on: false, kind: 'browser', sys: 'Yunxi' },
  { name: '晓晓', desc: '系统音色 · 女声 / 亲和', lang: '中文', on: false, kind: 'browser', sys: 'Xiaoxiao' },
];

const DOCS = [
  { name: '商品详情.md', chunks: 9, size: '4.2 KB' },
  { name: '发货与物流.md', chunks: 5, size: '2.1 KB' },
  { name: '售后政策.md', chunks: 6, size: '2.8 KB' },
  { name: '合规说明.md', chunks: 6, size: '3.4 KB' },
];

const MODELS = [
  { name: '小云 · m01-3.1', desc: '文创好物 · 半身坐播', tag: '使用中', on: true, img: 'assets/host.svg' },
  { name: 'm00-2.4', desc: '通用女声 · 半身', tag: '训练中', on: false, ph: { icon: '◐', label: '口型训练 72%', sub: '约 2 小时后完成', pct: 72 } },
  { name: 'm02-1.0', desc: '男装讲解 · 全身', tag: '待训练', on: false, ph: { icon: '+', label: '素材已上传', sub: '等待排期训练' } },
  { name: '自定义形象', desc: '上传素材自动训练', tag: '上传', on: false, ph: { icon: '↑', label: '上传新素材', sub: '3～5 分钟 · 绿幕 · 正面' } },
];

/* ---------------- 状态 ---------------- */
const state = {
  live: false,
  platforms: new Set(PLATFORMS.filter(p => p.on).map(p => p.id)),
  viewers: 0,
  viewerTarget: 0,
  likes: 0,
  comments: 0,
  gmv: 0,
  orders: 0,
  elapsed: 0,
  scriptIndex: 0,
  order: [],
  pos: 0,
  speaking: false,
  voiceName: 'm01b',
  voiceKind: 'sovits',
  browserVoice: '',
  rate: 1,
  pitch: 0,
  idleTimer: 0,
  lastInteract: Date.now(),
  loops: 0,
  broadcastSeq: 0,
  clips: {},
  job: null,
  clipPlaying: false,
  ttsPending: false,
  ttsAvailable: 'speechSynthesis' in window,
};

/* ---------------- 本地后端（可选） ----------------
   由 server.py 提供。没有后端时前端仍可独立运行，
   知识库检索 / 合规审核 / 开播会话自动回落到浏览器内实现。 */
const API = {
  online: false,
  info: null,
  async req(path, { method = 'GET', body = null, timeout = 2500 } = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(path, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      const ct = res.headers.get('content-type') || '';
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return ct.includes('json') ? await res.json() : res;
    } finally {
      clearTimeout(timer);
    }
  },
};

function setApiState(kind, text) {
  const el = $('#apiState');
  if (!el) return;
  el.classList.toggle('on', kind === 'on');
  el.classList.toggle('off', kind === 'off');
  el.title = text;
  el.querySelector('span').textContent = text;
}

async function probeBackend() {
  if (location.protocol === 'file:') {
    setApiState('off', '纯前端模式');
    addLog('以 file:// 打开，后端不可用；请用 start.bat 启动（含本地服务）', 'warn');
    return;
  }
  try {
    const h = await API.req('/api/health', { timeout: 1800 });
    if (!h || !h.ok) throw new Error('bad payload');
    API.online = true;
    API.info = h;
    setApiState('on', `后端已连接 · v${h.version}`);
    addLog(`本地后端已连接 · v${h.version} · 知识库 ${h.kb_entries} 条`, 'ok');
    const api = $('#svcApi');
    if (api) { api.textContent = `127.0.0.1 · 运行中`; api.classList.add('ok'); api.classList.remove('dim'); }
    const kb = $('#svcKb');
    if (kb) { kb.textContent = '服务端检索'; kb.classList.add('ok'); kb.classList.remove('dim'); }
    applyVoiceUi(h.tts, h.voice);
    if (h.voice && h.voice.available && !h.voice.ready) pollVoice();
  } catch (e) {
    API.online = false;
    setApiState('off', '纯前端模式');
    addLog('未检测到本地后端，已降级为纯前端模式（检索/审核在浏览器内完成）', 'warn');
  }
}
setTimeout(probeBackend, 0);

/* 音色状态 UI：克隆音色 / edge-tts / 浏览器 */
function applyVoiceUi(kind, info) {
  const badge = $('#voiceBadge');
  const desc = $('#voiceDesc');
  const svc = $('#svcTts');
  if (kind === 'sovits') {
    const ready = !info || info.ready !== false;
    if (badge) badge.textContent = ready ? '真实克隆' : '加载中';
    if (desc) desc.textContent = ready ? 'GPT-SoVITS v2 · m01b · 本地推理' : '克隆音色加载中 · 首次约 30 秒';
    setTtsFlag(ready ? '克隆音色 · 就绪' : '克隆音色加载中…', ready ? 'ok' : 'warn');
    if (svc) { svc.textContent = ready ? 'm01b · 本地推理' : 'm01b · 加载中'; svc.classList.toggle('ok', ready); svc.classList.remove('dim'); }
  } else if (kind === 'edge-tts') {
    if (badge) badge.textContent = 'edge-tts';
    if (desc) desc.textContent = '在线音色 · 服务端合成';
    setTtsFlag('edge-tts · 就绪', 'ok');
    if (svc) { svc.textContent = 'edge-tts'; svc.classList.add('ok'); svc.classList.remove('dim'); }
  } else {
    if (badge) badge.textContent = '浏览器音色';
    if (desc) desc.textContent = '未连接克隆服务 · 通用发音';
    setTtsFlag('浏览器朗读', 'warn');
    if (svc) { svc.textContent = '浏览器朗读'; svc.classList.remove('ok'); }
  }
}

let voicePollTimer = null;
async function pollVoice() {
  clearTimeout(voicePollTimer);
  if (!API.online) return;
  try {
    const st = await API.req('/api/tts/status');
    if (st.available && st.ready) {
      applyVoiceUi('sovits', st);
      const q = $('#qLatency');
      if (q && st.last_latency) q.textContent = st.last_latency.toFixed(1) + ' s';
      return;
    }
    if (st.available) { applyVoiceUi('sovits', st); voicePollTimer = setTimeout(pollVoice, 2500); return; }
    applyVoiceUi('browser');
  } catch (e) {
    voicePollTimer = setTimeout(pollVoice, 4000);
  }
}

/* 合规审核：优先服务端，失败回落本地规则 */
async function auditRemote(text) {
  if (API.online) {
    try {
      const r = await API.req('/api/audit', { method: 'POST', body: { text } });
      if (r && r.ok) return { text: r.clean, hit: r.hits || [] };
    } catch (e) { /* fall through */ }
  }
  return audit(text);
}

/* 知识库检索：优先服务端，失败回落本地 */
async function searchKb(q) {
  if (API.online) {
    try {
      const r = await API.req('/api/kb/search', { method: 'POST', body: { q, top_k: 3 } });
      if (r && r.hits && r.hits.length) {
        return r.hits.map(h => ({ doc: h.doc, snippet: h.snippet, answer: h.answer, score: h.score }));
      }
    } catch (e) { /* fall through */ }
  }
  return localKbHits(q);
}

function localKbHits(q) {
  const query = (q || '').toLowerCase();
  const scored = KB.map(item => {
    let s = 0;
    item.q.forEach(k => {
      if (query.includes(k.toLowerCase())) s += k.length >= 2 ? 3 : 2;
      if (k.toLowerCase().includes(query) && query.length >= 2) s += 2;
    });
    return { item, s };
  }).sort((a, b) => b.s - a.s);
  return scored.slice(0, 3).map(({ item, s }, i) => ({
    doc: item.doc,
    snippet: item.snippet,
    answer: item.a,
    score: s ? 0.98 - i * 0.07 : 0.72 - i * 0.06,
  }));
}


/* ---------------- 通用 UI ---------------- */
let toastTimer;
function toast(msg, warn = false) {
  let el = $('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.toggle('warn', warn);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

function nowStamp() {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/* ---------------- 导航 ---------------- */
function switchView(name, { hash = true } = {}) {
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
  if (name === 'data') drawCharts();
  if (hash && location.hash.slice(1) !== name) history.replaceState(null, '', '#' + name);
  $('.main').scrollTop = 0;
}
$$('.nav-item').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));
document.addEventListener('click', e => {
  const g = e.target.closest('[data-goto]');
  if (g) switchView(g.dataset.goto);
});

/* ---------------- 日志 ---------------- */
const logBox = $('#logBox');
function addLog(text, type = '') {
  const cls = { ok: 'g', warn: 'y', err: 'r' }[type] || '';
  const line = document.createElement('div');
  line.innerHTML = `<span class="t">[${nowStamp()}]</span> <span class="${cls}">${text}</span>`;
  logBox.appendChild(line);
  while (logBox.children.length > 80) logBox.firstChild.remove();
  logBox.scrollTop = logBox.scrollHeight;
}
addLog('控制台已启动 · 正在检测本地后端…');
addLog('演示形象加载完成', 'ok');
addLog('默认使用浏览器朗读，可接入本地语音引擎', 'ok');

/* ---------------- 平台 ---------------- */
const platGrid = $('#platGrid');
function renderPlatforms() {
  platGrid.innerHTML = PLATFORMS.map(p => `
    <button class="plat ${state.platforms.has(p.id) ? 'on' : ''}" data-plat="${p.id}" title="${p.name}">
      <i style="background:${p.color}"></i><span>${p.name}</span>
    </button>`).join('');
  $('#platCount').textContent = `${state.platforms.size} / ${PLATFORMS.length}`;
}
platGrid.addEventListener('click', e => {
  const b = e.target.closest('[data-plat]');
  if (!b) return;
  const id = b.dataset.plat;
  if (state.live) { toast('直播中无法修改平台，请先停止推流', true); return; }
  if (state.platforms.has(id)) {
    if (state.platforms.size === 1) { toast('至少保留一个开播平台', true); return; }
    state.platforms.delete(id);
  } else state.platforms.add(id);
  renderPlatforms();
  const names = PLATFORMS.filter(p => state.platforms.has(p.id)).map(p => p.name).join('/');
  $('#ctaSub').textContent = `${names} · 1 路 GPU`;
});
renderPlatforms();

/* 推流方式 */
$('#streamMode').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  $$('#streamMode button').forEach(x => x.classList.toggle('on', x === b));
  const notes = {
    partner: '自动唤起直播伴侣 · 窗口采集 720×1280',
    vcam: '输出到 OBS 虚拟摄像头 · 兼容任何推流工具',
    rtmp: '自定义 RTMP 地址 · 需填写推流码',
  };
  $('#streamNote').textContent = notes[b.dataset.v];
  addLog(`推流方式切换为 ${b.textContent}`);
});

/* ---------------- 话术队列 ---------------- */
const scriptList = $('#scriptList');
function renderScripts() {
  const inOrder = new Set(state.order || []);
  scriptList.innerHTML = SCRIPTS.map((s, i) => `
    <li data-i="${i}" class="${i === state.scriptIndex ? 'on' : ''}${inOrder.size && !inOrder.has(i) ? ' alt' : ''}">
      <b>${i + 1}. ${s.title} ${s.tip ? `<i>${s.tip}</i>` : ''}${state.clips[i] ? '<em class="lip">口型</em>' : ''}${inOrder.size && !inOrder.has(i) ? '<i>本轮备用</i>' : ''}<span class="dur">${Math.round(s.secs || estSec(s.text))}s</span></b>
      <p>${s.text}</p>
      <div class="prog"><i style="width:${i === state.scriptIndex && state.live ? '45%' : '0'}"></i></div>
    </li>`).join('');
  if (state.order.length) {
    state.order.forEach((idx, n) => {
      const li = scriptList.querySelector(`li[data-i="${idx}"]`);
      if (li) li.dataset.seq = n + 1;
    });
  }
  if (state.live) {
    const on = scriptList.querySelector('li.on');
    if (on) on.scrollIntoView({ block: 'nearest' });
  }
}
scriptList.addEventListener('click', e => {
  const li = e.target.closest('li');
  if (!li) return;
  const idx = +li.dataset.i;
  state.scriptIndex = idx;
  const p = state.order.indexOf(idx);
  if (p >= 0) state.pos = p;
  renderScripts();
  const s = SCRIPTS[state.scriptIndex];
  const txt = textOf(s);
  $('#bcText').value = txt;
  updateBcMeta();
  broadcast(txt, { speak: true, source: `手动切段 · ${s.title}` });
});
renderScripts();

/* ---------------- 话术库：多段长稿 + 变体轮换 ----------------
   data/scripts.json 与 data/products.json 配套。
   1) 同一 block 的多段 = 同一卖点的不同版本，每轮换一版，避免整段重复；
   2) 含 {{}} 的段落在播报时实时填充（时间 / 余量 / 在线人数）；
   3) 单轮 ≈ 18 分钟，实测语速 4.4 字/秒。 */
const SCRIPT_DB = { products: [], product: null };

function estSec(text) {
  const n = (text || '').replace(/\{\{[^}]+\}\}/g, '四个字').length;
  return n / RATE;
}

function textOf(s) {
  if (!s) return '';
  const t = s.text || '';
  if (t.indexOf('{{') < 0) return t;
  const now = new Date();
  const stock = Math.max(3, 37 - Math.floor(state.orders / 2));
  return t
    .replace(/\{\{time\}\}/g, `${now.getHours()}点${pad2(now.getMinutes())}分`)
    .replace(/\{\{stock\}\}/g, String(stock))
    .replace(/\{\{viewers\}\}/g, fmt(state.viewers));
}

function buildOrder(loop) {
  const byBlock = new Map();
  SCRIPTS.forEach((s, i) => {
    if (state.dynamicFill === false && (s.text || '').indexOf('{{') >= 0) return;
    const b = s.block == null ? i : s.block;
    if (!byBlock.has(b)) byBlock.set(b, []);
    byBlock.get(b).push(i);
  });
  return [...byBlock.keys()].sort((a, b) => a - b).map(b => {
    const c = byBlock.get(b);
    if (c.length === 1 || state.variantRotate === false) return c[0];
    return c[loop % c.length];
  });
}

function loopSeconds() {
  return state.order.reduce((n, i) => n + (SCRIPTS[i] ? SCRIPTS[i].secs : 0), 0);
}

function updateQueueMeta() {
  const secs = loopSeconds();
  const m = Math.floor(secs / 60);
  const s = Math.round(secs % 60);
  const meta = $('#queueMeta');
  if (meta) meta.textContent = `池 ${SCRIPTS.length} 段 · 单轮 ${state.order.length} 段 · ${m} 分 ${pad2(s)} 秒`;
  const d = $('#loopDur');
  if (d) d.textContent = `${m}分${pad2(s)}秒`;
}

function applyProduct(prod) {
  SCRIPT_DB.product = prod;
  SCRIPTS.length = 0;
  (prod.segments || []).forEach(s => SCRIPTS.push({ ...s, secs: estSec(s.text) }));
  state.loops = 0;
  state.pos = 0;
  state.order = buildOrder(0);
  state.scriptIndex = state.order[0] || 0;
  renderScripts();
  updateQueueMeta();
  if (typeof renderScriptTable === 'function') renderScriptTable();
  const el = $('#queueProd');
  if (el) el.textContent = `${prod.name} · ¥${prod.price}`;
  const lc = $('#loopCount');
  if (lc) lc.textContent = '0';
  const bc = $('#bcText');
  if (bc && SCRIPTS[state.scriptIndex]) { bc.value = textOf(SCRIPTS[state.scriptIndex]); updateBcMeta(); }
}

async function loadScriptLibrary() {
  try {
    const r = await fetch('data/scripts.json', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const db = await r.json();
    SCRIPT_DB.products = db.products || [];
    const prod = SCRIPT_DB.products.find(p => (p.segments || []).length);
    if (!prod) throw new Error('无可用话术');
    applyProduct(prod);
    refreshCoverage();
    const mins = (loopSeconds() / 60).toFixed(1);
    addLog(`话术库已载入 · ${prod.name} · ${prod.segments.length} 段 · 单轮 24 段 / 约 ${mins} 分钟`, 'ok');
    addLog('防重复机制已生效 · 变体按轮轮换 · 动态段实时填充', 'ok');
  } catch (e) {
    addLog(`话术库载入失败，保留内置 4 段：${e.message}`, 'warn');
  }
}
setTimeout(loadScriptLibrary, 0);

/* ---------------- 音色覆盖率：预生成结果的可见化 ----------------
   后端 pregen 把静态段提前合成进 .voice_cache，这里只负责把「已就绪 / 总段数」
   显示出来，并在缺段时允许一键后台补齐。缺的段开播时仍会现场合成，
   只是首句要多等十几秒 —— 所以不拦截，只提示。 */
let covTimer = null;
let covWasMissing = false;
let pregenBusy = false;

async function refreshCoverage() {
  clearTimeout(covTimer);
  if (!API.online) return;
  let r;
  try { r = await API.req('/api/tts/coverage'); } catch (e) { return; }
  if (!r || !r.ok) return;
  state.coverage = r;
  const box = $('#ttsCov'), num = $('#ttsCovNum');
  if (!box || !num) return;
  const pg = r.pregen || {};
  box.classList.remove('ok', 'warn', 'busy');

  if (pg.running) {
    box.classList.add('busy');
    num.textContent = `${pg.done}/${pg.total}`;
    box.title = `预生成中 · ${pg.current || ''}`
      + (pg.eta ? ` · 预计还需 ${Math.round(pg.eta)} 秒` : '');
    covTimer = setTimeout(refreshCoverage, 1500);
    return;
  }

  num.textContent = `${r.cached}/${r.total}`;
  if (r.missing) {
    box.classList.add('warn');
    box.title = `${r.missing} 段未预生成，点此补齐 · 约 ${Math.round(r.est_synth_secs)} 秒`;
    covWasMissing = true;
  } else {
    box.classList.add('ok');
    box.title = `${r.total} 段全部就绪（${r.dynamic} 段动态实时填充）· 开播零等待`;
    if (covWasMissing) {
      covWasMissing = false;
      toast('音色预生成完成 · 开播不再等待');
      addLog(`音色预生成完成 · ${r.cached}/${r.total} 段命中缓存`, 'ok');
    }
  }
}

async function startPregen() {
  if (pregenBusy) return;
  pregenBusy = true;
  try {
    const r = await API.req('/api/tts/pregen', {
      method: 'POST',
      body: { product: (SCRIPT_DB.product || {}).id },
    });
    if (r && r.started) {
      addLog('开始预生成音色缓存（后台）', 'ok');
      toast('已开始预生成，可先做别的事');
    } else if (r && r.already) {
      toast('预生成正在进行中');
    } else {
      toast('无法启动预生成：' + ((r && r.error) || '未知错误'), true);
    }
  } catch (e) {
    toast('预生成启动失败：' + e.message, true);
  }
  setTimeout(() => { pregenBusy = false; refreshCoverage(); }, 500);
}

(function bindCoverage() {
  const box = $('#ttsCov');
  if (!box) return;
  box.addEventListener('click', startPregen);
  box.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); startPregen(); }
  });
})();


$('#autoLoop').addEventListener('change', e => {
  state.autoLoop = e.target.checked;
  addLog(`话术自动轮播 ${e.target.checked ? '开启' : '关闭'}`);
});
state.autoLoop = true;

/* ---------------- 声音 ---------------- */
$('#rateRange').addEventListener('input', e => {
  state.rate = e.target.value / 100;
  $('#rateVal').textContent = state.rate.toFixed(2) + '×';
});
$('#pitchRange').addEventListener('input', e => {
  state.pitch = +e.target.value;
  $('#pitchVal').textContent = state.pitch > 0 ? '+' + state.pitch : state.pitch;
});
$('#btnVoicePreview').addEventListener('click', () => {
  broadcast('大家好，我是小云，今天给大家推荐这款二十四节气文创礼盒。', { speak: true, source: '音色试听' });
});

/* ---------------- 视频 ---------------- */
const video = $('#video');
video.muted = true;
const LOOP_SRC = ''; // 可替换为已授权的本地视频路径
if (LOOP_SRC) video.src = LOOP_SRC;

function loopMode() {
  state.clipPlaying = false;
  phone.classList.remove('gen');
  if (!LOOP_SRC) {
    if (video.hasAttribute('src')) { video.removeAttribute('src'); video.load(); }
    return;
  }
  if (!video.src.endsWith(LOOP_SRC)) {
    video.src = LOOP_SRC;
    video.loop = true;
    video.currentTime = 0;
    video.play().catch(() => {});
  }
}

function setClipMode(url) {
  phone.classList.add('gen');
  video.loop = false;
  video.src = url;
  video.currentTime = 0;
  video.play().catch(() => {});
}

function playVideo() {
  if (state.clipPlaying || !LOOP_SRC) return;
  video.currentTime = 0;
  const p = video.play();
  if (p && p.catch) p.catch(() => {});
}

video.addEventListener('ended', () => {
  if (!state.clipPlaying) return;
  state.clipPlaying = false;
  if (state.live && state.autoLoop) setTimeout(advanceScript, 400);
});
video.addEventListener('ended', () => {
  if (state.live || state.speaking) video.play().catch(() => {});
});

/* ---------------- TTS ---------------- */
let currentUtter = null;
let zhVoice = null;
function loadVoices() {
  if (!state.ttsAvailable) return;
  const vs = speechSynthesis.getVoices();
  if (!vs.length) return;
  const zh = vs.filter(v => /zh|Chinese/i.test(v.lang) || /Xiaoxiao|Huihui|Yaoyao|Kangkang|Yunxi|Yunyang/i.test(v.name));
  zhVoice = zh.find(v => /Xiaoxiao|Huihui|Yaoyao|Yunxi/i.test(v.name)) || zh[0] || null;
  if (zhVoice) addLog(`TTS 音色就绪 · ${zhVoice.name}`, 'ok');
}
if (state.ttsAvailable) {
  speechSynthesis.addEventListener('voiceschanged', loadVoices);
  loadVoices();
} else {
  $('#flagTTS').textContent = 'TTS 降级 · 字幕模式';
  $('#flagTTS').classList.add('warn');
}

let audioEl = null;
function cancelServerAudio() {
  if (audioEl) { try { audioEl.pause(); audioEl.currentTime = 0; } catch (e) {} audioEl = null; }
}
/* 切段/切来源时必须两条音轨一起停：只停 audio 会让浏览器朗读继续念，
   于是上一段的机器音和下一段的克隆音同时出声。 */
function stopAllAudio() {
  cancelServerAudio();
  try { speechSynthesis.cancel(); } catch (e) {}
  currentUtter = null;
}

/* ---------------- 克隆音色合成：串行 + 抢占 + 缓存 ----------------
   旧实现用 ttsBusy 直接 return null，上一段还在合成时下一段必然退回浏览器朗读，
   这是「两种音色同时播」的直接原因。改成：串行排队、新请求抢占旧请求、
   合成结果按「语速|文本」缓存，并在播当前段时预热下一段。 */
const ttsCache = new Map();
const TTS_CACHE_MAX = 8;
let ttsChain = Promise.resolve();
let activeTtsCtrl = null;
let ttsToken = 0;

function ttsKey(text) { return `${state.rate}|${text}`; }

function cacheTTS(key, url) {
  if (ttsCache.size >= TTS_CACHE_MAX) {
    const k = ttsCache.keys().next().value;
    const old = ttsCache.get(k);
    ttsCache.delete(k);
    if (old) { try { URL.revokeObjectURL(old); } catch (e) {} }
  }
  ttsCache.set(key, url);
}

async function ttsFetch(text) {
  const ctrl = new AbortController();
  activeTtsCtrl = ctrl;
  const timer = setTimeout(() => ctrl.abort(), 180000);   // 首次加载模型可能较久
  try {
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, speed: state.rate }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const url = URL.createObjectURL(await res.blob());
    cacheTTS(ttsKey(text), url);
    return url;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
    if (activeTtsCtrl === ctrl) activeTtsCtrl = null;
  }
}

/* 前台合成：抢占正在跑的旧请求，保证当前这段优先拿到音色 */
async function fetchVoice(text) {
  const key = ttsKey(text);
  if (ttsCache.has(key)) return ttsCache.get(key);
  ttsToken++;
  if (activeTtsCtrl) { try { activeTtsCtrl.abort(); } catch (e) {} activeTtsCtrl = null; }
  const my = ttsToken;
  const p = ttsChain.then(() => (my === ttsToken ? ttsFetch(text) : null));
  ttsChain = p.then(() => {}, () => {});
  return p;
}

/* 后台预热：不抢占当前请求，被更新的请求取代时自动放弃 */
function prefetchVoice(text) {
  if (!text) return;
  const key = ttsKey(text);
  if (ttsCache.has(key)) return;
  const my = ttsToken;
  const p = ttsChain.then(() => (my === ttsToken ? ttsFetch(text) : null));
  ttsChain = p.then(() => {}, () => {});
}

function loadAudio(url) {
  return new Promise(resolve => {
    const a = new Audio(url);
    let done = false;
    const fin = () => { if (!done) { done = true; resolve(a); } };
    a.addEventListener('loadedmetadata', fin);
    a.addEventListener('error', fin);
    setTimeout(fin, 3000);
  });
}

function setTtsFlag(text, kind) {
  const el = $('#flagTTS');
  if (!el) return;
  el.textContent = text;
  el.classList.remove('warn', 'ok');
  if (kind) el.classList.add(kind);
}

async function speakBrowser(text, { chunkCb, endCb } = {}) {
  if (!state.ttsAvailable) { endCb && endCb(); return; }
  try { speechSynthesis.cancel(); } catch (e) {}
  cancelServerAudio();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-CN';
  let pick = zhVoice;
  if (state.browserVoice) {
    const all = speechSynthesis.getVoices();
    pick = all.find(v => v.name.includes(state.browserVoice)) || pick;
  }
  if (pick) u.voice = pick;
  u.rate = state.rate;
  u.pitch = 1 + state.pitch / 100;
  u.volume = 1;
  currentUtter = u;
  const total = text.length;
  if (chunkCb) {
    u.onboundary = e => {
      if (typeof e.charIndex === 'number') chunkCb(e.charIndex / total);
    };
  }
  u.onend = () => { if (currentUtter === u) currentUtter = null; endCb && endCb(); };
  u.onerror = () => { if (currentUtter === u) currentUtter = null; endCb && endCb(); };
  speechSynthesis.speak(u);
}

/* ---------------- 字幕 / 播报 ---------------- */
const subtitleEl = $('#subtitle');
const subtitleText = $('#subtitleText');
let subtitleTimer = null;
let idleSubtitle = 'AI 数字人主播 · 画面与声音均由 AI 生成';

const BANNED_MAP = [
  ['包治百病', '口碑不错'],
  ['全网最低价', '很划算'],
  ['最低价', '很划算'],
  ['全网第一', '口碑很好'],
  ['最便宜', '很划算'],
  ['绝对', ''],
  ['包治', ''],
  ['第一品牌', '知名品牌'],
];
function audit(text) {
  if (!$('#swAudit').checked) return { text, hit: [] };
  let out = text;
  const hit = [];
  BANNED_MAP.forEach(([w, repl]) => {
    if (out.includes(w)) {
      hit.push(w);
      out = out.replaceAll(w, repl);
    }
  });
  out = out.replace(/[，,]{2,}/g, '，').replace(/^[，,\s]+|[，,\s]+$/g, '');
  return { text: out, hit };
}

function splitChunks(text) {
  const parts = text.split(/(?<=[，。！？、；])/).filter(Boolean);
  const chunks = [];
  let cur = '';
  for (const p of parts) {
    if ((cur + p).length > 26 && cur) { chunks.push(cur); cur = p; }
    else cur += p;
  }
  if (cur) chunks.push(cur);
  return chunks.length ? chunks : [text];
}

function updateBcMeta() {
  const t = $('#bcText').value.trim();
  const secs = t.length / 4.4;
  $('#bcMeta').textContent = `预计 ${secs.toFixed(1)} 秒 · ${t.length} 字`;
}
$('#bcText').addEventListener('input', updateBcMeta);
$('#btnFillDemo').addEventListener('click', () => {
  $('#bcText').value = textOf(pick(SCRIPTS));
  updateBcMeta();
});
$('#bcText').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    broadcast($('#bcText').value, { speak: true, source: '手动输入' });
  }
});
$('#btnBroadcast').addEventListener('click', () => {
  broadcast($('#bcText').value, { speak: true, source: '手动播报' });
});
$('#btnGenLips').addEventListener('click', generateClip);
$('#btnJobPlay').addEventListener('click', () => {
  if (state.job) playScriptClip(state.job.scriptIndex);
});
updateBcMeta();

function setSubtitle(text, live) {
  subtitleText.textContent = text;
  subtitleEl.classList.toggle('live', !!live);
}

async function broadcast(rawText, { speak: speakIt = true, source = '' } = {}) {
  const text = (rawText || '').trim();
  if (!text) { toast('请先输入要播报的文案', true); return; }

  const seq = ++state.broadcastSeq;
  const { text: safe, hit } = await auditRemote(text);
  if (seq !== state.broadcastSeq) return;
  if (hit.length) {
    $('#bcText').value = safe;
    updateBcMeta();
    addLog(`合规拦截：${hit.join('、')} → 已替换为安全话术`, 'warn');
    toast(`检测到违规表述「${hit[0]}」，已自动替换`, true);
    $('#flagAudit').classList.add('warn');
    $('#flagAudit').textContent = '合规检测 · 已替换';
    setTimeout(() => {
      $('#flagAudit').classList.remove('warn');
      $('#flagAudit').textContent = '合规检测';
    }, 4000);
  }

  stopAllAudio();
  if (state.clipPlaying || phone.classList.contains('gen')) loopMode();
  const chunks = splitChunks(safe);
  state.speaking = true;
  state.lastInteract = Date.now();
  if (source) addLog(`播报（${source}）· ${safe.length} 字 · ${chunks.length} 段`);
  addLog(`文本规范化 → TTS 流式合成中…`);

  clearInterval(subtitleTimer);
  setSubtitle(chunks[0], true);
  $('#voiceWave').classList.add('playing');
  playVideo();

  let idx = 0;
  let finished = false;

  function finish() {
    if (finished) return;
    finished = true;
    if (seq !== state.broadcastSeq) return;   // 已被新播报接管：别把新播报的状态清掉
    clearInterval(subtitleTimer);
    state.speaking = false;
    $('#voiceWave').classList.remove('playing');
    subtitleEl.classList.remove('live');
    state.lastInteract = Date.now();
  }

  // 1) 先拿到真实克隆音色的音频，再让字幕与音频同步推进
  let audioUrl = null;
  if (speakIt && state.voiceKind === 'sovits' && API.online && API.info && (API.info.tts === 'sovits' || API.info.tts === 'edge-tts')) {
    setTtsFlag('克隆音色合成中…', 'warn');
    state.ttsPending = true;
    audioUrl = await fetchVoice(safe);
    state.ttsPending = false;
    if (seq !== state.broadcastSeq) return;
    setTtsFlag(audioUrl ? '克隆音色 m01b' : '浏览器朗读', audioUrl ? 'ok' : 'warn');
  }

  // 合成失败先重试一次再降级，避免偶发错误把某一段变成浏览器音
  if (!audioUrl && seq === state.broadcastSeq) {
    setTtsFlag('合成失败 · 重试', 'warn');
    audioUrl = await fetchVoice(safe);
    if (seq !== state.broadcastSeq) return;
    setTtsFlag(audioUrl ? '克隆音色 m01b' : '浏览器朗读', audioUrl ? 'ok' : 'warn');
  }

  let durMs;
  if (audioUrl) {
    const audio = await loadAudio(audioUrl);
    if (seq !== state.broadcastSeq) return;
    // 双保险：放克隆音之前再掐一次浏览器朗读，避免两句叠在一起
    try { speechSynthesis.cancel(); } catch (e) {}
    cancelServerAudio();
    audioEl = audio;
    durMs = (isFinite(audio.duration) && audio.duration > 0.2 ? audio.duration : Math.max(1.6, safe.length / 4.4)) * 1000;
    audio.onended = finish;
    API.req('/api/tts/status').then(st => {
      const q = $('#qLatency');
      if (q && st && st.last_latency) q.textContent = Number(st.last_latency).toFixed(1) + ' s';
    }).catch(() => {});
    audio.play().catch(() => {});
    addLog(`克隆音色就绪 · ${(durMs / 1000).toFixed(1)}s · 口型驱动 25fps`, 'ok');
    // 播当前段时预热下一段，把「合成追不上播放」的等待挪到播放过程中
    prefetchVoice(nextScriptText());
  } else {
    durMs = Math.max(1600, (safe.length / 4.4) * 1000 / state.rate);
    if (speakIt && state.ttsAvailable) speakBrowser(safe);
    addLog('无克隆音色，回退浏览器朗读 · 字幕按时长推进', 'warn');
  }

  // 2) 字幕时钟（以音频时长为准）
  subtitleTimer = setInterval(() => {
    if (idx < chunks.length - 1) {
      idx++;
      setSubtitle(chunks[idx], true);
    } else {
      finish();
    }
  }, durMs / chunks.length);
}

/* ---------------- 口型片段：生成 / 播放 ---------------- */

function playScriptClip(idx) {
  const c = state.clips[idx];
  if (!c) return false;
  state.clipPlaying = true;
  state.speaking = false;
  state.lastInteract = Date.now();
  stopAllAudio();
  setClipMode(c.url);
  addLog(`播放已生成口型 · 第 ${idx + 1} 段 · ${(c.duration || 0).toFixed(1)}s`, 'ok');
  return true;
}

/* 下一段要播的文本（用于合成预热）；动态段含变量，跳过 */
function nextScriptText() {
  if (!state.order.length) return '';
  const n = state.pos + 1;
  const idx = n < state.order.length ? state.order[n] : state.order[0];
  const s = SCRIPTS[idx];
  if (!s) return '';
  if ((s.text || '').indexOf('{{') >= 0) return '';
  return textOf(s);
}

function advanceScript() {
  if (!state.order.length) {
    state.scriptIndex = (state.scriptIndex + 1) % SCRIPTS.length;
  } else {
    state.pos++;
    if (state.pos >= state.order.length) return newLoop();
    state.scriptIndex = state.order[state.pos];
  }
  renderScripts();
  const s = SCRIPTS[state.scriptIndex];
  if (!playScriptClip(state.scriptIndex)) {
    loopMode();
    broadcast(textOf(s), { speak: true, source: `第 ${state.pos + 1}/${state.order.length} 段 · ${s.title}` });
  }
}

/* 一轮结束：换一批变体、动态段重新填充，保证下一轮的开头与内容组合不同 */
function newLoop() {
  state.loops++;
  const lc = $('#loopCount');
  if (lc) lc.textContent = state.loops;
  state.pos = 0;
  state.order = buildOrder(state.loops);
  state.scriptIndex = state.order[0] || 0;
  renderScripts();
  updateQueueMeta();
  const s = SCRIPTS[state.scriptIndex];
  if (!playScriptClip(state.scriptIndex)) {
    loopMode();
    broadcast(textOf(s), { speak: true, source: `第 ${state.loops + 1} 轮开场 · ${s.title}` });
  }
  addLog(`进入第 ${state.loops + 1} 轮 · 变体已轮换 · 动态段重新填充`, 'ok');
}

function jobUI(job) {
  const row = $('#jobRow');
  if (!job) { row.classList.remove('show'); return; }
  row.classList.add('show');
  row.classList.toggle('err', job.status === 'error');
  $('#jobStage').textContent = job.status === 'error' ? '生成失败' : job.stage;
  $('#jobBar').style.width = (job.status === 'error' ? 100 : job.progress) + '%';
  $('#jobEta').textContent = job.status === 'done' ? (job.duration || 0).toFixed(1) + 's'
    : job.status === 'error' ? '查看日志'
    : job.eta ? '约 ' + job.eta + 's' : '—';
  $('#btnJobPlay').style.display = job.status === 'done' ? '' : 'none';
}

async function pollJob(job) {
  try {
    const r = await API.req(`/api/avatar/job/${job.id}`, { timeout: 8000 });
    if (!r || !r.ok) throw new Error('job lost');
    Object.assign(job, { status: r.status, stage: r.stage, progress: r.progress || 0, duration: r.duration, error: r.error });
    jobUI(job);
    if (r.status === 'done') {
      state.clips[job.scriptIndex] = { url: r.url, duration: r.duration || 0, text: job.text };
      renderScripts();
      addLog(`口型片段已就绪 · 第 ${job.scriptIndex + 1} 段 · ${(r.duration || 0).toFixed(1)}s · 共 ${r.elapsed}s`, 'ok');
      toast('新口型片段已生成');
      if (!state.speaking && !state.clipPlaying) playScriptClip(job.scriptIndex);
      return;
    }
    if (r.status === 'error') {
      addLog(`口型生成失败：${r.error || '未知错误'}`, 'err');
      toast('口型生成失败，请看运行日志', true);
      return;
    }
  } catch (e) {
    addLog(`口型任务状态获取失败：${e.message}`, 'warn');
    return;
  }
  setTimeout(() => pollJob(job), 2500);
}

async function generateClip() {
  const text = $('#bcText').value.trim();
  if (!text) { toast('请先输入文案', true); return; }
  if (!API.online) { toast('需要本地服务：双击 start.bat 再试', true); return; }
  if (state.job && (state.job.status === 'queued' || state.job.status === 'running')) {
    toast('上一段还在生成，请稍候', true);
    return;
  }
  const btn = $('#btnGenLips');
  btn.disabled = true;
  try {
    const r = await API.req('/api/avatar/generate', { method: 'POST', body: { text }, timeout: 8000 });
    if (!r || !r.ok) { toast(r && r.error ? r.error : '提交失败', true); return; }
    const eta = Math.round(25 + (text.length / 4.6) * 4.4);
    state.job = { id: r.id, scriptIndex: state.scriptIndex, text, status: 'queued', stage: '排队中', progress: 2, eta };
    jobUI(state.job);
    addLog(`已提交口型生成 · 第 ${state.scriptIndex + 1} 段 · ${text.length} 字 · 预计 ${eta}s`);
    pollJob(state.job);
  } catch (e) {
    toast('提交失败：' + e.message, true);
  } finally {
    btn.disabled = false;
  }
}

/* ---------------- 弹幕渲染 ---------------- */
const danmuLayer = $('#danmuLayer');
const feedDanmu = $('#feedDanmu');
const feedQa = $('#feedQa');

function pushDanmu(name, text, kind = '', badge = '') {
  // 手机浮层
  const el = document.createElement('div');
  el.className = 'dm ' + (kind === 'bot' ? 'bot' : kind === 'sys' ? 'sys' : '');
  // 手机浮层只显示前 28 字，完整内容看右侧弹幕流
  const short = text.length > 28 ? text.slice(0, 27) + '…' : text;
  el.innerHTML = `<b>${name}</b><span>${short}</span>`;
  danmuLayer.appendChild(el);
  while (danmuLayer.children.length > 7) danmuLayer.firstChild.remove();

  // 侧栏
  if (feedDanmu.querySelector('.feed-empty')) feedDanmu.innerHTML = '';
  const m = document.createElement('div');
  m.className = 'msg ' + (kind === 'bot' ? 'bot' : '');
  m.innerHTML = `
    <div class="msg-head">
      ${badge ? `<span class="badge ${badge === '粉丝团' ? 'fan' : badge === '新粉' ? 'new' : ''}">${badge}</span>` : ''}
      <b>${name}</b>
      <span>${nowStamp()}</span>
    </div>
    <div class="msg-text">${text}</div>`;
  feedDanmu.appendChild(m);
  while (feedDanmu.children.length > 60) feedDanmu.firstChild.remove();
  feedDanmu.scrollTop = feedDanmu.scrollHeight;

  state.comments++;
  $('#commentCount').textContent = fmt(state.comments);
}

function pushQa(user, q, answer, snippet, doc) {
  if (feedQa.querySelector('.feed-empty')) feedQa.innerHTML = '';
  const m = document.createElement('div');
  m.className = 'msg';
  m.innerHTML = `
    <div class="msg-head"><span class="badge">观众</span><b>${user}</b><span>${nowStamp()}</span></div>
    <div class="msg-text">${q}</div>
    <div class="msg-head" style="margin-top:4px"><span class="badge fan">命中</span><b>${doc}</b><span>相似度 0.${ri(78, 94)}</span></div>
    <div class="msg-text" style="color:var(--accent)">${answer}</div>`;
  feedQa.appendChild(m);
  feedQa.scrollTop = feedQa.scrollHeight;
}

/* ---------------- 知识库问答 ---------------- */
async function askQuestion(q, user = '观众') {
  const hits = await searchKb(q);
  const top = hits[0] || { doc: '商品详情.md', answer: '这个问题我记一下，稍后让客服给你详细说说。', score: 0.6 };
  const conf = Math.round((top.score > 1 ? top.score / 100 : top.score) * 100);

  if (feedQa.querySelector('.feed-empty')) feedQa.innerHTML = '';
  const m = document.createElement('div');
  m.className = 'msg';
  m.innerHTML = `
    <div class="msg-head"><span class="badge">提问</span><b>${user}</b><span>${nowStamp()}</span></div>
    <div class="msg-text">${q}</div>
    <div class="msg-head" style="margin-top:4px"><span class="badge fan">召回</span><b>${top.doc}</b><span>${conf}%</span></div>
    <div class="msg-text" style="color:var(--accent)">${top.answer}</div>`;
  feedQa.appendChild(m);
  feedQa.scrollTop = feedQa.scrollHeight;

  addLog(`弹幕命中知识库「${top.doc}」· 置信度 ${conf}%${API.online ? ' · 服务端检索' : ''}`, 'ok');
  setTimeout(() => {
    if (!$('#swReply').checked) return;
    pushDanmu('小云', top.answer, 'bot');
    // 话术正在播时不打断：抢播会让上一段音频被切掉，听起来像两句话打架
    if (state.speaking || state.ttsPending || state.clipPlaying) {
      addLog('正在播报话术，弹幕回复仅上屏、不打断音频', 'warn');
      return;
    }
    broadcast(top.answer, { speak: true, source: '弹幕回复' });
  }, 700);
}

$$('.chip.q').forEach(b => b.addEventListener('click', () => askQuestion(b.dataset.q, '模拟观众')));

/* ---------------- 开播 / 关播 ---------------- */
const phone = $('#phone');
const liveState = $('#liveState');
const btnLive = $('#btnLive');
const btnLiveText = $('#btnLiveText');
const btnStop = $('#btnStop');
const screenOff = $('#screenOff');

/* ---------------- 开播前置校验：音色克隆必须就绪 ----------------
   克隆音色没加载完就开播，第一段会退回浏览器朗读；等模型热起来之后
   后面几段又变成克隆音，两种音色混在同一场里，既难听也容易被判异常。 */
function voiceState() {
  if (!API.online) return { ok: true, mode: 'offline' };
  const info = API.info || {};
  const v = info.voice || {};
  if (info.tts === 'sovits') {
    if (v.ready) return { ok: true, mode: 'sovits' };
    if (v.available) return { ok: false, mode: 'loading', error: v.error };
    return { ok: false, mode: 'unavailable', error: v.error };
  }
  if (info.tts === 'edge-tts') return { ok: true, mode: 'edge' };
  return { ok: true, mode: 'browser' };
}

let gateTimer = null;
function stopGate() { if (gateTimer) { clearInterval(gateTimer); gateTimer = null; } }

function openVoiceGate(vs) {
  stopGate();
  const loading = vs.mode === 'loading';
  const html = `
    <p class="gate-lead">${loading
      ? '检测到 <b>m01b 克隆音色</b> 还在加载。这时开播，前几段会退回浏览器朗读，等模型热起来又切回克隆音，两种音色会撞在一起，所以先把开播拦住。'
      : '当前拿不到克隆音色服务，开播只能用浏览器朗读，音色会和设定不一致。'}</p>
    <div class="gate-row">
      <span class="gate-spin ${loading ? '' : 'off'}" id="gateSpin"></span>
      <div>
        <b id="gateTitle">${loading ? '音色模型加载中…' : '克隆音色不可用'}</b>
        <span id="gateSub">${loading ? '首次约 30–60 秒，就绪后这里自动解锁' : (vs.error || '检查 dh-demo 的 .venv_gsv 与显存占用')}</span>
      </div>
    </div>
    <p class="gate-note" id="gateNote">${loading ? '已等待 <b id="gateSec">0</b> 秒' : '模型：m01b-e15 + m01b_e20_s620'}</p>
    <div class="gate-actions">
      <button class="btn" id="gateClose">知道了</button>
      ${loading
        ? '<button class="btn primary" id="gateStart" disabled>等待音色就绪</button>'
        : '<button class="btn primary" id="gateForce">仍以浏览器朗读开播</button>'}
    </div>`;

  openModal('已阻止开播 · 音色克隆未就绪', html);

  const closeBtn = $('#gateClose');
  if (closeBtn) closeBtn.onclick = closeModal;
  const forceBtn = $('#gateForce');
  if (forceBtn) forceBtn.onclick = () => {
    closeModal();
    addLog('已跳过音色校验 · 本场使用浏览器朗读', 'warn');
    startLive(true);
  };

  const t0 = Date.now();
  const tick = async () => {
    const note = $('#gateNote');
    if (!note) { stopGate(); return; }          // 弹窗已关闭
    if (loading) {
      const sec = $('#gateSec');
      if (sec) sec.textContent = Math.round((Date.now() - t0) / 1000);
    }
    try {
      const st = await API.req('/api/tts/status', { timeout: 4000 });
      if (!st) return;
      if (st.available && st.ready) {
        stopGate();
        if (API.info) { API.info.tts = 'sovits'; API.info.voice = st; }
        applyVoiceUi('sovits', st);
        const title = $('#gateTitle');
        const sub = $('#gateSub');
        const spin = $('#gateSpin');
        if (title) title.textContent = '音色已就绪 · m01b';
        if (sub) sub.textContent = '模型已加载完成，可以开播了';
        if (spin) spin.classList.add('done');
        note.innerHTML = `等待 ${Math.round((Date.now() - t0) / 1000)} 秒后加载完成`;
        const btn = $('#gateStart');
        if (btn) {
          btn.disabled = false;
          btn.textContent = '立即开播';
          btn.onclick = () => { closeModal(); startLive(); };
        }
        addLog('克隆音色已就绪 · 开播已解锁', 'ok');
      } else if (!st.available) {
        stopGate();
        openVoiceGate({ mode: 'unavailable', error: st.error });
      }
    } catch (e) { /* 后端短暂无响应时继续轮询 */ }
  };
  if (loading) {
    gateTimer = setInterval(tick, 2000);
    tick();
  }
}

function startLive(force = false) {
  if (state.live) return;
  if (!state.platforms.size) { toast('请先选择开播平台', true); return; }
  const vs = voiceState();
  if (!vs.ok && !force) {
    addLog('开播被拦截 · 音色克隆尚未就绪', 'warn');
    openVoiceGate(vs);
    return;
  }
  const cov = state.coverage;
  if (cov && cov.missing > 0) {
    addLog(`音色还有 ${cov.missing} 段未预生成，首段将现场合成（约 ${Math.round(cov.est_synth_secs)} 秒）`, 'warn');
  }
  state.live = true;
  state.elapsed = 0;
  state.viewers = ri(8, 20);
  state.viewerTarget = ri(240, 400);
  state.gmv = 0;
  state.orders = 0;

  phone.classList.add('live');
  liveState.classList.add('on');
  liveState.querySelector('span').textContent = '直播中';
  btnLive.classList.add('on');
  btnLiveText.textContent = '停止直播';
  btnStop.style.display = '';
  screenOff.classList.add('hide');

  const names = PLATFORMS.filter(p => state.platforms.has(p.id)).map(p => p.name).join('、');
  addLog(`开始推流 → ${names}`, 'ok');
  addLog('本地演示模式 · 未连接外部平台', 'ok');
  addLog(`画面采集 720×1280 · ${$('#selFps').value} · ${$('#selBitrate').value}`, 'ok');
  addLog('无人直播已启动 · 话术队列循环中', 'ok');

  pushDanmu('系统', '模拟直播已开始 · 仅供本地预览', 'sys');
  playVideo();

  if (API.online) {
    API.req('/api/live/start', { method: 'POST', body: { platforms: [...state.platforms] } })
      .then(r => {
        if (r && r.ok) {
          addLog(`推流地址 ${r.stream_url}`, 'ok');
          const push = $('#svcPush');
          if (push) { push.textContent = '推流中 · 0 丢帧'; push.classList.add('ok'); push.classList.remove('dim'); }
        }
      })
      .catch(() => addLog('后端开播接口不可达，仅本地预览', 'warn'));
  }
  state.lastInteract = Date.now();

  // 首段开场（每场从当前商品的第 1 段起，动态段按开播时间填充）
  setTimeout(() => {
    if (state.order.length) { state.pos = 0; state.scriptIndex = state.order[0]; }
    renderScripts();
    const s = SCRIPTS[state.scriptIndex];
    broadcast(textOf(s), { speak: true, source: `开场 1/${state.order.length || SCRIPTS.length}` });
  }, 900);

  toast('直播已开始，推流正常');
}

function stopLive() {
  if (!state.live) return;
  state.live = false;
  phone.classList.remove('live');
  liveState.classList.remove('on');
  liveState.querySelector('span').textContent = '未开播';
  btnLive.classList.remove('on');
  btnLiveText.textContent = '开始直播';
  btnStop.style.display = 'none';
  screenOff.classList.remove('hide');
  state.clipPlaying = false;
  video.pause();
  state.broadcastSeq++;
  stopAllAudio();
  $('#voiceWave').classList.remove('playing');
  state.speaking = false;
  state.ttsPending = false;

  if (API.online) API.req('/api/live/stop', { method: 'POST', body: {} }).catch(() => {});
  const push = $('#svcPush');
  if (push) { push.textContent = '待开播'; push.classList.remove('ok'); push.classList.add('dim'); }

  addLog('收到停止指令 · 关闭推流', 'warn');
  addLog('直播伴侣已关播 · 推流连接已断开', 'warn');
  pushDanmu('系统', '直播已结束', 'sys');
  toast('直播已停止');
}

btnLive.addEventListener('click', () => state.live ? stopLive() : startLive());
btnStop.addEventListener('click', stopLive);

/* ---------------- 直播运行时钟 ---------------- */
let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = (now - lastTick) / 1000;
  lastTick = now;

  if (state.live) {
    state.elapsed += dt;
    // 人气爬升
    state.viewerTarget += rand(0.4, 2.6);
    state.viewers += (state.viewerTarget - state.viewers) * 0.06 + rand(-1.2, 2.4);
    state.viewers = Math.max(0, state.viewers);
    // 点赞
    state.likes += rand(1.2, 6.5) * ($('#btnLike').classList.contains('liked') ? 1.3 : 1);
    // 成交
    if (Math.random() < 0.22) {
      state.orders++;
      state.gmv += 128 * (Math.random() < 0.25 ? 2 : 1);
      addLog(`新订单 · 二十四节气文创礼盒 · 累计 ¥${fmt(state.gmv)}`, 'ok');
    }
    // 推流指标
    $('#psuFps').textContent = ri(24, 25);
    $('#psuBit').textContent = (4 + rand(-0.12, 0.12)).toFixed(2) + ' Mbps';
    $('#psuDrop').textContent = (Math.random() * 0.15).toFixed(1) + '%';
    $('#gpuVal').textContent = ri(52, 71) + '%';
    $('#gpuBar').style.width = parseInt($('#gpuVal').textContent) + '%';
    $('#netVal').textContent = ri(22, 46) + 'ms';

    // 直播时长
    const sec = Math.floor(state.elapsed);
    liveState.querySelector('span').textContent =
      `直播中 · ${pad2(Math.floor(sec / 3600))}:${pad2(Math.floor(sec / 60) % 60)}:${pad2(sec % 60)}`;

    // 标题栏在线数
    $('#viewers').textContent = fmt(state.viewers);
    $('#likeTop').textContent = fmt(state.likes);
    $('#likeCount').textContent = fmt(state.likes);
    $('#statOnline').textContent = fmt(state.viewers);
    $('#statLike').textContent = fmt(state.likes);
    $('#statGmv').textContent = '¥' + fmt(state.gmv);

    // 进度条
    const li = scriptList.querySelector('li.on .prog i');
    if (li) li.style.width = clamp((((state.pos + 1) / (state.order.length || SCRIPTS.length)) * 100), 0, 100) + '%';

    // 自动轮播（合成本身不算空闲，避免语音还没出来就跳下一段）
    if (state.autoLoop && !state.speaking && !state.clipPlaying && !state.ttsPending && now - state.lastInteract > 13000) {
      advanceScript();
    }
  } else {
    $('#psuFps').textContent = '0';
    $('#psuBit').textContent = '0';
    $('#psuDrop').textContent = '0.0%';
  }
}, 1000);

/* ---------------- 弹幕引擎 ---------------- */
setInterval(() => {
  if (!state.live) return;
  if (Math.random() < 0.55) {
    const [name, text, badge] = pick(DANMU_POOL);
    const badgeName = badge === 'fan' ? '粉丝团' : badge === 'new' ? '新粉' : '';
    pushDanmu(name, text, '', badgeName);

    // 一定概率把普通弹幕升级成提问
    if (Math.random() < 0.28) {
      const q = pick(QUESTIONS);
      setTimeout(() => askQuestion(q, name), ri(900, 2200));
    }
  }
}, 2600);

/* 冷场兜底 */
setInterval(() => {
  if (!state.live || state.speaking) return;
  if (!$('#swIdle').checked) return;
  if (Date.now() - state.lastInteract > 20000) {
    broadcast('新进来的家人先点个关注，一号链接还有最后三十单赠品，手慢就没了。', { speak: true, source: '冷场兜底' });
  }
}, 5000);

/* ---------------- 预览交互 ---------------- */
$('#btnLike').addEventListener('click', () => {
  state.likes += ri(3, 9);
  $('#btnLike').classList.add('liked');
  $('#likeCount').textContent = fmt(state.likes);
  $('#likeTop').textContent = fmt(state.likes);
  setTimeout(() => $('#btnLike').classList.remove('liked'), 500);
});
$('#btnComment').addEventListener('click', () => {
  $('.side-tabs button[data-tab="danmu"]').click();
});
$('#cartBubble').addEventListener('click', () => {
  $('#productFloat').classList.toggle('show');
});
$('#productFloat').addEventListener('click', () => {
  toast('演示环境：跳转商品详情');
});
$('#btnGrid').addEventListener('click', () => {
  $('#safeArea').classList.toggle('show');
});
$('#btnThumbPlay').addEventListener('click', () => {
  openModal('形象预览 · m01-3.1', `
    <img src="assets/host.svg" alt="数字人演示形象" style="display:block;max-height:52vh;max-width:100%;margin:auto;border-radius:10px">
    <p>当前为静态示意形象。可在本地接入已授权的口型视频。</p>
  `);
});

/* 侧栏 tabs */
$$('.side-tabs button').forEach(b => b.addEventListener('click', () => {
  $$('.side-tabs button').forEach(x => x.classList.toggle('on', x === b));
  $$('.tab-pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + b.dataset.tab));
}));

/* ---------------- 弹窗 ---------------- */
const modal = $('#modal');
function openModal(title, html) {
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = html;
  modal.classList.add('show');
}
function closeModal() {
  modal.classList.remove('show');
  if (typeof stopGate === 'function') stopGate();
  const v = $('#modalBody video');
  if (v) v.pause();
}
$('#modalClose').addEventListener('click', closeModal);
modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeModal();
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'l') { e.preventDefault(); state.live ? stopLive() : startLive(); }
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); stopLive(); }
});

const ABOUT_HTML = `
  <p>这是一个<strong>功能级逆向演示</strong>：根据参考平台（数字人直播客户端）暴露的模块与界面文案，重建了「形象 → 声音 → 话术 → 开播 → 弹幕互动 → 数据」的完整操作闭环。UI 与交互可真实点击，推理部分用浏览器能力与成片素材模拟。</p>
  <h4>功能对照</h4>
  <table>
    <tr><th style="width:130px">参考平台模块</th><th>本 Demo 实现</th><th style="width:150px">真实落地对应</th></tr>
    <tr><td>模特 / 数字人系统</td><td>形象资产卡、素材规范校验、训练流水线、形象预览</td><td>MuseTalk + landmarks</td></tr>
    <tr><td>声音模块 / 音色转换</td><td>克隆音色卡、语速音调、多语言、文本规范化</td><td>GPT-SoVITS v2</td></tr>
    <tr><td>话术识别 / 碎片化音频</td><td>话术分段队列、无限循环、冷场兜底、违规替换</td><td>流式 TTS + 切片</td></tr>
    <tr><td>开播控制台 / 直播伴侣</td><td>多平台选择、推流方式、码率帧率、一键开播/急停</td><td>伴侣自动化 + RTMP</td></tr>
    <tr><td>弹幕</td><td>实时弹幕流、观众提问、知识库召回 + 自动播报</td><td>弹幕采集 + RAG</td></tr>
    <tr><td>导入商品 / 小黄车</td><td>商品橱窗、小黄车浮层、讲解绑定与弹窗时机</td><td>平台商品 API</td></tr>
    <tr><td>云算力</td><td>顶栏算力占用、推流帧率/码率/丢帧看板</td><td>本地 GPU 监控</td></tr>
    <tr><td>违规截图 / 合规</td><td>敏感词拦截替换、AI 标识常显、授权项校验</td><td>审核 + 报备</td></tr>
  </table>
  <h4>前端 / 后端分工</h4>
  <p>前端是纯静态页面（<code>index.html + styles.css + app.js</code>），可直接双击打开；启动 <code>server.py</code> 后会多出 5 个接口：</p>
  <table>
    <tr><th style="width:170px">接口</th><th>作用</th></tr>
    <tr><td><code>GET /api/health</code></td><td>健康检查、版本、TTS 能力</td></tr>
    <tr><td><code>POST /api/kb/search</code></td><td>服务端知识库检索，返回 Top-K 与置信度</td></tr>
    <tr><td><code>POST /api/audit</code></td><td>敏感词替换，返回清洗后文案与命中词</td></tr>
    <tr><td><code>POST /api/live/start|stop</code></td><td>开播会话与推流地址（内存态）</td></tr>
    <tr><td><code>POST /api/tts</code></td><td>装了 edge-tts 时返回真实语音，否则 501</td></tr>
  </table>
  <p>没有后端时，检索、审核、开播都会在浏览器内完成，界面功能不受影响（顶栏会显示「纯前端模式」）。</p>
  <h4>音色：真的用了成片那套克隆音色</h4>
  <p>播报走本地 GPT-SoVITS 推理：<code>m01b-e15.ckpt + m01b_e20_s620.pth</code>，参考音 <code>m01-3.1/ext/voice/refer.wav</code>，
  与生成 <code>demo_final.mp4</code> 时用的是同一套权重和参考音频；合成后再套成片同款 EQ 链，频谱重心 1715Hz vs 成片 1689Hz。</p>
  <p>首次启动需要把模型加载进显存（约 20 秒），之后单句合成 2~4 秒，重复文本直接读缓存。服务不可用时才回退浏览器朗读，卡片会如实标注「浏览器音色」。</p>
  <h4>素材与模拟边界</h4>
  <p>数字人画面来自 <code>demo_final.mp4</code>（720×1280 / 25fps / 9.7s，MuseTalk 口型 + 抠像合成），已裁掉原字幕，由控制台实时叠加新字幕。</p>
  <h4>合规</h4>
  <p>画面持续显示「AI 生成 · 虚拟主播」；敏感词实时替换；肖像与声音需取得授权后方可用于真实直播。</p>
`;

$('#btnAbout').addEventListener('click', () => openModal('关于本 Demo · 功能对照', ABOUT_HTML));
$('#btnAbout2').addEventListener('click', () => openModal('关于本 Demo · 功能对照', ABOUT_HTML));

/* ---------------- 其它页面渲染 ---------------- */
// 模特
function renderModels() {
  $('#modelGrid').innerHTML = MODELS.map((m, i) => `
  <div class="card model">
    <div class="m-thumb ${m.img ? '' : 'no'}">
      ${m.img
        ? `<img src="${m.img}" alt="${m.name}" />`
        : `<div class="ph">
             <div class="ph-icon">${m.ph.icon}</div>
             <b>${m.ph.label}</b>
             <span>${m.ph.sub}</span>
             ${m.ph.pct ? `<div class="ph-prog"><i style="width:${m.ph.pct}%"></i></div>` : ''}
           </div>`}
      <span class="m-tag ${m.on ? 'on' : ''}">${m.tag}</span>
    </div>
    <div class="m-body">
      <b>${m.name}</b>
      <p>${m.desc}</p>
      <div class="m-stat"><span>${m.img ? '720×1280 · 25fps' : '—'}</span><span>${m.on ? '口型 42ms' : '未部署'}</span></div>
    </div>
  </div>`).join('');
}
renderModels();

// 声音卡
const voiceGrid = $('#voiceGrid');
function renderVoices() {
  voiceGrid.innerHTML = VOICES.map((v, i) => `
    <div class="card voice-card ${v.on ? 'on' : ''}" data-voice="${i}">
      <div class="vc-top"><b>${v.name}</b><span class="tiny">${v.lang}</span></div>
      <div class="vc-wave">${Array.from({ length: 22 }, (_, k) => `<i style="height:${18 + Math.abs(Math.sin(k * 1.3 + i)) * 74}%"></i>`).join('')}</div>
      <div class="vc-meta"><span>${v.desc}</span><span>${v.kind === 'sovits' ? '克隆' : '系统'}</span></div>
      <div class="vc-actions"><button class="mini-btn" data-try="${i}">试听</button><button class="mini-btn" data-use="${i}">使用</button></div>
    </div>`).join('');
}
renderVoices();
voiceGrid.addEventListener('click', e => {
  const t = e.target.closest('[data-try]');
  const u = e.target.closest('[data-use]');
  if (t) {
    broadcast('这是音色试听，今天这款礼盒直播间到手价一百二十八。', { speak: true, source: '音色试听' });
    addLog(`试听音色 · ${VOICES[+t.dataset.try].name}`);
  }
  if (u) {
    VOICES.forEach((v, i) => v.on = i === +u.dataset.use);
    renderVoices();
    const v = VOICES[+u.dataset.use];
    state.voiceName = v.name;
    state.voiceKind = v.kind || 'sovits';
    state.browserVoice = v.sys || '';
    const nameEl = $('#voiceName');
    if (nameEl) nameEl.textContent = v.name;
    if (state.voiceKind === 'browser') {
      const badge = $('#voiceBadge');
      if (badge) badge.textContent = '系统音色';
      setTtsFlag('浏览器朗读', 'warn');
      toast(`当前音色：${v.name}（浏览器发音）`);
    } else {
      const badge = $('#voiceBadge');
      if (badge) badge.textContent = '真实克隆';
      setTtsFlag('克隆音色 · 就绪', 'ok');
      toast(`当前音色：${v.name}（本地克隆）`);
    }
  }
});

// 克隆流程
let cloning = false;
$('#btnClone').addEventListener('click', () => {
  if (cloning) return;
  cloning = true;
  const rows = $$('#cloneProgress .cp-row');
  const bar = $('#cloneBar');
  rows.forEach(r => r.querySelector('b').textContent = '—');
  bar.style.width = '0%';
  const steps = [
    ['降噪 · -51dB', 18],
    ['逐字稿 · 8.2s', 42],
    ['s2 训练 20 epoch', 78],
    ['CER 0.094 通过', 100],
  ];
  steps.forEach(([label, pct], i) => {
    setTimeout(() => {
      rows[i].querySelector('b').textContent = label;
      rows[i].querySelector('b').classList.add('ok');
      bar.style.width = pct + '%';
      addLog(`音色克隆 · ${label}`, 'ok');
      if (i === steps.length - 1) {
        cloning = false;
        VOICES.push({ name: '新克隆音色', desc: '来自本地上传 · 女声', lang: '中文', on: false });
        renderVoices();
        toast('音色克隆完成，已加入音色库');
      }
    }, 700 + i * 900);
  });
});

// 话术表
function renderScriptTable() {
  $('#scriptTable').innerHTML = SCRIPTS.map((s, i) => `
    <tr>
      <td class="mono dim">${i + 1}</td>
      <td>${s.title}${s.tip ? ` <i>${s.tip}</i>` : ''}${state.clips[i] ? ' <em class="lip">口型</em>' : ''}</td>
      <td class="mono">${s.text.length}</td>
      <td class="mono">${(s.secs || s.text.length / 4.4).toFixed(0)}s</td>
      <td><span class="pill ${state.order.indexOf(i) === 0 ? 'ok' : ''}">${state.order.indexOf(i) === 0 ? '循环中' : '就绪'}</span></td>
      <td><button class="mini-btn" data-script="${i}">立即播报</button></td>
    </tr>`).join('');
}
renderScriptTable();
$('#scriptTable').addEventListener('click', e => {
  const b = e.target.closest('[data-script]');
  if (!b) return;
  const s = SCRIPTS[+b.dataset.script];
  $('#bcText').value = textOf(s);
  updateBcMeta();
  broadcast(s.text, { speak: true, source: '话术库' });
});

// 知识库
function renderDocs() {
  $('#docList').innerHTML = DOCS.map(d => `
    <li>
      <div class="doc-ico"><svg viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/></svg></div>
      <div class="doc-info"><b>${d.name}</b><span>${d.size} · 向量已更新</span></div>
      <span class="doc-n mono">${d.chunks}</span>
    </li>`).join('');
  $('#kbMeta').textContent = `${DOCS.length} 篇 · ${DOCS.reduce((a, b) => a + b.chunks, 0)} 切片`;
}
renderDocs();

async function kbSearch() {
  const q = $('#kbQuery').value.trim();
  if (!q) return;
  const btn = $('#btnKbSearch');
  btn.disabled = true;
  const hits = await searchKb(q);
  btn.disabled = false;

  if (!hits.length) {
    $('#kbResults').innerHTML = `<div class="feed-empty">没有命中切片，建议补充文档或调低相似度阈值</div>`;
    addLog(`知识库检索「${q}」· 未命中`, 'warn');
    return;
  }
  $('#kbResults').innerHTML = hits.map(h => {
    const conf = h.score > 1 ? h.score / 100 : h.score;
    return `
      <div class="hit">
        <div class="hit-top"><b>${h.doc}</b><span>相似度 ${(conf * 100).toFixed(1)}%</span></div>
        <p>${h.snippet}</p>
        <div class="score"><i style="width:${(conf * 100).toFixed(1)}%"></i></div>
      </div>`;
  }).join('');
  addLog(`知识库检索「${q}」· 命中 ${hits.length} 条${API.online ? ' · 服务端' : ' · 浏览器内'}`);
}
$('#btnKbSearch').addEventListener('click', kbSearch);
$('#kbQuery').addEventListener('keydown', e => { if (e.key === 'Enter') kbSearch(); });

// 商品
const GOODS_ICONS = {
  gift: '<svg viewBox="0 0 24 24"><path d="M4 11h16v9H4z"/><path d="M3 7h18v4H3zM12 7v13"/><path d="M12 7c-2.4 0-4-1-4-2.4C8 3.6 8.8 3 9.7 3c1.6 0 2.3 2.4 2.3 4zm0 0c2.4 0 4-1 4-2.4 0-1-0.8-1.6-1.7-1.6-1.6 0-2.3 2.4-2.3 4z"/></svg>',
  bookmark: '<svg viewBox="0 0 24 24"><path d="M7 3h10v18l-5-4-5 4z"/><path d="M10 8h4"/></svg>',
  bag: '<svg viewBox="0 0 24 24"><path d="M5 8h14l-1.4 12H6.4z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/><path d="M9.5 12.5c.6.8 1.5 1.2 2.5 1.2s1.9-.4 2.5-1.2"/></svg>',
  book: '<svg viewBox="0 0 24 24"><path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v18H6.5A1.5 1.5 0 0 1 5 19.5z"/><path d="M9 7h6M9 11h4"/></svg>',
};
function renderGoods() {
  $('#goodsGrid').innerHTML = GOODS.map(g => `
    <div class="card goods-card">
      <div class="g-img">${GOODS_ICONS[g.icon] || GOODS_ICONS.gift}</div>
      <b>${g.name}</b>
      <div class="g-price">${g.price ? '¥' + g.price : '赠品'}</div>
      <div class="g-meta"><span>已售 ${fmt(g.sold)}</span><span>${g.tag}</span></div>
    </div>`).join('');
}
renderGoods();

/* ---------------- 图表 ---------------- */
function setupCanvas(cv) {
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth, h = cv.clientHeight || 220;
  cv.width = w * dpr; cv.height = h * dpr;
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

const RANGE_DATA = {
  7: {
    line: [820, 1040, 960, 1280, 1520, 1360, 1842],
    labels: ['11-10', '11-11', '11-12', '11-13', '11-14', '11-15', '11-16'],
    bars: [{ n: '抖音', v: 18240, c: '#fe2c55' }, { n: '视频号', v: 12760, c: '#22c55e' },
           { n: '小红书', v: 5120, c: '#ff2442' }, { n: '快手', v: 2300, c: '#ff7a00' }],
  },
  30: {
    line: [620, 780, 910, 1180, 1040, 1320, 1601],
    labels: ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7'],
    bars: [{ n: '抖音', v: 62400, c: '#fe2c55' }, { n: '视频号', v: 38200, c: '#22c55e' },
           { n: '小红书', v: 19800, c: '#ff2442' }, { n: '快手', v: 8600, c: '#ff7a00' }],
  },
  live: {
    line: [120, 260, 410, 680, 920, 1180, 1420],
    labels: ['0m', '10m', '20m', '30m', '40m', '50m', '60m'],
    bars: [{ n: '抖音', v: 4820, c: '#fe2c55' }, { n: '视频号', v: 1820, c: '#22c55e' },
           { n: '小红书', v: 960, c: '#ff2442' }, { n: '快手', v: 380, c: '#ff7a00' }],
  },
};

function drawCharts() {
  requestAnimationFrame(() => {
    const line = $('#chartLine');
    if (line && line.clientWidth) {
      const { ctx, w, h } = setupCanvas(line);
      const ds = RANGE_DATA[state.range || 7] || RANGE_DATA[7];
      const data = ds.line;
      const labels = ds.labels;
      const padL = 38, padB = 24, padT = 12, padR = 8;
      const max = 2000, min = 0;
      const x = i => padL + (i / (data.length - 1)) * (w - padL - padR);
      const y = v => padT + (1 - (v - min) / (max - min)) * (h - padT - padB);

      ctx.strokeStyle = 'rgba(255,255,255,.06)';
      ctx.lineWidth = 1;
      ctx.font = '9px Consolas, monospace';
      ctx.fillStyle = 'rgba(255,255,255,.3)';
      for (let g = 0; g <= 4; g++) {
        const val = (max / 4) * g;
        const yy = y(val);
        ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(w - padR, yy); ctx.stroke();
        ctx.fillText(String(val), 6, yy + 3);
      }
      labels.forEach((l, i) => {
        ctx.fillStyle = 'rgba(255,255,255,.28)';
        const lw = ctx.measureText(l).width;
        let lx = x(i) - lw / 2;
        if (i === labels.length - 1) lx = Math.min(lx, w - padR - lw);
        ctx.fillText(l, lx, h - 8);
      });

      const grad = ctx.createLinearGradient(0, padT, 0, h - padB);
      grad.addColorStop(0, 'rgba(240,180,95,.34)');
      grad.addColorStop(1, 'rgba(240,180,95,0)');
      ctx.beginPath();
      ctx.moveTo(x(0), y(data[0]));
      data.forEach((v, i) => ctx.lineTo(x(i), y(v)));
      ctx.lineTo(x(data.length - 1), h - padB);
      ctx.lineTo(x(0), h - padB);
      ctx.closePath();
      ctx.fillStyle = grad; ctx.fill();

      ctx.beginPath();
      data.forEach((v, i) => i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v)));
      ctx.strokeStyle = '#f0b45f'; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();

      data.forEach((v, i) => {
        ctx.beginPath(); ctx.arc(x(i), y(v), 2.8, 0, Math.PI * 2);
        ctx.fillStyle = '#0f1219'; ctx.fill();
        ctx.strokeStyle = '#f0b45f'; ctx.lineWidth = 1.8; ctx.stroke();
      });
    }

    const bars = $('#chartBars');
    if (bars && bars.clientWidth) {
      const { ctx, w, h } = setupCanvas(bars);
      const items = (RANGE_DATA[state.range || 7] || RANGE_DATA[7]).bars;
      const padL = 34, padB = 22, padT = 12;
      const max = Math.max(...items.map(i => i.v)) * 1.15;
      const bw = (w - padL - 12) / items.length;
      ctx.font = '9px Consolas, monospace';
      items.forEach((it, i) => {
        const bh = ((h - padT - padB) * it.v) / max;
        const bx = padL + i * bw + bw * 0.24;
        const bwid = bw * 0.52;
        const by = h - padB - bh;
        ctx.fillStyle = 'rgba(255,255,255,.035)';
        ctx.fillRect(bx, padT, bwid, h - padB - padT);
        ctx.fillStyle = it.c;
        ctx.beginPath();
        ctx.roundRect(bx, by, bwid, bh, [4, 4, 0, 0]);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.4)';
        ctx.fillText(it.n, bx - 2, h - 6);
        ctx.fillStyle = 'rgba(255,255,255,.55)';
        ctx.fillText('¥' + (it.v / 1000).toFixed(1) + 'k', bx - 2, by - 5);
      });
      ctx.strokeStyle = 'rgba(255,255,255,.06)';
      ctx.beginPath(); ctx.moveTo(padL, h - padB); ctx.lineTo(w - 4, h - padB); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.28)';
      ctx.fillText('GMV', 4, 12);
    }
  });
}
window.addEventListener('resize', () => {
  if ($('#view-data').classList.contains('active')) drawCharts();
});

/* ---------------- 首屏模拟 ---------------- */
setTimeout(() => {
  addLog('等待开播指令 · 平台已选择 3 个', 'warn');
  // ?autolive=1 可直接进入直播态（演示/看板模式）
  if (new URLSearchParams(location.search).get('autolive') === '1') startLive();
}, 400);

// 让首屏有点人气
$('#viewers').textContent = '0';
$('#likeCount').textContent = '0';

// 深链：#avatar / #voice / #kb / #data ...
const initialView = location.hash.replace('#', '');
if (initialView && document.getElementById('view-' + initialView)) switchView(initialView, { hash: false });

// 知识库示例查询（走后端 / 回落本地）
$('#kbQuery').value = '多久发货';
setTimeout(kbSearch, 900);

/* ================= 按钮补全：原来点了没反应的地方 ================= */

/* 通用表单弹窗 */
function formModal(title, fields, onSave) {
  const body = fields.map(f => `
    <div class="field" style="margin-bottom:10px">
      <label>${f.label}${f.required ? ' *' : ''}</label>
      ${f.type === 'textarea'
        ? `<textarea id="f_${f.key}" rows="4" placeholder="${f.ph || ''}">${f.value || ''}</textarea>`
        : `<input type="text" id="f_${f.key}" value="${f.value || ''}" placeholder="${f.ph || ''}" />`}
    </div>`).join('') + `<div style="text-align:right;margin-top:6px"><button class="btn primary" id="f_save">保存</button></div>`;
  openModal(title, body);
  const btn = $('#f_save');
  btn.addEventListener('click', () => {
    const data = {};
    fields.forEach(f => { data[f.key] = ($('#f_' + f.key).value || '').trim(); });
    const missing = fields.filter(f => f.required && !data[f.key]);
    if (missing.length) { toast(`请填写：${missing[0].label}`, true); return; }
    onSave(data);
    closeModal();
  });
}

/* 手机内：关注 / 分享 / 抢购 */
$('#btnFollow').addEventListener('click', e => {
  const b = e.currentTarget;
  const on = b.classList.toggle('followed');
  b.textContent = on ? '已关注' : '关注';
  b.style.background = on ? 'rgba(255,255,255,.22)' : '';
  if (on) {
    state.followers = (state.followers || 0) + 1;
    toast('已关注 · 开播提醒已开启');
    addLog('观众关注直播间 · 粉丝团 +1', 'ok');
    pushDanmu('系统', '感谢关注，开播会提醒你', 'sys');
  }
});

$('#btnShare').addEventListener('click', () => {
  const link = location.href.split('#')[0];
  if (navigator.clipboard) navigator.clipboard.writeText(link).catch(() => {});
  toast('直播间链接已复制');
  addLog(`分享直播间 · ${link}`);
});

$('#btnBuyNow').addEventListener('click', () => {
  state.orders++;
  state.gmv += 128;
  $('#statGmv').textContent = '¥' + fmt(state.gmv);
  toast('下单成功 · 二十四节气文创礼盒');
  addLog('观众从直播间下单 · 礼盒 ×1 · 累计 ¥' + fmt(state.gmv), 'ok');
  pushDanmu('系统', '用户 138****2913 下单成功', 'sys');
});

/* 数据页时间范围 */
$('#rangeSeg').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  $$('#rangeSeg button').forEach(x => x.classList.toggle('on', x === b));
  state.range = b.dataset.range === 'live' ? 'live' : Number(b.dataset.range);
  drawCharts();
  addLog(`数据看板切换到「${b.textContent.trim()}」`);
});

/* 多语言选择 */
$$('.lang[data-lang]').forEach(el => el.addEventListener('click', () => {
  const on = el.classList.toggle('on');
  const lang = el.dataset.lang;
  if (on && lang !== '中文') {
    toast('当前克隆音色仅支持中文，该语种只记录配置', true);
    addLog(`多语言配置：${lang} 已勾选，但本地克隆音色仅支持中文`, 'warn');
  } else {
    addLog(`多语言配置：${lang} ${on ? '启用' : '停用'}`);
  }
}));

/* 画面参数联动 */
const resLabel = txt => {
  const map = { '1080 × 1920': '1080 × 1920 · 9:16', '720 × 1280': '720 × 1280 · 9:16', '540 × 960': '540 × 960 · 9:16' };
  $('#previewRes').textContent = map[txt] || txt;
};
['#selRes', '#selFps', '#selBitrate'].forEach(sel => {
  $(sel).addEventListener('change', e => {
    const v = e.target.value;
    if (sel === '#selRes') resLabel(v);
    if (sel === '#selFps') $('#psuFps').dataset.max = v;
    addLog(`推流参数：${e.target.previousElementSibling ? e.target.previousElementSibling.textContent : ''} → ${v}`);
    if (state.live) toast(`已应用：${v}`);
  });
});
$('#streamMode').addEventListener('click', () => {});

/* 数字人：上传素材 */
$('#btnUploadModel').addEventListener('click', () => $('#fileModel').click());
$('#fileModel').addEventListener('change', e => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const name = f.name.replace(/\.[^.]+$/, '');
  MODELS.push({ name: name.slice(0, 12), desc: '本地上传 · 待验收', tag: '训练中', on: false,
                ph: { icon: '◐', label: '口型训练 0%', sub: '约 6 小时 / 4090', pct: 0 } });
  renderModels();
  toast('素材已上传，进入训练队列');
  addLog(`上传形象素材 ${f.name} · ${(f.size / 1048576).toFixed(1)} MB · 已排入训练`, 'ok');
  const idx = MODELS.length - 1;
  let pct = 0;
  const timer = setInterval(() => {
    pct = Math.min(100, pct + 7);
    MODELS[idx].ph.pct = pct;
    MODELS[idx].ph.label = pct < 100 ? `口型训练 ${pct}%` : '训练完成';
    if (pct >= 100) {
      clearInterval(timer);
      MODELS[idx].tag = '已就绪';
      MODELS[idx].ph.sub = '口型偏移 46ms';
      addLog(`形象「${MODELS[idx].name}」训练完成，可用于口型生成`, 'ok');
      toast('新形象训练完成（演示）');
    }
    renderModels();
  }, 700);
  e.target.value = '';
});

/* 声音：上传参考音频 */
$('.clone-drop').addEventListener('click', () => $('#fileVoice').click());
$('#fileVoice').addEventListener('change', e => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  $('.clone-drop b').textContent = f.name;
  addLog(`上传参考音频 ${f.name} · ${(f.size / 1024).toFixed(0)} KB · 开始降噪`, 'ok');
  $('#btnClone').click();
  e.target.value = '';
});

/* 话术：新建 */
$('#btnNewScript').addEventListener('click', () => {
  formModal('新建话术', [
    { key: 'title', label: '段落名称', required: true, ph: '例如：限时逼单' },
    { key: 'text', label: '口播文案', type: 'textarea', required: true, ph: '这一段要说什么…' },
  ], d => {
    SCRIPTS.push({ title: d.title, text: d.text, tip: '' });
    renderScripts();
    renderScriptTable();
    $('#queueMeta').textContent = `${SCRIPTS.length} 段 · 约 ${Math.round(SCRIPTS.reduce((n, s) => n + s.text.length, 0) / 4.4)} 秒`;
    toast('话术已加入队列');
    addLog(`新增话术「${d.title}」· ${d.text.length} 字`);
  });
});

/* 商品：导入 */
$('#btnImportGoods').addEventListener('click', () => {
  formModal('导入商品', [
    { key: 'name', label: '商品名称', required: true, ph: '例如：316 不锈钢保温杯' },
    { key: 'price', label: '直播间价格（元）', required: true, ph: '129' },
    { key: 'tag', label: '标签', ph: '主推 / 搭配 / 赠品', value: '主推' },
  ], d => {
    GOODS.push({ name: d.name, price: Number(d.price) || 0, sold: 0, gmv: 0, tag: d.tag || '主推', icon: 'gift' });
    renderGoods();
    toast('商品已加入橱窗');
    addLog(`导入商品「${d.name}」¥${d.price} · 等待绑定话术`);
  });
});

/* 知识库：导入文档 */
$('#btnImportDoc').addEventListener('click', () => $('#fileDoc').click());
$('#fileDoc').addEventListener('change', e => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const chunks = Math.max(2, Math.round(f.size / 3000));
  DOCS.push({ name: f.name, chunks, size: (f.size / 1024).toFixed(1) + ' KB' });
  renderDocs();
  toast('文档已切片入库');
  addLog(`导入知识库文档 ${f.name} · ${chunks} 个切片 · 向量化完成`, 'ok');
  e.target.value = '';
});

/* 播放调度开关：记录状态 */
state.variantRotate = true;
state.dynamicFill = true;
$$('#view-script .switch-row input').forEach(inp => {
  inp.addEventListener('change', () => {
    const label = inp.closest('.switch-row').querySelector('b').textContent;
    addLog(`播放调度：${label} ${inp.checked ? '开启' : '关闭'}`);
    if (label.includes('无限循环')) state.autoLoop = inp.checked;
    if (label.includes('变体轮换')) { state.variantRotate = inp.checked; rebuildOrder(); }
    if (label.includes('动态段')) { state.dynamicFill = inp.checked; rebuildOrder(); }
  });
});

function rebuildOrder() {
  if (!state.order.length) return;
  state.order = buildOrder(state.loops);
  state.pos = clamp(state.pos, 0, state.order.length - 1);
  state.scriptIndex = state.order[state.pos];
  renderScripts();
  updateQueueMeta();
  if (typeof renderScriptTable === 'function') renderScriptTable();
}

/* 手机预览里的“分享/关注”后的关注数显示 */
state.followers = 0;
