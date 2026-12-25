'use strict';

/*
 * 异世界大排档 v10 · 完美清空设计
 * 每关的食材账本守恒：堆+食盒+锅盖 = 客人数×3，且每种数量都是 3 的倍数。
 * 顾客按本关菜单队列点单 → 最后一单出餐时堆恰好清空，过关即完美收摊。
 * 判负只剩一条线：餐盘 5 格塞满（不限次数立刻重试）。
 */

const INGREDIENTS = [
  { id: 'slime',      emoji: '🟢', name: '史莱姆' },
  { id: 'mushroom',   emoji: '🍄', name: '迷宫蘑菇' },
  { id: 'mandrake',   emoji: '🌱', name: '曼德拉草' },
  { id: 'cockatrice', emoji: '🐍', name: '鸡蛇兽' },
  { id: 'tentacle',   emoji: '🦑', name: '触手怪' },
  { id: 'fish',       emoji: '🐟', name: '盲眼鱼' },
  { id: 'key',        emoji: '🔑', name: '铁钥匙串', special: true },
];

/*
 * 异形菜品图登记表。
 * 正式图片抠成透明底后，在这里登记路径与相对尺寸（相对当前关卡的 itemSize）：
 *   grill: { mushroom: { src: 'assets/dishes/grill/mushroom.webp', w: 1.2, h: 0.86 } }
 * 没登记的食材继续使用 emoji 圆形占位；登记后会按图片本身的宽高展示，不再套圆框。
 * hitTest 使用图片 alpha 轮廓：透明部分可点穿到下面的食材。
 */
const DISH_ART = {
  grill: {},
  hotpot: {},
  oden: {},
};

const HIT_MASK_SIZE = 80;
const HIT_ALPHA_MIN = 28;
const artMaskCache = new Map();

const THEMES = [
  {
    id: 'grill', floor: 1, name: '炭火烧烤摊', emoji: '🍢', serveWord: '递串',
    dishes: {
      slime: '炙烤史莱姆串', mushroom: '酥炸迷宫菇串', mandrake: '尖叫曼德拉串',
      cockatrice: '鸡蛇双翼串', tentacle: '炭烤触手串', fish: '盲眼鱼一夜干', key: '万能钥匙',
    },
    levels: [
      { name: '烤炉生火', types: 4, itemSize: 58, goal: 18 },
      { name: '冒出油香', types: 4, itemSize: 56, goal: 20 },
      { name: '排起长队', types: 5, itemSize: 54, goal: 22 },
      { name: '哥布林的食盒', types: 5, itemSize: 52, goal: 24, keyBox: true },
      { name: '老饕的考验', types: 5, itemSize: 50, goal: 24, keyBox: true },
      { name: '烤炉传说', types: 6, itemSize: 48, goal: 27, keyBox: true },
    ],
  },
  {
    id: 'hotpot', floor: 2, name: '迷宫红汤锅', emoji: '🍲', serveWord: '下锅',
    dishes: {
      slime: '八秒涮史莱姆', mushroom: '红汤涮蘑菇', mandrake: '吸饱红汤的曼德拉草',
      cockatrice: '鸡蛇肉卷', tentacle: '涮触手', fish: '深渊鱼片', key: '万能钥匙',
    },
    levels: [
      { name: '红汤开涮', types: 5, itemSize: 54, goal: 20 },
      { name: '辣得跳脚', types: 5, itemSize: 52, goal: 22 },
      { name: '蒙着盖的锅', types: 5, itemSize: 52, goal: 24, lid: 8 },
      { name: '锅底见金', types: 6, itemSize: 50, goal: 26, lid: 9 },
      { name: '钥匙与红汤', types: 6, itemSize: 50, goal: 28, keyBox: true, lid: 10 },
      { name: '红汤传说', types: 6, itemSize: 48, goal: 30, keyBox: true, lid: 11 },
    ],
  },
  {
    id: 'oden', floor: 3, name: '黄金关东煮', emoji: '🍡', serveWord: '出勺',
    dishes: {
      slime: '爆浆史莱姆福袋', mushroom: '迷宫菇伞煮', mandrake: '曼德拉萝卜',
      cockatrice: '鸡蛇甘露煮', tentacle: '触手卷', fish: '盲眼鱼鱼饼', key: '万能钥匙',
    },
    levels: [
      { name: '黄金开锅', types: 5, itemSize: 52, goal: 22 },
      { name: '关东名物', types: 6, itemSize: 50, goal: 24 },
      { name: '封印的汤锅', types: 6, itemSize: 50, goal: 26, keyBox: true, lid: 9 },
      { name: '深层来客', types: 6, itemSize: 48, goal: 28, keyBox: true },
      { name: '传说食谱', types: 6, itemSize: 48, goal: 30, lid: 11 },
      { name: '地下城之王', types: 6, itemSize: 46, goal: 32, keyBox: true, lid: 12 },
    ],
  },
];

const SLOT_COUNT = 5;
const SHAKE_PER_LEVEL = 4;
const COVER = 0.62;
const CONTAINER_SHARE = 0.16;

