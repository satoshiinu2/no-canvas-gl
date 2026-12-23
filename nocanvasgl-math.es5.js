// NCGL math: ベクトルと座標変換

/**
 * @typedef {number[]} Vec2 - 2Dベクトル [x, y]
 */

/**
 * @typedef {number[]} Vec3 - 3Dベクトル [x, y, z]
 */

/**
 * @typedef {number[]} Vec4 - 4Dベクトル [x, y, z, w]
 */

var NCGL = NCGL || {};

(function (NCGL) {
  var EPSILON = Math.pow(2, -52);

  /**
   * @param {Vec3} a - 3Dベクトル
   * @returns {Vec3} - プロジェクション後の2Dベクトルとz成分を含む配列
   */
  function projectVec3(a) {
    var z = a[2];
    if (Math.abs(z) < EPSILON) {
      return [0, 0, z];
    }
    return [a[0] / z, a[1] / z, z];
  }

  /**
   * ビュー空間(x右, y上, z奥)の点を、drawTriangleToDC がクリップできるクリップ空間 Vec4 に変換する。
   * 画面座標は (X/W, Y/W) になり、W はビュー空間の z と同じ。
   * @param {Vec3} a - ビュー空間の3Dベクトル
   * @param {number} focal - 焦点距離 (ピクセル単位)
   * @param {number} width - 画面の幅
   * @param {number} height - 画面の高さ
   * @returns {Vec4}
   */
  function viewToClip(a, focal, width, height) {
    var z = a[2];
    return [
      a[0] * focal + (z * width) / 2,
      -a[1] * focal + (z * height) / 2,
      z,
      z
    ];
  }

  /**
   * @param {Vec3} a - 3Dベクトル
   * @param {number} t - 回転角度（ラジアン）
   * @returns {Vec3} - X軸回転後の3Dベクトル
   */
  function rotateXVec3(a, t) {
    var c = Math.cos(t);
    var s = Math.sin(t);
    return [a[0], a[1] * c - a[2] * s, a[1] * s + a[2] * c];
  }

  /**
   * @param {Vec3} a - 3Dベクトル
   * @param {number} t - 回転角度（ラジアン）
   * @returns {Vec3} - Y軸回転後の3Dベクトル
   */
  function rotateYVec3(a, t) {
    var c = Math.cos(t);
    var s = Math.sin(t);
    return [a[0] * c + a[2] * s, a[1], -a[0] * s + a[2] * c];
  }

  /**
   * @param {Vec3} a - 3Dベクトル
   * @param {number} t - 回転角度（ラジアン）
   * @returns {Vec3} - Z軸回転後の3Dベクトル
   */
  function rotateZVec3(a, t) {
    var c = Math.cos(t);
    var s = Math.sin(t);
    return [a[0] * c - a[1] * s, a[0] * s + a[1] * c, a[2]];
  }

  /**
   * @param {Vec3} a - 3Dベクトル
   * @param {number} x - X方向の平行移動量
   * @returns {Vec3} - X方向に平行移動後の3Dベクトル
   */
  function translateXVec3(a, x) {
    return [a[0] + x, a[1], a[2]];
  }

  /**
   * @param {Vec3} a - 3Dベクトル
   * @param {number} y - Y方向の平行移動量
   * @returns {Vec3} - Y方向に平行移動後の3Dベクトル
   */
  function translateYVec3(a, y) {
    return [a[0], a[1] + y, a[2]];
  }

  /**
   * @param {Vec3} a - 3Dベクトル
   * @param {number} z - Z方向の平行移動量
   * @returns {Vec3} - Z方向に平行移動後の3Dベクトル
   */
  function translateZVec3(a, z) {
    return [a[0], a[1], a[2] + z];
  }

  NCGL.projectVec3 = projectVec3;
  NCGL.viewToClip = viewToClip;
  NCGL.rotateXVec3 = rotateXVec3;
  NCGL.rotateYVec3 = rotateYVec3;
  NCGL.rotateZVec3 = rotateZVec3;
  NCGL.translateXVec3 = translateXVec3;
  NCGL.translateYVec3 = translateYVec3;
  NCGL.translateZVec3 = translateZVec3;
})(NCGL);
