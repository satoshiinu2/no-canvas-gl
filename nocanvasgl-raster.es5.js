// NCGL raster: 描画。vertexShader は [X, Y, Z, W] を返す。W < near は自動でクリップする。

/**
 * @typedef {number[]} Color - RGBAカラー [r, g, b, a] (各成分 0.0 - 1.0)
 */

/**
 * @typedef {Object} DrawContext - 描画に使う状態。createDrawContext() で作る。
 * @property {number} width - 画像の幅 (ピクセル)
 * @property {number} height - 画像の高さ (ピクセル)
 * @property {Float32Array|number[]} depth - 深度バッファ。1/W を保持する (0 = 無限遠、大きいほど手前)
 * @property {Uint32Array|number[]} pixels32 - ピクセルバッファ (0xAABBGGRR)
 * @property {number} near - ニアクリップ面の距離
 */

/**
 * @typedef {Object} Material - 塗り方
 * @property {boolean} [cull] - true なら裏面を描かない (表面は画面上で反時計回り)
 * @property {function(Vec3, number, Color): (Color|null)} fragmentShader
 *   引数: 重心座標 (使い回すので保持しない), 奥行き W, 出力用配列 (alpha は毎回 1)。
 *   null か alpha <= 0 で破棄。alpha < 1 は半透明合成 (深度は書かない)。
 */

var NCGL = NCGL || {};

