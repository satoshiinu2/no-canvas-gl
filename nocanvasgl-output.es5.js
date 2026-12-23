// NCGL output: BMP / base64 への変換と画面表示

/**
 * @typedef {Object} DrawElement
 * @property {HTMLElement} element
 * @property {function(DrawContext): void} present
 * @property {function(DrawContext, function(number)): void} start
 */

var NCGL = NCGL || {};

(function (NCGL) {
  /**
   * @param {ArrayBuffer|Uint8Array|number[]} bytes
   * @returns {string}
   */
  function encodeBase64(bytes) {
    if (typeof ArrayBuffer !== "undefined" && bytes instanceof ArrayBuffer) {
      bytes = new Uint8Array(bytes);
    }
    if (bytes.toBase64) return bytes.toBase64();

    var i, n;
    if (window.btoa) {
      var parts = [];
      // 一度に渡すと引数が多すぎて落ちるので分割する
      for (i = 0, n = bytes.length; i < n; i += 0x2000) {
        var chunk = bytes.slice
          ? bytes.slice(i, i + 0x2000)
          : Array.prototype.slice.call(bytes, i, i + 0x2000);
        parts.push(String.fromCharCode.apply(null, chunk));
      }
      return window.btoa(parts.join(""));
    }

    var chars =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    // 古い JScript は文字列の連結が遅いので、配列にためて join する
    var out = [];
    for (i = 0, n = bytes.length; i < n; i += 3) {
      var a = bytes[i] & 255;
      var b = i + 1 < n ? bytes[i + 1] & 255 : 0;
      var c = i + 2 < n ? bytes[i + 2] & 255 : 0;
      out.push(
        chars.charAt(a >> 2),
        chars.charAt(((a & 3) << 4) | (b >> 4)),
        i + 1 < n ? chars.charAt(((b & 15) << 2) | (c >> 6)) : "=",
        i + 2 < n ? chars.charAt(c & 63) : "="
      );
    }
    return out.join("");
  }

  // BMP の出力バッファ。サイズが同じ間は使い回す
  var bmpBuffer = null;

  /**
   * RGBA pixel buffer -> BMP 24-bit
   *
   * @param {DrawContext} dc
   * @param {{r?: number, g?: number, b?: number}} background
   * @returns {Uint8Array|number[]} BMPファイルのバイト列
   *   戻り値は共有バッファ。次の呼び出しで上書きされるので、残すならコピーする。
   */
  function encodeBMPBufferFromDC(dc, background) {
    var bg = background || {};
    var bgR = bg.r === undefined ? 255 : bg.r;
    var bgG = bg.g === undefined ? 255 : bg.g;
    var bgB = bg.b === undefined ? 255 : bg.b;

    var width = dc.width;
    var height = dc.height;
    var pixels = dc.pixels32;

    // 1行は4バイト境界に揃える
    var rowStride = Math.ceil((width * 3) / 4) * 4;
    var imageSize = rowStride * height;
    var headerSize = 14 + 40;
    var fileSize = headerSize + imageSize;

    var output = bmpBuffer;
    var i;
    if (!output || output.length !== fileSize) {
      if (typeof pixels.subarray === "function") {
        output = new Uint8Array(fileSize);
      } else {
        output = new Array(fileSize);
        for (i = 0; i < fileSize; i++) output[i] = 0;
      }
    }

    // DataView がない環境もあるので、リトルエンディアンで1バイトずつ書く
    function put32(offset, v) {
      output[offset] = v & 255;
      output[offset + 1] = (v >>> 8) & 255;
      output[offset + 2] = (v >>> 16) & 255;
      output[offset + 3] = (v >>> 24) & 255;
    }

    // BITMAPFILEHEADER
    output[0] = 0x42; // B
    output[1] = 0x4d; // M
    put32(2, fileSize);
    put32(10, headerSize);

    // BITMAPINFOHEADER (書かない項目は 0 のまま)
    put32(14, 40);
    put32(18, width);
    put32(22, height); // 正の値 = 下の行から格納
    output[26] = 1;
    output[28] = 24;
    put32(34, imageSize);
    put32(38, 2835);
    put32(42, 2835);

    for (var y = 0; y < height; y++) {
      var src = y * width;
      var dst = headerSize + (height - 1 - y) * rowStride;

      for (var x = 0; x < width; x++, src++, dst += 3) {
        var p = pixels[src]; // 0xAABBGGRR
        var a8 = p >>> 24;
        var r = p & 255;
        var g = (p >>> 8) & 255;
        var b = (p >>> 16) & 255;
        if (a8 !== 255) {
          var a = a8 / 255;
          r = Math.round(r * a + bgR * (1 - a));
          g = Math.round(g * a + bgG * (1 - a));
          b = Math.round(b * a + bgB * (1 - a));
        }
        output[dst] = b;
        output[dst + 1] = g;
        output[dst + 2] = r;
      }
    }

    bmpBuffer = output;
    return output;
  }

  function colorToCSS(bg) {
    var r = bg.r === undefined ? 255 : bg.r;
    var g = bg.g === undefined ? 255 : bg.g;
    var b = bg.b === undefined ? 255 : bg.b;
    return "rgb(" + r + "," + g + "," + b + ")";
  }

  /**
   * canvas に直接書く。使えない環境では null
   * @param {HTMLElement} container
   * @param {{background?: {r?: number, g?: number, b?: number}, onError?: function(Error)}} [options]
   * @returns {DrawElement}
   */
  function createCanvasBackend(background) {
    var canvas = document.createElement("canvas");
    var ctx = canvas.getContext && canvas.getContext("2d");
    if (!ctx || !ctx.createImageData || typeof Uint8Array === "undefined") {
      return null;
    }
    if (!ctx.createImageData(1, 1).data.set) {
      return null;
    }

    var image = null;
    var raf = window.requestAnimationFrame;
    canvas.style.backgroundColor = colorToCSS(background);

    return {
      element: canvas,
      present: function (dc) {
        if (!image || image.width !== dc.width || image.height !== dc.height) {
          canvas.width = dc.width;
          canvas.height = dc.height;
          image = ctx.createImageData(dc.width, dc.height);
        }
        image.data.set(new Uint8Array(dc.pixels32.buffer));
        ctx.putImageData(image, 0, 0);
      },
      schedule: function (step) {
        if (raf) {
          raf.call(window, function () {
            step();
          });
        } else {
          setTimeout(step, 16);
        }
      }
    };
  }

  /**
   * BMP にして <img> に出す (古い環境向け)
   * @param {HTMLElement} container
   * @param {{background?: {r?: number, g?: number, b?: number}, onError?: function(Error)}} [options]
   * @returns {DrawElement}
   */
  function createImageBackend(background, fail) {
    var img = document.createElement("img");
    var urlApi = window.URL || window.webkitURL;
    var useBlob = !!(urlApi && urlApi.createObjectURL && window.Blob);
    var url = null;
    var bmp = null;
    var lastDc = null;
    var next = null; // 読み込み完了後に呼ぶ処理
    var unchanged = false;

    function show() {
      unchanged = false;
      if (useBlob && bmp.buffer) {
        try {
          var blob = new Blob([bmp.buffer], { type: "image/bmp" });
          var created = urlApi.createObjectURL(blob);
          if (url) urlApi.revokeObjectURL(url);
          url = created;
          img.src = url;
          return;
        } catch (e) {
          useBlob = false;
        }
      }
      var src = "data:image/bmp;base64," + encodeBase64(bmp);
      // 同じ src を入れ直しても onload は呼ばれないことがある
      unchanged = img.src === src;
      if (!unchanged) img.src = src;
    }

    function done() {
      var step = next;
      next = null;
      if (step) setTimeout(step, 33);
    }

    img.onload = done;
    img.onerror = function () {
      if (useBlob && bmp.buffer) {
        useBlob = false;
        bmp = encodeBMPBufferFromDC(lastDc, background);
        show();
      } else {
        fail(new Error("image load error"));
      }
    };

    return {
      element: img,
      present: function (dc) {
        lastDc = dc;
        bmp = encodeBMPBufferFromDC(dc, background);
        show();
      },
      schedule: function (step) {
        next = step;
        if (unchanged) done();
      }
    };
  }

  /**
   * container の中に表示先を作る。通常は <img>。
   * options.canvas が true で canvas が使える環境なら canvas を使う。
   * @param {HTMLElement} container
   * @param {{canvas?: boolean, background?: {r?: number, g?: number, b?: number}, onError?: function(Error), preventDrag?: boolean}} [options]
   * @returns {DrawElement}
   */
  function createPresenter(container, options) {
    var opts = options || {};
    var background = opts.background || {};
    var stopped = false;

    function fail(e) {
      stopped = true;
      if (!opts.onError) throw e;
      opts.onError(e);
    }

    var backend =
      (opts.canvas === true && createCanvasBackend(background)) ||
      createImageBackend(background, fail);
    container.appendChild(backend.element);

    if (opts.preventDrag === undefined || opts.preventDrag) {
      // ドラッグを無効にする (ondragstart は draggable がない古い IE 向け)
      backend.element.draggable = false;
      backend.element.ondragstart = function () {
        return false;
      };
      container.onselectstart = function () {
        return false; // 古い IE
      };
    }

    return {
      element: backend.element,
      present: backend.present,
      // draw(経過ミリ秒) で描いて表示する、を繰り返す
      start: function (dc, draw) {
        var begin = new Date().getTime();
        function step() {
          if (stopped) return;
          try {
            draw(new Date().getTime() - begin);
            backend.present(dc);
            backend.schedule(step);
          } catch (e) {
            fail(e);
          }
        }
        step();
      }
    };
  }

  NCGL.encodeBase64 = encodeBase64;
  NCGL.encodeBMP = encodeBMPBufferFromDC;
  NCGL.createPresenter = createPresenter;
})(NCGL);
