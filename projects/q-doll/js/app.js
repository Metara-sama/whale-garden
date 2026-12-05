/* ============================================================
   Q弹玩偶 · Live Wallpaper
   three.js 正交舞台 / 弹簧压缩物理 / BPM 节拍驱动
   ============================================================ */

import * as THREE from 'three';
import { GLTFLoader } from './loaders/GLTFLoader.js';
import { MeshoptDecoder } from './libs/meshopt_decoder.module.js';

/* ---------------- 常量 ---------------- */
/* 线上把大文件交给 jsDelivr（GitHub Pages 在国内太慢） */
const GH = /github\.io$/.test(location.hostname);
const CDN = 'https://cdn.jsdelivr.net/gh/Metara-sama/whale-garden@main/projects/q-doll/';
// 模型体量大，走站点同源路径（CDN 在 WebView 里会挂住）
const GLB_DIR = './glb/';
// 音频单文件，优先 CDN 加速，失败自动回退
const BGM_URL = GH ? CDN + 'assets/bgm.mp3' : './assets/bgm.mp3';


const SIZES = { arisa: 492224, rimi: 499612, kasumi: 511760, otae: 486488, saya: 490016, tomori: 419124, anon: 478480, soyo: 438672, taki: 458264, rana: 410816, Amoris: 426396, Doloris: 491496, Timoris: 428460, Mortis: 514896, Oblivionis: 510404 };

const CAST = [
  { k: 'arisa',      n: '市谷有咲' },
  { k: 'rimi',       n: '牛込里美' },
  { k: 'kasumi',     n: '户山香澄' },
  { k: 'otae',       n: '花园多惠' },
  { k: 'saya',       n: '山吹沙绫' },
  { k: 'tomori',     n: '高松灯' },
  { k: 'anon',       n: '千早爱音' },
  { k: 'soyo',       n: '长崎素世' },
  { k: 'taki',       n: '椎名立希' },
  { k: 'rana',       n: '要乐奈' },
  { k: 'Amoris',     n: 'Amoris' },
  { k: 'Doloris',    n: 'Doloris' },
  { k: 'Timoris',    n: 'Timoris' },
  { k: 'Mortis',     n: 'Mortis' },
  { k: 'Oblivionis', n: 'Oblivionis' },
].map((c, i) => ({ ...c, idx: i, file: `${GLB_DIR}${c.k}.glb`, sz: SIZES[c.k] || 1500000 }));

const HORIZON = [0.5556,0.5521,0.5521,0.5486,0.5451,0.5417,0.5382,0.5347,0.5347,0.5312,0.5312,0.5312,0.5312,0.5278,0.5278,0.5278,0.5278,0.5278,0.5278,0.5278,0.5278,0.5312,0.5312,0.5347,0.5347,0.5347,0.5382,0.5382,0.5417,0.5417,0.5451,0.5486,0.5521,0.5521,0.5556,0.559,0.559,0.5625,0.5625,0.566,0.5694,0.5694,0.5729,0.5764,0.5799,0.5799,0.5833,0.5868,0.5903,0.5938,0.5938,0.5972,0.6007,0.6007,0.6042,0.6042,0.6076,0.6111,0.6146,0.6181,0.6215,0.625,0.625,0.6285,0.6302,0.6319];
const IMG_W = 2048, IMG_H = 1152;

const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const hash = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const DEG = Math.PI / 180;

const wrapDeg = (v) => ((((v + 180) % 360) + 360) % 360) - 180;

/* ---------------- 状态 ---------------- */

const S = {
  bpm: 100,
  elastic: 0.62,
  depth: 0.55,      // 压缩量
  audioGain: 0.55,
  roster: ['kasumi', 'tomori', 'saya'],
  custom: [],
  yaw: 0,           // 手动全局朝向（度）
  rotYaw: 0,        // 自动旋转累积角（度）
  autoRot: false,   // 自动旋转开关
  rotSpeed: 30,     // 度 / 秒
  rotDir: 1,        // +1 顺时针 / -1 逆时针
  view: { s: 1, x: 0, y: 0 },
  playing: false,
  sel: null,
  fly: 0,           // 屏保模式 0关闭 1同速 2动量 3贪吃蛇 4同向
  flySpeed: 1,      // 速度倍率
  flyCollide: false,
  flyMass: 'volume',
  bgUrl: '',
};

const STORE_KEY = 'dollWallpaper.v1';
try {
  const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
  Object.assign(S, {
    bpm: saved.bpm ?? S.bpm,
    elastic: saved.elastic ?? S.elastic,
    depth: saved.depth ?? S.depth,
    audioGain: saved.audioGain ?? S.audioGain,
    roster: Array.isArray(saved.roster) && saved.roster.length ? saved.roster : S.roster,
    custom: Array.isArray(saved.custom) ? saved.custom : [],
    yaw: saved.yaw ?? 0,
    autoRot: !!saved.autoRot,
    rotSpeed: saved.rotSpeed ?? 30,
    rotDir: saved.rotDir ?? 1,
    fly: saved.fly ?? 0,
    flySpeed: saved.flySpeed ?? 1,
    flyCollide: !!saved.flyCollide,
    flyMass: saved.flyMass || 'volume',
    bgUrl: saved.bgUrl || '',
  });
} catch (e) {/* noop */}
const save = () => {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      bpm: S.bpm, elastic: S.elastic, depth: S.depth, audioGain: S.audioGain, roster: S.roster, custom: S.custom,
      yaw: S.yaw, autoRot: S.autoRot, rotSpeed: S.rotSpeed, rotDir: S.rotDir,
      fly: S.fly, flySpeed: S.flySpeed, flyCollide: S.flyCollide, flyMass: S.flyMass,
      bgUrl: S.bgUrl,
    }));
  } catch (e) {}
};

/* ---------------- three 基础 ---------------- */

const canvas = $('#stage');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.setClearAlpha(0);

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -2000, 2000);
camera.position.set(0, 0, 600);
camera.lookAt(0, 0, 0);

const world = new THREE.Group();      // 载入 pan / zoom
scene.add(world);

/* 光：天光 + 草皮反射光 + 太阳 */
scene.add(new THREE.AmbientLight(0xffffff, 0.95));
const hemi = new THREE.HemisphereLight(0xcfeeff, 0x9ec95f, 0.95);
hemi.position.set(0, 1, 0);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff6e2, 1.35);
sun.position.set(0.6, 1.05, 0.85);
scene.add(sun);
const rim = new THREE.DirectionalLight(0xbfe6ff, 0.30);
rim.position.set(-0.7, 0.35, 0.5);
scene.add(rim);

/* ---------------- 布局几何 ---------------- */

let VW = 1, VH = 1, coverS = 1, coverOX = 0, coverOY = 0;

function measureCover() {
  VW = window.innerWidth;
  VH = window.innerHeight;
  coverS = Math.max(VW / IMG_W, VH / IMG_H);
  const dw = IMG_W * coverS, dh = IMG_H * coverS;
  coverOX = (VW - dw) / 2;
  coverOY = (VH - dh) / 2;
}

function horizonAt(u) {
  const f = clamp(u, 0, 1) * (HORIZON.length - 1);
  const i = Math.floor(f), t = f - i;
  const a = HORIZON[i], b = HORIZON[Math.min(i + 1, HORIZON.length - 1)];
  return lerp(a, b, t);
}

/** 图片归一化坐标 (u,v) → 世界坐标（x=0 为屏幕中心，y 向上为正） */
function imgToWorld(u, v) {
  const px = coverOX + u * IMG_W * coverS;
  const py = coverOY + v * IMG_H * coverS;
  return { x: px - VW / 2, y: VH / 2 - py };
}

/* ---------------- 阴影贴图 ---------------- */

function makeShadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  grd.addColorStop(0, 'rgba(12,26,10,0.62)');
  grd.addColorStop(0.42, 'rgba(12,26,10,0.34)');
  grd.addColorStop(1, 'rgba(12,26,10,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const SHADOW_TEX = makeShadowTexture();
const SHADOW_GEO = new THREE.PlaneGeometry(1, 1);
const SEL_GEO = new THREE.RingGeometry(0.34, 0.46, 44);

/* ---------------- 玩偶 ---------------- */

const dolls = [];       // 全部（含未显示的）
const active = [];      // 当前参与渲染的

function makeDoll(gltf, def) {
  const root = new THREE.Group();

  const jumpNode = new THREE.Group();       // 竖直位移
  const squashNode = new THREE.Group();     // 压缩 / 拉伸
  const modelWrap = new THREE.Group();

  const model = gltf.scene;
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const ns = 1 / (size.y || 1);

  model.scale.multiplyScalar(ns);
  model.position.set(-center.x * ns, -box.min.y * ns, -center.z * ns);
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    const src = o.material;
    if (!src) return;
    if (src.map) src.map.anisotropy = 4;
    const m = new THREE.MeshLambertMaterial({
      map: src.map || null,
      color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
      side: src.side,
      transparent: false,
    });
    if (src.map) m.map.colorSpace = THREE.SRGBColorSpace;
    o.material = m;
  });

  modelWrap.add(model);
  squashNode.add(modelWrap);
  jumpNode.add(squashNode);
  root.add(jumpNode);

  const shadow = new THREE.Mesh(SHADOW_GEO, new THREE.MeshBasicMaterial({
    map: SHADOW_TEX, transparent: true, depthWrite: false, opacity: 0.34,
  }));
  shadow.renderOrder = -1;
  root.add(shadow);

  const selRing = new THREE.Mesh(SEL_GEO, new THREE.MeshBasicMaterial({
    color: 0x7fd4ff, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide,
  }));
  selRing.visible = false;
  selRing.position.set(0, 0.006, 0.06);
  selRing.renderOrder = 2;
  root.add(selRing);

  return {
    def, root, jumpNode, squashNode, modelWrap, shadow, selRing,
    sq: 0, sqv: 0,          // 弹簧状态
    visible: false,
    jitter: hash(def.idx) - 0.5,
    phaseShift: hash(def.idx + 91) * 0.22,
    yaw: (hash(def.idx + 17) - 0.5) * 0.34,
    baseScale: 1,
    anchor: { x: 0, y: 0 },
    jump: 0,
    user: { s: 1, dx: 0, dy: 0 },
    tilt: 0,   // 单体手调：缩放 / 位移
  };
}

/* ---------------- 摆放 ---------------- */

/** 当前视口下，背景图真正可见的 u 区间（cover 裁切后） */
function visibleU() {
  const total = IMG_W * coverS;
  const uL = (0 - coverOX) / total;
  const uR = (VW - coverOX) / total;
  return [clamp(uL, 0, 1), clamp(uR, 0, 1)];
}

function placeDolls() {
  const n = active.length;
  if (!n) return;

  const [uL, uR] = visibleU();
  const span = uR - uL;

  // 每个玩偶的横向槽位（决定“能站多大”）
  const slot = VW / n;
  const hBase = clamp(slot * 1.50, VH * 0.10, VH * 0.30);
  const spread = clamp(span * 1.1, 0.25, 1);   // 视野越宽，远小近大越明显

  // 按玩偶半宽留边，保证最左/最右都不出画
  const half = hBase * 0.52;
  const x0 = half * 0.95;
  const x1 = VW - half * 0.95;
  const imgPxW = IMG_W * coverS;

  for (let i = 0; i < n; i++) {
    const d = active[i];
    const t = n === 1 ? 0.5 : i / (n - 1);

    const screenX = lerp(x0, x1, t);
    const ux = clamp((screenX - coverOX) / imgPxW, 0, 1);
    const v = horizonAt(ux) + 0.05;

    const p = imgToWorld(ux, v);
    d.anchor.x = p.x;
    d.anchor.y = p.y;
    // 前后错落 + 遮挡排序（近处在上）
    const stagger = hash(d.def.idx + 41) - 0.5;
    d.root.position.set(
      p.x + d.user.dx,
      p.y - Math.abs(stagger) * hBase * 0.03 + d.user.dy,
      t * 150 - 75 + stagger * 40
    );

    const sizeMul = 1 + (t - 0.5) * 0.30 * spread;
    d.baseScale = hBase * sizeMul;
    d.root.scale.setScalar(d.baseScale * d.user.s);

    d.root.rotation.z = (hash(d.def.idx + 5) - 0.5) * 0.03;
    d.tilt = (0.5 - t) * 0.40 * spread;   // 内八朝向
    d.modelWrap.rotation.y = d.yaw;

    d.shadow.scale.set(1.02, 0.28, 1);
    d.shadow.position.set(0, 0.008, -0.62);
  }
}

/* ---------------- 载入 ---------------- */

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

const loadedMap = new Map();

let totalBytes = 1, gotBytes = 0, loadedCount = 0, wantCount = 1;
const perDollGot = new Map();

function setProgress(pct) {
  const n = clamp(pct, 0, 100);
  const num = $('#ld-num');
  if (num) num.textContent = Math.round(n);
  const f = $('#ld-fill');
  if (f) f.style.width = n.toFixed(1) + '%';
}
function setLoadLabel() {
  const el = $('#ld-sub');
  if (el) el.textContent = '正在唤醒玩偶 ' + loadedCount + ' / ' + wantCount;
}
function addBytes(k, got) {
  const prev = perDollGot.get(k) || 0;
  if (got > prev) {
    perDollGot.set(k, got);
    gotBytes += got - prev;
    setProgress((gotBytes / totalBytes) * 100);
  }
}
function completeDoll(k, sz) {
  const prev = perDollGot.get(k) || 0;
  if (sz > prev) { perDollGot.set(k, sz); gotBytes += sz - prev; }
  loadedCount++;
  setLoadLabel();
  setProgress((gotBytes / totalBytes) * 100);
}

/** 多源竞速：同时拉 CDN 和站点，谁先回来用谁 */
async function fetchProg(url, onBytes, signal) {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const len = +(res.headers.get('content-length') || 0);
  if (!res.body || !len) {
    const b = await res.arrayBuffer();
    onBytes(b.byteLength);
    return b;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    chunks.push(r.value);
    got += r.value.length;
    onBytes(got);
  }
  const out = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out.buffer;
}

async function raceFetch(def, urls) {
  const ctrls = urls.map(() => new AbortController());
  const tasks = urls.map((u, i) => fetchProg(u, (g) => addBytes(def.k, g), ctrls[i].signal)
    .then((buf) => {
      ctrls.forEach((c, j) => { if (j !== i) { try { c.abort(); } catch (e) {} } });
      return buf;
    }));
  return Promise.any(tasks);
}

function sourcesFor(def) {
  const local = './glb/' + def.k + '.glb';
  // 线上：jsDelivr 与站点同源同时拉
  return GH ? [CDN + 'glb/' + def.k + '.glb', local] : [local];
}

function loadOne(def) {
  return new Promise((resolve) => {
    const localUrl = './glb/' + def.k + '.glb';
    const sz = def.sz || 1500000;
    const done = (gltf) => {
      loadedMap.set(def.k, gltf);
      completeDoll(def.k, sz);
      mountDolls([def]);
      syncActive();
      resolve(gltf);
    };
    const giveUp = () => {
      completeDoll(def.k, sz);
      resolve(null);
    };

    raceFetch(def, sourcesFor(def)).then((buf) => {
      loader.parse(buf, '', done, () => {
        // 解析失败，退回普通加载
        loader.load(localUrl, done, undefined, giveUp);
      });
    }).catch(giveUp);
  });
}

async function loadBatch(list) {
  const queue = list.slice();
  const workers = new Array(6).fill(0).map(async () => {
    while (queue.length) {
      const d = queue.shift();
      await loadOne(d);
    }
  });
  await Promise.all(workers);
}

function mountDolls(list) {
  for (const def of list) {
    if (dolls.some((d) => d.def.k === def.k)) continue;
    const gltf = loadedMap.get(def.k);
    if (!gltf) continue;
    const inst = makeDoll({ scene: cloneSkeleton(gltf.scene) }, def);
    dolls.push(inst);
    world.add(inst.root);
  }
  dolls.sort((a, b) => a.def.idx - b.def.idx);
}