const pileEl = document.getElementById('pile');
const slotBarEl = document.getElementById('slot-bar');
const customersEl = document.getElementById('customers');
const hudEl = document.getElementById('level-info');
const shakeBtn = document.getElementById('shake-btn');
const restartBtn = document.getElementById('restart-btn');
const overlayEl = document.getElementById('overlay');
const dialogTitleEl = document.getElementById('dialog-title');
const dialogTextEl = document.getElementById('dialog-text');
const dialogBtn = document.getElementById('dialog-btn');

let themeIdx = 0;
let lvIdx = 0;
let pile = [];
let slots = [];
let waiting = [];
let queue = [];    // 本关菜单队列：每位顾客一道菜，出完即清空
let plan = null;   // { openCount: {type: n}, boxCount: {type: n}, lidCount: {type: n} }
let spawned = 0;
let served = 0;
let maxZ = 0;
let shakeLeft = 0;
let over = false;
let nextId = 1;
let nextUid = 1;
let keyBox = null;
let lid = null;
const tileEls = new Map();

const rand = (a, b) => a + Math.random() * (b - a);
const randPick = (arr) => arr[Math.floor(Math.random() * arr.length)];
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
const ingOf = (type) => INGREDIENTS.find((x) => x.id === type);
const curTheme = () => THEMES[themeIdx];
const curLevel = () => curTheme().levels[lvIdx];
const dishOf = (type) => curTheme().dishes[type] || ingOf(type).name;
const pool = () => INGREDIENTS.slice(0, curLevel().types).map((i) => i.id);
const pileCount = (type) => pile.filter((p) => p.type === type).length;
const freeCount = (type) => pile.filter((p) => p.type === type && !p.blocked).length;
const slotCount = (type) => slots.filter((s) => s === type).length;

// ---------- 异形菜品图 ----------
const artSpecOf = (type) => DISH_ART[curTheme().id]?.[type] || null;

function tileDims(type) {
  const s = curLevel().itemSize;
  const art = artSpecOf(type);
  if (!art) return { s, w: s, h: s, hitW: 1, hitH: 1, art: null };
  const mask = artMaskCache.get(art.src)?.mask;
  return {
    s,
    w: Math.round(s * (art.w ?? 1)),
    h: Math.round(s * (art.h ?? 1)),
    hitW: art.hitW ?? Math.max(0.3, mask?.coverX ?? 0.9),
    hitH: art.hitH ?? Math.max(0.3, mask?.coverY ?? 0.9),
    art,
  };
}

function syncArtFootprint(src) {
  const mask = artMaskCache.get(src)?.mask;
  if (!mask) return;
  let changed = false;
  for (const it of pile) {
    const art = artSpecOf(it.type);
    if (!art || art.src !== src) continue;
    it.hitW = art.hitW ?? Math.max(0.3, mask.coverX);
    it.hitH = art.hitH ?? Math.max(0.3, mask.coverY);
    changed = true;
  }
  if (changed) {
    computeBlocked();
    renderPile(false);
  }
}

function artMarkup(type, className = '') {
  const art = artSpecOf(type);
  const cls = className ? ` class="${className}"` : '';
  if (art) return `<img${cls} src="${art.src}" alt="" draggable="false">`;
  return `<span${cls} aria-hidden="true">${ingOf(type).emoji}</span>`;
}

// 读取透明图片的 alpha 轮廓，让玩家点到透明区域时能穿透到下面一块食材
function ensureArtMask(src) {
  if (!src) return Promise.resolve(null);
  if (artMaskCache.has(src)) return artMaskCache.get(src).promise;
  const entry = { mask: null, promise: null };
  entry.promise = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const S = HIT_MASK_SIZE;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = S;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const k = Math.min(S / img.naturalWidth, S / img.naturalHeight);
        const dw = Math.max(1, Math.round(img.naturalWidth * k));
        const dh = Math.max(1, Math.round(img.naturalHeight * k));
        ctx.drawImage(img, (S - dw) / 2, (S - dh) / 2, dw, dh);
        const data = ctx.getImageData(0, 0, S, S).data;
        let minX = S, minY = S, maxX = -1, maxY = -1;
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
          if (data[(y * S + x) * 4 + 3] >= HIT_ALPHA_MIN) {
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
        }
        entry.mask = maxX < 0 ? null : {
          data, size: S,
          coverX: (maxX - minX + 1) / S,
          coverY: (maxY - minY + 1) / S,
        };
      } catch { entry.mask = null; }
      resolve(entry.mask);
      if (entry.mask) syncArtFootprint(src);
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
  artMaskCache.set(src, entry);
  return entry.promise;
}

function randomSpotFor(type, rect, padL = 0, padR = 0) {
  const d = tileDims(type);
  const minY = d.h / 2 + 4;
  const maxY = rect.height - d.h / 2 - 4;
  const y = maxY > minY ? rand(minY, maxY) : (minY + maxY) / 2;
  // 只有和顶部食盒/锅盖处在同一高度时才左右避让；下方整块宽度都可铺
  const nearTools = padL > 0 || padR > 0 ? y - d.h / 2 < 112 : false;
  const minX = d.w / 2 + 4 + (nearTools ? padL : 0);
  const maxX = rect.width - d.w / 2 - 4 - (nearTools ? padR : 0);
  const x = maxX > minX ? rand(minX, maxX) : (minX + maxX) / 2;
  return { x: Math.max(2, x), y: Math.max(2, y), rot: rand(-(d.art ? 12 : 18), d.art ? 12 : 18) };
}