(function (NCGL) {
  var BARY_V0 = [1, 0, 0];
  var BARY_V1 = [0, 1, 0];
  var BARY_V2 = [0, 0, 1];
  var SHARED_BARY = [0, 0, 0];
  var SHARED_COLOR = [0, 0, 0, 1];

  // TypedArray.prototype.fill (ES2015) の代わり
  // 型付き配列があるか (JScript 5.8 にはない)。なければ普通の配列を使う
  var HAS_TYPED = (function () {
    try {
      return (
        new Float32Array(1).length === 1 && new Uint32Array(1).length === 1
      );
    } catch (e) {
      return false;
    }
  })();

  function fillArray(array, value) {
    for (var i = 0, n = array.length; i < n; i++) {
      array[i] = value;
    }
  }

  function toByte(v) {
    v *= 255;
    return (v < 0 ? 0 : v > 255 ? 255 : v) | 0;
  }

  /**
   * @param {number} width
   * @param {number} height
   * @returns {DrawContext}
   */
  function makeBuffer(Type, length) {
    if (Type) {
      return new Type(length);
    }
    var array = new Array(length);
    fillArray(array, 0);
    return array;
  }

  function createDrawContext(width, height) {
    return {
      width: width,
      height: height,
      depth: makeBuffer(HAS_TYPED && Float32Array, width * height),
      pixels32: makeBuffer(HAS_TYPED && Uint32Array, width * height),
      near: 0.1
    };
  }

  /**
   * @param {DrawContext} dc
   * @param {Color} color
   */
  function clearDC(dc, color) {
    var packed =
      ((toByte(color[3]) << 24) |
        (toByte(color[2]) << 16) |
        (toByte(color[1]) << 8) |
        toByte(color[0])) >>>
      0;
    fillArray(dc.pixels32, packed);
    fillArray(dc.depth, 0); // 1/W を保持するので 0 = 無限遠
  }

  /**
   * @param {DrawContext} dc
   * @param {number} x
   * @param {number} y
   * @returns {number} そのピクセルの 1/W (0 = 何も描かれていない)
   */
  function depthGetFromDC(dc, x, y) {
    return dc.depth[y * dc.width + x];
  }

  /**
   * @param {DrawContext} dc
   * @param {number} x
   * @param {number} y
   * @param {number} value - 1/W
   */
  function depthSetToDC(dc, x, y, value) {
    dc.depth[y * dc.width + x] = value;
  }

  /**
   * 計算された三角形の符号付き面積を返す関数
   * @param {number} x1
   * @param {number} y1
   * @param {number} x2
   * @param {number} y2
   * @param {number} x3
   * @param {number} y3
   * @returns {number}
   */
  function signedTriangleArea(x1, y1, x2, y2, x3, y3) {
    return ((x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1)) / 2;
  }

  /**
   * 画面座標の三角形をラスタライズする内部関数。
   * @param {DrawContext} dc
   * x*,y*: 画面座標(ピクセル) / w*: ビュー空間の奥行き / B*: 各頂点の元三角形に対する重心座標
   */
  function raster(
    dc,
    material,
    x1,
    y1,
    w1,
    x2,
    y2,
    w2,
    x3,
    y3,
    w3,
    B1,
    B2,
    B3,
    ident
  ) {
    var area = signedTriangleArea(x1, y1, x2, y2, x3, y3);
    if (area === 0 || !isFinite(area)) {
      return; // Degenerate triangle, do nothing
    }
    // 画面座標は y が下向きなので、反時計回り (表面) は面積が負
    if (material.cull && area > 0) {
      return;
    }

    var width = dc.width;
    var height = dc.height;

    var minX = Math.max(0, Math.floor(Math.min(x1, x2, x3)));
    var maxX = Math.min(width - 1, Math.ceil(Math.max(x1, x2, x3)));
    var minY = Math.max(0, Math.floor(Math.min(y1, y2, y3)));
    var maxY = Math.min(height - 1, Math.ceil(Math.max(y1, y2, y3)));
    if (minX > maxX || minY > maxY) {
      return;
    }

    // 画面空間の重心座標は x, y の一次式: l = c + dx*x + dy*y
    var inv = 1 / area;
    var ca = ((x2 * y3 - x3 * y2) / 2) * inv;
    var dax = ((y2 - y3) / 2) * inv;
    var day = ((x3 - x2) / 2) * inv;
    var cb = ((y1 * (x3 - x1) - x1 * (y3 - y1)) / 2) * inv;
    var dbx = ((y3 - y1) / 2) * inv;
    var dby = ((x1 - x3) / 2) * inv;
    var cg = ((x1 * (y2 - y1) - y1 * (x2 - x1)) / 2) * inv;
    var dgx = ((y1 - y2) / 2) * inv;
    var dgy = ((x2 - x1) / 2) * inv;

    var iw1 = 1 / w1;
    var iw2 = 1 / w2;
    var iw3 = 1 / w3;

    var depth = dc.depth;
    var pixels = dc.pixels32;
    var bary = SHARED_BARY;
    var out = SHARED_COLOR;
    var EPS = 1e-9;

    var b10 = B1[0];
    var b11 = B1[1];
    var b12 = B1[2];
    var b20 = B2[0];
    var b21 = B2[1];
    var b22 = B2[2];
    var b30 = B3[0];
    var b31 = B3[1];
    var b32 = B3[2];

    var startX = minX + 0.5; // ピクセル中心でサンプリング
    for (var y = minY; y <= maxY; y++) {
      var yc = y + 0.5;
      var a0 = ca + dax * startX + day * yc;
      var b0 = cb + dbx * startX + dby * yc;
      var g0 = cg + dgx * startX + dgy * yc;

      // この行で三角形の内側になる x の範囲 [t0, t1] を求める (外側のピクセルを丸ごとスキップ)
      // top-left ルール: 辺上のピクセルは「左の辺」か「上の辺」のときだけ描く
      var t0 = 0;
      var t1 = maxX - minX;
      var t;

      if (dax > 0) {
        t = Math.ceil(-a0 / dax - EPS);
        if (t > t0) {
          t0 = t;
        }
      } else if (dax < 0) {
        // 右の辺: 辺上を含まない
        t = Math.ceil(-a0 / dax - EPS) - 1;
        if (t < t1) {
          t1 = t;
        }
      } else if (day > 0 ? a0 < -EPS * day : a0 <= -EPS * day) {
        continue; // 水平な辺: 上の辺は辺上を含み、下の辺は含まない
      }

      if (dbx > 0) {
        t = Math.ceil(-b0 / dbx - EPS);
        if (t > t0) {
          t0 = t;
        }
      } else if (dbx < 0) {
        t = Math.ceil(-b0 / dbx - EPS) - 1;
        if (t < t1) {
          t1 = t;
        }
      } else if (dby > 0 ? b0 < -EPS * dby : b0 <= -EPS * dby) {
        continue;
      }

      if (dgx > 0) {
        t = Math.ceil(-g0 / dgx - EPS);
        if (t > t0) {
          t0 = t;
        }
      } else if (dgx < 0) {
        t = Math.ceil(-g0 / dgx - EPS) - 1;
        if (t < t1) {
          t1 = t;
        }
      } else if (dgy > 0 ? g0 < -EPS * dgy : g0 <= -EPS * dgy) {
        continue;
      }

      if (t0 > t1) {
        continue;
      }

      var di = y * width + minX + t0;
      for (t = t0; t <= t1; t++, di++) {
        var la = a0 + dax * t;
        var lb = b0 + dbx * t;
        var lg = g0 + dgx * t;

        // 画面空間で線形な 1/w
        var wa = la * iw1;
        var wb = lb * iw2;
        var wg = lg * iw3;
        var invW = wa + wb + wg;

        if (invW <= depth[di]) {
          continue; // 奥にある
        }

        // 透視補正した重心座標 (元の三角形に対する重み)
        var k = 1 / invW;
        if (ident) {
          bary[0] = wa * k;
          bary[1] = wb * k;
          bary[2] = wg * k;
        } else {
          bary[0] = (wa * b10 + wb * b20 + wg * b30) * k;
          bary[1] = (wa * b11 + wb * b21 + wg * b31) * k;
          bary[2] = (wa * b12 + wb * b22 + wg * b32) * k;
        }

        out[3] = 1;
        var color = material.fragmentShader(bary, k, out);
        if (!color) {
          continue; // 破棄
        }
        var alpha = color[3];
        if (alpha <= 0) {
          continue; // 破棄
        }

        // 0~255
        var a;
        var r = color[0] * 255;
        var g = color[1] * 255;
        var b = color[2] * 255;
        if (alpha < 1) {
          // 半透明: 既存ピクセルのアルファも考慮して合成 (source-over)。深度は書かない
          var dst = pixels[di];

          // 色は先に範囲内へ丸める
          r = r < 0 ? 0 : r > 255 ? 255 : r;
          g = g < 0 ? 0 : g > 255 ? 255 : g;
          b = b < 0 ? 0 : b > 255 ? 255 : b;

          var da = ((dst >>> 24) / 255) * (1 - alpha);
          var outA = alpha + da;

          r = (r * alpha + (dst & 255) * da) / outA;
          g = (g * alpha + ((dst >>> 8) & 255) * da) / outA;
          b = (b * alpha + ((dst >>> 16) & 255) * da) / outA;
          a = (outA * 255 + 0.5) | 0;
        } else {
          depth[di] = invW;
          a = 255;
        }

        r = r < 0 ? 0 : r > 255 ? 255 : r;
        g = g < 0 ? 0 : g > 255 ? 255 : g;
        b = b < 0 ? 0 : b > 255 ? 255 : b;
        pixels[di] = (a << 24) | ((b | 0) << 16) | ((g | 0) << 8) | (r | 0);
      }
    }
  }

  /**
   * クリップ空間の三角形をニアクリップして描く。
   * @param {DrawContext} dc
   * @param {Material} material
   * @param {Vec4} o0
   * @param {Vec4} o1
   * @param {Vec4} o2
   */
  function drawClipTriangle(dc, material, o0, o1, o2) {
    // クリップ空間形式: [X, Y, Z, W]
    var near = dc.near;
    var in0 = o0[3] >= near;
    var in1 = o1[3] >= near;
    var in2 = o2[3] >= near;

    // 3つの頂点のうちニア面より向こう側 (W >= near) にあるものの数
    var count = (in0 ? 1 : 0) + (in1 ? 1 : 0) + (in2 ? 1 : 0);
    if (count === 0) {
      return; // 全部ニア面の手前で見えない
    }

    // 全部ニア面の奥にあるので、切り取る必要がない
    if (count === 3) {
      var w0 = o0[3];
      var w1 = o1[3];
      var w2 = o2[3];

      raster(
        dc,
        material,
        o0[0] / w0,
        o0[1] / w0,
        w0,
        o1[0] / w1,
        o1[1] / w1,
        w1,
        o2[0] / w2,
        o2[1] / w2,
        w2,
        BARY_V0,
        BARY_V1,
        BARY_V2,
        true
      );
      return;
    }

    // ニア面でクリップ。各頂点は [X, Y, W, b0, b1, b2] (b* は元の三角形の重心座標)
    var poly = [
      [o0[0], o0[1], o0[3], 1, 0, 0],
      [o1[0], o1[1], o1[3], 0, 1, 0],
      [o2[0], o2[1], o2[3], 0, 0, 1]
    ];

    var out = [];
    var a, b, c;

    for (var i = 0; i < 3; i++) {
      a = poly[i];
      b = poly[(i + 1) % 3];
      var ina = a[2] >= near;
      var inb = b[2] >= near;

      if (ina) out.push(a);

      if (ina !== inb) {
        var t = (near - a[2]) / (b[2] - a[2]);
        var p = new Array(6);
        for (var k = 0; k < 6; k++) p[k] = a[k] + (b[k] - a[k]) * t;
        p[2] = near;
        out.push(p);
      }
    }

    // 凸多角形 (3 or 4頂点) を扇状に分割
    for (var i = 1; i < out.length - 1; i++) {
      a = out[0];
      b = out[i];
      c = out[i + 1];
      raster(
        dc,
        material,
        a[0] / a[2],
        a[1] / a[2],
        a[2],
        b[0] / b[2],
        b[1] / b[2],
        b[2],
        c[0] / c[2],
        c[1] / c[2],
        c[2],
        [a[3], a[4], a[5]],
        [b[3], b[4], b[5]],
        [c[3], c[4], c[5]],
        false
      );
    }
  }

  /**
   * 三角形を1枚描く。
   * @param {DrawContext} dc
   * @param {function(Vec3): Vec4} vertexShader
   * @param {Material} material
   * @param {Vec3} v0
   * @param {Vec3} v1
   * @param {Vec3} v2
   */
  function drawTriangle(dc, vertexShader, material, v0, v1, v2) {
    drawClipTriangle(
      dc,
      material,
      vertexShader(v0),
      vertexShader(v1),
      vertexShader(v2)
    );
  }

  /**
   * 全頂点に頂点シェーダーを1回ずつかける。
   * vertexShader は呼ばれるたびに別の配列を返すこと。
   * @param {function(Vec3): Vec4} vertexShader
   * @param {Vec3[]} vertices
   * @returns {Vec4[]}
   */
  function transformVertices(vertexShader, vertices) {
    var out = new Array(vertices.length);
    for (var i = 0; i < vertices.length; i++) {
      out[i] = vertexShader(vertices[i]);
    }
    return out;
  }

  /**
   * インデックス付きで複数の三角形を描く。
   * @param {DrawContext} dc
   * @param {Material} material
   * @param {Vec4[]} clipVertices - transformVertices() の結果
   * @param {number[]} indices - 3個で三角形1枚
   */
  function drawIndexedTriangles(dc, material, clipVertices, indices) {
    for (var i = 0; i + 2 < indices.length; i += 3) {
      drawClipTriangle(
        dc,
        material,
        clipVertices[indices[i]],
        clipVertices[indices[i + 1]],
        clipVertices[indices[i + 2]]
      );
    }
  }

  NCGL.createDrawContext = createDrawContext;
  NCGL.clear = clearDC;
  NCGL.depthGet = depthGetFromDC;
  NCGL.depthSet = depthSetToDC;
  NCGL.drawTriangle = drawTriangle;
  NCGL.transformVertices = transformVertices;
  NCGL.drawIndexedTriangles = drawIndexedTriangles;
})(NCGL);