async function loadAll() {
  // 首屏只拉当前名单里的角色，其余等用户点选时再加载
  const first = CAST.filter((c) => S.roster.includes(c.k));
  wantCount = first.length || 1;
  loadedCount = 0;
  gotBytes = 0;
  perDollGot.clear();
  totalBytes = first.reduce((a, c) => a + (c.sz || 1500000), 0) || 1;
  setLoadLabel();
  setProgress(0);

  await loadBatch(first);
  setProgress(100);
  syncActive();

  // 模型到位后再开始拉音频
  setTimeout(() => { try { audio.preload = 'auto'; audio.load(); } catch (e) {} }, 600);

  await restoreCustom();

  // 恢复屏保与背景
  syncFlyUI();
  applyBG(S.bgUrl || '');
  if (S.fly > 0) initFly();

  // 启动后静默分析一次当前 BGM
  setTimeout(() => { analyzeBGM(true); }, 3500);

  if (active.length === 0) {
    document.body.classList.add('load-fail');
    const sub = $('#ld-sub');
    if (sub) sub.textContent = '加载失败 · 网络太慢';
    const rt = $('#ld-retry');
    if (rt) rt.addEventListener('click', () => location.reload());
  }
}

/** 简单深克隆（模型无骨骼动画，直接 clone 并克隆材质即可） */
function cloneSkeleton(scene) {
  const c = scene.clone(true);
  c.traverse((o) => {
    if (o.isMesh && o.material) {
      o.material = o.material.clone();
      if (o.material.map) o.material.map.needsUpdate = true;
    }
  });
  return c;
}

/* ---------------- 数量控制 ---------------- */

/* ---------- 角色列表（点选上/下，而不是走数量条） ---------- */
function buildRosterUI() {
  const box = $('#roster');
  if (!box) return;
  box.innerHTML = '';
  const items = CAST.map((c) => ({ k: c.k, n: c.n }))
    .concat(S.custom.map((c) => ({ k: c.id, n: c.name })));
  for (const c of items) {
    const el = document.createElement('div');
    el.className = 'chip';
    el.dataset.k = c.k;
    el.textContent = c.n;
    el.addEventListener('click', () => toggleMember(c.k, el));
    box.appendChild(el);
  }
  syncRosterUI();
}

function syncRosterUI() {
  const box = $('#roster');
  if (!box) return;
  for (const el of box.children) {
    el.classList.toggle('on', S.roster.includes(el.dataset.k));
  }
  const cnt = $('#roster-count');
  if (cnt) cnt.textContent = S.roster.length + ' / ' + CAST.length;
}

function toggleMember(k, el) {
  const i = S.roster.indexOf(k);
  if (i >= 0) {
    S.roster.splice(i, 1);
    syncActive();
    return;
  }
  S.roster.push(k);
  // 模型还没加载的话补上
  if (!dolls.some((d) => d.def.k === k)) {
    const def = CAST.find((c) => c.k === k);
    if (def) {
      if (el) el.classList.add('busy');
      loadOne(def).then(() => {
        mountDolls([def]);
        syncActive();
        if (el) el.classList.remove('busy');
      });
      return;
    }
  }
  syncActive();
}

/* ---------- 选中 ---------- */
function selectDoll(d) {
  S.sel = d || null;
  for (const o of dolls) {
    if (o.selRing) o.selRing.visible = (o === d);
  }
}
function deselect() { selectDoll(null); }

