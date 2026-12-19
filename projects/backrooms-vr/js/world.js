/* ============================================================
   后室 Level0 ·无限 ——世界生成（纯数据，不碰 DOM / GL）
   ------------------------------------------------------------
   所有东西都由 (i, j) 网格坐标经整数哈希决定：
   同一个坐标永远长出同一个房间 —— 往回走，还是同一个世界。

   导出 window.BW（Node 里 module.exports 也能拿，方便离线测）
   ============================================================ */
var BW = (function () {
  'use strict';

  /* ---------- 尺寸 ---------- */
  var CELL = 3.0;        /* 一格的边长（米） */
  var CHUNK = 8;         /* 一块 = 8×8 格 */
  var CHUNK_M = CELL * CHUNK;   /* 24 米 */
  var WALL_H = 2.75;     /* 层高 */
  var WALL_T = 0.12;     /* 墙厚 */
  var LAMP_P = 0.30;     /* 每格装一盏灯的概率 */
  var TILE = 2.6;        /* 一张贴图铺几米 */
  var WALL_THR = 0.54;   /* 墙的阈值（越大墙越少） */
  var NF = 0.26;         /* 墙体噪声频率（越小墙越长） */
  var STRIDE = 8;        /* 每个顶点 8 个 float：pos3 nor3 mat light */

  /* ---------- 整数哈希（和 GL 无关，纯 JS 可复现） ---------- */
  function hashu(x, y) {
    var h = (Math.imul(x | 0, 747796405) + Math.imul(y | 0, 2891336453)) >>> 0;
    h = Math.imul(((h >>> ((h >>> 28) + 4)) ^ h) >>> 0, 277803737) >>> 0;
    return ((h >>> 22) ^ h) >>> 0;
  }
  function hashf(x, y) { return hashu(x, y) / 4294967296; }

  /* ---------- 平滑噪声（墙要成段，不能是棋盘） ---------- */
  function sm(t) { return t * t * (3 - 2 * t); }
  function vnoise(x, y) {
    var xi = Math.floor(x), yi = Math.floor(y);
    var fx = sm(x - xi), fy = sm(y - yi);
    var a = hashf(xi, yi), b = hashf(xi + 1, yi);
    var c = hashf(xi, yi + 1), d = hashf(xi + 1, yi + 1);
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
  }

  /* 竖墙：位于 x = i*CELL，沿 z 的第 j 段 */
  function wallV(i, j) {
    var n = vnoise(i * NF + 3.1, (j + 0.5) * NF + 1.7);
    var r = hashf(i * 131 + 7, j * 197 + 11) - 0.5;
    return n + r * 0.24 > WALL_THR;
  }
  /* 横墙：位于 z = j*CELL，沿 x 的第 i 段 */
  function wallH(i, j) {
    var n = vnoise((i + 0.5) * NF + 9.3, j * NF + 5.9);
    var r = hashf(i * 263 + 3, j * 149 + 29) - 0.5;
    return n + r * 0.24 > WALL_THR;
  }

  /* ---------- 灯光：3×3 邻格里的灯加起来 ---------- */
  function lampAt(x, y, z) {
    var ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    var s = 0;
    for (var dz = -1; dz <= 1; dz++) {
      for (var dx = -1; dx <= 1; dx++) {
        var i = ci + dx, j = cj + dz;
        if (hashf(i, j) < LAMP_P) {
          var lx = (i + 0.5) * CELL, lz = (j + 0.5) * CELL, ly = WALL_H - 0.08;
          var ax = lx - x, ay = ly - y, az = lz - z;
          s += 1 / (1 + (ax * ax + ay * ay + az * az) * 0.26);
        }
      }
    }
    return s;
  }

  /* ---------- 单位立方体（36 个顶点：pos + normal） ---------- */
  var CUBE = (function () {
    var F = [
      { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
      { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
      { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
      { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
      { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
      { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] }
    ];
    function corner(f, su, sv) {
      return [
        (f.n[0] + su * f.u[0] + sv * f.v[0]) * 0.5,
        (f.n[1] + su * f.u[1] + sv * f.v[1]) * 0.5,
        (f.n[2] + su * f.u[2] + sv * f.v[2]) * 0.5
      ];
    }
    var out = [];
    for (var k = 0; k < F.length; k++) {
      var f = F[k];
      var a = corner(f, -1, -1), b = corner(f, 1, -1);
      var c = corner(f, 1, 1), d = corner(f, -1, 1);
      out.push({ p: a, n: f.n }, { p: b, n: f.n }, { p: c, n: f.n },
               { p: a, n: f.n }, { p: c, n: f.n }, { p: d, n: f.n });
    }
    return out;
  })();

  /* ---------- 往顶点数组里塞一个盒子 ---------- */
  function pushBox(a, x, y, z, sx, sy, sz, mat) {
    for (var k = 0; k < CUBE.length; k++) {
      var v = CUBE[k];
      var wx = x + v.p[0] * sx, wy = y + v.p[1] * sy, wz = z + v.p[2] * sz;
      a.push(wx, wy, wz, v.n[0], v.n[1], v.n[2], mat,
             mat === 3 ? 2.5 : lampAt(wx, wy, wz));
    }
  }

  /* ---------- 朝上 / 朝下的方片（地板 / 天花板，按格切） ---------- */
  function pushQuadY(a, x, y, z, size, mat, up) {
    var h = size * 0.5, ny = up ? 1 : -1;
    var p = [
      [x - h, y, z - h], [x + h, y, z - h],
      [x + h, y, z + h], [x - h, y, z + h]
    ];
    var ord = [0, 1, 2, 0, 2, 3];
    for (var k = 0; k < 6; k++) {
      var q = p[ord[k]];
      a.push(q[0], q[1], q[2], 0, ny, 0, mat, lampAt(q[0], q[1], q[2]));
    }
  }

  /* ---------- 造一块 ---------- */
  function buildChunk(cx, cz) {
    var a = [];
    var x0 = cx * CHUNK, z0 = cz * CHUNK;
    for (var i = x0; i < x0 + CHUNK; i++) {
      for (var j = z0; j < z0 + CHUNK; j++) {
        if (wallV(i, j)) {
          pushBox(a, i * CELL, WALL_H * 0.5, (j + 0.5) * CELL, WALL_T, WALL_H, CELL, 0);
        }
        if (wallH(i, j)) {
          pushBox(a, (i + 0.5) * CELL, WALL_H * 0.5, j * CELL, CELL, WALL_H, WALL_T, 0);
        }
        if (hashf(i, j) < LAMP_P) {
          pushBox(a, (i + 0.5) * CELL, WALL_H - 0.03, (j + 0.5) * CELL, 0.62, 0.06, 1.24, 3);
        }
        pushQuadY(a, (i + 0.5) * CELL, 0, (j + 0.5) * CELL, CELL, 1, true);
        pushQuadY(a, (i + 0.5) * CELL, WALL_H, (j + 0.5) * CELL, CELL, 2, false);
      }
    }
    return { data: new Float32Array(a), count: a.length / STRIDE };
  }

  /* ---------- 连通性：从一格出发能走到多少格（带上限，探到就停） ---------- */
  function clusterSize(si, sj, cap) {
    var seen = {}, q = [[si, sj]], cnt = 0;
    while (q.length) {
      var p = q.pop();
      var i = p[0], j = p[1];
      var k = i + ',' + j;
      if (seen[k]) continue;
      seen[k] = 1;
      if (++cnt >= cap) return cnt;
      if (!wallV(i, j) && !seen[(i - 1) + ',' + j]) q.push([i - 1, j]);
      if (!wallV(i + 1, j) && !seen[(i + 1) + ',' + j]) q.push([i + 1, j]);
      if (!wallH(i, j) && !seen[i + ',' + (j - 1)]) q.push([i, j - 1]);
      if (!wallH(i, j + 1) && !seen[i + ',' + (j + 1)]) q.push([i, j + 1]);
    }
    return cnt;
  }

  /* ---------- 出生点：找一块敞亮、而且连着一大片世界的格子 ---------- */
  function findSpawn() {
    for (var r = 0; r < 30; r++) {
      for (var j = -r; j <= r; j++) {
        for (var i = -r; i <= r; i++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
          var w = 0;
          if (wallV(i, j)) w++;
          if (wallV(i + 1, j)) w++;
          if (wallH(i, j)) w++;
          if (wallH(i, j + 1)) w++;
          if (w > 2) continue;
          if (clusterSize(i, j, 4000) >= 4000) return [(i + 0.5) * CELL, (j + 0.5) * CELL];
        }
      }
    }
    return [CELL * 0.5, CELL * 0.5];
  }

  /* ---------- 圆-墙 碰撞（对着当前格子四条边夹一下） ---------- */
  function collide(nx, nz) {
    var R = 0.30 + WALL_T * 0.5;
    for (var e = 0; e < 2; e++) {
      var i = Math.floor(nx / CELL), j = Math.floor(nz / CELL);
      if (wallV(i, j)) { var lx = i * CELL; if (nx - lx < R) nx = lx + R; }
      if (wallV(i + 1, j)) { var rx = (i + 1) * CELL; if (rx - nx < R) nx = rx - R; }
      if (wallH(i, j)) { var lz = j * CELL; if (nz - lz < R) nz = lz + R; }
      if (wallH(i, j + 1)) { var rz = (j + 1) * CELL; if (rz - nz < R) nz = rz - R; }
    }
    return [nx, nz];
  }

  var API = {
    CELL: CELL, CHUNK: CHUNK, CHUNK_M: CHUNK_M,
    WALL_H: WALL_H, WALL_T: WALL_T, TILE: TILE, LAMP_P: LAMP_P,
    STRIDE: STRIDE,
    hashu: hashu, hashf: hashf, vnoise: vnoise,
    wallV: wallV, wallH: wallH, lampAt: lampAt,
    buildChunk: buildChunk, findSpawn: findSpawn, collide: collide
  };

  if (typeof window !== 'undefined') window.BW = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  return API;
})();
