# NoCanvasGL

CanvasもWebGLも使わずに3Dを描く、ES5のソフトウェアラスタライザ。
型付き配列すらない古いブラウザ（JScript時代のIEなど）でも動くことを目標にしています。

*An ES5 software rasterizer that draws 3D without Canvas or WebGL — even in browsers too old for typed arrays.*

![デモシーン（sample2.html）: 地形の島・トーラス結び目・湖面反射](docs/demo.png)

## なぜ

「動かないはずの場所で動かす」のが目的です。CanvasもWebGLもない環境では普通3D描画は諦めるところですが、ピクセルバッファを自分で持ち、三角形を1ピクセルずつ塗り、完成した絵をBMPにして `<img>` に流し込めば、表示手段が画像しかないブラウザでも3Dが出せます。

実際にWine上のInternet Explorerで、地形の島・虹色のトーラス結び目・湖面反射・ガラス球のあるデモシーン（`sample2.html`）が描画できることを確認しています（型付き配列なしの経路で160×120、約1fps）。

## 仕組み

3ファイルに分かれています。ビルド不要で、そのまま `<script>` で読み込むだけです。

| ファイル | 役割 |
| --- | --- |
| `nocanvasgl-math.es5.js` | ベクトル回転・平行移動・ビュー空間からクリップ空間への変換 |
| `nocanvasgl-raster.es5.js` | 三角形のラスタライズ。深度バッファ、ニアクリップ、裏面カリング、半透明合成 |
| `nocanvasgl-output.es5.js` | BMP/base64エンコードと画面表示（presenter） |

描画の流れは小さなGPUパイプラインの形をしています。

1. **vertexShader**（自前の関数）が頂点をクリップ空間 `[X, Y, Z, W]` に変換する
2. ラスタライザが三角形をクリップ・走査し、ピクセルごとに **fragmentShader**（自前の関数）を呼ぶ
3. 完成したピクセルバッファを表示する

表示は通常 `<img>` 経由です。フレームごとにBMPをエンコードして `data:image/bmp;base64,...` を `img.src` に入れるので、Canvasがなくても表示できます。Canvasが使える環境では `options.canvas` でcanvas表示に切り替えることもできます（比較用）。

型付き配列がある環境では `Float32Array` / `Uint32Array` を使い、ない環境では通常の配列にフォールバックします。`Array.prototype.map` のような比較的新しいAPIにも依存していません。

## 使い方

3ファイルを順に読み込みます。

```html
<div id="view"></div>
<script src="nocanvasgl-math.es5.js"></script>
<script src="nocanvasgl-raster.es5.js"></script>
<script src="nocanvasgl-output.es5.js"></script>
```

最小例（回転する三角形1枚）:

```html
<script>
  var W = 320, H = 240;
  var dc = NCGL.createDrawContext(W, H);
  var presenter = NCGL.createPresenter(document.getElementById("view"), {});
  var angle = 0;

  var material = {
    cull: false,
    fragmentShader: function (bary, depth, out) {
      // bary は重心座標。頂点ごとに色を変える
      out[0] = bary[0];
      out[1] = bary[1];
      out[2] = bary[2];
      return out;
    }
  };

  function vertexShader(v) {
    var p = NCGL.rotateYVec3(v, angle);
    return NCGL.viewToClip(NCGL.translateZVec3(p, 4), 260, W, H);
  }

  presenter.start(dc, function (time) {
    angle = time * 0.001;
    NCGL.clear(dc, [0.1, 0.1, 0.12, 1]);
    NCGL.drawTriangle(dc, vertexShader, material,
      [0, 1, 0], [-1, -1, 0], [1, -1, 0]);
  });
</script>
```

頂点をまとめて変換してインデックスで描く場合は `NCGL.transformVertices` と `NCGL.drawIndexedTriangles` が使えます。キューブを描く `sample.html` がその例です。

### API概要

- `NCGL.createDrawContext(width, height)` — 描画先（ピクセル＋深度バッファ）を作る
- `NCGL.clear(dc, [r, g, b, a])` — クリア
- `NCGL.drawTriangle(dc, vertexShader, material, v0, v1, v2)` — 三角形1枚
- `NCGL.transformVertices(vertexShader, vertices)` / `NCGL.drawIndexedTriangles(dc, material, clipVertices, indices)` — インデックス描画
- `NCGL.createPresenter(container, options)` — 表示先を作る。`presenter.start(dc, draw)` で毎フレーム `draw(time)` を呼んで表示する
- math: `rotateXVec3` / `rotateYVec3` / `rotateZVec3`、`translateXVec3` / `translateYVec3` / `translateZVec3`、`viewToClip`、`projectVec3`

material は `{ cull, fragmentShader }` です。`cull: true` で裏面（画面上で時計回り）を描きません。fragmentShader は `(bary, depth, out)` を受け取り、`out` にRGBを書いて返します。`null` を返すか alpha を0以下にするとそのピクセルは破棄され、alpha < 1 では半透明合成になります（深度は書きません）。

## サンプル

- `sample.html` — 回転するキューブ。基本的な使い方とfps表示。URL末尾に `?canvas` を付けるとcanvas表示と比較できます
- `sample2.html` + `sample2.js` — デモシーン。地形の島、トーラス結び目、湖面反射、ガラス球、リング、蛍、自動画質調整。ES3相当で書いてあり、古いIEでも動きます

そのままブラウザで開けば動きます（サーバー不要）。

## 対応環境

- モダンブラウザ全般（型付き配列ありの高速経路）
- 型付き配列のない古いブラウザ（配列フォールバック＋BMPを `<img>` へ）。Wine上のIEで動作確認済み

解像度は控えめが前提です。古い環境では160×120程度から始めるのがおすすめです（サンプルも環境を見て自動で下げます）。

## Development

Developed with AI assistance (Muse). The demo scene and the old-browser
fallbacks were built and verified in collaboration with the AI, including
running the scene in Internet Explorer under Wine.

## License

MIT