/* ---------- 2D 玩偶（上传图片） ---------- */
function makeImageDoll(tex, w, h, def) {
  const root = new THREE.Group();
  const jumpNode = new THREE.Group();
  const squashNode = new THREE.Group();
  const modelWrap = new THREE.Group();

  const aspect = w / h;
  const geo = new THREE.PlaneGeometry(aspect, 1);
  geo.translate(0, 0.5, 0);          // 底边对齐 y=0，与 3D 玩偶同一套坐标系
  const mat = new THREE.MeshBasicMaterial({
    map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  modelWrap.add(new THREE.Mesh(geo, mat));
  squashNode.add(modelWrap);
  jumpNode.add(squashNode);
  root.add(jumpNode);

  const shadow = new THREE.Mesh(SHADOW_GEO, new THREE.MeshBasicMaterial({
    map: SHADOW_TEX, transparent: true, depthWrite: false, opacity: 0.3,
  }));
  shadow.renderOrder = -1;
  root.add(shadow);

  const selRing = new THREE.Mesh(SEL_GEO, new THREE.MeshBasicMaterial({
    color: 0x7fd4ff, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide,
  }));
  selRing.visible = false;
  selRing.position.set(0, 0.006, 0.06);
  selRing.renderOrder = 2;
  root.add(selRing);

  return {
    def, root, jumpNode, squashNode, modelWrap, shadow, selRing,
    user: { s: 1, dx: 0, dy: 0 }, tilt: 0, yaw: 0, jitter: 0,
    baseScale: 1, anchor: { x: 0, y: 0 }, jump: 0,
    is2D: true, imgW: w, imgH: h,
  };
}

function loadTex(url) {
  return new Promise((res) => {
    new THREE.TextureLoader().load(url, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      res(t);
    }, undefined, () => res(null));
  });
}

function fileToDataURL(file, maxH = 768) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const sc = Math.min(1, maxH / img.naturalHeight);
      const w = Math.max(1, Math.round(img.naturalWidth * sc));
      const h = Math.max(1, Math.round(img.naturalHeight * sc));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      let url = c.toDataURL('image/webp', 0.85);
      if (!url.startsWith('data:image/webp')) url = c.toDataURL('image/png');
      resolve({ url, w, h });
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

async function addCustomImage(file) {
  if (S.custom.length >= 8) return;
  const { url, w, h } = await fileToDataURL(file);
  const id = 'c' + Math.random().toString(36).slice(2, 7);
  const nm = (file.name || '').replace(/\.[^.]+$/, '').slice(0, 6) || ('图片' + (S.custom.length + 1));
  S.custom.push({ id, name: nm, url, w, h });
  const tex = await loadTex(url);
  const def = { k: id, n: nm, idx: 200 + S.custom.length, sz: 0 };
  const d = makeImageDoll(tex, w, h, def);
  dolls.push(d);
  world.add(d.root);
  S.roster.push(id);
  buildRosterUI();
  syncActive();
}

async function restoreCustom() {
  for (const rec of S.custom) {
    if (dolls.some((d) => d.def.k === rec.id)) continue;
    const tex = await loadTex(rec.url);
    const def = { k: rec.id, n: rec.name, idx: 200, sz: 0 };
    const d = makeImageDoll(tex, rec.w, rec.h, def);
    dolls.push(d);
    world.add(d.root);
  }
  syncActive();
}

/** 按 roster 顺序重建 active */
function syncActive() {
  active.length = 0;
  for (const k of S.roster) {
    const d = dolls.find((x) => x.def.k === k);
    if (!d) continue;
    d.root.visible = true;
    active.push(d);
  }
  for (const d of dolls) {
    if (!S.roster.includes(d.def.k)) d.root.visible = false;
  }
  placeDolls();
  if (S.fly > 0) initFly();
  syncRosterUI();
  save();
}

/* ---------------- 节拍 + 弹簧 ---------------- */

const clock = { acc: 0, lastBeat: 0, beatIdx: 0 };
let audioEnergy = 0;

/* 全局同步的 Q 弹波形：一拍一个完整周期，首尾归零，无缝隙衔接 */
const SQUASH = { sq: 0 };

function squashWave(ph) {
  // ph: 0→1（一个拍）。0 秒压到底 → 0.5 回中 → 0.75 拉长 → 1 归位
  const z = 0.42 - S.elastic * 0.30;        // Q弹度越高，衰减越慢，过冲越明显
  const env = Math.exp(-z * 6.2832 * ph);
  return Math.sin(6.2832 * ph) * env;
}

/** 当前这一拍的目标压缩量（全体共享同一个值） */
function squashTarget() {
  const ph = clock.acc % 1;
  const beatNow = Math.floor(clock.acc);
  const bar = ((beatNow % 4) + 4) % 4;
  const accent = bar === 0 ? 1.24 : bar === 2 ? 1.09 : 1;
  const energy = 0.74 + audioEnergy * 0.72;
  const amp = (0.20 + S.depth * 0.42) * accent * energy * (0.85 + S.audioGain * 0.30);
  return amp * squashWave(ph);
}

function updateSquash(dt) {
  if (S.playing) {
    SQUASH.sq = clamp(squashTarget(), -0.6, 0.9);
  } else {
    SQUASH.sq *= Math.pow(0.02, dt);      // 停下时柔顺归零
    if (Math.abs(SQUASH.sq) < 0.0005) SQUASH.sq = 0;
  }
}

/* ---------------- 音频 ---------------- */

const audio = new Audio();
audio.src = BGM_URL;
audio.addEventListener('error', () => {
  if (!audio.src.endsWith('/assets/bgm.mp3') || audio.src.startsWith('https')) {
    audio.src = './assets/bgm.mp3';
  }
}, { once: true });
audio.loop = true;
audio.preload = 'none';   // 等模型加载完再拉音乐，不抢带宽
audio.crossOrigin = 'anonymous';

let actx = null, analyser = null, freqData = null, gainNode = null, srcNode = null;

function initAudioGraph() {
  if (actx) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  actx = new AC();
  srcNode = actx.createMediaElementSource(audio);
  analyser = actx.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0.68;
  gainNode = actx.createGain();
  gainNode.gain.value = ($('#vol').value | 0) / 100;
  srcNode.connect(analyser);
  analyser.connect(gainNode);
  gainNode.connect(actx.destination);
  freqData = new Uint8Array(analyser.frequencyBinCount);
}

function readEnergy() {
  if (!analyser) { audioEnergy += (0 - audioEnergy) * 0.1; return; }
  analyser.getByteFrequencyData(freqData);
  let sum = 0;
  for (let i = 1; i <= 6; i++) sum += freqData[i];
  const bass = sum / 6 / 255;
  audioEnergy += (bass - audioEnergy) * 0.22;
}

async function play() {
  initAudioGraph();
  if (actx && actx.state === 'suspended') { try { await actx.resume(); } catch (e) {} }
  try {
    await audio.play();
    S.playing = true;
  } catch (e) {
    console.warn('play blocked', e);
    S.playing = false;
    tappedOnLoad = false;   // 允许再次点击重试
    $('#hint').classList.remove('gone');
  }
  syncPlayUI();
}

function pause() {
  audio.pause();
  S.playing = false;
  syncPlayUI();
}

function togglePlay() { S.playing ? pause() : play(); }

function syncPlayUI() {
  document.body.classList.toggle('playing', S.playing);
  $('#play-label').textContent = S.playing ? '暂停' : '开始';
  $('#nowplaying').classList.toggle('on', S.playing);
  $('#progress').classList.toggle('on', S.playing);
  $('#hint').classList.add('gone');
}

/* ---------------- 交互：拖动 / 缩放 ---------------- */

const pointers = new Map();
let dragMoved = 0, lastX = 0, lastY = 0;
let tappedOnLoad = false;
let gesture = { mode: 'none', doll: null };

/* ---------- 坐标换算 / 命中检测 ---------- */
function toWorld(cx, cy) {
  return {
    x: (cx - VW / 2 - world.position.x) / (world.scale.x || 1),
    y: (VH / 2 - cy - world.position.y) / (world.scale.y || 1),
  };
}

/** 命中最靠前的玩偶（z 越大越靠前） */
function hitDoll(cx, cy) {
  const p = toWorld(cx, cy);
  let best = null, bestZ = -1e9;
  for (let i = 0; i < active.length; i++) {
    const d = active[i];
    const h = d.baseScale * d.user.s;
    const hw = d.is2D ? Math.max(h * 0.4, h * (d.imgW / d.imgH) * 0.5) : h * 0.62;
    const x = d.root.position.x, y = d.root.position.y;
    if (p.x > x - hw && p.x < x + hw && p.y > y - h * 0.10 && p.y < y + h * 1.05) {
      if (d.root.position.z > bestZ) { bestZ = d.root.position.z; best = d; }
    }
  }
  return best;
}

function midOf() {
  const a = [...pointers.values()];
  let x = 0, y = 0;
  for (const p of a) { x += p.x; y += p.y; }
  return { x: x / a.length, y: y / a.length };
}
function distOf() {
  const a = [...pointers.values()];
  return a.length < 2 ? 0 : (Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1);
}

canvas.addEventListener('pointerdown', (e) => {
  try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  dragMoved = 0;

  if (pointers.size === 1) {
    const hit = hitDoll(e.clientX, e.clientY);
    // 鼠标：左键=旋转，右键=平移；触屏：命玩偶=旋转，空白=平移
    const isMouse = e.pointerType === 'mouse';
    let mode;
    let target = hit;
    if (isMouse) {
      if (e.button === 2) {
        // 右键：拖动选中的（或鼠标下的）那一只
        target = hit || S.sel;
        if (target) { selectDoll(target); mode = 'dollmove'; }
        else mode = 'pan';
      } else {
        mode = 'rotate';
      }
    } else {
      mode = hit ? 'rotate' : 'pan';
    }
    gesture = { mode, doll: target };
    lastX = e.clientX; lastY = e.clientY;
    canvas.classList.add('grabbing');
    canvas.classList.toggle('rotating', mode === 'rotate');
  } else if (pointers.size === 2) {
    dragMoved = 99;                       // 双指不当作点击
    const m = midOf();
    const first = [...pointers.values()][0];
    const hit = hitDoll(m.x, m.y) || hitDoll(first.x, first.y);
    if (hit) {
      gesture = {
        mode: 'doll', doll: hit,
        startDist: distOf(), startMid: m,
        startS: hit.user.s, startDx: hit.user.dx, startDy: hit.user.dy,
      };
    } else {
      gesture = { mode: 'view', startDist: distOf(), startView: S.view.s };
    }
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  // 双指：捏合缩放 + 同步拖动（命中玩偶时只处理该只）
  if (pointers.size === 2 && (gesture.mode === 'doll' || gesture.mode === 'view')) {
    const k = distOf() / (gesture.startDist || 1);
    if (gesture.mode === 'doll') {
      const dd = gesture.doll;
      const m = midOf();
      const ws = world.scale.x || 1;
      dd.user.s = clamp(gesture.startS * k, 0.25, 4);
      dd.user.dx = gesture.startDx + (m.x - gesture.startMid.x) / ws;
      dd.user.dy = gesture.startDy - (m.y - gesture.startMid.y) / ws;
      placeDolls();
    } else {
      setViewScale(gesture.startView * k);
    }
    return;
  }

  if (pointers.size !== 1) return;
  const dx = e.clientX - lastX, dy = e.clientY - lastY;
  lastX = e.clientX; lastY = e.clientY;
  dragMoved += Math.abs(dx) + Math.abs(dy);

  if (gesture.mode === 'dollmove') {
    // 右键拖动：这一只跟鼠标 1:1（世界位移 = 像素位移 / 视图缩放）
    const dd = gesture.doll;
    if (dd) {
      const ws = world.scale.x || 1;
      dd.user.dx += dx / ws;
      dd.user.dy -= dy / ws;
      placeDolls();
    }
    return;
  }
  if (gesture.mode === 'rotate') {
    setYaw(S.yaw + dx * 0.45);            // 单指拖玩偶 = 全体旋转
  } else {
    S.view.x += dx; S.view.y += dy;       // 单指拖空白 = 平移
    applyView();
  }
});

function endPointer(e) {
  pointers.delete(e.pointerId);
  if (pointers.size === 0) {
    canvas.classList.remove('grabbing');
    canvas.classList.remove('rotating');
    if (dragMoved < 8) {
      if (gesture.doll) {
        selectDoll(gesture.doll);
        if (!S.playing) play();
      } else {
        deselect();
        firstTap();
      }
    }
    gesture = { mode: 'none', doll: null };
  } else if (pointers.size === 1) {
    const p = [...pointers.values()][0];
    lastX = p.x; lastY = p.y;
    const hit = hitDoll(p.x, p.y);
    gesture = { mode: hit ? 'rotate' : 'pan', doll: hit };
  }
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const f = Math.exp(-e.deltaY * 0.0012);
  const hit = hitDoll(e.clientX, e.clientY);
  const target = hit || S.sel;
  if (target) {
    // 滚轮 = 缩放那只（命中优先）
    target.user.s = clamp(target.user.s * f, 0.25, 4);
    if (hit) selectDoll(hit);
    placeDolls();
  } else {
    setViewScale(S.view.s * f);
  }
}, { passive: false });

// 右键拖平移，屏蔽系统菜单
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

function firstTap() {
  if (tappedOnLoad) return;
  tappedOnLoad = true;
  if (!S.playing) play();
}

function setViewScale(v) {
  S.view.s = clamp(v, 0.4, 3);
  applyView();
  syncScaleUI();
}

function applyView() {
  world.scale.set(S.view.s, S.view.s, 1);
  world.position.set(S.view.x, S.view.y, 0);
  saveView();
}

let saveViewTimer = null;
function saveView() {
  clearTimeout(saveViewTimer);
  saveViewTimer = setTimeout(() => {
    try { localStorage.setItem(STORE_KEY + '.view', JSON.stringify(S.view)); } catch (e) {}
  }, 400);
}

function syncScaleUI() {
  const v = Math.round(S.view.s * 100);
  $('#scale').value = clamp(v, 50, 220);
  $('#scale-o').textContent = v;
  setFill($('#scale'));
}

/* ---------------- UI ---------------- */

function setFill(el) {
  if (!el) return;
  const min = +el.min || 0, max = +el.max || 100, v = +el.value;
  const pct = ((v - min) / (max - min)) * 100;
  el.style.setProperty('--fill', pct + '%');
}

/** 全局手动朝向：转盘 / 滑块 / 长按拖动共用 */
function setYaw(v, from) {
  S.yaw = wrapDeg(v);
  const r = $('#yaw');
  if (r && from !== 'range') { r.value = Math.round(S.yaw); }
  if (r) setFill(r);
  const o = $('#yaw-o');
  if (o) o.textContent = Math.round(S.yaw) + '°';
  const dv = $('#dial-val');
  if (dv) dv.textContent = Math.round(S.yaw) + '°';
  const nd = $('#dial-needle');
  if (nd) nd.style.transform = 'rotate(' + S.yaw + 'deg)';
  save();
}

const panel = $('#panel');
let panelT = 0;          // 0 = 收起, 1 = 展开（JS 驱动的动画值）
let panelTarget = 0;

function paintPanel() {
  const e = panelT <= 0 ? 0 : panelT >= 1 ? 1 : 1 - Math.pow(1 - panelT, 3);
  panel.style.opacity = e.toFixed(3);
  panel.style.transform = 'translateY(' + ((1 - e) * 38).toFixed(1) + 'px)';
  panel.style.pointerEvents = e > 0.35 ? 'auto' : 'none';
}

function openPanel() {
  panel.classList.add('open');
  document.body.classList.add('fab-open');
  panel.setAttribute('aria-hidden', 'false');
  panelTarget = 1;
}
function closePanel() {
  panel.classList.remove('open');
  document.body.classList.remove('fab-open');
  panel.setAttribute('aria-hidden', 'true');
  panelTarget = 0;
}

$('#fab').addEventListener('click', openPanel);
$('#close').addEventListener('click', closePanel);

$('#play').addEventListener('click', togglePlay);

$('#vol').addEventListener('input', (e) => {
  const v = e.target.value;
  $('#vol-o').textContent = v;
  if (gainNode) gainNode.gain.value = v / 100;
  audio.volume = v / 100;
  setFill(e.target);
});

/* BPM：滑块 ↔ 数字双向 */
const bpmRange = $('#bpm'), bpmNum = $('#bpm-num');
function setBpm(v, from) {
  const n = clamp(Math.round(v || 100), 40, 240);
  S.bpm = n;
  if (from !== 'range') { bpmRange.value = n; }
  if (from !== 'num') { bpmNum.value = n; }
  $('#np-bpm').textContent = n + ' BPM';
  setFill(bpmRange);
  save();
}
bpmRange.addEventListener('input', (e) => setBpm(e.target.value, 'range'));
bpmNum.addEventListener('input', (e) => setBpm(e.target.value, 'num'));
bpmNum.addEventListener('blur', (e) => setBpm(e.target.value));

$('#elastic').addEventListener('input', (e) => {
  S.elastic = e.target.value / 100;
  $('#elastic-o').textContent = e.target.value;
  setFill(e.target); save();
});
$('#depth').addEventListener('input', (e) => {
  S.depth = e.target.value / 100;
  $('#depth-o').textContent = e.target.value;
  setFill(e.target); save();
});

/* ---- 全局旋转模块 ---- */
$('#yaw').addEventListener('input', (e) => setYaw(+e.target.value, 'range'));

$('#auto-rot').addEventListener('click', (e) => {
  S.autoRot = !S.autoRot;
  e.currentTarget.setAttribute('aria-checked', String(S.autoRot));
  save();
});

$('#rot-speed').addEventListener('input', (e) => {
  S.rotSpeed = +e.target.value;
  setFill(e.target); save();
});

$('#rot-dir').addEventListener('click', (e) => {
  S.rotDir *= -1;
  e.currentTarget.textContent = S.rotDir > 0 ? '↻' : '↺';
  save();
});

/* 转盘拖动 */
const dialEl = $('#dial');
let dialActive = false, dialLast = 0;
function dialAngle(e) {
  const r = dialEl.getBoundingClientRect();
  return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180 / Math.PI;
}
if (dialEl) {
  dialEl.addEventListener('pointerdown', (e) => {
    dialActive = true; dialLast = dialAngle(e);
    dialEl.classList.add('on');
    try { dialEl.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
  });
  dialEl.addEventListener('pointermove', (e) => {
    if (!dialActive) return;
    const a = dialAngle(e);
    let d = a - dialLast;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    setYaw(S.yaw + d);
    dialLast = a;
    e.preventDefault();
  });
  const dialEnd = () => { dialActive = false; dialEl.classList.remove('on'); };
  dialEl.addEventListener('pointerup', dialEnd);
  dialEl.addEventListener('pointercancel', dialEnd);
  dialEl.addEventListener('wheel', (e) => {
    e.preventDefault();
    setYaw(S.yaw - Math.sign(e.deltaY) * 5);
  }, { passive: false });
  dialEl.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { setYaw(S.yaw - 5); e.preventDefault(); }
    if (e.key === 'ArrowRight') { setYaw(S.yaw + 5); e.preventDefault(); }
  });
}