function newPileItem(type, x, y, z, rot) {
  const d = tileDims(type);
  return { id: nextId++, type, x, y, z, rot, w: d.w, h: d.h, hitW: d.hitW, hitH: d.hitH, blocked: false };
}

// ---------- 进度持久化 ----------
const PROGRESS_KEY = 'dapaidang_progress_v2';
const LAST_KEY = 'dapaidang_last_v2';
function loadProgressAll() {
  try { return JSON.parse(localStorage.getItem(PROGRESS_KEY)) || {}; } catch { return {}; }
}
function themeProgress(themeId) {
  return Math.min(loadProgressAll()[themeId] || 0, THEMES.find((t) => t.id === themeId).levels.length);
}
function saveThemeProgress(themeId, cleared) {
  const p = loadProgressAll();
  p[themeId] = Math.max(p[themeId] || 0, cleared);
  localStorage.setItem(PROGRESS_KEY, JSON.stringify(p));
}

// ---------- 账本：本关每种魔物的份数（守恒设计） ----------
function buildPlan(lv) {
  const ts = pool();
  // 每种魔物至少一道菜（3 份），多余的份额轮流加给前面的魔物
  const dishes = {};
  ts.forEach((t) => (dishes[t] = 1));
  let extra = lv.goal - ts.length;
  let i = 0;
  while (extra > 0) { dishes[ts[i % ts.length]]++; extra--; i++; }

  // 食盒/锅盖按本关份量锁住约 16% 的订单，内容物仍计入总账
  const takeContainerDishes = (count) => {
    const picked = [];
    for (let k = 0; k < count; k++) {
      const cand = ts.filter((t) => dishes[t] > 0).sort((a, b) => dishes[b] - dishes[a])[0];
      if (!cand) break;
      dishes[cand]--;
      picked.push(cand);
    }
    return picked;
  };
  const lockedDishes = Math.max(3, Math.round(lv.goal * CONTAINER_SHARE));
  const boxTypes = lv.keyBox ? takeContainerDishes(lockedDishes) : [];
  const lidTypes = lv.lid ? takeContainerDishes(lockedDishes) : [];

  return { dishes, boxTypes, lidTypes };
}

function planCount(type) {
  return plan.dishes[type] * 3
    + (plan.boxTypes.filter((t) => t === type).length) * 3
    + (plan.lidTypes.filter((t) => t === type).length) * 3;
}

// ---------- 关卡 ----------
function startLevel(tIdx, lIdx) {
  themeIdx = tIdx;
  lvIdx = lIdx;
  const lv = curLevel();
  document.getElementById('app').dataset.theme = curTheme().id;
  localStorage.setItem(LAST_KEY, curTheme().id);
  shakeLeft = SHAKE_PER_LEVEL;
  over = false;
  slots = [];
  waiting = [];
  spawned = 0;
  served = 0;
  customersEl.innerHTML = '';
  destroySpecialUi();

  plan = buildPlan(lv);

  // 菜单队列：开场菜 → 食盒菜 → 锅盖菜（容器菜必须等容器打开才能点）
  queue = [];
  const openDishes = [];
  for (const t of pool()) for (let k = 0; k < plan.dishes[t]; k++) openDishes.push(t);
  shuffle(openDishes);
  queue.push(...shuffle([...plan.boxTypes]));
  queue.push(...shuffle([...plan.lidTypes]));
  queue.splice(0, 0, ...openDishes);

  // 开场堆：每种魔物 plan.dishes × 3 份 + 食盒关的 3 把钥匙
  const raw = [];
  for (const t of pool()) {
    for (let k = 0; k < plan.dishes[t] * 3; k++) raw.push(t);
  }
  if (lv.keyBox) raw.push('key', 'key', 'key');
  shuffle(raw);

  const rect = pileEl.getBoundingClientRect();
  const padL = lv.lid ? 104 : 0;
  const padR = lv.keyBox ? 104 : 0;
  pile = raw.map((type, i) => {
    const spot = randomSpotFor(type, rect, padL, padR);
    return newPileItem(type, spot.x, spot.y, i + 1, spot.rot);
  });
  maxZ = pile.length;

  for (const type of new Set(raw)) {
    const art = artSpecOf(type);
    if (art) ensureArtMask(art.src);
  }

  if (lv.keyBox) {
    keyBox = { contents: plan.boxTypes.flatMap((t) => [t, t, t]), opened: false, el: null };
  }
  if (lv.lid) {
    lid = { need: lv.lid, contents: plan.lidTypes.flatMap((t) => [t, t, t]), opened: false, el: null };
  }

  overlayEl.classList.add('hidden');
  computeBlocked();
  renderPile(true);
  renderSlots();
  renderSpecialUi();
  spawnStaggerTiles();
  spawnCustomer();
  spawnCustomer();
  showIntro();
  updateHud();
}

function destroySpecialUi() {
  if (keyBox && keyBox.el) keyBox.el.remove();
  if (lid && lid.el) lid.el.remove();
  keyBox = null;
  lid = null;
}

