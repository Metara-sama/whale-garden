/* ============================================================
   后室 Level0 ·无限 ——渲染 / 输入 / VR
   ------------------------------------------------------------
   渲染链：
     单目：scene → 屏幕
     VR ：scene → 左眼纹理 / 右眼纹理 → 畸变后处理 → 左半 / 右半
   输入：虚拟摇杆 / 拖动转头 / 键盘 / 手柄（Gamepad API）/ 陀螺仪
   对外：window.BR.init(canvas) → api
   ============================================================ */
(function () {
  'use strict';

  var W = window.BW;
  if (!W) { console.error('[backrooms] world.js 没加载'); return; }

  /* ---------- 常量 ---------- */
  var DEG = Math.PI / 180;
  var EYE_H = 1.62;          /* 眼高 */
  var IPD = 0.063;           /* 瞳距 */
  var FOV_MONO = 78;
  var FOG_COL = [0.60, 0.55, 0.36];
  var FOG_D = 0.0019;
  var NEAR = 0.08, FAR = 140;
  var VIEW_R = 2;            /* 视野里的块半径 */
  var CHUNK_M = W.CHUNK_M, CELL = W.CELL, TILE = W.TILE;

  /* ============================================================
     数学小工具
     ============================================================ */
  function qmul(a, b) {
    return [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
    ];
  }
  function qY(a) { return [0, Math.sin(a * 0.5), 0, Math.cos(a * 0.5)]; }
  function qX(a) { return [Math.sin(a * 0.5), 0, 0, Math.cos(a * 0.5)]; }
  function qZ(a) { return [0, 0, Math.sin(a * 0.5), Math.cos(a * 0.5)]; }

  function qrot(q, v) {
    var x = q[0], y = q[1], z = q[2], w = q[3];
    var vx = v[0], vy = v[1], vz = v[2];
    var tx = 2 * (y * vz - z * vy);
    var ty = 2 * (z * vx - x * vz);
    var tz = 2 * (x * vy - y * vx);
    return [
      vx + w * tx + (y * tz - z * ty),
      vy + w * ty + (z * tx - x * tz),
      vz + w * tz + (x * ty - y * tx)
    ];
  }

  function qmat3(q) {
    var x = q[0], y = q[1], z = q[2], w = q[3];
    var x2 = x + x, y2 = y + y, z2 = z + z;
    var xx = x * x2, xy = x * y2, xz = x * z2;
    var yy = y * y2, yz = y * z2, zz = z * z2;
    var wx = w * x2, wy = w * y2, wz = w * z2;
    return [
      1 - (yy + zz), xy + wz, xz - wy,
      xy - wz, 1 - (xx + zz), yz + wx,
      xz + wy, yz - wx, 1 - (xx + yy)
    ];
  }

  function viewFromQ(q, p) {
    var m = qmat3(q);
    var v = new Float32Array(16);
    v[0] = m[0]; v[1] = m[3]; v[2] = m[6];
    v[4] = m[1]; v[5] = m[4]; v[6] = m[7];
    v[8] = m[2]; v[9] = m[5]; v[10] = m[8];
    v[15] = 1;
    v[12] = -(m[0] * p[0] + m[3] * p[1] + m[6] * p[2]);
    v[13] = -(m[1] * p[0] + m[4] * p[1] + m[7] * p[2]);
    v[14] = -(m[2] * p[0] + m[5] * p[1] + m[8] * p[2]);
    return v;
  }

  function perspective(fovy, aspect, near, far) {
    var f = 1 / Math.tan(fovy * 0.5);
    var nf = 1 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, 2 * far * near * nf, 0
    ]);
  }

  function mul4(a, b) {
    var o = new Float32Array(16);
    for (var c = 0; c < 4; c++) {
      for (var r = 0; r < 4; r++) {
        o[c * 4 + r] =
          a[c * 4] * b[r] +
          a[c * 4 + 1] * b[4 + r] +
          a[c * 4 + 2] * b[8 + r] +
          a[c * 4 + 3] * b[12 + r];
      }
    }
    return o;
  }

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  /* ============================================================
     着色器
     ============================================================ */
  var VS_SCENE = [
    '#version 300 es',
    'precision highp float;',
    'layout(location=0) in vec3 aPos;',
    'layout(location=1) in vec3 aNor;',
    'layout(location=2) in float aMat;',
    'layout(location=3) in float aLight;',
    'uniform mat4 uVP;',
    'out vec3 vW; out vec3 vN; out float vMat; out float vLight;',
    'void main(){',
    '  vW = aPos; vN = aNor; vMat = aMat; vLight = aLight;',
    '  gl_Position = uVP * vec4(aPos, 1.0);',
    '}'
  ].join('\n');

  var FS_SCENE = [
    '#version 300 es',
    'precision highp float;',
    'uniform highp sampler2DArray uAtlas;',
    'uniform vec3 uCam;',
    'uniform vec3 uFogCol;',
    'uniform float uFogD;',
    'uniform float uTime;',
    'uniform float uTile;',
    'in vec3 vW; in vec3 vN; in float vMat; in float vLight;',
    'out vec4 o;',
    'void main(){',
    '  vec3 n = normalize(vN);',
    '  vec2 uv;',
    '  if (abs(n.y) > 0.5) uv = vW.xz;',
    '  else if (abs(n.x) > 0.5) uv = vec2(vW.z, vW.y);',
    '  else uv = vec2(vW.x, vW.y);',
    '  vec3 alb = texture(uAtlas, vec3(uv / uTile, vMat)).rgb;',
    '  float h = clamp(vW.y / 2.75, 0.0, 1.0);',
    '  float amb = 0.40 + 0.34 * h;',
    '  vec3 col = alb * (amb + vLight * 0.52);',
    '  if (vMat > 2.5) {',
    '    float fl = 0.92 + 0.08 * sin(uTime * 23.0 + vW.x * 0.6) * sin(uTime * 17.0 + vW.z * 0.45);',
    '    col = vec3(1.0, 0.96, 0.80) * (1.32 * fl);',
    '  }',
    '  float d = length(vW - uCam);',
    '  float f = 1.0 - exp(-d * d * uFogD);',
    '  col = mix(col, uFogCol, clamp(f, 0.0, 1.0));',
    '  o = vec4(col, 1.0);',
    '}'
  ].join('\n');

  var VS_POST = [
    '#version 300 es',
    'precision highp float;',
    'out vec2 vUv;',
    'void main(){',
    '  vec2 v = vec2(float((gl_VertexID & 1) * 4 - 1), float((gl_VertexID & 2) * 2 - 1));',
    '  gl_Position = vec4(v, 0.0, 1.0);',
    '  vUv = v * 0.5 + 0.5;',
    '}'
  ].join('\n');

  var FS_POST = [
    '#version 300 es',
    'precision highp float;',
    'uniform sampler2D uL;',
    'uniform sampler2D uR;',
    'uniform float uStereo;',
    'uniform float uK1;',
    'uniform float uK2;',
    'uniform float uCA;',
    'uniform float uVig;',
    'uniform float uAspect;',
    'in vec2 vUv;',
    'out vec4 o;',
    'void main(){',
    '  vec3 col;',
    '  if (uStereo < 0.5) {',
    '    col = texture(uL, vUv).rgb;',
    '  } else {',
    '    float side = vUv.x < 0.5 ? 0.0 : 1.0;',
    '    vec2 e = vec2(vUv.x * 2.0 - side, vUv.y);',
    '    vec2 d = e - 0.5;',
    '    vec2 da = vec2(d.x * uAspect, d.y);',
    '    float r2 = dot(da, da);',
    '    float k = 1.0 + uK1 * r2 + uK2 * r2 * r2;',
    '    vec2 base = 0.5 + d * k;',
    '    vec2 bR = 0.5 + d * k * (1.0 - uCA);',
    '    vec2 bB = 0.5 + d * k * (1.0 + uCA);',
    '    vec3 c;',
    '    if (side < 0.5) {',
    '      c.r = texture(uL, clamp(bR, 0.001, 0.999)).r;',
    '      c.g = texture(uL, clamp(base, 0.001, 0.999)).g;',
    '      c.b = texture(uL, clamp(bB, 0.001, 0.999)).b;',
    '    } else {',
    '      c.r = texture(uR, clamp(bR, 0.001, 0.999)).r;',
    '      c.g = texture(uR, clamp(base, 0.001, 0.999)).g;',
    '      c.b = texture(uR, clamp(bB, 0.001, 0.999)).b;',
    '    }',
    '    if (base.x < 0.0 || base.x > 1.0 || base.y < 0.0 || base.y > 1.0) c = vec3(0.0);',
    '    c *= 1.0 - uVig * r2;',
    '    col = c;',
    '  }',
    '  o = vec4(col, 1.0);',
    '}'
  ].join('\n');

  /* ============================================================
     贴图（Canvas2D 现画 4 张，塞进 2D 纹理数组）
     ============================================================ */
  function mulberry(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function makeCanvasTextures() {
    var S = 512;
    var out = [];
    var rnd = mulberry(12345);

    /* 0 黄壁纸 */
    (function () {
      var c = document.createElement('canvas'); c.width = c.height = S;
      var g = c.getContext('2d');
      g.fillStyle = '#c9b46a'; g.fillRect(0, 0, S, S);
      for (var x = 0; x < S; x += 32) {
        g.fillStyle = 'rgba(118,94,30,0.11)'; g.fillRect(x, 0, 10, S);
        g.fillStyle = 'rgba(255,248,205,0.07)'; g.fillRect(x + 16, 0, 4, S);
      }
      for (var k = 0; k < 26; k++) {
        var sx = rnd() * S, sy = rnd() * S, rad = 20 + rnd() * 80;
        var gr = g.createRadialGradient(sx, sy, 0, sx, sy, rad);
        gr.addColorStop(0, 'rgba(108,88,38,' + (0.05 + rnd() * 0.1).toFixed(3) + ')');
        gr.addColorStop(1, 'rgba(108,88,38,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(sx, sy, rad, 0, 7); g.fill();
      }
      for (var k2 = 0; k2 < 10; k2++) {
        var bx = rnd() * S, bh = 40 + rnd() * 120;
        var gr2 = g.createLinearGradient(0, S - bh, 0, S);
        gr2.addColorStop(0, 'rgba(70,60,25,0)');
        gr2.addColorStop(1, 'rgba(70,60,25,0.16)');
        g.fillStyle = gr2; g.fillRect(bx, S - bh, 20 + rnd() * 60, bh);
      }
      out.push(c);
    })();

    /* 1 米黄地毯 */
    (function () {
      var c = document.createElement('canvas'); c.width = c.height = S;
      var g = c.getContext('2d');
      g.fillStyle = '#8d7a4e'; g.fillRect(0, 0, S, S);
      var im = g.getImageData(0, 0, S, S), d = im.data;
      for (var i = 0; i < d.length; i += 4) {
        var n = (rnd() - 0.5) * 30;
        d[i] = clamp(d[i] + n, 0, 255);
        d[i + 1] = clamp(d[i + 1] + n, 0, 255);
        d[i + 2] = clamp(d[i + 2] + n * 0.7, 0, 255);
      }
      g.putImageData(im, 0, 0);
      g.strokeStyle = 'rgba(60,50,25,0.10)'; g.lineWidth = 1;
      for (var y = 0; y < S; y += 8) {
        g.beginPath(); g.moveTo(0, y + rnd() * 3); g.lineTo(S, y + rnd() * 3); g.stroke();
      }
      out.push(c);
    })();

    /* 2 吊顶板 */
    (function () {
      var c = document.createElement('canvas'); c.width = c.height = S;
      var g = c.getContext('2d');
      g.fillStyle = '#ddd7c2'; g.fillRect(0, 0, S, S);
      g.strokeStyle = 'rgba(118,110,88,0.55)'; g.lineWidth = 3;
      for (var k = 0; k <= S; k += 64) {
        g.beginPath(); g.moveTo(k, 0); g.lineTo(k, S); g.stroke();
        g.beginPath(); g.moveTo(0, k); g.lineTo(S, k); g.stroke();
      }
      for (var i = 0; i < 500; i++) {
        g.fillStyle = 'rgba(120,112,90,' + (0.03 + rnd() * 0.05).toFixed(3) + ')';
        g.fillRect(rnd() * S, rnd() * S, 3 + rnd() * 6, 3 + rnd() * 6);
      }
      out.push(c);
    })();

    /* 3 灯板 */
    (function () {
      var c = document.createElement('canvas'); c.width = c.height = S;
      var g = c.getContext('2d');
      g.fillStyle = '#fff4d6'; g.fillRect(0, 0, S, S);
      g.fillStyle = '#fffdf2';
      g.fillRect(40, 40, S - 80, S - 80);
      g.strokeStyle = 'rgba(200,190,150,0.5)'; g.lineWidth = 6;
      g.strokeRect(40, 40, S - 80, S - 80);
      out.push(c);
    })();

    return out;
  }

  /* ============================================================
     init
     ============================================================ */
  function init(canvas) {
    var gl = canvas.getContext('webgl2', {
      antialias: false, alpha: false, depth: true, stencil: false,
      powerPreference: 'high-performance'
    });
    if (!gl) throw new Error('这个设备没有 WebGL2。换 Chrome / 更新系统再试。');

    var qs = {};
    location.search.replace(/[?&]([^=&]+)=?([^&]*)/g, function (m, k, v) {
      qs[decodeURIComponent(k)] = decodeURIComponent(v || '');
      return '';
    });

    /* ---------- 参数 ---------- */
    var k1 = qs.k1 !== undefined ? parseFloat(qs.k1) : 0.20;
    var k2 = qs.k2 !== undefined ? parseFloat(qs.k2) : 0.22;
    var cAber = qs.ca !== undefined ? parseFloat(qs.ca) : 0.004;
    var fovVR = qs.fov !== undefined ? parseFloat(qs.fov) : 96;
    var ipd = qs.ipd !== undefined ? parseFloat(qs.ipd) : IPD;
    var startVr = qs.vr === '1';

    /* ---------- 着色器 ---------- */
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error('shader 编译失败: ' + gl.getShaderInfoLog(s));
      }
      return s;
    }
    function mkProg(vs, fs) {
      var p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        throw new Error('link 失败: ' + gl.getProgramInfoLog(p));
      }
      return p;
    }
    var progScene = mkProg(VS_SCENE, FS_SCENE);
    var progPost = mkProg(VS_POST, FS_POST);

    function U(p, names) {
      var o = {};
      for (var i = 0; i < names.length; i++) o[names[i]] = gl.getUniformLocation(p, names[i]);
      return o;
    }
    var US = U(progScene, ['uVP', 'uAtlas', 'uCam', 'uFogCol', 'uFogD', 'uTime', 'uTile']);
    var UP = U(progPost, ['uL', 'uR', 'uStereo', 'uK1', 'uK2', 'uCA', 'uVig', 'uAspect']);

    /* ---------- 贴图数组 ---------- */
    var atlas = gl.createTexture();
    (function () {
      var canvases = makeCanvasTextures();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, atlas);
      gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, 512, 512, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (var i = 0; i < 4; i++) {
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, 512, 512, 1,
          gl.RGBA, gl.UNSIGNED_BYTE, canvases[i]);
      }
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    })();

    /* ---------- 后处理用的空 VAO ---------- */
    var postVao = gl.createVertexArray();

    /* ---------- 分块 ---------- */
    var chunks = {};
    var curCX = 1e9, curCZ = 1e9;

    function addChunk(cx, cz) {
      var c = W.buildChunk(cx, cz);
      var vao = gl.createVertexArray();
      var vbo = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, c.data, gl.STATIC_DRAW);
      var S = 8 * 4;
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, S, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, S, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, S, 24);
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, S, 28);
      gl.bindVertexArray(null);
      return { vao: vao, vbo: vbo, count: c.count };
    }
    function delChunk(c) {
      gl.deleteVertexArray(c.vao);
      gl.deleteBuffer(c.vbo);
    }
    function updateChunks(x, z) {
      var cx = Math.floor(x / CHUNK_M), cz = Math.floor(z / CHUNK_M);
      if (cx === curCX && cz === curCZ) return;
      curCX = cx; curCZ = cz;
      var want = {};
      for (var dz = -VIEW_R; dz <= VIEW_R; dz++) {
        for (var dx = -VIEW_R; dx <= VIEW_R; dx++) {
          var k = (cx + dx) + ',' + (cz + dz);
          want[k] = 1;
          if (!chunks[k]) chunks[k] = addChunk(cx + dx, cz + dz);
        }
      }
      for (var kk in chunks) {
        if (!want[kk]) { delChunk(chunks[kk]); delete chunks[kk]; }
      }
    }

    /* ---------- 状态 ---------- */
    var spawn = W.findSpawn();
    var px = spawn[0], pz = spawn[1];
    var yaw = 0, pitch = 0;
    var camQ = [0, 0, 0, 1];
    var stick = { x: 0, y: 0 };
    var padF = 0, padS = 0, padLookX = 0, padLookY = 0, pad = null;
    var running = false;
    var keys = {};
    var velF = 0, velS = 0;
    var bob = 0, bobPhase = 0;
    var time = 0;
    var vr = false;
    var resScale = 1;
    var Wd = 0, Hd = 0;          /* 画布像素尺寸（起名避让 W = world） */
    var eyes = [null, null], eyeW = 0, eyeH = 0;

    /* ---------- 陀螺仪 ---------- */
    var gyro = { has: false, alpha: 0, beta: 0, gamma: 0 };
    var yawRef = 0;

    function onOrient(e) {
      if (e.alpha === null || e.alpha === undefined) return;
      gyro.has = true;
      gyro.alpha = e.alpha; gyro.beta = e.beta; gyro.gamma = e.gamma;
    }
    window.addEventListener('deviceorientation', onOrient);

    function requestGyro() {
      if (typeof DeviceOrientationEvent !== 'undefined' &&
          typeof DeviceOrientationEvent.requestPermission === 'function') {
        try {
          var p = DeviceOrientationEvent.requestPermission();
          if (p && p.then) p.then(function () {}).catch(function () {});
        } catch (e) {}
      }
    }

    function screenAngle() {
      var a = 0;
      if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') {
        a = screen.orientation.angle;
      } else if (typeof window.orientation === 'number') {
        a = window.orientation;
      }
      return a * DEG;
    }

    function gyroQuat() {
      var a = (gyro.alpha - yawRef) * DEG;
      var b = gyro.beta * DEG;
      var g = -gyro.gamma * DEG;
      var q = qmul(qmul(qY(a), qX(b)), qZ(g));
      q = qmul(q, [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]);   /* 摄像头朝外 */
      q = qmul(q, qZ(-screenAngle()));                    /* 屏幕方向补偿 */
      return q;
    }

    /* ---------- 眼睛纹理 ---------- */
    function makeEye(w, h) {
      var tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      var fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

      var rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      return { fb: fb, tex: tex, rb: rb };
    }
    function destroyEyes() {
      for (var e = 0; e < 2; e++) {
        var o = eyes[e];
        if (!o) continue;
        gl.deleteFramebuffer(o.fb);
        gl.deleteTexture(o.tex);
        gl.deleteRenderbuffer(o.rb);
        eyes[e] = null;
      }
    }

    /* ---------- 尺寸 ---------- */
    function sizeCheck() {
      var dpr = Math.min(window.devicePixelRatio || 1, 1.6) * resScale;
      var w = Math.max(64, Math.round((window.innerWidth || 360) * dpr));
      var h = Math.max(64, Math.round((window.innerHeight || 640) * dpr));
      if (w !== Wd || h !== Hd) {
        Wd = w; Hd = h;
        canvas.width = w; canvas.height = h;
      }
    }

    /* ---------- 渲染 ---------- */
    function drawScene(vp, camPos) {
      gl.useProgram(progScene);
      gl.uniformMatrix4fv(US.uVP, false, vp);
      gl.uniform3f(US.uCam, camPos[0], camPos[1], camPos[2]);
      gl.uniform3f(US.uFogCol, FOG_COL[0], FOG_COL[1], FOG_COL[2]);
      gl.uniform1f(US.uFogD, FOG_D);
      gl.uniform1f(US.uTime, time);
      gl.uniform1f(US.uTile, TILE);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, atlas);
      gl.uniform1i(US.uAtlas, 0);
      for (var k in chunks) {
        var c = chunks[k];
        gl.bindVertexArray(c.vao);
        gl.drawArrays(gl.TRIANGLES, 0, c.count);
      }
      gl.bindVertexArray(null);
    }

    function render() {
      if (!vr) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, Wd, Hd);
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.clearColor(FOG_COL[0], FOG_COL[1], FOG_COL[2], 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        var proj = perspective(FOV_MONO * DEG, Wd / Hd, NEAR, FAR);
        var cp = [px, EYE_H + bob, pz];
        drawScene(mul4(proj, viewFromQ(camQ, cp)), cp);
        return;
      }

      var ew = Math.max(1, Wd >> 1), eh = Hd;
      if (!eyes[0] || eyeW !== ew || eyeH !== eh) {
        destroyEyes();
        eyeW = ew; eyeH = eh;
        eyes[0] = makeEye(ew, eh);
        eyes[1] = makeEye(ew, eh);
      }
      var asp = ew / eh;
      var projV = perspective(fovVR * DEG, asp, NEAR, FAR);
      var rv = qrot(camQ, [1, 0, 0]);

      for (var e = 0; e < 2; e++) {
        var s = e === 0 ? -1 : 1;
        var cp2 = [px + rv[0] * ipd * 0.5 * s, EYE_H, pz + rv[2] * ipd * 0.5 * s];
        gl.bindFramebuffer(gl.FRAMEBUFFER, eyes[e].fb);
        gl.viewport(0, 0, ew, eh);
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.clearColor(FOG_COL[0], FOG_COL[1], FOG_COL[2], 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        drawScene(mul4(projV, viewFromQ(camQ, cp2)), cp2);
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, Wd, Hd);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(progPost);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, eyes[0].tex);
      gl.uniform1i(UP.uL, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, eyes[1].tex);
      gl.uniform1i(UP.uR, 1);
      gl.uniform1f(UP.uStereo, 1);
      gl.uniform1f(UP.uK1, k1);
      gl.uniform1f(UP.uK2, k2);
      gl.uniform1f(UP.uCA, cAber);
      gl.uniform1f(UP.uVig, 0.18);
      gl.uniform1f(UP.uAspect, asp);
      gl.bindVertexArray(postVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    }

    /* ============================================================
       输入
       ============================================================ */
    var stickEl = document.getElementById('stick');
    var knobEl = document.getElementById('knob');

    function bindStick() {
      if (!stickEl || !knobEl) return;
      var active = false, cxs = 0, cys = 0, R = 46;
      function move(e) {
        var dx = e.clientX - cxs, dy = e.clientY - cys;
        var d = Math.hypot(dx, dy);
        if (d > R) { dx = dx / d * R; dy = dy / d * R; }
        stick.x = dx / R;
        stick.y = -dy / R;
        knobEl.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)';
      }
      stickEl.addEventListener('pointerdown', function (e) {
        var r = stickEl.getBoundingClientRect();
        cxs = r.left + r.width * 0.5; cys = r.top + r.height * 0.5;
        R = r.width * 0.40;
        active = true;
        move(e);
        try { stickEl.setPointerCapture(e.pointerId); } catch (err) {}
        e.preventDefault();
      });
      stickEl.addEventListener('pointermove', function (e) { if (active) move(e); });
      function up() {
        active = false;
        stick.x = 0; stick.y = 0;
        knobEl.style.transform = 'translate(0px,0px)';
      }
      stickEl.addEventListener('pointerup', up);
      stickEl.addEventListener('pointercancel', up);
    }
    bindStick();

    /* 拖动转头（单目） */
    var lookId = -1, lookX = 0, lookY = 0;
    canvas.addEventListener('pointerdown', function (e) {
      if (vr) return;
      lookId = e.pointerId; lookX = e.clientX; lookY = e.clientY;
    });
    canvas.addEventListener('pointermove', function (e) {
      if (e.pointerId !== lookId) return;
      var dx = e.clientX - lookX, dy = e.clientY - lookY;
      lookX = e.clientX; lookY = e.clientY;
      yaw -= dx * 0.0032;
      pitch = clamp(pitch - dy * 0.0032, -1.45, 1.45);
    });
    function endLook(e) { if (e.pointerId === lookId) lookId = -1; }
    window.addEventListener('pointerup', endLook);
    window.addEventListener('pointercancel', endLook);

    /* 键盘 */
    window.addEventListener('keydown', function (e) {
      var k = e.key.toLowerCase();
      keys[k] = 1;
      if (k === 'v') setVr(!vr);
      if (k === 'shift') running = true;
    });
    window.addEventListener('keyup', function (e) {
      keys[e.key.toLowerCase()] = 0;
      if (e.key.toLowerCase() === 'shift') running = false;
    });

    /* 手柄 */
    var gpB = false;
    function pollPad() {
      var gps = navigator.getGamepads ? navigator.getGamepads() : null;
      pad = null;
      if (gps) {
        for (var i = 0; i < gps.length; i++) if (gps[i] && gps[i].connected) { pad = gps[i]; break; }
      }
      if (!pad) { padF = padS = padLookX = padLookY = 0; return; }
      var ax = pad.axes, dz = 0.16;
      var lx = ax[0] || 0, ly = ax[1] || 0;
      if (Math.abs(lx) < dz) lx = 0;
      if (Math.abs(ly) < dz) ly = 0;
      padS = lx; padF = -ly;
      var rx = ax[2] || 0, ry = ax[3] || 0;
      if (Math.abs(rx) < dz) rx = 0;
      if (Math.abs(ry) < dz) ry = 0;
      padLookX = rx; padLookY = ry;
      if (pad.buttons[0] && pad.buttons[0].pressed) running = true;
      var b = !!(pad.buttons[1] && pad.buttons[1].pressed);
      if (b && !gpB) setVr(!vr);
      gpB = b;
    }

    /* ============================================================
       更新
       ============================================================ */
    function update(dt) {
      time += dt;
      pollPad();
      if (padLookX || padLookY) {
        yaw -= padLookX * 2.3 * dt;
        pitch = clamp(pitch - padLookY * 1.7 * dt, -1.45, 1.45);
      }

      var kf = 0, ks = 0;
      if (keys['w'] || keys['arrowup']) kf += 1;
      if (keys['s'] || keys['arrowdown']) kf -= 1;
      if (keys['d'] || keys['arrowright']) ks += 1;
      if (keys['a'] || keys['arrowleft']) ks -= 1;

      var F = stick.y + kf + padF;
      var S = stick.x + ks + padS;
      var mag = Math.hypot(F, S);
      if (mag > 1) { F /= mag; S /= mag; }
      velF += (F - velF) * Math.min(1, dt * 9);
      velS += (S - velS) * Math.min(1, dt * 9);

      if (vr && gyro.has) camQ = gyroQuat();
      else camQ = qmul(qY(yaw), qX(pitch));

      var f = qrot(camQ, [0, 0, -1]);
      var r = qrot(camQ, [1, 0, 0]);
      var fl = Math.hypot(f[0], f[2]) || 1;
      var rl = Math.hypot(r[0], r[2]) || 1;
      var vx = (f[0] / fl) * velF + (r[0] / rl) * velS;
      var vz = (f[2] / fl) * velF + (r[2] / rl) * velS;
      var sp = running ? 4.6 : 2.6;

      if (Math.abs(vx) + Math.abs(vz) > 1e-4) {
        var np = W.collide(px + vx * sp * dt, pz + vz * sp * dt);
        px = np[0]; pz = np[1];
      }

      var spd2 = Math.hypot(vx, vz);
      if (spd2 > 0.05) bobPhase += dt * spd2 * 5.4;
      bob = vr ? 0 : Math.sin(bobPhase) * 0.016 * Math.min(1, spd2);

      updateChunks(px, pz);
    }

    /* ============================================================
       VR 开关
       ============================================================ */
    function setVr(on) {
      on = !!on;
      if (on === vr) return;
      vr = on;
      document.body.classList.toggle('vr', vr);
      var fb = document.getElementById('wg-fs-btn');
      if (fb) fb.style.display = vr ? 'none' : '';

      if (vr) {
        yawRef = gyro.has ? gyro.alpha - yaw / DEG : 0;
        try {
          if (window.WGFullscreen && !window.WGFullscreen.isOn()) window.WGFullscreen.enter();
        } catch (e) {}
        try {
          if (screen.orientation && screen.orientation.lock) {
            var p = screen.orientation.lock('landscape');
            if (p && p.catch) p.catch(function () {});
          }
        } catch (e2) {}
        requestGyro();
      } else {
        try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (e3) {}
        var f = qrot(camQ, [0, 0, -1]);
        yaw = Math.atan2(-f[0], -f[2]);
        pitch = clamp(Math.asin(clamp(f[1], -1, 1)), -1.4, 1.4);
      }
    }
    function toggleVr() { setVr(!vr); }

    /* ---------- VR里双击退出 ---------- */
    var tapT = 0;
    canvas.addEventListener('pointerdown', function () {
      if (!vr) return;
      var now = performance.now();
      if (now - tapT < 320) setVr(false);
      tapT = now;
    });

    /* ============================================================
       声音（荧光灯嗡鸣）
       ============================================================ */
    var AC = null, master = null, sndOn = true;
    function initAudio() {
      if (AC) return;
      var C = window.AudioContext || window.webkitAudioContext;
      if (!C) return;
      try {
        AC = new C();
        master = AC.createGain(); master.gain.value = sndOn ? 0.5 : 0;
        master.connect(AC.destination);

        var g1 = AC.createGain(); g1.gain.value = 0.035; g1.connect(master);
        var o1 = AC.createOscillator(); o1.type = 'sine'; o1.frequency.value = 100;
        o1.connect(g1); o1.start();
        var g2 = AC.createGain(); g2.gain.value = 0.02; g2.connect(master);
        var o2 = AC.createOscillator(); o2.type = 'sine'; o2.frequency.value = 50;
        o2.connect(g2); o2.start();

        var len = Math.floor(AC.sampleRate * 2);
        var buf = AC.createBuffer(1, len, AC.sampleRate);
        var d = buf.getChannelData(0);
        for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.4;
        var src = AC.createBufferSource(); src.buffer = buf; src.loop = true;
        var lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 320;
        var gn = AC.createGain(); gn.gain.value = 0.05;
        src.connect(lp); lp.connect(gn); gn.connect(master); src.start();
      } catch (e) { AC = null; }
    }
    function toggleSound() {
      sndOn = !sndOn;
      if (master) master.gain.value = sndOn ? 0.5 : 0;
      return sndOn;
    }

    /* ============================================================
       主循环
       ============================================================ */
    var lastT = 0, accT = 0, frames = 0, fpsVal = 0;
    function frame(t) {
      requestAnimationFrame(frame);
      if (!t) t = performance.now();
      var dt = (t - lastT) / 1000;
      lastT = t;
      if (!(dt > 0) || dt > 0.1) dt = 0.016;

      sizeCheck();
      update(dt);
      render();

      accT += dt; frames++;
      if (accT >= 1.0) {
        fpsVal = frames / accT; accT = 0; frames = 0;
        if (!document.hidden) {
          if (fpsVal < 42 && resScale > 0.55) resScale = Math.max(0.55, resScale * 0.92);
          else if (fpsVal > 57 && resScale < 1) resScale = Math.min(1, resScale * 1.04);
        }
      }
    }

    /* ---------- 开跑 ---------- */
    sizeCheck();
    updateChunks(px, pz);
    requestAnimationFrame(frame);
    if (startVr) setVr(true);

    return {
      start: function () {
        initAudio();
        if (AC && AC.state === 'suspended') { try { AC.resume(); } catch (e) {} }
      },
      setVr: setVr,
      toggleVr: toggleVr,
      isVr: function () { return vr; },
      toggleSound: toggleSound,
      teleport: function (x, z) { px = x; pz = z; },
      state: function () {
        return { px: px, pz: pz, yaw: yaw, pitch: pitch, vr: vr, gyro: gyro.has, fps: fpsVal, res: resScale };
      }
    };
  }

  window.BR = { init: init };
})();