$('#audio-gain').addEventListener('input', (e) => {
  S.audioGain = e.target.value / 100;
  $('#ag-o').textContent = e.target.value;
  setFill(e.target); save();
});

/* 数量按钮已移除，改走角色列表 */

function pulse(el) {
  el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 240, easing: 'cubic-bezier(.16,1,.3,1)' });
}

$('#scale').addEventListener('input', (e) => {
  setViewScale(e.target.value / 100);
});

/* ---- 屏保 / 背景 UI ---- */
function syncFlyUI() {
  const sel = $('#fly-mode');
  if (sel) sel.value = String(S.fly);
  const sp = $('#fly-speed');
  if (sp) {
    sp.value = Math.round(S.flySpeed * 100);
    setFill(sp);
  }
  const spo = $('#fly-speed-o');
  if (spo) spo.textContent = Math.round(S.flySpeed * 100);
  const col = $('#fly-collide');
  if (col) col.setAttribute('aria-checked', String(S.flyCollide));
  const hint = $('#collide-hint');
  if (hint) {
    hint.textContent = S.flyCollide ? '真实弹性碰撞' : '无碰撞箱';
    hint.classList.toggle('on', S.flyCollide);
  }
  const seg = $('#mass-seg');
  if (seg) {
    [...seg.children].forEach((c) => c.classList.toggle('on', c.dataset.v === S.flyMass));
  }
}

$('#fly-mode').addEventListener('change', (e) => {
  setFlyMode(+e.target.value);
  syncFlyUI();
});

$('#fly-speed').addEventListener('input', (e) => {
  S.flySpeed = (+e.target.value) / 100;
  const o = $('#fly-speed-o');
  if (o) o.textContent = e.target.value;
  setFill(e.target);
  save();
});