function renderSpecialUi() {
  if (keyBox) {
    const el = document.createElement('div');
    el.className = 'lockbox';
    el.innerHTML = `<span class="b-em">📦🔒</span><small>哥布林食盒</small><small class="b-tip">凑 3 把钥匙开盒</small>`;
    pileEl.appendChild(el);
    keyBox.el = el;
  }
  if (lid) {
    const el = document.createElement('div');
    el.className = 'lidded';
    el.innerHTML = `<span class="b-em">🥘</span><small>蒙盖的锅</small><small class="b-tip"></small>`;
    pileEl.appendChild(el);
    lid.el = el;
    refreshLidTip();
  }
}

function refreshLidTip() {
  if (!lid || !lid.el || lid.opened) return;
  lid.el.querySelector('.b-tip').textContent = `再完成 ${Math.max(0, lid.need - served)} 份订单掀盖`;
}

function computeBlocked() {
  for (const a of pile) {
    a.blocked = pile.some(
      (b) => b.z > a.z
        && Math.abs(b.x - a.x) < ((a.w * a.hitW + b.w * b.hitW) / 2) * COVER
        && Math.abs(b.y - a.y) < ((a.h * a.hitH + b.h * b.hitH) / 2) * COVER
    );
  }
}

// ---------- 容器出货（食盒/锅盖的内容物落堆） ----------
function dropItems(types) {
  const rect = pileEl.getBoundingClientRect();
  const padL = lid && !lid.opened ? 104 : 0;
  const padR = keyBox && !keyBox.opened ? 104 : 0;
  const conflict = (type, x, y) => {
    const d = tileDims(type);
    return pile.reduce((acc, p) => acc + (
      Math.abs(p.x - x) < ((p.w * p.hitW + d.w * d.hitW) / 2) * COVER
      && Math.abs(p.y - y) < ((p.h * p.hitH + d.h * d.hitH) / 2) * COVER
        ? 1 : 0
    ), 0);
  };
  for (const type of types) {
    let best = null;
    for (let tries = 0; tries < 10; tries++) {
      const spot = randomSpotFor(type, rect, padL, padR);
      const c = conflict(type, spot.x, spot.y);
      if (!best || c < best.c) best = { ...spot, c };
      if (c === 0) break;
    }
    pile.push(newPileItem(type, best.x, best.y, ++maxZ, best.rot));
    const art = artSpecOf(type);
    if (art) ensureArtMask(art.src);
  }
  computeBlocked();
  renderPile(false);
  const fresh = [...pileEl.querySelectorAll('.tile')].slice(-types.length);
  for (const el of fresh) {
    el.classList.add('drop');
    setTimeout(() => el.classList.remove('drop'), 450);
  }
}

function maybeOpenLid() {
  if (!lid || lid.opened || served < lid.need) return;
  lid.opened = true;
  lid.el.classList.add('opening');
  spawnServeLabel('🥘 锅盖掀开！藏着的食材露出来了');
  setTimeout(() => {
    lid.el.remove();
    dropItems(lid.contents);
    spawnCustomer(); // 新食材到堆，试着请下一位客人入座
  }, 650);
}

function openKeyBox() {
  if (!keyBox || keyBox.opened) return;
  keyBox.opened = true;
  keyBox.el.classList.add('opening');
  spawnServeLabel('📦 食盒打开！锁着的食材滚出来了');
  setTimeout(() => {
    keyBox.el.remove();
    dropItems(keyBox.contents);
    spawnCustomer();
  }, 650);
}

// ---------- 顾客（按菜单队列点单） ----------
function reachable(type) {
  return freeCount(type) + slotCount(type) >= 2 && pileCount(type) + slotCount(type) >= 3;
}

// 从菜单队列挑下一道能做的菜；优先点餐盘里已有存货的（存货立刻消化）
function takeNextDish(excludeType) {
  let best = -1;
  for (let i = 0; i < queue.length; i++) {
    const t = queue[i];
    if (t === excludeType) continue;
    if (!reachable(t)) continue;
    if (best === -1 || slotCount(t) > slotCount(queue[best])) best = i;
  }
  if (best === -1) return null;
  return queue.splice(best, 1)[0];
}

function spawnCustomer() {
  const goal = curLevel().goal;
  if (over || spawned >= goal || waiting.length >= 2) return false;
  const type = takeNextDish(waiting.length ? waiting[0].type : null);
  if (!type) return false;
  const c = { uid: nextUid++, species: randPick(SPECIES_LIST), type, progress: 0, el: null };
  spawned++;
  waiting.push(c);
  renderCustomer(c);
  transferTrayToCustomer(c);
  updateHud();
  return true;
}

const SPECIES_LIST = [
  { avatar: 'assets/customers/human.webp?v=2', name: '人类冒险者' },
  { avatar: 'assets/customers/dwarf.webp', name: '矮人矿工' },
  { avatar: 'assets/customers/halfling.webp', name: '半身人旅者' },
  { avatar: 'assets/customers/elf.webp', name: '精灵游侠' },
  { avatar: 'assets/customers/orc.webp', name: '兽人佣兵' },
];

function renderCustomer(c) {
  const el = document.createElement('div');
  el.className = 'customer';
  el.innerHTML = `
    <img class="c-avatar" src="${c.species.avatar}" alt="" width="52" height="52" draggable="false">
    <div class="c-name">${c.species.name}</div>
    <div class="c-bubble"><span class="c-want"></span><span class="c-dish"></span><span class="c-have"></span></div>`;
  customersEl.appendChild(el);
  c.el = el;
  refreshBubble(c);
}

