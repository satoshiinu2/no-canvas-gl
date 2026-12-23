// egui.js - NCGL (ES5 software rasterizer) demo scene
// Canvas も WebGL もなし。古い IE (JScript) でも動くよう ES3 相当で書いてある。
// 地形 / トーラス結び目 / 水面反射 / ガラス球 / リング / パーティクル / 自動画質調整。

(function () {
  // ---------- 小物 ----------
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smooth(a, b, v) {
    var t = clamp((v - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }
  function param(name, def) {
    var s = "";
    try { s = window.location.search || ""; } catch (e) { s = ""; }
    var key = name + "=";
    var i = s.indexOf(key);
    if (i < 0) return def;
    var rest = s.substring(i + key.length);
    var amp = rest.indexOf("&");
    if (amp >= 0) rest = rest.substring(0, amp);
    return rest;
  }
  function on(el, ev, fn) {
    if (!el) return;
    if (el.addEventListener) el.addEventListener(ev, fn, false);
    else if (el.attachEvent) el.attachEvent("on" + ev, fn);
  }

  var SIN_TABLE = [];
  for (var sti = 0; sti < 2048; sti++) SIN_TABLE.push(Math.sin(sti / 2048 * Math.PI * 2));
  function sinFast(x) { return SIN_TABLE[(x * 325.949) & 2047]; }

  var HAS_TYPED = false;
  try { HAS_TYPED = new Float32Array(1).length === 1; } catch (e) { HAS_TYPED = false; }

  var FIXED_T = parseFloat(param("t", "-1"));
  var BASE_W = HAS_TYPED ? 384 : 160;
  var BASE_H = HAS_TYPED ? 288 : 120;
  var resParam = param("res", "");
  if (resParam) {
    var rp = resParam.split("x");
    if (rp.length === 2) { BASE_W = parseInt(rp[0], 10); BASE_H = parseInt(rp[1], 10); }
  }

  var W = BASE_W;
  var H = BASE_H;
  var focal = H * 1.05;
  var dc = NCGL.createDrawContext(W, H);
  var presenter = NCGL.createPresenter(document.getElementById("view"), {
    background: { r: 5, g: 8, b: 18 },
    onError: function (e) {
      var el = document.getElementById("log");
      if (el) el.appendChild(document.createTextNode("error: " + ((e && e.message) || e) + "\r\n"));
    }
  });

  // ---------- ノイズ (地形生成用、起動時だけ) ----------
  function hash2(x, y) {
    var n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return n - Math.floor(n);
  }
  function vnoise(x, y) {
    var ix = Math.floor(x), iy = Math.floor(y);
    var fx = x - ix, fy = y - iy;
    var sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    var a = hash2(ix, iy), b = hash2(ix + 1, iy);
    var c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
    return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
  }
  function fbm(x, y) {
    return vnoise(x, y) * 0.55 + vnoise(x * 2.13 + 7, y * 2.13 + 3) * 0.28 +
      vnoise(x * 4.41 + 13, y * 4.41 + 9) * 0.17;
  }

  // ---------- メッシュ共通 ----------
  function makeClip(n) {
    var out = new Array(n);
    for (var i = 0; i < n; i++) out[i] = [0, 0, 0, 0];
    return out;
  }
  // 格子メッシュ (cols x rows 頂点) の三角形リスト。step で LOD。
  // flip=false: (a,c,b)(a,d,c) / flip=true: (a,d,b)(b,d,c)
  function gridTris(cols, rows, step, attrs, flip) {
    var tris = [];
    for (var y = 0; y + step < rows; y += step) {
      for (var x = 0; x + step < cols; x += step) {
        var a = y * cols + x;
        var b = a + step;
        var d = a + step * cols;
        var c = d + step;
        if (flip) {
          tris.push({ i: [a, d, b], a0: attrs[a], a1: attrs[d], a2: attrs[b] });
          tris.push({ i: [b, d, c], a0: attrs[b], a1: attrs[d], a2: attrs[c] });
        } else {
          tris.push({ i: [a, c, b], a0: attrs[a], a1: attrs[c], a2: attrs[b] });
          tris.push({ i: [a, d, c], a0: attrs[a], a1: attrs[d], a2: attrs[c] });
        }
      }
    }
    return tris;
  }
  var trisDrawn = 0;
  function drawMesh(mat, clip, tris) {
    for (var i = 0; i < tris.length; i++) {
      var t = tris[i];
      mat.a0 = t.a0; mat.a1 = t.a1; mat.a2 = t.a2;
      NCGL.drawIndexedTriangles(dc, mat, clip, t.i);
    }
    trisDrawn += tris.length;
  }

  // ---------- 行列 (3x3, 行優先の平坦配列) ----------
  function matMul(a, b) {
    var o = new Array(9);
    for (var r = 0; r < 3; r++) {
      for (var c = 0; c < 3; c++) {
        o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
      }
    }
    return o;
  }
  function matRotX(t) {
    var c = Math.cos(t), s = Math.sin(t);
    return [1, 0, 0, 0, c, -s, 0, s, c];
  }
  function matRotY(t) {
    var c = Math.cos(t), s = Math.sin(t);
    return [c, 0, s, 0, 1, 0, -s, 0, c];
  }
  function matRotZ(t) {
    var c = Math.cos(t), s = Math.sin(t);
    return [c, -s, 0, s, c, 0, 0, 0, 1];
  }

  // 頂点をまとめてビュー変換して clip 配列へ書く。
  // m: 合成済み回転 (view * model), tr: 平行移動 (ビュー空間)
  // step>1 のときは格子の step 刻みの頂点だけ変換する (LOD 用)。
  function transformGrid(pos, clip, cols, rows, step, m, tr) {
    for (var y = 0; y < rows; y += step) {
      for (var x = 0; x < cols; x += step) {
        var vi = y * cols + x;
        var p = vi * 3;
        var px = pos[p], py = pos[p + 1], pz = pos[p + 2];
        var vx = m[0] * px + m[1] * py + m[2] * pz + tr[0];
        var vy = m[3] * px + m[4] * py + m[5] * pz + tr[1];
        var vz = m[6] * px + m[7] * py + m[8] * pz + tr[2];
        var o = clip[vi];
        o[0] = vx * focal + vz * W * 0.5;
        o[1] = -vy * focal + vz * H * 0.5;
        o[2] = vz;
        o[3] = vz;
      }
    }
  }
  function transformAll(pos, clip, n, m, tr) {
    for (var vi = 0; vi < n; vi++) {
      var p = vi * 3;
      var px = pos[p], py = pos[p + 1], pz = pos[p + 2];
      var vx = m[0] * px + m[1] * py + m[2] * pz + tr[0];
      var vy = m[3] * px + m[4] * py + m[5] * pz + tr[1];
      var vz = m[6] * px + m[7] * py + m[8] * pz + tr[2];
      var o = clip[vi];
      o[0] = vx * focal + vz * W * 0.5;
      o[1] = -vy * focal + vz * H * 0.5;
      o[2] = vz;
      o[3] = vz;
    }
  }
  // 法線 (単位ベクトル) をモデル回転して attr へ書く
  function rotateNormals(norm, attrs, cols, rows, step, m) {
    for (var y = 0; y < rows; y += step) {
      for (var x = 0; x < cols; x += step) {
        var vi = y * cols + x;
        var p = vi * 3;
        var nx = norm[p], ny = norm[p + 1], nz = norm[p + 2];
        var a = attrs[vi];
        a[0] = m[0] * nx + m[1] * ny + m[2] * nz;
        a[1] = m[3] * nx + m[4] * ny + m[5] * nz;
        a[2] = m[6] * nx + m[7] * ny + m[8] * nz;
      }
    }
  }

  // ---------- 地形 ----------
  var T_N = 28;              // 格子分割数
  var T_SIZE = 30;           // ワールド寸法
  var T_COLS = T_N + 1;
  var terrainPos = [];
  var terrainAttr = [];      // [r,g,b,nx,ny,nz]
  var terrainClip = makeClip(T_COLS * T_COLS);
  (function buildTerrain() {
    var heights = [];
    var ix, iz;
    for (iz = 0; iz < T_COLS; iz++) {
      for (ix = 0; ix < T_COLS; ix++) {
        var x = (ix / T_N - 0.5) * T_SIZE;
        var z = (iz / T_N - 0.5) * T_SIZE;
        var d = Math.sqrt(x * x + z * z);
        var ringD = 9.4 + (fbm(x * 0.18 + 11, z * 0.18 + 4) - 0.5) * 3.4;
        var ring = Math.exp(-((d - ringD) * (d - ringD)) / (2 * 3.0 * 3.0));
        var h = -3.0 + ring * (4.4 + fbm(x * 0.22 + 3, z * 0.22 + 8) * 2.4)
          + (fbm(x * 0.5, z * 0.5) - 0.5) * 0.9 * smooth(3, 9, d)
          - smooth(11.5, 15, d) * 2.4;
        heights.push(h);
        terrainPos.push(x, h, z);
      }
    }
    function heightAt(ix, iz) {
      ix = clamp(ix, 0, T_N); iz = clamp(iz, 0, T_N);
      return heights[iz * T_COLS + ix];
    }
    for (iz = 0; iz < T_COLS; iz++) {
      for (ix = 0; ix < T_COLS; ix++) {
        var vi = iz * T_COLS + ix;
        var h = heights[vi];
        var cell = T_SIZE / T_N;
        var dx = (heightAt(ix + 1, iz) - heightAt(ix - 1, iz)) / (2 * cell);
        var dz = (heightAt(ix, iz + 1) - heightAt(ix, iz - 1)) / (2 * cell);
        var inv = 1 / Math.sqrt(dx * dx + 1 + dz * dz);
        var nx = -dx * inv, ny = inv, nz = -dz * inv;
        // 高さと傾斜で色を決める
        var r, g, b;
        var vary = 0.82 + hash2(ix * 3.1, iz * 2.7) * 0.36;
        if (h < -0.25) { r = 0.10; g = 0.23; b = 0.26; }          // 湖底
        else if (h < 0.22) { r = 0.76; g = 0.66; b = 0.44; }      // 砂
        else if (h < 1.7) { r = 0.20; g = 0.54; b = 0.24; }       // 草
        else if (h < 2.9) { r = 0.37; g = 0.44; b = 0.28; }       // 潅木/岩混じり
        else { r = 0.85; g = 0.88; b = 0.95; }                    // 雪
        if (ny < 0.80 && h >= 0.22) {                              // 急斜面は岩
          var rock = smooth(0.80, 0.50, ny);
          r = lerp(r, 0.45, rock); g = lerp(g, 0.42, rock); b = lerp(b, 0.46, rock);
        }
        terrainAttr.push([r * vary, g * vary, b * vary, nx, ny, nz]);
      }
    }
  })();
  var terrainLit = [];
  for (var tli = 0; tli < terrainAttr.length; tli++) terrainLit.push([0, 0, 0]);
  var terrainTris1 = gridTris(T_COLS, T_COLS, 1, terrainLit, false);
  var terrainTris2 = gridTris(T_COLS, T_COLS, 2, terrainLit, false);
  var terrainTris4 = gridTris(T_COLS, T_COLS, 4, terrainLit, false);

  // ---------- トーラス結び目 ----------
  var K_U = 72, K_V = 10;
  var K_COLS = K_U + 1, K_ROWS = K_V + 1;
  var knotPos = [], knotNorm = [], knotAttr = [];
  var knotClip = makeClip(K_COLS * K_ROWS);
  var knotReflClip = makeClip(K_COLS * K_ROWS);
  (function buildKnot() {
    var i, j;
    for (j = 0; j < K_ROWS; j++) {
      var v = (j / K_V) * Math.PI * 2;
      var cv = Math.cos(v), sv = Math.sin(v);
      for (i = 0; i < K_COLS; i++) {
        var u = (i / K_U) * Math.PI * 2;
        // 中心曲線とその微分
        var cu = Math.cos(u), su = Math.sin(u);
        var c2 = Math.cos(2 * u), s2 = Math.sin(2 * u);
        var c3 = Math.cos(3 * u), s3 = Math.sin(3 * u);
        var rad = 2 + c3;
        var cx = rad * c2, cy = rad * s2, cz = s3;
        var tx = -3 * s3 * c2 - 2 * rad * s2;
        var ty = -3 * s3 * s2 + 2 * rad * c2;
        var tz = 3 * c3;
        var tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
        tx /= tl; ty /= tl; tz /= tl;
        // フレーム: N = normalize(cross(T, up)), B = cross(T, N)
        var nx = tz * 0 - 0 * 1; // cross(T,[0,1,0]) = [tz*0? ] を展開
        nx = -tz; // cross((tx,ty,tz),(0,1,0)) = (ty*0-tz*1, tz*0-tx*0, tx*1-ty*0)
        var ny = 0;
        var nz = tx;
        var nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (nl < 1e-6) { nx = 1; ny = 0; nz = 0; nl = 1; }
        nx /= nl; ny /= nl; nz /= nl;
        var bx = ty * nz - tz * ny;
        var by = tz * nx - tx * nz;
        var bz = tx * ny - ty * nx;
        var tube = 0.48;
        var scale = 0.80;
        var ox = cv * nx + sv * bx;
        var oy = cv * ny + sv * by;
        var oz = cv * nz + sv * bz;
        knotPos.push((cx + tube * ox) * scale, (cy + tube * oy) * scale, (cz + tube * oz) * scale);
        knotNorm.push(ox, oy, oz);
        knotAttr.push([0, 1, 0]);
      }
    }
  })();
  var knotTris1 = gridTris(K_COLS, K_ROWS, 1, knotAttr, true);
  var knotTris2 = gridTris(K_COLS, K_ROWS, 2, knotAttr, true);

  // ---------- ガラス球 (正二十面体 1回細分) ----------
  var spherePos = [], sphereNorm = [], sphereAttr = [], sphereTris = [];
  var sphereClip = null;
  (function buildSphere() {
    var t = (1 + Math.sqrt(5)) / 2;
    var verts = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
      [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]
    ];
    var faces = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]
    ];
    var R = 3.55;
    var cache = {};
    function addVert(x, y, z) {
      var l = Math.sqrt(x * x + y * y + z * z);
      x /= l; y /= l; z /= l;
      spherePos.push(x * R, y * R, z * R);
      sphereNorm.push(x, y, z);
      sphereAttr.push([x, y, z]);
      return sphereAttr.length - 1;
    }
    var baseIdx = [];
    var i;
    for (i = 0; i < verts.length; i++) baseIdx.push(addVert(verts[i][0], verts[i][1], verts[i][2]));
    function mid(a, b) {
      var key = a < b ? a + "_" + b : b + "_" + a;
      if (cache[key] !== undefined) return cache[key];
      var pa = a * 3, pb = b * 3;
      var idx = addVert(
        sphereNorm[pa] + sphereNorm[pb],
        sphereNorm[pa + 1] + sphereNorm[pb + 1],
        sphereNorm[pa + 2] + sphereNorm[pb + 2]
      );
      cache[key] = idx;
      return idx;
    }
    for (i = 0; i < faces.length; i++) {
      var a = baseIdx[faces[i][0]], b = baseIdx[faces[i][1]], c = baseIdx[faces[i][2]];
      var ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      var sub = [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]];
      for (var k = 0; k < 4; k++) {
        var s = sub[k];
        sphereTris.push({ i: s, a0: sphereAttr[s[0]], a1: sphereAttr[s[1]], a2: sphereAttr[s[2]] });
      }
    }
    sphereClip = makeClip(sphereAttr.length);
  })();

  // ---------- 水面 ----------
  var waterPos = [-17, 0, -17, 17, 0, -17, 17, 0, 17, -17, 0, 17];
  var waterAttr = [[-17, -17], [17, -17], [17, 17], [-17, 17]];
  var waterClip = makeClip(4);
  var waterTris = [
    { i: [0, 2, 1], a0: waterAttr[0], a1: waterAttr[2], a2: waterAttr[1] },
    { i: [0, 3, 2], a0: waterAttr[0], a1: waterAttr[3], a2: waterAttr[2] }
  ];

  // ---------- マテリアル ----------
  var FOG = [0.13, 0.17, 0.32];
  var terrainMat = {
    cull: true, a0: null, a1: null, a2: null,
    fragmentShader: function (bary, depth, out) {
      var a = this.a0, b = this.a1, c = this.a2;
      var b0 = bary[0], b1 = bary[1], b2 = bary[2];
      var fog = depth / (depth + 13);
      var r = a[0] * b0 + b[0] * b1 + c[0] * b2;
      var g = a[1] * b0 + b[1] * b1 + c[1] * b2;
      var bl = a[2] * b0 + b[2] * b1 + c[2] * b2;
      out[0] = r + (FOG[0] - r) * fog;
      out[1] = g + (FOG[1] - g) * fog;
      out[2] = bl + (FOG[2] - bl) * fog;
      out[3] = 1;
      return out;
    }
  };

  function knotFragment(bary, depth, out) {
    var a = this.a0, b = this.a1, c = this.a2;
    var b0 = bary[0], b1 = bary[1], b2 = bary[2];
    var nx = a[0] * b0 + b[0] * b1 + c[0] * b2;
    var ny = a[1] * b0 + b[1] * b1 + c[1] * b2;
    var nz = a[2] * b0 + b[2] * b1 + c[2] * b2;
    if (this.mirror) ny = -ny;
    var il = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz + 1e-9);
    nx *= il; ny *= il; nz *= il;
    var diff = nx * this.lx + ny * this.ly + nz * this.lz;
    if (diff < 0) diff = 0;
    var ndh = nx * this.hx + ny * this.hy + nz * this.hz;
    if (ndh < 0) ndh = 0;
    var spec = ndh * ndh; spec *= spec; spec *= spec; spec *= spec; spec *= spec; // ^32
    var ndv = nx * this.vx + ny * this.vy + nz * this.vz;
    var fres = 1 - (ndv > 0 ? ndv : 0);
    fres *= fres;
    // 虹色グラデーション (法線方向で紫→シアン、フレネルでピンク)
    var tt = 0.5 + 0.55 * nx + 0.35 * ny + 0.45 * nz;
    tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
    var r = 0.50 + (0.05 - 0.50) * tt;
    var g = 0.08 + (0.82 - 0.08) * tt;
    var bl = 0.85 + (0.96 - 0.85) * tt;
    var pk = fres * 0.9;
    r += (1.0 - r) * pk; g += (0.34 - g) * pk; bl += (0.80 - bl) * pk;
    var light = 0.36 + 0.88 * diff;
    var fog = depth / (depth + 26) * 0.6;
    r = r * light + spec * 0.9 + fres * 0.22;
    g = g * light + spec * 0.9 + fres * 0.30;
    bl = bl * light + spec + fres * 0.38;
    out[0] = (r + (FOG[0] - r) * fog) * this.dim;
    out[1] = (g + (FOG[1] - g) * fog) * this.dim;
    out[2] = (bl + (FOG[2] - bl) * fog) * this.dim;
    out[3] = 1;
    return out;
  }
  var knotMat = {
    cull: true, a0: null, a1: null, a2: null, mirror: false, dim: 1,
    lx: 0, ly: 1, lz: 0, hx: 0, hy: 1, hz: 0, vx: 0, vy: 0, vz: -1,
    fragmentShader: knotFragment
  };
  var knotReflMat = {
    cull: false, a0: null, a1: null, a2: null, mirror: true, dim: 0.95,
    lx: 0, ly: 1, lz: 0, hx: 0, hy: 1, hz: 0, vx: 0, vy: 0, vz: -1,
    fragmentShader: knotFragment
  };

  var waterMat = {
    cull: true, a0: null, a1: null, a2: null, time: 0,
    fragmentShader: function (bary, depth, out) {
      var wx = this.a0[0] * bary[0] + this.a1[0] * bary[1] + this.a2[0] * bary[2];
      var wz = this.a0[1] * bary[0] + this.a1[1] * bary[1] + this.a2[1] * bary[2];
      var t = this.time;
      var s = sinFast(wx * 2.1 + t * 1.7) + sinFast(wz * 1.7 - t * 1.25) +
        sinFast((wx + wz) * 1.05 + t * 0.7);
      var sparkle = s - 1.85;
      if (sparkle < 0) sparkle = 0;
      sparkle *= sparkle * 0.8;
      var far = depth / (depth + 9);
      out[0] = 0.02 + 0.11 * far + sparkle * 0.75;
      out[1] = 0.18 + 0.10 * far + sparkle * 0.85;
      out[2] = 0.26 + 0.20 * far + sparkle;
      out[3] = 0.34 + far * 0.22;
      return out;
    }
  };

  var sphereMat = {
    cull: true, a0: null, a1: null, a2: null, vx: 0, vy: 0, vz: -1, time: 0,
    fragmentShader: function (bary, depth, out) {
      var a = this.a0, b = this.a1, c = this.a2;
      var nx = a[0] * bary[0] + b[0] * bary[1] + c[0] * bary[2];
      var ny = a[1] * bary[0] + b[1] * bary[1] + c[1] * bary[2];
      var nz = a[2] * bary[0] + b[2] * bary[1] + c[2] * bary[2];
      var ndv = nx * this.vx + ny * this.vy + nz * this.vz;
      var fres = 1 - (ndv > 0 ? ndv : 0);
      fres *= fres * fres;
      out[0] = 0.45 + fres * 0.55;
      out[1] = 0.75 + fres * 0.25;
      out[2] = 1.0;
      out[3] = 0.05 + fres * 0.55;
      return out;
    }
  };

  // ---------- 背景 (グラデーション+星+月) とビネット ----------
  var bgPixels = null;
  var vigIndex = [], vigFactor = [];
  function pack(r, g, b) {
    return (255 << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255);
  }
  function buildBackground() {
    var n = W * H;
    bgPixels = HAS_TYPED ? new Uint32Array(n) : new Array(n);
    var moonX = W * 0.74, moonY = H * 0.20;
    var x, y;
    for (y = 0; y < H; y++) {
      var v = y / H;
      var r, g, b;
      if (v < 0.62) {
        var k = v / 0.62;
        r = lerp(4, 26, k); g = lerp(6, 30, k); b = lerp(18, 66, k);
        // 地平線付近の紫
        var glow = smooth(0.38, 0.62, v);
        r += glow * 34; g += glow * 6; b += glow * 30;
      } else {
        var k2 = (v - 0.62) / 0.38;
        r = lerp(24, 6, k2); g = lerp(28, 10, k2); b = lerp(58, 24, k2);
      }
      for (x = 0; x < W; x++) {
        var rr = r, gg = g, bb = b;
        var mdx = x - moonX, mdy = y - moonY;
        var md2 = mdx * mdx + mdy * mdy;
        var moonR = H * 0.028;
        if (md2 < moonR * moonR) { rr = 238; gg = 242; bb = 255; }
        else {
          var halo = Math.exp(-md2 / (H * H * 0.03)) * 46;
          rr += halo * 0.8; gg += halo * 0.9; bb += halo * 1.15;
        }
        bgPixels[y * W + x] = pack(rr | 0, gg | 0, bb | 0);
      }
    }
    // 星
    var stars = Math.floor(W * H / 430);
    for (var i = 0; i < stars; i++) {
      var sx = Math.floor(hash2(i * 1.7, 4.2) * W);
      var sy = Math.floor(Math.pow(hash2(i * 2.3, 9.1), 1.6) * H * 0.62);
      var br = 90 + Math.floor(hash2(i * 3.9, 1.3) * 165);
      bgPixels[sy * W + sx] = pack(br, br, Math.min(255, br + 30));
    }
    // ビネット対象ピクセル
    vigIndex = []; vigFactor = [];
    var cx = W * 0.5, cy = H * 0.5;
    var maxD = Math.sqrt(cx * cx + cy * cy);
    for (y = 0; y < H; y++) {
      for (x = 0; x < W; x++) {
        var dx = x - cx, dy = y - cy;
        var d = Math.sqrt(dx * dx + dy * dy) / maxD;
        if (d > 0.55) {
          var f = 1 - smooth(0.55, 1.05, d) * 0.52;
          vigIndex.push(y * W + x);
          vigFactor.push(f);
        }
      }
    }
  }

  // ---------- ピクセル直描き (リング / パーティクル) ----------
  var camPos = [0, 5, 13];
  var viewM = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  var projTmp = [0, 0, 0];
  function project(x, y, z, out) {
    var dx = x - camPos[0], dy = y - camPos[1], dz = z - camPos[2];
    var vx = viewM[0] * dx + viewM[1] * dy + viewM[2] * dz;
    var vy = viewM[3] * dx + viewM[4] * dy + viewM[5] * dz;
    var vz = viewM[6] * dx + viewM[7] * dy + viewM[8] * dz;
    if (vz < 0.35) return false;
    out[0] = vx * focal / vz + W * 0.5;
    out[1] = -vy * focal / vz + H * 0.5;
    out[2] = 1 / vz;
    return true;
  }
  function addPixel(x, y, invW, r, g, b) {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    var i = y * W + x;
    if (invW < dc.depth[i] * 0.995) return;
    var p = dc.pixels32[i];
    var nr = (p & 255) + r; if (nr > 255) nr = 255;
    var ng = ((p >> 8) & 255) + g; if (ng > 255) ng = 255;
    var nb = ((p >> 16) & 255) + b; if (nb > 255) nb = 255;
    dc.pixels32[i] = (255 << 24) | (nb << 16) | (ng << 8) | nr;
  }
  var lineA = [0, 0, 0], lineB = [0, 0, 0];
  function drawLine3D(x1, y1, z1, x2, y2, z2, r, g, b) {
    if (!project(x1, y1, z1, lineA)) return;
    if (!project(x2, y2, z2, lineB)) return;
    var dx = lineB[0] - lineA[0], dy = lineB[1] - lineA[1];
    var steps = Math.max(Math.abs(dx), Math.abs(dy));
    if (steps < 1) steps = 1;
    if (steps > 400) steps = 400;
    for (var i = 0; i <= steps; i++) {
      var t = i / steps;
      addPixel(
        Math.round(lineA[0] + dx * t),
        Math.round(lineA[1] + dy * t),
        lineA[2] + (lineB[2] - lineA[2]) * t,
        r, g, b
      );
    }
  }

  // パーティクル (蛍) の種
  var P_MAX = 320;
  var pSeed = [];
  for (var pi = 0; pi < P_MAX; pi++) {
    pSeed.push([
      hash2(pi * 1.31, 2.2) * Math.PI * 2,      // 角度
      3.2 + hash2(pi * 2.17, 5.5) * 9.5,        // 半径
      hash2(pi * 3.71, 8.8),                    // 高さ位相
      0.5 + hash2(pi * 4.13, 1.9)               // 速度
    ]);
  }

  // ---------- 画質 ----------
  var QUALITY = [
    { res: 1.00, terrain: 1, knot: 1, refl: 1, particles: 320, post: 1, sphere: 1 },
    { res: 1.00, terrain: 1, knot: 1, refl: 0, particles: 200, post: 1, sphere: 1 },
    { res: 0.85, terrain: 2, knot: 2, refl: 0, particles: 140, post: 0, sphere: 1 },
    { res: 0.70, terrain: 2, knot: 2, refl: 0, particles: 90, post: 0, sphere: 0 },
    { res: 0.55, terrain: 4, knot: 2, refl: 0, particles: 50, post: 0, sphere: 0 }
  ];
  var quality = parseInt(param("q", HAS_TYPED ? "0" : "2"), 10);
  if (isNaN(quality)) quality = 0;
  quality = clamp(quality, 0, QUALITY.length - 1);
  var autoQuality = param("auto", "1") !== "0" && !resParam;

  function applyQuality() {
    var q = QUALITY[quality];
    var nw = Math.max(64, Math.round(BASE_W * q.res / 4) * 4);
    var nh = Math.max(48, Math.round(BASE_H * q.res / 4) * 4);
    if (nw !== W || nh !== H || !bgPixels) {
      W = nw; H = nh; focal = H * 1.05;
      dc.width = W; dc.height = H;
      if (HAS_TYPED) {
        dc.depth = new Float32Array(W * H);
        dc.pixels32 = new Uint32Array(W * H);
      } else {
        dc.depth = new Array(W * H);
        dc.pixels32 = new Array(W * H);
      }
      buildBackground();
    }
  }

  // ---------- 入力 ----------
  var dragYaw = 0, dragPitch = 0, zoom = 1;
  var paused = false, pauseAt = 0, timeOffset = 0;
  var dragging = false, lastMX = 0, lastMY = 0;
  on(document, "mousedown", function (e) {
    dragging = true;
    lastMX = e.clientX; lastMY = e.clientY;
  });
  on(document, "mousemove", function (e) {
    if (!dragging) return;
    dragYaw += (e.clientX - lastMX) * 0.005;
    dragPitch = clamp(dragPitch + (e.clientY - lastMY) * 0.004, -0.55, 0.55);
    lastMX = e.clientX; lastMY = e.clientY;
  });
  on(document, "mouseup", function () { dragging = false; });
  on(document, "dblclick", function () { dragYaw = 0; dragPitch = 0; zoom = 1; });
  function onWheel(e) {
    var d = e.wheelDelta ? -e.wheelDelta : (e.detail || 0) * 40;
    zoom = clamp(zoom * (d > 0 ? 1.09 : 0.92), 0.45, 1.8);
  }
  on(document, "mousewheel", onWheel);
  on(document, "DOMMouseScroll", onWheel);
  on(document, "keydown", function (e) {
    var code = e.keyCode || e.which;
    if (code === 32) { // space
      paused = !paused;
      if (paused) pauseAt = lastTimeMs;
      else timeOffset += lastTimeMs - pauseAt;
      if (e.preventDefault) e.preventDefault();
    } else if (code === 82) { // R
      dragYaw = 0; dragPitch = 0; zoom = 1;
    } else if (code === 81) { // Q
      autoQuality = false;
      quality = (quality + 1) % QUALITY.length;
      applyQuality();
    }
  });

  // ---------- 本体 ----------
  var lastTimeMs = 0;
  var frameCount = 0, fpsCount = 0, fpsLast = 0, fpsValue = 0;
  var cpuAvg = 0, intervalAvg = 0, lastFrameMs = -1, qualityCooldown = 0;
  var hudEl = document.getElementById("hud");
  var backendName = presenter.element && presenter.element.tagName
    ? presenter.element.tagName.toLowerCase() : "?";

  function render(timeMs) {
    var cpuStart = new Date().getTime();
    lastTimeMs = timeMs;
    var t;
    if (FIXED_T >= 0) t = FIXED_T;
    else if (paused) t = (pauseAt - timeOffset) / 1000;
    else t = (timeMs - timeOffset) / 1000;

    var q = QUALITY[quality];
    trisDrawn = 0;

    // カメラ
    var yaw = t * 0.07 + dragYaw;
    var pitch = clamp(0.35 + Math.sin(t * 0.11) * 0.13 + dragPitch, 0.10, 1.05);
    var radius = (10.8 + Math.sin(t * 0.05 + 1) * 1.7) * zoom;
    var target = [Math.sin(t * 0.09) * 0.6, 2.05, Math.cos(t * 0.07) * 0.6];
    camPos[0] = target[0] + Math.sin(yaw) * Math.cos(pitch) * radius;
    camPos[1] = target[1] + Math.sin(pitch) * radius;
    camPos[2] = target[2] + Math.cos(yaw) * Math.cos(pitch) * radius;
    var fx = target[0] - camPos[0], fy = target[1] - camPos[1], fz = target[2] - camPos[2];
    var fl = Math.sqrt(fx * fx + fy * fy + fz * fz);
    fx /= fl; fy /= fl; fz /= fl;
    var rx = fz * 0 - 0; // right = cross(forward, up) の展開
    rx = -fz; // cross((fx,fy,fz),(0,1,0)) = (fy*0-fz*1, fz*0-fx*0, fx*1-fy*0)
    var ry = 0;
    var rz = fx;
    var rl = Math.sqrt(rx * rx + rz * rz);
    rx /= rl; rz /= rl;
    var ux = ry * fz - rz * fy;
    var uy = rz * fx - rx * fz;
    var uz = rx * fy - ry * fx;
    viewM = [rx, ry, rz, ux, uy, uz, fx, fy, fz];

    // 光源 (ゆっくり回る)
    var sunA = t * 0.06 + 0.8;
    var lx = Math.cos(sunA) * 0.72, ly = 0.62, lz = Math.sin(sunA) * 0.72;
    var ll = Math.sqrt(lx * lx + ly * ly + lz * lz);
    lx /= ll; ly /= ll; lz /= ll;
    // 視線方向 (結び目中心からカメラへ)
    var knotC = [0, 3.05 + Math.sin(t * 0.8) * 0.22, 0];
    var vx = camPos[0] - knotC[0], vy = camPos[1] - knotC[1], vz = camPos[2] - knotC[2];
    var vl = Math.sqrt(vx * vx + vy * vy + vz * vz);
    vx /= vl; vy /= vl; vz /= vl;
    var hx = lx + vx, hy = ly + vy, hz = lz + vz;
    var hl = Math.sqrt(hx * hx + hy * hy + hz * hz);
    hx /= hl; hy /= hl; hz /= hl;

        var mats = [knotMat, knotReflMat];
    for (var mi = 0; mi < 2; mi++) {
      mats[mi].lx = lx; mats[mi].ly = ly; mats[mi].lz = lz;
      mats[mi].hx = hx; mats[mi].hy = hy; mats[mi].hz = hz;
      mats[mi].vx = vx; mats[mi].vy = vy; mats[mi].vz = vz;
    }
    sphereMat.vx = vx; sphereMat.vy = vy; sphereMat.vz = vz;
    waterMat.time = t;

    // 背景コピー + 深度クリア
    var pixels = dc.pixels32, depth = dc.depth;
    if (pixels.set && depth.fill) {
      pixels.set(bgPixels);
      depth.fill(0);
    } else {
      for (var i = 0, n = W * H; i < n; i++) {
        pixels[i] = bgPixels[i];
        depth[i] = 0;
      }
    }

    // ビュー平行移動 (ワールド原点基準): tr = -viewM * camPos
    var trWorld = [
      -(viewM[0] * camPos[0] + viewM[1] * camPos[1] + viewM[2] * camPos[2]),
      -(viewM[3] * camPos[0] + viewM[4] * camPos[1] + viewM[5] * camPos[2]),
      -(viewM[6] * camPos[0] + viewM[7] * camPos[1] + viewM[8] * camPos[2])
    ];

    // 地形
    var tStep = q.terrain;
    transformGrid(terrainPos, terrainClip, T_COLS, T_COLS, tStep, viewM, trWorld);
    for (var ty2 = 0; ty2 < T_COLS; ty2 += tStep) {
      for (var tx2 = 0; tx2 < T_COLS; tx2 += tStep) {
        var tvi = ty2 * T_COLS + tx2;
        var ta = terrainAttr[tvi];
        var tdiff = ta[3] * lx + ta[4] * ly + ta[5] * lz;
        if (tdiff < 0) tdiff = 0;
        var tlight = 0.44 + 0.18 * ta[4] + 0.85 * tdiff;
        var tl2 = terrainLit[tvi];
        tl2[0] = ta[0] * tlight;
        tl2[1] = ta[1] * tlight;
        tl2[2] = ta[2] * tlight;
      }
    }
    drawMesh(terrainMat, terrainClip,
      tStep === 1 ? terrainTris1 : tStep === 2 ? terrainTris2 : terrainTris4);

    // 結び目のモデル行列
    var knotModel = matMul(matRotY(t * 0.42),
      matMul(matRotX(1.15 + Math.sin(t * 0.23) * 0.45), matRotZ(t * 0.17)));
    var knotView = matMul(viewM, knotModel);
    // 中心のビュー座標
    var kcView = [
      viewM[0] * (knotC[0] - camPos[0]) + viewM[1] * (knotC[1] - camPos[1]) + viewM[2] * (knotC[2] - camPos[2]),
      viewM[3] * (knotC[0] - camPos[0]) + viewM[4] * (knotC[1] - camPos[1]) + viewM[5] * (knotC[2] - camPos[2]),
      viewM[6] * (knotC[0] - camPos[0]) + viewM[7] * (knotC[1] - camPos[1]) + viewM[8] * (knotC[2] - camPos[2])
    ];
    var kStep = q.knot;
    rotateNormals(knotNorm, knotAttr, K_COLS, K_ROWS, kStep, knotModel);

    // 水面反射 (鏡像を先に描いて、水面を半透明で重ねる)
    if (q.refl) {
      var mirrorModel = [
        knotModel[0], knotModel[1], knotModel[2],
        -knotModel[3], -knotModel[4], -knotModel[5],
        knotModel[6], knotModel[7], knotModel[8]
      ];
      var reflView = matMul(viewM, mirrorModel);
      var reflC = [knotC[0], -knotC[1], knotC[2]];
      var rcView = [
        viewM[0] * (reflC[0] - camPos[0]) + viewM[1] * (reflC[1] - camPos[1]) + viewM[2] * (reflC[2] - camPos[2]),
        viewM[3] * (reflC[0] - camPos[0]) + viewM[4] * (reflC[1] - camPos[1]) + viewM[5] * (reflC[2] - camPos[2]),
        viewM[6] * (reflC[0] - camPos[0]) + viewM[7] * (reflC[1] - camPos[1]) + viewM[8] * (reflC[2] - camPos[2])
      ];
      transformGrid(knotPos, knotReflClip, K_COLS, K_ROWS, 2, reflView, rcView);
      drawMesh(knotReflMat, knotReflClip, knotTris2);
    }

    // 水面
    transformAll(waterPos, waterClip, 4, viewM, trWorld);
    drawMesh(waterMat, waterClip, waterTris);

    // 結び目本体
    transformGrid(knotPos, knotClip, K_COLS, K_ROWS, kStep, knotView, kcView);
    drawMesh(knotMat, knotClip, kStep === 1 ? knotTris1 : knotTris2);

    // ガラス球
    if (q.sphere) {
      var sphereModel = matMul(matRotY(-t * 0.11), matRotX(t * 0.07));
      var sphereView = matMul(viewM, sphereModel);
      transformAll(spherePos, sphereClip, sphereAttr.length, sphereView, kcView);
      for (var si = 0; si < sphereAttr.length; si++) {
        var sp = si * 3;
        var snx = sphereNorm[sp], sny = sphereNorm[sp + 1], snz = sphereNorm[sp + 2];
        var sa = sphereAttr[si];
        sa[0] = sphereModel[0] * snx + sphereModel[1] * sny + sphereModel[2] * snz;
        sa[1] = sphereModel[3] * snx + sphereModel[4] * sny + sphereModel[5] * snz;
        sa[2] = sphereModel[6] * snx + sphereModel[7] * sny + sphereModel[8] * snz;
      }
      drawMesh(sphereMat, sphereClip, sphereTris);
    }

    // ジャイロリング (ピクセル直描き)
    var ringDefs = [
      { r: 3.70, cr: 40, cg: 190, cb: 220, ax: 1.35, sp: 0.55 },
      { r: 4.10, cr: 220, cg: 70, cb: 180, ax: 0.5, sp: -0.38 },
      { r: 4.50, cr: 240, cg: 170, cb: 60, ax: 2.2, sp: 0.27 }
    ];
    for (var ri = 0; ri < ringDefs.length; ri++) {
      var rd = ringDefs[ri];
      var rm = matMul(matRotY(t * rd.sp + ri * 2.1), matRotX(rd.ax + Math.sin(t * 0.3 + ri) * 0.25));
      var prevX = 0, prevY = 0, prevZ = 0, firstX = 0, firstY = 0, firstZ = 0;
      var segs = 72;
      for (var sgi = 0; sgi <= segs; sgi++) {
        var ang = (sgi / segs) * Math.PI * 2;
        var lx2 = Math.cos(ang) * rd.r, lz2 = Math.sin(ang) * rd.r;
        var wx = knotC[0] + rm[0] * lx2 + rm[2] * lz2;
        var wy = knotC[1] + rm[3] * lx2 + rm[5] * lz2;
        var wz = knotC[2] + rm[6] * lx2 + rm[8] * lz2;
        if (sgi === 0) { firstX = wx; firstY = wy; firstZ = wz; }
        else drawLine3D(prevX, prevY, prevZ, wx, wy, wz, rd.cr, rd.cg, rd.cb);
        prevX = wx; prevY = wy; prevZ = wz;
      }
    }

    // 蛍パーティクル
    var pCount = Math.min(q.particles, P_MAX);
    for (var ppi = 0; ppi < pCount; ppi++) {
      var seed = pSeed[ppi];
      var ang2 = seed[0] + t * 0.05 * seed[3];
      var rad2 = seed[1] + Math.sin(t * 0.4 * seed[3] + seed[0] * 3) * 0.5;
      var py2 = 0.25 + ((seed[2] + t * 0.03 * seed[3]) % 1) * 5.6;
      var px2 = Math.cos(ang2) * rad2;
      var pz2 = Math.sin(ang2) * rad2;
      if (!project(px2, py2, pz2, projTmp)) continue;
      var tw = 0.55 + 0.45 * Math.sin(t * 3.1 * seed[3] + seed[0] * 7);
      var fade = clamp(1.6 - projTmp[2] * 6, 0.15, 1);
      var br = Math.floor(190 * tw * fade);
      var sx2 = Math.round(projTmp[0]), sy2 = Math.round(projTmp[1]);
      addPixel(sx2, sy2, projTmp[2], br, Math.floor(br * 0.82), Math.floor(br * 0.35));
      if (projTmp[2] > 0.14) {
        addPixel(sx2 + 1, sy2, projTmp[2], br >> 1, (br * 0.41) | 0, (br * 0.18) | 0);
        addPixel(sx2, sy2 + 1, projTmp[2], br >> 1, (br * 0.41) | 0, (br * 0.18) | 0);
      }
    }

    // ビネット
    if (q.post) {
      for (var vi2 = 0; vi2 < vigIndex.length; vi2++) {
        var idx = vigIndex[vi2];
        var f = vigFactor[vi2];
        var p = pixels[idx];
        pixels[idx] = (255 << 24) |
          ((((p >> 16) & 255) * f) | 0) << 16 |
          ((((p >> 8) & 255) * f) | 0) << 8 |
          (((p & 255) * f) | 0);
      }
    }

    // FPS / 自動画質
    frameCount++;
    fpsCount++;
    if (frameCount === 1 && hudEl) {
      hudEl.innerHTML = "rendering... / " + W + "x" + H + " / backend: " +
        backendName + " / quality " + quality;
    }
    if (timeMs - fpsLast >= 500 && fpsLast > 0) {
      fpsValue = fpsCount * 1000 / (timeMs - fpsLast);
      fpsCount = 0;
      fpsLast = timeMs;
      if (hudEl) {
        hudEl.innerHTML =
          fpsValue.toFixed(1) + " fps / " + W + "x" + H + " / " +
          trisDrawn + " tris / backend: " + backendName +
          " / quality " + quality + (autoQuality ? " (auto)" : "");
      }
    } else if (fpsLast === 0) {
      fpsLast = timeMs;
    }

    var cpu = new Date().getTime() - cpuStart;
    cpuAvg = cpuAvg === 0 ? cpu : cpuAvg * 0.92 + cpu * 0.08;
    if (lastFrameMs >= 0) {
      var interval = timeMs - lastFrameMs;
      intervalAvg = intervalAvg === 0 ? interval : intervalAvg * 0.92 + interval * 0.08;
    }
    lastFrameMs = timeMs;

    if (autoQuality && FIXED_T < 0 && frameCount > 6) {
      if (qualityCooldown > 0) qualityCooldown--;
      else if ((cpuAvg > 34 || intervalAvg > 88) && quality < QUALITY.length - 1) {
        quality++;
        applyQuality();
        qualityCooldown = 45;
        cpuAvg = 0; intervalAvg = 0;
      } else if (cpuAvg > 0 && cpuAvg < 10 && intervalAvg > 0 && intervalAvg < 40 && quality > 0) {
        quality--;
        applyQuality();
        qualityCooldown = 240;
        cpuAvg = 0; intervalAvg = 0;
      }
    }
  }

  applyQuality();
  presenter.start(dc, render);

  // テスト / 外部操作用
  window.EGUI = {
    renderAt: function (tSec) { render(tSec * 1000); },
    setQuality: function (q2) {
      autoQuality = false;
      quality = clamp(q2, 0, QUALITY.length - 1);
      applyQuality();
    },
    dc: dc,
    stats: function () {
      return { fps: fpsValue, tris: trisDrawn, quality: quality, width: W, height: H, backend: backendName };
    }
  };
})();