$('#fly-collide').addEventListener('click', (e) => {
  S.flyCollide = !S.flyCollide;
  e.currentTarget.setAttribute('aria-checked', String(S.flyCollide));
  syncFlyUI();
  save();
});

$('#mass-seg').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  S.flyMass = b.dataset.v;
  syncFlyUI();
  save();
});

$('#bg-upload').addEventListener('click', () => $('#file-bg').click());

$('#file-bg').addEventListener('change', async (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  try {
    const url = await bgFileToData(f, 1600);
    S.bgUrl = url;
    applyBG(url);
    save();
  } catch (err) {
    console.warn('bg fail', err);
  }
  e.target.value = '';
});

$('#bg-reset').addEventListener('click', () => {
  S.bgUrl = '';
  applyBG('');
  save();
});

/* ---- BPM 自动识别 ---- */
$('#detect-bpm').addEventListener('click', () => analyzeBGM(false));

/* ---- 上传图片当玩偶 ---- */
$('#add-img').addEventListener('click', () => $('#file-img').click());
$('#file-img').addEventListener('change', async (e) => {
  const files = [...(e.target.files || [])];
  for (const f of files) {
    try { await addCustomImage(f); } catch (err) { console.warn('img fail', err); }
  }
  e.target.value = '';
  buildRosterUI();
  syncActive();
});

$('#reset-view').addEventListener('click', () => {
  S.view = { s: 1, x: 0, y: 0 };
  applyView(); syncScaleUI();
  pulse($('#reset-view'));
});

$('#file-audio').addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const url = URL.createObjectURL(f);
  const wasPlaying = S.playing;
  audio.src = url;
  audio.load();
  const name = f.name.replace(/\.[^.]+$/, '');
  $('#track-name').textContent = f.name;
  $('#np-name').textContent = name;
  const tag = $('#bpm-tag');
  if (tag) { tag.textContent = '等分析'; tag.className = 'bpm-tag'; }
  const box = $('#bpm-cands');
  if (box) box.innerHTML = '';
  if (wasPlaying) play();
  setTimeout(() => analyzeBGM(true), 400);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'h' || e.key === 'H') {
    document.body.classList.toggle('ui-hidden');
    if (document.body.classList.contains('ui-hidden')) closePanel();
  }
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  if (e.key === 'Escape') closePanel();
});

/* ---------------- 屏保漂移（DVD 式） ---------------- */

const TRAIL = { pts: [], dist: [] };

function worldBounds() {
  const sc = S.view.s || 1;
  const wx = world.position.x, wy = world.position.y;
  return {
    left: (-VW / 2 - wx) / sc,
    right: (VW / 2 - wx) / sc,
    bottom: (-VH / 2 - wy) / sc,
    top: (VH / 2 - wy) / sc,
  };
}

function dollH(d) { return d.baseScale * ((d.user && d.user.s) || 1); }
function dollR(d) {
  const h = dollH(d);
  return d.is2D ? Math.max(h * 0.14, h * (d.imgW / d.imgH) * 0.5) : h * 0.34;
}
function flyBaseSpeed() { return VH * 0.26 * (S.flySpeed || 1); }

function ensureFly(d) {
  if (!d.fly) d.fly = { x: d.root.position.x, y: d.root.position.y, vx: 0, vy: 0, sp: 1 };
  return d.fly;
}

function initFly() {
  const n = active.length;
  if (!n) return;
  const base = flyBaseSpeed();
  TRAIL.pts.length = 0;
  TRAIL.dist.length = 0;

  for (let i = 0; i < n; i++) {
    const d = active[i];
    const f = ensureFly(d);
    f.x = d.root.position.x;
    f.y = d.root.position.y;
    const a = hash(d.def.idx * 7.7 + i * 3.1 + 11) * Math.PI * 2;

    if (S.fly === 1) {
      f.sp = 1;
      f.vx = Math.cos(a) * base;
      f.vy = Math.sin(a) * base;
    } else if (S.fly === 2) {
      const k = 0.55 + hash(d.def.idx * 3.3 + i * 1.7 + 5) * 0.9;   // 均值 ~1
      f.sp = k;
      f.vx = Math.cos(a) * base * k;
      f.vy = Math.sin(a) * base * k;
    } else if (S.fly === 4) {
      f.sp = 1;
      f.vx = Math.cos(0.62) * base;
      f.vy = Math.sin(0.62) * base;
    } else {
      f.sp = 1;
      f.vx = Math.cos(a) * base;
      f.vy = Math.sin(a) * base;
    }
  }

  if (S.fly === 3) seedTrail();
}

/** 贪吃蛇：从头往后铺一条直线轨迹，开局就成队 */
function seedTrail() {
  const n = active.length;
  if (!n) return;
  const hf = ensureFly(active[0]);
  const sp = Math.hypot(hf.vx, hf.vy) || 1;
  const ux = hf.vx / sp, uy = hf.vy / sp;
  const spacing = VH * 0.20;
  const total = n * spacing + 260;
  const K = 48;

  for (let k = 0; k <= K; k++) {
    const back = total - (k / K) * total;   // k=0 尾 -> k=K 头
    TRAIL.pts.push({ x: hf.x - ux * back, y: hf.y - uy * back });
    TRAIL.dist.push((k / K) * total);
  }
  for (let i = 1; i < n; i++) {
    const d = active[i];
    const f = ensureFly(d);
    f.x = hf.x - ux * i * spacing;
    f.y = hf.y - uy * i * spacing;
  }
}

function sampleTrail(target) {
  const pts = TRAIL.pts, dist = TRAIL.dist;
  const last = dist.length - 1;
  if (last < 0) return null;
  if (target <= dist[0]) return { x: pts[0].x, y: pts[0].y };
  if (target >= dist[last]) return { x: pts[last].x, y: pts[last].y };
  let lo = 0, hi = last;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (dist[mid] <= target) lo = mid; else hi = mid;
  }
  const span = (dist[hi] - dist[lo]) || 1;
  const t = (target - dist[lo]) / span;
  return {
    x: pts[lo].x + (pts[hi].x - pts[lo].x) * t,
    y: pts[lo].y + (pts[hi].y - pts[lo].y) * t,
  };
}

function resolveCollisions() {
  const n = active.length;
  const uni = S.flyMass === 'uniform';
  for (let a = 0; a < n; a++) {
    const A = active[a], fa = A.fly;
    if (!fa) continue;
    const ra = dollR(A);
    const ma = uni ? 1 : Math.pow(dollH(A), 3);
    for (let b = a + 1; b < n; b++) {
      const B = active[b], fb = B.fly;
      if (!fb) continue;
      const dx = fb.x - fa.x, dy = fb.y - fa.y;
      const dist = Math.hypot(dx, dy);
      const rr = ra + dollR(B);
      if (dist >= rr || dist < 0.0001) continue;

      const nx = dx / dist, ny = dy / dist;
      const ov = rr - dist;
      const mb = uni ? 1 : Math.pow(dollH(B), 3);
      const sum = ma + mb;

      fa.x -= nx * ov * (mb / sum);
      fa.y -= ny * ov * (mb / sum);
      fb.x += nx * ov * (ma / sum);
      fb.y += ny * ov * (ma / sum);

      const rvx = fb.vx - fa.vx, rvy = fb.vy - fa.vy;
      const vn = rvx * nx + rvy * ny;
      if (vn < 0) {
        const j = -2 * vn / (1 / ma + 1 / mb);   // e = 1，完全弹性
        fa.vx -= j * nx / ma; fa.vy -= j * ny / ma;
        fb.vx += j * nx / mb; fb.vy += j * ny / mb;
      }
    }
  }
}