function refreshBubble(c) {
  c.el.dataset.type = c.type;
  c.el.querySelector('.c-want').innerHTML = Array.from({ length: 3 }, (_, i) =>
    artMarkup(c.type, `w-em${i < c.progress ? ' got' : ''}`)).join('');
  c.el.querySelector('.c-dish').textContent = dishOf(c.type);
  const haveEl = c.el.querySelector('.c-have');
  haveEl.textContent = c.progress > 0 && c.progress < 3 ? `已收 ${c.progress}/3` : '';
}

// 餐盘里的存货直接划给顾客：账目同步结清，飞行只是视觉
function transferTrayToCustomer(c) {
  if (c.progress >= 3 || c.done) return;
  const have = slotCount(c.type);
  if (have <= 0) return;
  const need = 3 - c.progress;
  const take = Math.min(have, need);
  let removed = 0;
  slots = slots.filter((s) => {
    if (s === c.type && removed < take) { removed++; return false; }
    return true;
  });
  renderSlots();
  c.progress += take;
  refreshBubble(c);
  for (let i = 0; i < take; i++) {
    setTimeout(() => flyToCustomer(slotBarEl.getBoundingClientRect(), c.el, c.type), 90 * i);
  }
  if (c.progress >= 3) {
    const done = c;
    setTimeout(() => serveCustomer(done, ingOf(done.type)), 360);
  }
}

// 顾客的菜实在够不着：和菜单队列里的其他菜交换（账本不变）
function rerollOrders() {
  for (const c of waiting) {
    transferTrayToCustomer(c);
    if (c.progress >= 3) continue;
    // 还缺的份数在堆里+餐盘里凑得齐：不改点，让玩家挖或摇
    const remaining = 3 - c.progress;
    if (pileCount(c.type) + slotCount(c.type) >= remaining) continue;
    const swap = takeNextDish(c.type);
    if (!swap) continue; // 队列里暂时没有别的能做的菜：等玩家挖/摇
    queue.push(c.type);
    for (let k = 0; k < c.progress; k++) slots.push(c.type);
    if (c.progress > 0) renderSlots();
    c.progress = 0;
    c.type = swap;
    transferTrayToCustomer(c);
    refreshBubble(c);
    const b = c.el.querySelector('.c-bubble');
    b.classList.remove('pulse');
    void b.offsetWidth;
    b.classList.add('pulse');
  }
  updateHud();
}

function serveCustomer(c, ing) {
  if (c.done) return; // 同一顾客只允许出餐一次
  c.done = true;
  served++;
  waiting = waiting.filter((w) => w.uid !== c.uid);
  c.el.classList.add('served');
  setTimeout(() => c.el.remove(), 850);
  shakeLeft = Math.min(shakeLeft + 1, SHAKE_PER_LEVEL);
  spawnServeLabel(`${curTheme().serveWord} · ${dishOf(ing.id)}（摇堆 +1）`);
  maybeOpenLid();
  updateHud();
  if (served >= curLevel().goal) {
    over = true;
    updateHud();
    setTimeout(() => gameOver(true), 900);
    return;
  }
  setTimeout(() => {
    if (over) return;
    spawnCustomer();
    setTimeout(checkTrayFullLate, 700);
  }, 550);
}

// ---------- 判定 ----------
// 出餐/新顾客进场尘埃落定后再复核餐盘
function checkTrayFullLate() {
  if (over || served >= curLevel().goal) return;
  if (slots.length >= SLOT_COUNT && !waiting.some((c) => c.progress >= 3)) {
    over = true;
    gameOver(false, '餐盘塞满了！', '五格餐盘全占，还凑不出客人要的菜——手忙脚乱，这一关翻车了。');
  }
}

// ---------- 渲染 ----------
function renderPile(rebuild) {
  if (rebuild) {
    pileEl.querySelectorAll('.tile').forEach((t) => t.remove());
    tileEls.clear();
  }
  const alive = new Set(pile.map((p) => p.id));
  for (const it of pile) {
    let el = tileEls.get(it.id);
    if (!el) {
      const d = tileDims(it.type);
      el = document.createElement('div');
      el.className = `tile ${d.art ? 'has-sprite' : 'is-fallback'}`;
      el.style.width = it.w + 'px';
      el.style.height = it.h + 'px';
      if (d.art) {
        el.innerHTML = `<img class="tile-sprite" src="${d.art.src}" alt="" draggable="false">`;
        ensureArtMask(d.art.src);
      } else {
        el.innerHTML = `<span class="tile-emoji">${ingOf(it.type).emoji}</span>`;
        el.style.fontSize = Math.round(d.s * 0.55) + 'px';
      }
      pileEl.appendChild(el);
      tileEls.set(it.id, el);
    }
    el.dataset.type = it.type;
    el.style.left = it.x + 'px';
    el.style.top = it.y + 'px';
    el.style.zIndex = it.z;
    el.style.setProperty('--rot', it.rot.toFixed(1) + 'deg');
    el.classList.toggle('blocked', it.blocked);
  }
  for (const [id, el] of [...tileEls]) {
    if (!alive.has(id)) {
      el.remove();
      tileEls.delete(id);
    }
  }
}

function renderSlots() {
  const wantedTypes = new Set(waiting.map((w) => w.type));
  for (let i = 0; i < SLOT_COUNT; i++) {
    const cell = slotBarEl.children[i];
    const mini = cell.querySelector('.mini');
    const type = slots[i];
    if (type === undefined) {
      if (mini) mini.remove();
      continue;
    }
    let m = mini;
    if (!m) {
      m = document.createElement('div');
      m.className = 'mini';
      cell.appendChild(m);
    }
    const art = artSpecOf(type);
    m.classList.toggle('has-sprite', !!art);
    m.innerHTML = artMarkup(type, art ? 'slot-sprite' : '');
    m.dataset.type = type;
    m.classList.toggle('wanted', wantedTypes.has(type));
  }
}

function updateHud() {
  hudEl.textContent =
    `${curTheme().name} · 第${lvIdx + 1}关 ${curLevel().name} · 已招待 ${served}/${curLevel().goal} 位 · 食材剩 ${pile.length} 份`;
  shakeBtn.textContent = `摇一摇 ×${shakeLeft}`;
  shakeBtn.disabled = shakeLeft <= 0 || over;
  renderSlots();
  refreshLidTip();
}

// 摊位揭幕：食材错峰落位
function spawnStaggerTiles() {
  let i = 0;
  for (const el of tileEls.values()) {
    el.style.animationDelay = `${Math.min(i * 14, 600)}ms`;
    el.classList.add('spawn');
    i++;
  }
  setTimeout(() => {
    for (const el of tileEls.values()) {
      el.classList.remove('spawn');
      el.style.animationDelay = '';
    }
  }, 1400);
}

// ---------- 开场欢迎卡（同关重试不重复播） ----------
let introTimer = null;
let introHideTimer = null;
let lastIntroKey = null;

function showIntro() {
  const introEl = document.getElementById('intro');
  const key = `${themeIdx}-${lvIdx}`;
  if (lastIntroKey === key) return;
  lastIntroKey = key;
  const t = curTheme();
  const lv = curLevel();
  document.getElementById('intro-floor').textContent = `地下城 ${t.floor} 层`;
  document.getElementById('intro-theme').textContent = `${t.emoji} ${t.name}`;
  document.getElementById('intro-level').textContent = `第 ${lvIdx + 1} 关 · ${lv.name}`;
  document.getElementById('intro-goal').textContent = `🍽️ 招待 ${lv.goal} 位客人 · 食材 ${lv.goal * 3} 份恰好售罄`;
  // 本关账本：每种魔物各要几份，摊前公示
  document.getElementById('intro-recipe').innerHTML = pool()
    .map((t) => `<span>${artMarkup(t, 'recipe-art')}×${planCount(t)}</span>`).join('');
  const chips = [];
  if (lv.keyBox) chips.push(`🔑 哥布林食盒 · 凑三把钥匙开盒（锁着 ${plan.boxTypes.length} 道菜）`);
  if (lv.lid) chips.push(`🥘 蒙盖的锅 · 完成 ${lv.lid} 份订单掀盖（藏着 ${plan.lidTypes.length} 道菜）`);
  document.getElementById('intro-chips').innerHTML = chips.map((c) => `<span>${c}</span>`).join('');
  introEl.classList.remove('hidden');
  introEl.classList.remove('fadeout');
  clearTimeout(introTimer);
  clearTimeout(introHideTimer);
  introTimer = setTimeout(hideIntro, 2800);
}

function hideIntro() {
  const introEl = document.getElementById('intro');
  if (introEl.classList.contains('hidden')) return;
  clearTimeout(introTimer);
  introEl.classList.add('fadeout');
  introHideTimer = setTimeout(() => {
    introEl.classList.add('hidden');
    introEl.classList.remove('fadeout');
  }, 320);
}

// ---------- 交互 ----------
function pointHitsTile(it, px, py) {
  const dx = px - it.x;
  const dy = py - it.y;
  const rad = it.rot * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  if (Math.abs(lx) > it.w / 2 || Math.abs(ly) > it.h / 2) return false;

  const art = artSpecOf(it.type);
  if (art) {
    const entry = artMaskCache.get(art.src);
    if (entry && entry.mask) {
      const m = entry.mask;
      const ix = Math.min(m.size - 1, Math.max(0, Math.floor((lx / it.w + 0.5) * m.size)));
      const iy = Math.min(m.size - 1, Math.max(0, Math.floor((ly / it.h + 0.5) * m.size)));
      return m.data[(iy * m.size + ix) * 4 + 3] >= HIT_ALPHA_MIN;
    }
    return true;
  }

  // emoji 占位阶段仍用圆形命中区
  const rx = lx / (it.w * 0.5);
  const ry = ly / (it.h * 0.5);
  return rx * rx + ry * ry <= 1;
}

function onPileClick(e) {
  if (e.target.closest('.lockbox, .lidded')) return;
  const rect = pileEl.getBoundingClientRect();
  const px = e.clientX - rect.left;
  const py = e.clientY - rect.top;
  const topDown = [...pile].sort((a, b) => b.z - a.z);
  const hit = topDown.find((it) => pointHitsTile(it, px, py));
  if (hit) onTileClick(hit.id);
}