function stepSnake(dt, B, base) {
  const n = active.length;
  const head = active[0];
  const hf = ensureFly(head);
  const hr = dollR(head), hh = dollH(head);

  const cur = Math.hypot(hf.vx, hf.vy);
  if (cur > 0.0001) { const k = base / cur; hf.vx *= k; hf.vy *= k; }
  else { hf.vx = base; hf.vy = 0; }

  hf.x += hf.vx * dt;
  hf.y += hf.vy * dt;
  if (hf.x - hr < B.left) { hf.x = B.left + hr; hf.vx = Math.abs(hf.vx); }
  if (hf.x + hr > B.right) { hf.x = B.right - hr; hf.vx = -Math.abs(hf.vx); }
  if (hf.y < B.bottom) { hf.y = B.bottom; hf.vy = Math.abs(hf.vy); }
  if (hf.y + hh > B.top) { hf.y = B.top - hh; hf.vy = -Math.abs(hf.vy); }

  const pts = TRAIL.pts, dist = TRAIL.dist;
  if (!pts.length) { pts.push({ x: hf.x, y: hf.y }); dist.push(0); return; }

  const lastPt = pts[pts.length - 1];
  const seg = Math.hypot(hf.x - lastPt.x, hf.y - lastPt.y);
  if (seg > 1.5) {
    pts.push({ x: hf.x, y: hf.y });
    dist.push(dist[dist.length - 1] + seg);

    const spacing = VH * 0.20;
    const need = n * spacing + 420;
    const cutAt = dist[dist.length - 1] - need;
    let cut = 0;
    while (cut < dist.length - 2 && dist[cut + 1] < cutAt) cut++;
    if (cut > 0) { pts.splice(0, cut); dist.splice(0, cut); }
  }

  const spacing = VH * 0.20;
  const dLast = dist[dist.length - 1];
  for (let i = 1; i < n; i++) {
    const p = sampleTrail(dLast - i * spacing);
    if (p) { active[i].fly.x = p.x; active[i].fly.y = p.y; }
  }

  for (let i = 0; i < n; i++) {
    active[i].root.position.x = active[i].fly.x;
    active[i].root.position.y = active[i].fly.y;
  }
}

function flyStep(dt) {
  const n = active.length;
  if (!n) return;
  const B = worldBounds();
  const base = flyBaseSpeed();

  if (S.fly === 3) { stepSnake(dt, B, base); return; }

  // 速度随滑块实时跟随（保留方向与个体倍率）
  for (let i = 0; i < n; i++) {
    const d = active[i];
    const f = ensureFly(d);
    const cur = Math.hypot(f.vx, f.vy);
    const want = base * (f.sp || 1);
    if (cur > 0.0001) {
      const k = want / cur;
      if (Math.abs(k - 1) > 0.0005) { f.vx *= k; f.vy *= k; }
    } else {
      const a = hash(d.def.idx * 7.7 + i * 3.1 + 11) * Math.PI * 2;
      f.vx = Math.cos(a) * want;
      f.vy = Math.sin(a) * want;
    }
  }

  for (let i = 0; i < n; i++) {
    const d = active[i], f = d.fly;
    const r = dollR(d), hh = dollH(d);
    f.x += f.vx * dt;
    f.y += f.vy * dt;
    if (f.x - r < B.left) { f.x = B.left + r; f.vx = Math.abs(f.vx); }
    if (f.x + r > B.right) { f.x = B.right - r; f.vx = -Math.abs(f.vx); }
    if (f.y < B.bottom) { f.y = B.bottom; f.vy = Math.abs(f.vy); }
    if (f.y + hh > B.top) { f.y = B.top - hh; f.vy = -Math.abs(f.vy); }
  }

  if (S.flyCollide) resolveCollisions();

  for (let i = 0; i < n; i++) {
    active[i].root.position.x = active[i].fly.x;
    active[i].root.position.y = active[i].fly.y;
  }
}

function setFlyMode(m) {
  S.fly = m | 0;
  if (S.fly > 0) {
    initFly();
  } else {
    for (const d of dolls) d.fly = null;
    placeDolls();
  }
  save();
}

/* ---------------- 背景 ---------------- */

function applyBG(url) {
  const bg = document.getElementById('bg');
  if (!bg) return;
  bg.style.backgroundImage = url ? 'url("' + url + '")' : '';
  const nm = document.getElementById('bg-name');
  if (nm) nm.textContent = url ? '自定义' : '壁纸';
}

function bgFileToData(file, maxW) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const sc = Math.min(1, maxW / img.naturalWidth);
      const w = Math.max(1, Math.round(img.naturalWidth * sc));
      const h = Math.max(1, Math.round(img.naturalHeight * sc));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      let url = c.toDataURL('image/jpeg', 0.82);
      if (!url.startsWith('data:image/jpeg')) url = c.toDataURL('image/png');
      resolve(url);
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}


/* ---------------- BPM 自动识别 ---------------- */

function analyzeBPM(buf) {
  const sr = buf.sampleRate;
  const dur = Math.min(45, buf.duration);
  const n = Math.floor(dur * sr);
  const chN = buf.numberOfChannels;
  const c0 = buf.getChannelData(0);
  const c1 = chN > 1 ? buf.getChannelData(1) : null;

  // 降采样到 ~11025Hz 单声道
  const step = Math.max(1, Math.round(sr / 11025));
  const dsLen = Math.floor(n / step);
  const ds = new Float32Array(dsLen);
  const gain = 1 / (step * (c1 ? 2 : 1));
  for (let i = 0; i < dsLen; i++) {
    let acc = 0;
    const base = i * step;
    for (let k = 0; k < step; k++) acc += c0[base + k] + (c1 ? c1[base + k] : 0);
    ds[i] = acc * gain;
  }
  const fs = sr / step;

  // 帧能量（一阶差分强调瞬态 / 鼓点）
  const FRAME = 512, HOP = 128;
  const env = [];
  let prevE = 0;
  for (let i = 0; i + FRAME < dsLen; i += HOP) {
    let e = 0;
    for (let j = 1; j < FRAME; j++) { const d = ds[i + j] - ds[i + j - 1]; e += d * d; }
    e = Math.sqrt(e / FRAME);
    env.push(Math.max(0, e - prevE));
    prevE = e;
  }

  // 去趋势（减局部中值）
  const W = 20;
  const env2 = new Float32Array(env.length);
  for (let i = 0; i < env.length; i++) {
    const a = Math.max(0, i - W), b = Math.min(env.length, i + W + 1);
    const seg = env.slice(a, b).sort((x, y) => x - y);
    env2[i] = Math.max(0, env[i] - seg[seg.length >> 1]);
  }
  let any = false;
  for (let i = 0; i < env2.length; i++) if (env2[i] > 0) { any = true; break; }
  if (!any) throw new Error('no onset');

  const fps = fs / HOP;                                  // 帧率
  const minLag = Math.max(2, Math.floor((fps * 60) / 200));
  const maxLag = Math.ceil((fps * 60) / 50);

  // 自相关
  const ac = {};
  let sum = 0, cnt = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    const m = env2.length - lag;
    for (let i = 0; i < m; i++) s += env2[i] * env2[i + lag];
    s /= (m || 1);
    ac[lag] = s; sum += s; cnt++;
  }
  const avg = sum / (cnt || 1);

  // 局部峰 = 候选拍长
  const cand = [];
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    if (ac[lag] > ac[lag - 1] && ac[lag] > ac[lag + 1]) {
      const bpm = (60 * fps) / lag;
      if (bpm >= 50 && bpm <= 210) cand.push({ bpm, lag, score: ac[lag] });
    }
  }
  if (!cand.length) throw new Error('no peak');

  // 梳状滤波消歧（解决半速/倍速）
  const comb = (lag) => {
    const L = Math.max(2, Math.round(lag));
    const acc = new Float32Array(L);
    for (let i = 0; i < env2.length; i++) acc[i % L] += env2[i];
    let mx = 0, tot = 0;
    for (let i = 0; i < L; i++) { if (acc[i] > mx) mx = acc[i]; tot += acc[i]; }
    return mx / ((tot / L) || 1);
  };
  for (const c of cand) {
    c.comb = comb(c.lag);
    c.rank = c.score * Math.pow(c.comb, 1.5);
  }
  cand.sort((a, b) => b.rank - a.rank);

  const top = cand[0];
  const cands = [];
  for (const k of [1, 2, 0.5]) {
    const b = top.bpm * k;
    if (b >= 45 && b <= 220) cands.push(Math.round(b));
  }
  const ratio = top.score / (avg || 1);
  const conf = Math.max(0, Math.min(1, (ratio - 1) / 3.5));   // 更有区分度
  return { bpm: top.bpm, conf, cands: [...new Set(cands)] };
}