function onTileClick(id) {
  if (over) return;
  const it = pile.find((p) => p.id === id);
  if (!it) return;
  const el = tileEls.get(id);
  if (it.blocked) {
    el.classList.remove('wiggle');
    void el.offsetWidth;
    el.classList.add('wiggle');
    return;
  }
  const fromRect = el.getBoundingClientRect();
  pile = pile.filter((p) => p.id !== id);
  computeBlocked();
  renderPile(false);

  // 顾客点着的菜：直接递给顾客，不进餐盘
  const cust = waiting.find((w) => w.type === it.type && w.progress < 3);
  if (cust) {
    cust.progress++;
    flyToCustomer(fromRect, cust.el, it.type);
    refreshBubble(cust);
    updateHud();
    if (cust.progress >= 3) {
      const done = cust;
      setTimeout(() => serveCustomer(done, ingOf(it.type)), 360);
    }
    return;
  }

  // 其余（排队中的菜、钥匙）进餐盘
  const cell = slotBarEl.children[slots.length];
  if (!cell) return;
  const toRect = cell.getBoundingClientRect();
  slots.push(it.type);
  renderSlots();
  const mini = cell.querySelector('.mini');
  if (mini) mini.classList.add('incoming');
  flyToSlot(fromRect, toRect, it.type);
  updateHud();
  resolveAfterPlace(it.type);
}

function flyToCustomer(fromRect, custEl, type) {
  const d = tileDims(type);
  const toRect = custEl.getBoundingClientRect();
  const f = document.createElement('div');
  f.className = `flyer${d.art ? ' has-sprite' : ''}`;
  f.innerHTML = artMarkup(type, d.art ? 'flyer-art' : '');
  f.style.width = d.w + 'px';
  f.style.height = d.h + 'px';
  if (!d.art) f.style.fontSize = Math.round(d.s * 0.55) + 'px';
  f.style.left = fromRect.left + fromRect.width / 2 + 'px';
  f.style.top = fromRect.top + fromRect.height / 2 + 'px';
  document.body.appendChild(f);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      f.style.left = toRect.left + toRect.width / 2 + 'px';
      f.style.top = toRect.top + toRect.height / 2 + 'px';
      f.style.transform = 'translate(-50%,-50%) scale(0.45)';
      f.style.opacity = '0.25';
    });
  });
  setTimeout(() => {
    f.remove();
    const bubble = custEl.querySelector('.c-bubble');
    if (bubble) {
      bubble.classList.remove('pulse');
      void bubble.offsetWidth;
      bubble.classList.add('pulse');
    }
  }, 320);
}

function flyToSlot(fromRect, toRect, type) {
  const d = tileDims(type);
  const f = document.createElement('div');
  f.className = `flyer${d.art ? ' has-sprite' : ''}`;
  f.innerHTML = artMarkup(type, d.art ? 'flyer-art' : '');
  f.style.width = d.w + 'px';
  f.style.height = d.h + 'px';
  if (!d.art) f.style.fontSize = Math.round(d.s * 0.55) + 'px';
  f.style.left = fromRect.left + fromRect.width / 2 + 'px';
  f.style.top = fromRect.top + fromRect.height / 2 + 'px';
  document.body.appendChild(f);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      f.style.left = toRect.left + toRect.width / 2 + 'px';
      f.style.top = toRect.top + toRect.height / 2 + 'px';
      f.style.transform = 'translate(-50%,-50%) scale(0.93)';
    });
  });
  setTimeout(() => {
    const pending = document.querySelector('.mini.incoming');
    if (pending) pending.classList.remove('incoming');
    f.remove();
  }, 320);
}

// 进餐盘后结算：钥匙三连开盒；凑齐一道菜的存货请下位客人入座；判负
function resolveAfterPlace(type) {
  if (type === 'key' && keyBox && !keyBox.opened && slots.filter((s) => s === 'key').length >= 3) {
    const cells = [...slotBarEl.children].filter((_, i) => slots[i] === 'key');
    for (const cell of cells) {
      const r = cell.getBoundingClientRect();
      spawnPop(r, 'key');
    }
    slots = slots.filter((s) => s !== 'key');
    renderSlots();
    slotBarEl.querySelectorAll('.mini.incoming').forEach((m) => m.classList.remove('incoming'));
    openKeyBox();
  } else if (slots.filter((s) => s === type).length >= 3) {
    // 餐盘里凑齐了一道菜：把菜单里正好点这道菜的客人请来，三份直接上桌
    slotBarEl.querySelectorAll('.mini.incoming').forEach((m) => m.classList.remove('incoming'));
    const qi = queue.indexOf(type);
    if (qi >= 0) {
      queue.splice(qi, 1);
      const c = { uid: nextUid++, species: randPick(SPECIES_LIST), type, progress: 0, el: null };
      spawned++;
      waiting.push(c);
      renderCustomer(c);
      spawnPop(slotBarEl.children[0].getBoundingClientRect(), type);
      transferTrayToCustomer(c); // 转移内部自己清空餐盘对应食材并直接出餐
    } else {
      // 兜底：守恒保证不会走到，防御性清掉
      slots = slots.filter((s) => s !== type);
      renderSlots();
    }
  }
  if (over) return;
  rerollOrders();
  if (slots.length >= SLOT_COUNT) {
    if (!waiting.some((c) => c.progress >= 3)) {
      over = true;
      updateHud();
      setTimeout(() => gameOver(false, '餐盘塞满了！', '五格餐盘全占，还凑不出客人要的菜——手忙脚乱，这一关翻车了。'), 420);
      return;
    }
  }
  updateHud();
}

function spawnPop(rect, type) {
  const d = tileDims(type);
  const p = document.createElement('div');
  p.className = `popfx${d.art ? ' has-sprite' : ''}`;
  p.innerHTML = artMarkup(type, d.art ? 'pop-art' : '');
  p.style.left = rect.left + rect.width / 2 + 'px';
  p.style.top = rect.top + rect.height / 2 + 'px';
  p.style.width = d.w + 'px';
  p.style.height = d.h + 'px';
  if (!d.art) p.style.fontSize = Math.round(d.s * 0.56) + 'px';
  document.body.appendChild(p);
  setTimeout(() => p.remove(), 420);
}

function spawnServeLabel(text) {
  const r = slotBarEl.getBoundingClientRect();
  const t = document.createElement('div');
  t.className = 'serve-label';
  t.textContent = text;
  t.style.left = r.left + r.width / 2 + 'px';
  t.style.top = r.top - 8 + 'px';
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 900);
}

// 摇一摇：重新洗位置和层级，救急用
function shakePile() {
  if (over || shakeLeft <= 0) return;
  shakeLeft--;
  const rect = pileEl.getBoundingClientRect();
  const padL = lid && !lid.opened ? 104 : 0;
  const padR = keyBox && !keyBox.opened ? 104 : 0;
  const zs = shuffle(pile.map((_, i) => i + 1));
  pile.forEach((it, i) => {
    const spot = randomSpotFor(it.type, rect, padL, padR);
    it.x = spot.x;
    it.y = spot.y;
    it.z = zs[i];
    it.rot = spot.rot;
  });
  computeBlocked();
  renderPile(false);
  rerollOrders();
  updateHud();
}

function gameOver(win, loseTitle, loseText) {
  let title, text, btnText, action;
  const theme = curTheme();
  const lv = curLevel();
  const next = theme.levels[lvIdx + 1];
  if (win) {
    saveThemeProgress(theme.id, lvIdx + 1);
    const perfect = pile.length === 0;
    if (!next) {
      const allDone = THEMES.every((t) => themeProgress(t.id) >= t.levels.length);
      title = `【${theme.name}】制霸！`;
      text = (allDone
        ? '三个地下城的客人全部被你喂得心满意足——你就是传说中的地下城摊王！'
        : `${theme.name} ${theme.levels.length} 关全部通关！别的地下城还有新吃法等你。`)
        + (perfect ? ' ✨ 食材全部售罄，完美收摊！' : '');
      btnText = '回主页换个地下城';
      action = () => { location.href = 'index.html'; };
    } else {
      title = `${theme.name} 第${lvIdx + 1}关，过关！`;
      const extra = next.keyBox && !lv.keyBox ? '下一关冒出了哥布林的上锁食盒——找钥匙！'
        : next.lid && !lv.lid ? '下一关的锅被盖住了——完成订单掀开它！'
        : '下一关客人更多、点单更刁。';
      text = `${lv.goal} 位客人吃得肚皮滚圆。${extra}`
        + (perfect ? ' ✨ 食材全部售罄，完美收摊！' : '');
      btnText = `下一关 · ${next.name}`;
      action = () => startLevel(themeIdx, lvIdx + 1);
    }
  } else {
    title = loseTitle || '餐盘塞满了！';
    text = loseText || '五格餐盘全占，还凑不出客人要的菜——手忙脚乱，这一关翻车了。';
    btnText = '再试一次（不限次数）';
    action = () => startLevel(themeIdx, lvIdx);
  }
  dialogTitleEl.textContent = title;
  dialogTextEl.textContent = text;
  dialogBtn.textContent = btnText;
  dialogBtn.onclick = action;
  overlayEl.classList.remove('hidden');
}

shakeBtn.addEventListener('click', shakePile);
pileEl.addEventListener('click', onPileClick);
restartBtn.addEventListener('click', () => {
  if (!overlayEl.classList.contains('hidden')) return;
  startLevel(themeIdx, lvIdx);
});
document.getElementById('intro').addEventListener('click', hideIntro);
document.getElementById('home-link').addEventListener('click', () => { location.href = 'index.html'; });

// 调试接口：控制台里 window.__dbg() 可查看本关账本现场
window.__dbg = () => ({
  theme: curTheme().id, lv: lvIdx,
  served, spawned, goal: curLevel().goal,
  queue: [...queue],
  waiting: waiting.map((w) => ({ type: w.type, progress: w.progress })),
  pile: pile.map((p) => p.type),
  slots: [...slots],
});

// 启动：?theme=grill&lv=2 指定主题与关；无参则进上次主题的当前进度
(function boot() {
  const qs = new URLSearchParams(location.search);
  const themeId = qs.get('theme');
  const lvParam = qs.get('lv');
  let tIdx = THEMES.findIndex((t) => t.id === themeId);
  if (tIdx < 0) {
    const lastId = localStorage.getItem(LAST_KEY);
    tIdx = Math.max(0, THEMES.findIndex((t) => t.id === lastId));
  }
  let lIdx = parseInt(lvParam, 10);
  if (Number.isNaN(lIdx)) lIdx = themeProgress(THEMES[tIdx].id);
  lIdx = Math.min(Math.max(lIdx, 0), THEMES[tIdx].levels.length - 1);
  startLevel(tIdx, lIdx);
})();