function detectBPM(arrayBuffer) {
  return new Promise((resolve, reject) => {
    const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Ctx) return reject(new Error('no OfflineAudioContext'));
    let settled = false;
    const ok = (buf) => {
      if (settled) return;
      settled = true;
      try { resolve(analyzeBPM(buf)); } catch (e) { reject(e); }
    };
    const bad = (e) => { if (!settled) { settled = true; reject(e); } };
    try {
      const oac = new Ctx(1, 1, 44100);
      const p = oac.decodeAudioData(arrayBuffer.slice(0), ok, bad);
      if (p && p.then) p.then(ok, bad);
    } catch (e) { bad(e); }
  });
}

function renderBpmCands(list, cur) {
  const box = $('#bpm-cands');
  if (!box) return;
  box.innerHTML = '';
  for (const b of list) {
    const el = document.createElement('div');
    el.className = 'cand' + (Math.abs(b - cur) < 1 ? ' on' : '');
    el.textContent = b;
    el.addEventListener('click', () => {
      setBpm(b);
      [...box.children].forEach((c) => c.classList.remove('on'));
      el.classList.add('on');
    });
    box.appendChild(el);
  }
}

async function analyzeBGM(auto) {
  const btn = $('#detect-bpm');
  const tag = $('#bpm-tag');
  if (btn) { btn.disabled = true; btn.textContent = '分析中…'; }
  try {
    const res = await fetch(audio.src);
    if (!res.ok) throw new Error('fetch ' + res.status);
    const ab = await res.arrayBuffer();
    const r = await detectBPM(ab);
    const bpm = Math.round(r.bpm);
    if (!auto || Math.abs(bpm - S.bpm) >= 2) setBpm(bpm);
    S.detected = bpm;
    if (tag) {
      tag.textContent = bpm + ' · 置信度 ' + Math.round(r.conf * 100) + '%';
      tag.className = 'bpm-tag ' + (r.conf > 0.5 ? 'ok' : 'warn');
    }
    renderBpmCands(r.cands, bpm);
    return r;
  } catch (e) {
    console.warn('bpm fail', e);
    if (tag) { tag.textContent = '识别失败，手动调'; tag.className = 'bpm-tag warn'; }
    return null;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '识别 BPM'; }
  }
}

/* ---------------- 尺寸 ---------------- */

function resize() {
  measureCover();
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.left = -VW / 2;
  camera.right = VW / 2;
  camera.top = VH / 2;
  camera.bottom = -VH / 2;
  camera.updateProjectionMatrix();
  placeDolls();
  setViewScale(S.view.s);
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 120));

/* ---------------- 主循环 ---------------- */

let lastT = performance.now();
let rafId = 0;

function frame(now) {
  rafId = requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0, (now - lastT) / 1000));
  lastT = now;

  readEnergy();

  // 节拍推进
  if (S.playing) {
    clock.acc += dt * (S.bpm / 60);
    if (clock.acc > 1e6) clock.acc = clock.acc % 1000;   // 防止长时间运行精度流失
  }

  // 面板展开/收起（JS 驱动的缓动）
  if (Math.abs(panelTarget - panelT) > 0.0015) {
    panelT += (panelTarget - panelT) * Math.min(1, dt * 15);
    paintPanel();
  }

  // 选中环呼吸
  if (S.sel && S.sel.selRing) {
    S.sel.selRing.material.opacity = 0.62 + Math.sin(now / 260) * 0.26;
  }

  // Q弹波形
  updateSquash(dt);

  // 屏保漂移
  if (S.fly > 0) flyStep(dt);

  const beatFrac = S.playing ? clock.acc - Math.floor(clock.acc) : 0;

  // 全局自动旋转
  if (S.autoRot) {
    S.rotYaw += dt * S.rotSpeed * S.rotDir;
    if (S.rotYaw > 360) S.rotYaw -= 360;
    if (S.rotYaw < -360) S.rotYaw += 360;
  }
  const yawBase = (S.yaw + S.rotYaw) * DEG;

  for (let i = 0; i < active.length; i++) {
    const d = active[i];

    // 原地 Q 弹：全体同一个波形值，脚底 y=0 钉死不动
    const sq = SQUASH.sq;
    const idle = S.playing ? 0 : Math.sin((now / 1000) * 1.15 + d.def.idx * 0.9) * 0.009;
    const sy = clamp(1 - sq + idle, 0.30, 1.80);
    const sxz = clamp(1 + sq * 0.55 - idle * 0.6, 0.30, 1.80);

    d.squashNode.scale.set(sxz, sy, sxz);
    d.jumpNode.position.y = 0;

    // 旋转：全局朝向 + 个体微差 + 呼吸摆
    if (!d.is2D) {
      d.modelWrap.rotation.y = yawBase + d.tilt + d.yaw * 0.9 + Math.sin((now / 1000) * 0.9 + d.def.idx * 1.3) * 0.028;
      d.modelWrap.rotation.z = sq * 0.055;
    }

    // 影子：跟着摊开 / 变淡
    const flat = clamp(sq, -0.2, 0.6);
    d.shadow.scale.set(1.02 * (1 + flat * 0.42), 0.28 * (1 - flat * 0.16), 1);
    d.shadow.material.opacity = 0.34 * (1 - flat * 0.35);
  }

  // 进度线
  if (S.playing && audio.duration) {
    $('#progress-bar').style.width = ((audio.currentTime / audio.duration) * 100).toFixed(2) + '%';
  }

  renderer.render(scene, camera);
}

/* ---------------- 启动 ---------------- */

function makeDust() {
  const box = $('#dust');
  const n = 16;
  for (let i = 0; i < n; i++) {
    const el = document.createElement('i');
    const s = 1.5 + hash(i * 3.1) * 2.6;
    el.style.width = el.style.height = s.toFixed(1) + 'px';
    el.style.left = (hash(i * 5.7) * 100).toFixed(2) + '%';
    el.style.top = (25 + hash(i * 9.3) * 70).toFixed(2) + '%';
    el.style.animationDuration = (13 + hash(i * 2.3) * 16).toFixed(1) + 's';
    el.style.animationDelay = (-hash(i * 7.7) * 20).toFixed(1) + 's';
    el.style.opacity = 0;
    box.appendChild(el);
  }
}

async function boot() {
  measureCover();
  resize();
  makeDust();
  buildRosterUI();

  // 恢复视图
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY + '.view') || 'null');
    if (v && typeof v.s === 'number') S.view = v;
  } catch (e) {}
  applyView(); syncScaleUI();

  // UI 初值
  setBpm(S.bpm);
  $('#elastic').value = Math.round(S.elastic * 100);
  $('#elastic-o').textContent = $('#elastic').value;
  $('#depth').value = Math.round(S.depth * 100);
  $('#depth-o').textContent = $('#depth').value;
  setYaw(S.yaw);
  $('#auto-rot').setAttribute('aria-checked', String(S.autoRot));
  $('#rot-speed').value = S.rotSpeed;
  $('#rot-dir').textContent = S.rotDir > 0 ? '↻' : '↺';
  $('#audio-gain').value = Math.round(S.audioGain * 100);
  $('#ag-o').textContent = $('#audio-gain').value;
  ['#elastic', '#depth', '#audio-gain', '#vol', '#bpm', '#rot-speed'].forEach((s) => setFill($(s)));
  audio.volume = ($('#vol').value | 0) / 100;

  await loadAll();

  placeDolls();
  $('#ld-num').textContent = '100';
  setTimeout(() => {
    $('#loader').classList.add('gone');
    frame(performance.now());
  }, 420);

  // 载入完成后自动进入“静止呼吸”状态；点击才播放
  setTimeout(() => { if (!S.playing) $('#hint').classList.remove('gone'); }, 1400);
}

boot();

/* 调试挂钩 */
window.__doll = { S, dolls, active, syncActive, toggleMember, buildRosterUI, addCustomImage, makeImageDoll, analyzeBGM, detectBPM, selectDoll, deselect, setFlyMode, flyStep, initFly, applyBG, play, pause, setViewScale, setYaw, camera, renderer, scene };