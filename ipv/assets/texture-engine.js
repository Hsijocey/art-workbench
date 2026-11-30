/* TNO 质感预处理引擎
 * 处理顺序对应 TNO 国策 PSD 的图层结构：
 *   缩放 → 锐化 → 元素图层样式（自叠加 / 图案叠加 / 颗粒 / 渐变叠加 / 内阴影 / 顶光 / 暖色）
 *   → 全局调整（黑白 / 亮度对比度 / LateSunset LUT / FallColors LUT）→ 外发光 / 投影
 * 图像格式：{w,h,r,g,b,a} Float32Array，非预乘，0..1
 */
(function (global) {
  'use strict';

  const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;

  function makeImg(w, h) {
    const n = w * h;
    return { w, h, r: new Float32Array(n), g: new Float32Array(n), b: new Float32Array(n), a: new Float32Array(n) };
  }

  function fromImageData(id) {
    const { width: w, height: h, data } = id;
    const im = makeImg(w, h);
    for (let i = 0, j = 0; i < w * h; i++, j += 4) {
      im.r[i] = data[j] / 255; im.g[i] = data[j + 1] / 255; im.b[i] = data[j + 2] / 255; im.a[i] = data[j + 3] / 255;
    }
    return im;
  }

  function toImageData(im) {
    const out = new ImageData(im.w, im.h);
    const d = out.data;
    for (let i = 0, j = 0; i < im.w * im.h; i++, j += 4) {
      d[j] = Math.round(clamp01(im.r[i]) * 255);
      d[j + 1] = Math.round(clamp01(im.g[i]) * 255);
      d[j + 2] = Math.round(clamp01(im.b[i]) * 255);
      d[j + 3] = Math.round(clamp01(im.a[i]) * 255);
    }
    return out;
  }

  /* ---------- 抠图：去除纯色背景（从边缘泛洪） ---------- */
  function removeFlatBackground(im, tol) {
    const { w, h } = im, n = w * h;
    // 边缘像素中位色
    const br = [], bg = [], bb = [];
    for (let x = 0; x < w; x++) for (const y of [0, h - 1]) { const i = y * w + x; br.push(im.r[i]); bg.push(im.g[i]); bb.push(im.b[i]); }
    for (let y = 0; y < h; y++) for (const x of [0, w - 1]) { const i = y * w + x; br.push(im.r[i]); bg.push(im.g[i]); bb.push(im.b[i]); }
    const med = arr => { arr.sort((p, q) => p - q); return arr[arr.length >> 1]; };
    const R = med(br), G = med(bg), B = med(bb);
    const dist = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const dr = im.r[i] - R, dg = im.g[i] - G, db = im.b[i] - B;
      dist[i] = Math.sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db);
    }
    const soft = tol * 1.8;
    // 保护 1：边缘必须是一致的纯色（国旗这类铺满画面的素材边缘颜色不一致）
    let border = 0, close = 0;
    const chk = i => { border++; if (dist[i] < tol) close++; };
    for (let x = 0; x < w; x++) { chk(x); chk((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { chk(y * w); chk(y * w + w - 1); }
    if (close / border < 0.9) return 0;
    const alphaBackup = Float32Array.from(im.a);
    const bgMask = new Uint8Array(n);
    const stack = [];
    const push = i => { if (!bgMask[i] && dist[i] < soft && im.a[i] > 0) { bgMask[i] = 1; stack.push(i); } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i / w) | 0;
      if (dist[i] >= tol) continue; // 过渡带像素不继续扩散
      if (x > 0) push(i - 1); if (x < w - 1) push(i + 1);
      if (y > 0) push(i - w); if (y < h - 1) push(i + w);
    }
    let removed = 0;
    for (let i = 0; i < n; i++) {
      if (!bgMask[i]) continue;
      const t = dist[i] <= tol ? 0 : (dist[i] - tol) / (soft - tol);
      im.a[i] *= clamp01(t);
      removed++;
    }
    // 保护 2：删掉过半画面，说明「背景」其实是主体（如纯红底的旗帜），撤销
    if (removed / n > 0.6) { im.a.set(alphaBackup); return 0; }
    return removed / n;
  }

  /* ---------- AI 遮罩清理：收紧 + 去除碎块 ---------- */
  function cleanMatte(raw, w, h, lo, hi, minFrac) {
    const n = w * h, a = new Float32Array(n);
    const span = Math.max(0.01, hi - lo);
    for (let i = 0; i < n; i++) a[i] = clamp01((raw[i] - lo) / span);
    if (minFrac > 0) {
      // 连通域（alpha>0.5），去掉面积小于最大块 minFrac 的碎块
      const lab = new Int32Array(n).fill(-1), sizes = [];
      const st = [];
      for (let i = 0; i < n; i++) {
        if (lab[i] >= 0 || a[i] <= 0.5) continue;
        const id = sizes.length; let cnt = 0; lab[i] = id; st.push(i);
        while (st.length) {
          const j = st.pop(); cnt++;
          const x = j % w, y = (j / w) | 0;
          const nb = [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1];
          for (const k of nb) if (k >= 0 && lab[k] < 0 && a[k] > 0.5) { lab[k] = id; st.push(k); }
        }
        sizes.push(cnt);
      }
      if (sizes.length > 1) {
        const big = Math.max(...sizes);
        const keepId = sizes.map(s => s >= big * minFrac);
        // 半透明像素归属最近的保留区域：先膨胀保留掩码 3px
        const keepM = new Uint8Array(n);
        for (let i = 0; i < n; i++) if (lab[i] >= 0 && keepId[lab[i]]) keepM[i] = 1;
        let cur = keepM;
        for (let it = 0; it < 3; it++) {
          const nx = Uint8Array.from(cur);
          for (let i = 0; i < n; i++) if (!cur[i]) {
            const x = i % w, y = (i / w) | 0;
            if ((x > 0 && cur[i - 1]) || (x < w - 1 && cur[i + 1]) || (y > 0 && cur[i - w]) || (y < h - 1 && cur[i + w])) nx[i] = 1;
          }
          cur = nx;
        }
        for (let i = 0; i < n; i++) if (!cur[i]) a[i] = 0;
      }
    }
    return a;
  }

  function hasTransparency(im) {
    let c = 0;
    for (let i = 0; i < im.a.length; i++) if (im.a[i] < 0.9) c++;
    return c / im.a.length > 0.005;
  }

  function alphaBBox(im, thr = 0.03) {
    let x0 = im.w, y0 = im.h, x1 = -1, y1 = -1;
    for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) {
      if (im.a[y * im.w + x] > thr) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) return { x: 0, y: 0, w: im.w, h: im.h };
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  /* ---------- Lanczos3 可分离重采样（预乘 alpha） ---------- */
  // 重采样核：lanczos3（锐利）/ mitchell（B=C=1/3，振铃少，更柔和）
  const KERNELS = {
    lanczos: { R: 3, f: x => { const s = v => v === 0 ? 1 : Math.sin(Math.PI * v) / (Math.PI * v); return Math.abs(x) < 3 ? s(x) * s(x / 3) : 0; } },
    mitchell: { R: 2, f: x => { x = Math.abs(x); const B = 1 / 3, C = 1 / 3;
      if (x < 1) return ((12 - 9 * B - 6 * C) * x * x * x + (-18 + 12 * B + 6 * C) * x * x + (6 - 2 * B)) / 6;
      if (x < 2) return ((-B - 6 * C) * x * x * x + (6 * B + 30 * C) * x * x + (-12 * B - 48 * C) * x + (8 * B + 24 * C)) / 6;
      return 0; } },
  };
  KERNELS.box = { R: 0.5, f: x => (Math.abs(x) <= 0.5 ? 1 : 0) }; // 面积平均（缩小时）
  let KERNEL = KERNELS.lanczos;
  function lanczosWeights(srcLen, dstLen, srcOff, srcSpan) {
    const scale = dstLen / srcSpan;
    const support = scale < 1 ? KERNEL.R / scale : KERNEL.R;
    const fs = scale < 1 ? scale : 1;
    const res = [];
    for (let d = 0; d < dstLen; d++) {
      const center = srcOff + (d + 0.5) / scale - 0.5;
      const lo = Math.max(0, Math.floor(center - support)), hi = Math.min(srcLen - 1, Math.ceil(center + support));
      const idx = [], wt = [];
      let sum = 0;
      for (let s = lo; s <= hi; s++) {
        const x = (s - center) * fs;
        const v = KERNEL.f(x);
        if (v !== 0) { idx.push(s); wt.push(v); sum += v; }
      }
      for (let k = 0; k < wt.length; k++) wt[k] /= sum || 1;
      res.push({ idx, wt });
    }
    return res;
  }

  function resample(im, crop, ow, oh, extra, kernel) {
    KERNEL = KERNELS[kernel || 'lanczos'];
    // extra: 额外单通道（保留颜色蒙版）同步重采样
    const { w } = im;
    const chans = [im.r, im.g, im.b];
    const pm = chans.map(c => { const o = new Float32Array(c.length); for (let i = 0; i < c.length; i++) o[i] = c[i] * im.a[i]; return o; });
    const all = [...pm, im.a]; if (extra) all.push(extra);
    const wx = lanczosWeights(im.w, ow, crop.x, crop.w), wy = lanczosWeights(im.h, oh, crop.y, crop.h);
    const outs = all.map(src => {
      // 横向一遍覆盖纵向核会读到的全部行（不止裁剪框内），避免越界读出 NaN
      const y0 = wy.length ? wy[0].idx[0] : 0, y1 = wy.length ? wy[wy.length - 1].idx[wy[wy.length - 1].idx.length - 1] : 0;
      const tmp = new Float32Array(ow * (y1 - y0 + 1));
      for (let y = y0; y <= y1; y++) {
        const row = y * w;
        for (let x = 0; x < ow; x++) {
          const { idx, wt } = wx[x]; let s = 0;
          for (let k = 0; k < idx.length; k++) s += src[row + idx[k]] * wt[k];
          tmp[(y - y0) * ow + x] = s;
        }
      }
      const o = new Float32Array(ow * oh);
      for (let y = 0; y < oh; y++) {
        const { idx, wt } = wy[y];
        for (let x = 0; x < ow; x++) {
          let s = 0;
          for (let k = 0; k < idx.length; k++) s += tmp[(idx[k] - y0) * ow + x] * wt[k];
          o[y * ow + x] = s;
        }
      }
      return o;
    });
    const out = makeImg(ow, oh);
    for (let i = 0; i < ow * oh; i++) {
      const a = clamp01(outs[3][i]);
      out.a[i] = a;
      out.r[i] = a > 1e-4 ? clamp01(outs[0][i] / a) : 0;
      out.g[i] = a > 1e-4 ? clamp01(outs[1][i] / a) : 0;
      out.b[i] = a > 1e-4 ? clamp01(outs[2][i] / a) : 0;
    }
    return { img: out, extra: extra ? outs[4].map(clamp01) : null };
  }

  function pad(im, p, mask) {
    const W = im.w + 2 * p, H = im.h + 2 * p, out = makeImg(W, H);
    const m = mask ? new Float32Array(W * H) : null;
    for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) {
      const i = y * im.w + x, j = (y + p) * W + x + p;
      out.r[j] = im.r[i]; out.g[j] = im.g[i]; out.b[j] = im.b[i]; out.a[j] = im.a[i];
      if (m) m[j] = mask[i];
    }
    return { img: out, mask: m };
  }

  /* ---------- 高斯模糊（单通道，可分离） ---------- */
  function gaussBlur(src, w, h, sigma) {
    if (sigma < 0.05) return Float32Array.from(src);
    const r = Math.ceil(sigma * 3), k = new Float32Array(2 * r + 1);
    let s = 0;
    for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
    for (let i = 0; i < k.length; i++) k[i] /= s;
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 0;
      for (let i = -r; i <= r; i++) { const xx = x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i; v += src[y * w + xx] * k[i + r]; }
      tmp[y * w + x] = v;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 0;
      for (let i = -r; i <= r; i++) { const yy = y + i < 0 ? 0 : y + i >= h ? h - 1 : y + i; v += tmp[yy * w + x] * k[i + r]; }
      out[y * w + x] = v;
    }
    return out;
  }

  /* ---------- 混合模式 ---------- */
  const overlay = (base, blend) => base < 0.5 ? 2 * base * blend : 1 - 2 * (1 - base) * (1 - blend);
  const softLight = (b, s) => s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * ((b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b)) - b);

  /* ---------- Photoshop「黑白」调整（默认预设权重） ---------- */
  // 红40 黄60 绿40 青60 蓝20 洋红80
  function psBW(r, g, b) {
    let mx, md, mn, prim, sec;
    // 找出最大、中间、最小通道及其主色/二次色
    if (r >= g && r >= b) { mx = r; prim = 0.40; if (g >= b) { md = g; mn = b; sec = 0.60; } else { md = b; mn = g; sec = 0.80; } }
    else if (g >= r && g >= b) { mx = g; prim = 0.40; if (r >= b) { md = r; mn = b; sec = 0.60; } else { md = b; mn = r; sec = 0.60; } }
    else { mx = b; prim = 0.20; if (r >= g) { md = r; mn = g; sec = 0.80; } else { md = g; mn = r; sec = 0.60; } }
    return mn + (md - mn) * sec + (mx - md) * prim;
  }

  /* ---------- 亮度 / 对比度（近似 Photoshop 新版算法） ---------- */
  function makeBCCurve(brightness, contrast) {
    const lut = new Float32Array(256);
    const bAmt = brightness / 100; // -1.5..1.5
    const cAmt = contrast / 100;   // -0.5..1
    for (let i = 0; i < 256; i++) {
      let x = i / 255;
      // 亮度：以中间调为主的曲线抬升/压低，端点固定
      if (bAmt >= 0) x = 1 - Math.pow(1 - x, 1 + bAmt * 0.9);
      else x = Math.pow(x, 1 - bAmt * 0.9);
      // 对比度：S 曲线
      if (cAmt >= 0) {
        const k = 1 + cAmt * 3.2;
        const s = v => 1 / (1 + Math.exp(-k * 2 * (v - 0.5)));
        x = cAmt === 0 ? x : (s(x) - s(0)) / (s(1) - s(0));
      } else {
        x = 0.5 + (x - 0.5) * (1 + cAmt);
      }
      lut[i] = clamp01(x);
    }
    return lut;
  }
  const curve = (lut, v) => { const f = clamp01(v) * 255, i = Math.min(254, f | 0), t = f - i; return lut[i] * (1 - t) + lut[i + 1] * t; };

  /* ---------- 3D LUT ---------- */
  function decodeLUT(b64, n) {
    const bin = atob(b64), f = new Float32Array(bin.length);
    for (let i = 0; i < bin.length; i++) f[i] = bin.charCodeAt(i) / 255;
    return { n, f };
  }
  function lut3(L, r, g, b, out) {
    const n1 = L.n - 1, f = L.f, n = L.n;
    const fr = clamp01(r) * n1, fg = clamp01(g) * n1, fb = clamp01(b) * n1;
    const r0 = Math.min(n1 - 1, fr | 0), g0 = Math.min(n1 - 1, fg | 0), b0 = Math.min(n1 - 1, fb | 0);
    const dr = fr - r0, dg = fg - g0, db = fb - b0;
    for (let c = 0; c < 3; c++) {
      const at = (ri, gi, bi) => f[((ri * n + gi) * n + bi) * 3 + c];
      const c00 = at(r0, g0, b0) * (1 - db) + at(r0, g0, b0 + 1) * db;
      const c01 = at(r0, g0 + 1, b0) * (1 - db) + at(r0, g0 + 1, b0 + 1) * db;
      const c10 = at(r0 + 1, g0, b0) * (1 - db) + at(r0 + 1, g0, b0 + 1) * db;
      const c11 = at(r0 + 1, g0 + 1, b0) * (1 - db) + at(r0 + 1, g0 + 1, b0 + 1) * db;
      out[c] = (c00 * (1 - dg) + c01 * dg) * (1 - dr) + (c10 * (1 - dg) + c11 * dg) * dr;
    }
  }

  /* ---------- 确定性噪声（批量处理结果可复现） ---------- */
  function hashNoise(x, y, seed) {
    let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
    h = (h ^ (h >>> 13)) * 1274126177 | 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }

  /* ======================= 第六版：自定义图层在下、光照效果在上（纯灰度） =======================
   * 图层顺序（自下而上）：
   *   缩小（可选：中间分辨率上做表面模糊 / 高斯模糊降噪）
   *   → 光影图层（自动分析出的白 / 灰 / 黑三色"手绘"层 + 手绘，模糊 0–100，混合模式与不透明度可选）
   *   → 高光 / 阴影一键调整
   *   → 光照效果（纹理通道 + 纹理高度；聚光灯自动对光或手动拖动）
   *   → USM 20% / 2px → 渐变叠加 46%、图案叠加 21%、斜面浮雕 → 拷贝层 36% → 曲线 + 亮度/对比度（读自 s2.psd）
   * 可选「光照放在最顶层」：光照效果改到色调链之后。
   */
  const RC = {"LV": {"k": 8.64621, "hb": 0.03734, "lx": 1.11155, "ly": -1.07273, "lz": 0.59693, "cx": 55.80807, "cy": 28.52408, "sx": 15.09856, "sy": 17.3646, "A": 0.68586, "D": 0.56333, "Ks": 1.34655, "n": 112.58427, "k2": 0.1344, "hb2": 0.29877, "hx": 0.11787, "hy": -0.08117, "Kg": -0.515, "ref_headcx": 46.0798}, "REF": [23, 13, 75, 77], "LUTA": [0.0, 0.00657, 0.0121, 0.01729, 0.02228, 0.02711, 0.03184, 0.03647, 0.04103, 0.04552, 0.04996, 0.05434, 0.05868, 0.06299, 0.06725, 0.07149, 0.07569, 0.07987, 0.08403, 0.08816, 0.09227, 0.09637, 0.10045, 0.10451, 0.10855, 0.11259, 0.11661, 0.12062, 0.12462, 0.12861, 0.1326, 0.13657, 0.14054, 0.14451, 0.14847, 0.15242, 0.15637, 0.16032, 0.16426, 0.16821, 0.17215, 0.17609, 0.18003, 0.18397, 0.18791, 0.19185, 0.1958, 0.19974, 0.20369, 0.20764, 0.2116, 0.21555, 0.21952, 0.22348, 0.22746, 0.23143, 0.23542, 0.23941, 0.2434, 0.24741, 0.25142, 0.25543, 0.25946, 0.26349, 0.26753, 0.27158, 0.27564, 0.27971, 0.28379, 0.28788, 0.29198, 0.29609, 0.30022, 0.30435, 0.30849, 0.31265, 0.31682, 0.321, 0.32519, 0.3294, 0.33362, 0.33785, 0.3421, 0.34636, 0.35064, 0.35493, 0.35923, 0.36355, 0.36789, 0.37223, 0.37659, 0.38097, 0.38535, 0.38975, 0.39415, 0.39857, 0.403, 0.40744, 0.41189, 0.41635, 0.42081, 0.42529, 0.42977, 0.43426, 0.43876, 0.44326, 0.44777, 0.45229, 0.45681, 0.46134, 0.46587, 0.4704, 0.47494, 0.47948, 0.48402, 0.48857, 0.49312, 0.49767, 0.50222, 0.50678, 0.51133, 0.51588, 0.52044, 0.52499, 0.52954, 0.53409, 0.53864, 0.54319, 0.54773, 0.55227, 0.55681, 0.56134, 0.56587, 0.5704, 0.57492, 0.57943, 0.58394, 0.58844, 0.59294, 0.59743, 0.60191, 0.60639, 0.61085, 0.61531, 0.61976, 0.6242, 0.62863, 0.63306, 0.63747, 0.64187, 0.64626, 0.65064, 0.65501, 0.65936, 0.6637, 0.66804, 0.67235, 0.67666, 0.68095, 0.68522, 0.68948, 0.69373, 0.69796, 0.70218, 0.70638, 0.71056, 0.71473, 0.71888, 0.72301, 0.72712, 0.73122, 0.7353, 0.73936, 0.7434, 0.74742, 0.75142, 0.7554, 0.75936, 0.7633, 0.76721, 0.77111, 0.77498, 0.77883, 0.78266, 0.78647, 0.79025, 0.79401, 0.79774, 0.80145, 0.80513, 0.80879, 0.81242, 0.81603, 0.81961, 0.82317, 0.8267, 0.8302, 0.83367, 0.83711, 0.84053, 0.84392, 0.84727, 0.8506, 0.8539, 0.85717, 0.86041, 0.86361, 0.86679, 0.86993, 0.87305, 0.87613, 0.87917, 0.88219, 0.88517, 0.88812, 0.89103, 0.89391, 0.89675, 0.89956, 0.90233, 0.90507, 0.90777, 0.91044, 0.91307, 0.91566, 0.91821, 0.92073, 0.92322, 0.92567, 0.92809, 0.93048, 0.93285, 0.93518, 0.93749, 0.93977, 0.94204, 0.94431, 0.94658, 0.94887, 0.95117, 0.95349, 0.95584, 0.95822, 0.96064, 0.96309, 0.9656, 0.96817, 0.97081, 0.97353, 0.97634, 0.97929, 0.98239, 0.98572, 0.98936, 0.99357, 1.0], "LUTB": [0.0, 8e-05, 0.00026, 0.00052, 0.00085, 0.00125, 0.0017, 0.00221, 0.00277, 0.00338, 0.00405, 0.00476, 0.00551, 0.00631, 0.00716, 0.00805, 0.00898, 0.00996, 0.01097, 0.01202, 0.01312, 0.01425, 0.01542, 0.01663, 0.01787, 0.01915, 0.02047, 0.02183, 0.02322, 0.02464, 0.0261, 0.02759, 0.02912, 0.03068, 0.03228, 0.0339, 0.03556, 0.03726, 0.03898, 0.04074, 0.04252, 0.04434, 0.0462, 0.04808, 0.04999, 0.05193, 0.05391, 0.05591, 0.05794, 0.06001, 0.0621, 0.06422, 0.06637, 0.06855, 0.07076, 0.073, 0.07527, 0.07756, 0.07988, 0.08224, 0.08462, 0.08702, 0.08946, 0.09192, 0.09441, 0.09692, 0.09947, 0.10204, 0.10464, 0.10726, 0.10991, 0.11259, 0.11529, 0.11803, 0.12078, 0.12356, 0.12637, 0.12921, 0.13207, 0.13495, 0.13787, 0.1408, 0.14377, 0.14675, 0.14977, 0.1528, 0.15587, 0.15895, 0.16207, 0.1652, 0.16837, 0.17155, 0.17476, 0.178, 0.18126, 0.18454, 0.18785, 0.19119, 0.19454, 0.19792, 0.20133, 0.20476, 0.20821, 0.21168, 0.21518, 0.2187, 0.22225, 0.22582, 0.22941, 0.23303, 0.23667, 0.24033, 0.24402, 0.24773, 0.25146, 0.25521, 0.25899, 0.26279, 0.26661, 0.27046, 0.27432, 0.27822, 0.28213, 0.28606, 0.29002, 0.294, 0.298, 0.30203, 0.30607, 0.31014, 0.31423, 0.31835, 0.32248, 0.32664, 0.33082, 0.33502, 0.33924, 0.34348, 0.34775, 0.35203, 0.35634, 0.36067, 0.36502, 0.3694, 0.37379, 0.37821, 0.38264, 0.3871, 0.39158, 0.39608, 0.4006, 0.40514, 0.40971, 0.41429, 0.4189, 0.42352, 0.42817, 0.43284, 0.43753, 0.44223, 0.44696, 0.45172, 0.45649, 0.46128, 0.46609, 0.47092, 0.47578, 0.48065, 0.48554, 0.49046, 0.49539, 0.50035, 0.50532, 0.51032, 0.51534, 0.52037, 0.52543, 0.5305, 0.5356, 0.54071, 0.54585, 0.55101, 0.55618, 0.56138, 0.56659, 0.57183, 0.57708, 0.58236, 0.58765, 0.59297, 0.5983, 0.60365, 0.60903, 0.61442, 0.61983, 0.62526, 0.63071, 0.63618, 0.64167, 0.64718, 0.65271, 0.65826, 0.66382, 0.66941, 0.67501, 0.68064, 0.68628, 0.69195, 0.69763, 0.70333, 0.70905, 0.71479, 0.72054, 0.72632, 0.73212, 0.73793, 0.74377, 0.74962, 0.75549, 0.76138, 0.76729, 0.77322, 0.77916, 0.78513, 0.79111, 0.79711, 0.80313, 0.80917, 0.81523, 0.82131, 0.8274, 0.83352, 0.83965, 0.8458, 0.85197, 0.85816, 0.86436, 0.87059, 0.87683, 0.88309, 0.88937, 0.89567, 0.90198, 0.90832, 0.91467, 0.92104, 0.92743, 0.93383, 0.94026, 0.9467, 0.9532, 0.96007, 0.96748, 0.97566, 0.9852, 1.0]};
  const REF_HEAD = { cx: 46.08, cy: 23.57 }, AZ0 = 43.98, EL0 = 21.13, H_ANG0 = 34.55, H_MAG0 = 0.1431;
  const deg = Math.PI / 180;

  function blurNorm(v, a, w, h, s) {
    const n = w * h, pm = new Float32Array(n);
    for (let i = 0; i < n; i++) pm[i] = v[i] * a[i];
    const b = gaussBlur(pm, w, h, s), ba = gaussBlur(a, w, h, s), o = new Float32Array(n);
    for (let i = 0; i < n; i++) o[i] = ba[i] > 1e-4 ? b[i] / ba[i] : v[i];
    return o;
  }
  /* 表面模糊（双边滤波）：guide 决定边缘，V 被平滑 */
  function surfaceBlur(V, guide, a, w, h, sigS, sigC) {
    const R = Math.max(1, Math.ceil(sigS * 2)), out = new Float32Array(w * h), K = 2 * R + 1;
    const ks = new Float32Array(K * K);
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) ks[(dy + R) * K + dx + R] = Math.exp(-(dx * dx + dy * dy) / (2 * sigS * sigS));
    const ic = 1 / (2 * sigC * sigC);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (a[i] < 0.02) { out[i] = V[i]; continue; }
      const g0 = guide[i]; let sw = 0, s = 0;
      for (let dy = -R; dy <= R; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (let dx = -R; dx <= R; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx; if (a[j] < 0.5) continue;
          const d = guide[j] - g0, wt = ks[(dy + R) * K + dx + R] * Math.exp(-d * d * ic);
          sw += wt; s += V[j] * wt;
        }
      }
      out[i] = sw > 0 ? s / sw : V[i];
    }
    return out;
  }
  function lutInterp(L, x) {
    x = clamp01(x) * 255; const i = Math.min(254, Math.floor(x)), f = x - i;
    return L[i] + (L[i + 1] - L[i]) * f;
  }
  function normals(h, W, H, k, hb, mask) {
    const hh = mask ? blurNorm(h, mask, W, H, hb) : hb > 0.01 ? gaussBlur(h, W, H, hb) : h, N = W * H;
    const nx = new Float32Array(N), ny = new Float32Array(N), nz = new Float32Array(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      // 透明背景不作为高度为零的陡崖；边界上只参考主体内的起伏。
      let gx = x > 0 && x < W - 1 ? (hh[i + 1] - hh[i - 1]) / 2 : 0;
      let gy = y > 0 && y < H - 1 ? (hh[i + W] - hh[i - W]) / 2 : 0;
      if (mask) {
        if (x > 0 && x < W - 1) gx = ((hh[i + 1] - hh[i]) * smooth(0.02, 0.85, mask[i + 1]) + (hh[i] - hh[i - 1]) * smooth(0.02, 0.85, mask[i - 1])) / 2;
        if (y > 0 && y < H - 1) gy = ((hh[i + W] - hh[i]) * smooth(0.02, 0.85, mask[i + W]) + (hh[i] - hh[i - W]) * smooth(0.02, 0.85, mask[i - W])) / 2;
      }
      const a = -gx * k, b = -gy * k, n = Math.sqrt(a * a + b * b + 1);
      nx[i] = a / n; ny[i] = b / n; nz[i] = 1 / n;
    }
    return { nx, ny, nz };
  }
  const smooth = (e0, e1, x) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };

  /* 缩小放进画布（保留 RGB 供纹理通道使用）；降噪在 3 倍中间分辨率上做，再面积平均缩小 */
  function resizeMaterial(work, options) {
    const width = Math.round(options.width), height = Math.round(options.height);
    if (![width, height].every(value => Number.isFinite(value) && value >= 1 && value <= 200)) throw new Error('素材尺寸需在 1–200px 之间');
    const kernel = options.kernel || 'lanczos';
    if (!['lanczos', 'mitchell', 'box', 'nearest'].includes(kernel)) throw new Error('不支持的缩放算法');
    const crop = options.trim === false ? { x: 0, y: 0, w: work.w, h: work.h } : alphaBBox(work, 0.001);
    const scale = Math.min(options.upscale ? Infinity : 1, width / crop.w, height / crop.h);
    const W = Math.max(1, Math.min(width, Math.round(crop.w * scale))), H = Math.max(1, Math.min(height, Math.round(crop.h * scale)));
    let img;
    if (kernel === 'nearest' || (W === crop.w && H === crop.h)) {
      img = makeImg(W, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const from = (crop.y + Math.min(crop.h - 1, Math.floor((y + 0.5) * crop.h / H))) * work.w + crop.x + Math.min(crop.w - 1, Math.floor((x + 0.5) * crop.w / W)), to = y * W + x;
        img.a[to] = work.a[from];
        for (const key of ['r', 'g', 'b']) img[key][to] = img.a[to] > 0 ? work[key][from] : 0;
      }
    } else img = resample(work, crop, W, H, null, kernel).img;
    return { img, crop, kernel, width: W, height: H, sourceWidth: work.w, sourceHeight: work.h };
  }
  function placeSubject(work, P) {
    const raw = !!P.rawMaterial;
    const bb = raw ? { x: 0, y: 0, w: work.w, h: work.h } : alphaBBox(work, 0.04);
    const W = raw && !P.materialCanvas ? work.w : P.canvasW, H = raw && !P.materialCanvas ? work.h : P.canvasH;
    const s = raw ? 1 : Math.min(P.boxH / bb.h, P.boxWMax / bb.w);
    const bw = Math.max(1, Math.round(bb.w * s)), bh = Math.max(1, Math.round(bb.h * s));
    let r;
    const dn = P.denoise || 0;
    if (dn > 0) {
      const mw = Math.min(bb.w, bw * 3), mh = Math.min(bb.h, bh * 3), f = mw / bw;
      const mid = resample(work, bb, mw, mh, null, 'lanczos').img, n = mw * mh;
      const gy = new Float32Array(n);
      for (let i = 0; i < n; i++) gy[i] = 0.30 * mid.r[i] + 0.59 * mid.g[i] + 0.11 * mid.b[i];
      const t = dn / 100;
      for (const ch of ['r', 'g', 'b']) {
        let o;
        if (P.denoiseMode === 'gauss') o = blurNorm(mid[ch], mid.a, mw, mh, (0.15 + 0.55 * t) * f);
        else o = surfaceBlur(mid[ch], gy, mid.a, mw, mh, (0.4 + 1.2 * t) * f, 0.015 + 0.13 * t);
        mid[ch] = o;
      }
      r = resample(mid, { x: 0, y: 0, w: mw, h: mh }, bw, bh, null, 'box').img;
    } else r = raw ? work : resample(work, bb, bw, bh, null, 'lanczos').img;
    const N = W * H, G = new Float32Array(N), A = new Float32Array(N), C = { r: new Float32Array(N), g: new Float32Array(N), b: new Float32Array(N) };
    const x0 = raw && !P.materialCanvas ? 0 : Math.round(W / 2 - bw / 2), y0 = raw ? (P.materialCanvas ? Math.round((H - bh) / 2) : 0) : H - P.bottomPad - bh;
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const X = x + x0, Y = y + y0; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const i = Y * W + X, j = y * bw + x;
      C.r[i] = r.r[j]; C.g[i] = r.g[j]; C.b[i] = r.b[j];
      G[i] = 0.30 * r.r[j] + 0.59 * r.g[j] + 0.11 * r.b[j]; A[i] = r.a[j];
    }
    return { G, A, C, W, H };
  }
  function bboxOf(A, W, H, thr) {
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (A[y * W + x] > thr) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
  }
  function headCenter(A, W, bb) {
    const h = bb.y1 - bb.y0; let sw = 0, sx = 0, sy = 0;
    for (let y = bb.y0; y < Math.floor(bb.y0 + 0.3 * h); y++) for (let x = 0; x < W; x++) { const a = A[y * W + x]; sw += a; sx += a * x; sy += a * y; }
    return sw > 0 ? { x: sx / sw, y: sy / sw } : { x: (bb.x0 + bb.x1) / 2, y: bb.y0 + 0.15 * h };
  }
  /* 自动光源：头部区域亮度与 x 的相关系数给出照片原有的受光方向（只看左右）；侧光越明显光源越低 */
  function autoLight(G, A, W, bb) {
    const h = bb.y1 - bb.y0, y1 = Math.floor(bb.y0 + 0.35 * h);
    let n = 0, sL = 0, sx = 0;
    for (let y = bb.y0; y < y1; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (A[i] > 0.9) { n++; sL += G[i]; sx += x; } }
    if (n < 20) return { az: AZ0, el: EL0, rx: 0 };
    const mL = sL / n, mx = sx / n;
    let c = 0, vL = 0, vx = 0;
    for (let y = bb.y0; y < y1; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; if (A[i] <= 0.9) continue;
      const dl = G[i] - mL, dx = x - mx; c += dl * dx; vL += dl * dl; vx += dx * dx;
    }
    const rx = c / Math.sqrt(vL * vx + 1e-12);
    const az = Math.min(160, Math.max(20, Math.atan2(0.45, rx) / deg));
    const el = Math.min(45, Math.max(14, 46 - 50 * Math.abs(rx)));
    return { az, el, rx };
  }

  /* 光照效果：返回逐像素的光照倍率 lum（输出 = 底图 × (1 + (lum−1)·强度)） */
  function lightingGain(Gref, Hmap, A, W, H, bb, sc, P) {
    const v = RC.LV, rw = RC.REF[2] - RC.REF[0], rh = RC.REF[3] - RC.REF[1];
    const w = bb.x1 - bb.x0, h = bb.y1 - bb.y0;
    const hc = headCenter(A, W, bb);
    let az, el, auto = null;
    if (P.lightMode === 'auto') { auto = autoLight(Gref, A, W, bb); az = auto.az; el = auto.el; }
    else { az = P.lightAz; el = P.lightEl; }
    let cx, cy;
    const ox = (v.cx - REF_HEAD.cx) / rw * w, oy = (v.cy - REF_HEAD.cy) / rh * h;
    if (P.lightMode === 'manual' && P.spotX != null) {
      cx = P.spotX; cy = P.spotY;
      const dx = cx - hc.x, dy = hc.y - cy;
      if (Math.hypot(dx, dy) > 1.5) { let a = Math.atan2(dy, dx) / deg; if (a < 0) a = a > -90 ? 0 : 180; az = a; }
    } else {
      const d = (az - AZ0) * deg, ux = ox, uy = -oy;
      cx = hc.x + (ux * Math.cos(d) - uy * Math.sin(d)); cy = hc.y - (ux * Math.sin(d) + uy * Math.cos(d));
    }
    const ss = P.spotSize || 1, sgx = v.sx / rw * w * ss, sgy = v.sy / rh * h * ss;
    // 纹理高度：1 = s2.psd 中的设置；0 = 平面（无纹理起伏）
    const kh = P.texHeight * sc, N = W * H;
    const softness = clamp01(P.highlightSoftness ?? 0.7);
    const highlight = clamp01(P.highlightStrength ?? 0.65);
    const rim = clamp01(P.rimSoftness ?? 0);
    // 宽一些的反光带配合更低峰值，避免纹理高度改变时出现刺眼的亮点。
    const specPower = v.n / (1 + 2.5 * softness);
    const specEnergy = Math.sqrt((specPower + 2) / (v.n + 2));
    const dn = normals(Hmap, W, H, v.k * kh, v.hb * sc);
    const s2 = normals(Hmap, W, H, v.k2 * kh, (v.hb2 + 0.65 * softness) * sc);
    const darkNormals = softness > 0 ? normals(Hmap, W, H, v.k2 * kh, v.hb2 * sc) : s2;
    let softDn, softSpec;
    if (rim > 0 && P.light > 0) {
      const height = new Float32Array(N);
      for (let i = 0; i < N; i++) height[i] = A[i] > 0.02 ? Hmap[i] / A[i] : 0;
      softDn = normals(height, W, H, v.k * kh, (0.45 + 0.75 * rim) * sc, A);
      softSpec = normals(height, W, H, v.k2 * kh, (v.hb2 + 0.65 * softness + 0.5 * rim) * sc, A);
    }
    const lx = Math.cos(az * deg) * Math.cos(el * deg), ly = -Math.sin(az * deg) * Math.cos(el * deg), lz = Math.sin(el * deg);
    const hm = H_MAG0 * (Math.tan((90 - el) * deg) / Math.tan((90 - EL0) * deg)), ha = (H_ANG0 + az - AZ0) * deg;
    let mx = hm * Math.cos(ha), my = -hm * Math.sin(ha), mz = 1; { const n = Math.hypot(mx, my, mz); mx /= n; my /= n; mz /= n; }
    const lum = new Float32Array(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let nd = Math.max(0, dn.nx[i] * lx + dn.ny[i] * ly + dn.nz[i] * lz);
      const ex = (x - cx) / sgx, ey = (y - cy) / sgy, spot = Math.exp(-0.5 * (ex * ex + ey * ey));
      let sp = Math.pow(clamp01(s2.nx[i] * mx + s2.ny[i] * my + s2.nz[i] * mz), specPower);
      const oldNd = nd, oldSp = sp;
      if (softDn) {
        const ns = Math.max(0, softDn.nx[i] * lx + softDn.ny[i] * ly + softDn.nz[i] * lz);
        const ss = Math.pow(clamp01(softSpec.nx[i] * mx + softSpec.ny[i] * my + softSpec.nz[i] * mz), specPower);
        nd += (Math.min(nd, ns) - nd) * rim;
        sp += (Math.min(sp, ss) - sp) * rim;
      }
      const reflection = spot * v.Ks + v.Kg;
      const darkSpec = Math.pow(clamp01(darkNormals.nx[i] * mx + darkNormals.ny[i] * my + darkNormals.nz[i] * mz), v.n);
      const reflected = reflection > 0 ? reflection * sp * highlight * specEnergy : reflection * darkSpec;
      lum[i] = v.A + spot * v.D * nd + reflected;
      if (softDn) {
        const oldReflected = reflection > 0 ? reflection * oldSp * highlight * specEnergy : reflection * darkSpec;
        const oldGain = v.A + spot * v.D * oldNd + oldReflected;
        lum[i] = oldGain > 1 ? Math.max(1, lum[i]) : oldGain;
      }
    }
    // 只收窄新增照明的尖峰，不把亮部扩散到暗部或透明背景。
    if (softDn) {
      const added = new Float32Array(N);
      for (let i = 0; i < N; i++) added[i] = Math.max(0, lum[i] - 1);
      const local = blurNorm(added, A, W, H, (0.45 + 0.65 * rim) * sc);
      for (let i = 0; i < N; i++) if (added[i] > local[i]) lum[i] -= (added[i] - local[i]) * 0.8 * rim;
    }
    return { lum, info: { az, el, cx, cy, r: (sgx + sgy) / 2, hx: hc.x, hy: hc.y, auto } };
  }

  // 保留原来的纹理高度光照和亮部肩部曲线。
  function applyLighting(base, gain, P) {
    const raw = base * (1 + (gain - 1) * P.light);
    const soft = clamp01(P.highlightSoftness ?? 0.7);
    if (soft === 0 || raw <= base) return clamp01(raw);
    const start = Math.max(base, 0.4 + 0.2 * (1 - soft));
    const limit = Math.max(start, 0.96 - 0.13 * soft);
    if (raw <= start) return clamp01(raw);
    if (limit <= start + 1e-6) return clamp01(start);
    const headroom = limit - start;
    return clamp01(start + headroom * -Math.expm1(-(raw - start) / headroom));
  }

  // 色调链会重新拉硬轮廓高光。最后只收掉靠近透明边界的局部亮峰，
  // 邻域按主体 alpha 归一化；保留暗像素，不改 alpha，也不向背景晕开。
  function softenRim(x, A, W, H, sc, strength) {
    // 参考内侧的亮度，避免整条亮边互相平均后仍是一条白线。
    const inside = new Float32Array(A.length), radius = Math.max(1, Math.round(sc));
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {
      let a = A[y * W + xx];
      for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
        const yy = y + dy, xq = xx + dx;
        a = Math.min(a, yy >= 0 && yy < H && xq >= 0 && xq < W ? A[yy * W + xq] : 0);
      }
      inside[y * W + xx] = a;
    }
    const local = blurNorm(x, inside, W, H, (0.8 + 0.65 * strength) * sc);
    const support = gaussBlur(inside, W, H, 0.65 * sc);
    for (let i = 0; i < x.length; i++) {
      if (A[i] < 0.02) continue;
      const edge = 1 - smooth(0.55, 0.985, support[i]);
      x[i] -= Math.max(0, x[i] - local[i]) * edge * 0.95 * strength;
    }
  }

  /* 光影图层：先把明暗分析成白 / 灰 / 黑三色（像手绘的打光着色），叠上手绘，再按 0–100 模糊 */
  function shadeLayer(G, A, W, H, bb, sc, P, paint) {
    const N = W * H, base = blurNorm(G, A, W, H, 0.8 * sc);
    const h = bb.y1 - bb.y0, yEnd = bb.y0 + h * 0.5, feather = h * 0.12;
    // 白 / 灰 / 黑的分界按所选范围内（头部或全身）的亮度分位数确定
    const vals = [];
    for (let y = 0; y < H; y++) { if (P.shArea !== 'all' && y > yEnd - feather * 0.5) break; for (let x = 0; x < W; x++) { const i = y * W + x; if (A[i] > 0.5) vals.push(base[i]); } }
    vals.sort((p, q) => p - q);
    const q = f => vals.length ? vals[Math.min(vals.length - 1, Math.floor(vals.length * f))] : 0.5;
    const tLo = q(P.shLoPct / 100), tHi = q(1 - P.shHiPct / 100), soft = 0.015;
    // 图层 = 颜色（白 / 灰 / 黑）+ 覆盖度（范围外与未画处透明）
    const L = new Float32Array(N), cov = new Float32Array(N);
    for (let y = 0; y < H; y++) {
      const wy = P.shArea === 'all' ? 1 : clamp01((yEnd - y) / feather);
      for (let x = 0; x < W; x++) {
        const i = y * W + x, b = base[i];
        L[i] = 0.5 + 0.5 * smooth(tHi - soft, tHi + soft, b) - 0.5 * (1 - smooth(tLo - soft, tLo + soft, b));
        cov[i] = P.shAuto ? wy * (A[i] > 0.02 ? 1 : 0) : 0;
      }
    }
    if (paint && paint.a && paint.a.length === N) for (let i = 0; i < N; i++) {
      const pa = paint.a[i]; if (pa <= 0) continue;
      const c = cov[i], nc = c + pa * (1 - c);
      L[i] = nc > 0 ? (L[i] * c * (1 - pa) + paint.v[i] * pa) / nc : paint.v[i]; cov[i] = nc;
    }
    // 模糊 0 = 原样（硬边、盖住五官），100 = 很糊的一片；颜色按覆盖度加权模糊，覆盖度一起模糊
    const sg = Math.pow(P.shBlur / 100, 1.4) * 7 * sc;
    const B = sg > 0.05 ? blurNorm(L, cov, W, H, sg) : L, CB = sg > 0.05 ? gaussBlur(cov, W, H, sg) : cov;
    // 金属感：层本身锐化并拉开，高光更集中、暗部更深
    const m = P.metal || 0;
    if (m > 0) {
      const bl = gaussBlur(B, W, H, 1.2 * sc);
      for (let i = 0; i < N; i++) {
        let e = (B[i] - 0.5) * 2; e = e + (e - (bl[i] - 0.5) * 2) * 1.5 * m;
        const g = 1 + 2.5 * m; e = Math.tanh(e * g) / Math.tanh(g);
        B[i] = clamp01(0.5 + 0.5 * e);
      }
    }
    return { S: B, cov: CB };
  }
  function blendMode(b, s, mode) {
    switch (mode) {
      case 'normal': return s;
      case 'hard': return s <= 0.5 ? b * 2 * s : 1 - (1 - b) * (1 - (2 * s - 1));
      case 'overlay': return overlay(b, s);
      case 'linear': return clamp01(b + 2 * s - 1);
      default: return softLight(b, s);
    }
  }
  /* 高光 / 阴影一键调整：按局部亮度分区（类似 PS「阴影/高光」），正值提亮、负值压暗 */
  function toneZones(G, A, W, H, sc, P) {
    if (!P.hiAdj && !P.loAdj && !P.midAdj) return G;
    const m = blurNorm(G, A, W, H, 1.5 * sc), out = new Float32Array(G.length);
    for (let i = 0; i < G.length; i++) {
      let x = G[i]; const wh = smooth(0.45, 0.85, m[i]), ws = 1 - smooth(0.12, 0.5, m[i]), wm = 1 - wh - ws;
      const ap = (k, w) => { if (!k) return; const t = k / 100 * w * 0.5; x = t > 0 ? x + (1 - x) * t : x * (1 + t); };
      ap(P.hiAdj, wh); ap(P.loAdj, ws); ap(P.midAdj, Math.max(0, wm));
      out[i] = clamp01(x);
    }
    return out;
  }

  function adjustContrast(values, amount) {
    if (!Number.isFinite(amount) || amount === 0) return;
    const power = Math.pow(2, Math.max(-100, Math.min(100, amount)) / 75);
    for (let i = 0; i < values.length; i++) {
      const v = clamp01(values[i]), a = Math.pow(v, power), b = Math.pow(1 - v, power);
      values[i] = a / (a + b);
    }
  }

  function process(work, mask, P, res, paint) {
    const pl = placeSubject(work, P), { A, C, W, H } = pl, N = W * H, G0 = pl.G;
    const bb = bboxOf(A, W, H, 0.5);
    const out = makeImg(W, H); out.subA = A;
    if (!bb) return out;
    const sc = P.boxH / 64;
    // ① 光影图层
    let G = Float32Array.from(G0);
    if (P.shOn) {
      const { S, cov } = shadeLayer(G0, A, W, H, bb, sc, P, paint); out.db = S; out.dbCov = cov;
      for (let i = 0; i < N; i++) { if (A[i] < 0.01) continue; const b = G[i]; G[i] = clamp01(b + (blendMode(b, S[i], P.shMode) - b) * P.shOp * clamp01(cov[i])); }
    }
    // ② 高光 / 阴影调整
    G = toneZones(G, A, W, H, sc, P);
    // ③ 光照效果：高度图 = 所选纹理通道（加上前面图层带来的明暗变化）
    let Hm = new Float32Array(N);
    if (P.texChan !== 'none') {
      const src = P.texChan === 'g' ? C.g : P.texChan === 'b' ? C.b : C.r;
      for (let i = 0; i < N; i++) Hm[i] = clamp01(src[i] + (G[i] - G0[i])) * A[i];
    }
    const LG = lightingGain(G0, Hm, A, W, H, bb, sc, P); out.light = LG.info;
    const top = P.lightTop === 'top';
    let lit = Float32Array.from(G);
    if (!top) for (let i = 0; i < N; i++) lit[i] = applyLighting(G[i], LG.lum[i], P);
    if (P.usm > 0) {
      const b = blurNorm(lit, A, W, H, 2.0 * sc);
      for (let i = 0; i < N; i++) lit[i] += (lit[i] - b[i]) * P.usm;
    }
    for (let i = 0; i < N; i++) lit[i] = clamp01(lit[i]);
    if (P.prepareOnly) {
      out.prepared = { lit, preLight: G, A, W, H, bb, sc, lum: LG.lum, top, light: LG.info, db: out.db, dbCov: out.dbCov };
      return out;
    }
    const x = Float32Array.from(lit);
    // ④ 渐变叠加 / 图案叠加 / 斜面浮雕（读自 s2.psd）
    {
      const hh = (bb.y1 - bb.y0) * 0.93, cy = (bb.y0 + bb.y1) / 2 + 0.02902 * (bb.y1 - bb.y0);
      for (let y = 0; y < H; y++) {
        const t = clamp01((cy + hh / 2 - (y + 0.5)) / hh), k = 1 - (P.gradFollow ? 0 : P.gradOp) * (1 - t);
        for (let xx = 0; xx < W; xx++) x[y * W + xx] *= k;
      }
    }
    const pat = res && res.patterns && res.patterns.s2;
    if (pat && P.patOp > 0) {
      const ps = 1.54 * sc, phx = -68.67, phy = -48.33;
      for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {
        const u = (xx - phx) / ps, v = (y - phy) / ps, u0 = Math.floor(u), v0 = Math.floor(v), fu = u - u0, fv = v - v0;
        const at = (yy, xq) => pat.d[(((yy % pat.h) + pat.h) % pat.h) * pat.w + (((xq % pat.w) + pat.w) % pat.w)];
        const pv = at(v0, u0) * (1 - fu) * (1 - fv) + at(v0, u0 + 1) * fu * (1 - fv) + at(v0 + 1, u0) * (1 - fu) * fv + at(v0 + 1, u0 + 1) * fu * fv;
        const i = y * W + xx, b = x[i];
        x[i] = b + (overlay(b, pv) - b) * P.patOp;
      }
    }
    if (P.bevel) {
      const hb = new Float32Array(N);
      for (let i = 0; i < N; i++) hb[i] = A[i] > 0.5 ? A[i] : 0;
      const rim = clamp01(P.rimSoftness ?? 0);
      const softEdge = rim > 0 ? gaussBlur(A, W, H, (0.45 + 0.45 * rim) * sc) : null;
      const th = 70 * deg, al = 30 * deg;
      const lx = Math.cos(th) * Math.cos(al), ly = -Math.sin(th) * Math.cos(al), lz = Math.sin(al), g = 0.3 * 8;
      for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {
        const i = y * W + xx;
        const gx = xx > 0 && xx < W - 1 ? (hb[i + 1] - hb[i - 1]) / 2 : 0, gy = y > 0 && y < H - 1 ? (hb[i + W] - hb[i - W]) / 2 : 0;
        const nx = -gx * g, ny = -gy * g, nn = Math.sqrt(nx * nx + ny * ny + 1);
        const s = (nx * lx + ny * ly + lz) / nn - lz;
        let hi = clamp01(Math.max(0, s) / (1 - lz));
        const lo = clamp01(Math.max(0, -s) / (1 + lz));
        if (softEdge) {
          const sx = xx > 0 && xx < W - 1 ? (softEdge[i + 1] - softEdge[i - 1]) / 2 : 0;
          const sy = y > 0 && y < H - 1 ? (softEdge[i + W] - softEdge[i - W]) / 2 : 0;
          const sn = Math.hypot(sx * g, sy * g, 1);
          const ss = (-sx * g * lx - sy * g * ly + lz) / sn - lz;
          const softHi = clamp01(Math.max(0, ss) / (1 - lz)) * (1 - 0.55 * rim);
          hi += (Math.min(hi, softHi) - hi) * rim;
        }
        let b = x[i];
        b += (clamp01(b + 1) - b) * 0.23 * hi;
        b *= 1 - 0.68 * lo;
        x[i] = b;
      }
    }
    // ⑤ 拷贝层 36%
    if (P.softCopy > 0) {
      const b = blurNorm(lit, A, W, H, 0.5 * sc);
      for (let i = 0; i < N; i++) x[i] += (clamp01(0.88 * b[i]) - x[i]) * P.softCopy;
    }
    // ⑥ 色调链（曲线 + 亮度/对比度）
    for (let i = 0; i < N; i++) {
      const v0 = clamp01(x[i]), v1 = lutInterp(RC.LUTB, lutInterp(RC.LUTA, v0));
      x[i] = clamp01(v0 + (v1 - v0) * P.tone);
    }
    // ⑦ 光照放在最顶层时，在这里乘光照倍率
    if (top) for (let i = 0; i < N; i++) x[i] = applyLighting(x[i], LG.lum[i], P);
    const rim = clamp01(P.rimSoftness ?? 0);
    if (rim > 0) softenRim(x, A, W, H, sc, rim);
    global.TNOStyles?.followGradient(x, A, W, H, P, LG.info);
    adjustContrast(x, P.contrastAdj);
    // ⑧ 输出
    if (P.bgMode === 'subject') {
      for (let i = 0; i < N; i++) {
        const v = A[i] > 0 ? x[i] : 0;
        out.r[i] = out.g[i] = out.b[i] = v; out.a[i] = A[i];
      }
      return out;
    }
    if (P.bgMode === 'black') {
      for (let i = 0; i < N; i++) { const v = x[i] * A[i]; out.r[i] = out.g[i] = out.b[i] = v; out.a[i] = 1; }
      return out;
    }
    const dark = new Float32Array(N);
    if (P.shadowOp > 0 || P.glowOp > 0) {
      const sh = gaussBlur(A, W, H, 17 / 2.6 * sc), gl = gaussBlur(A, W, H, 21 / 2.6 * sc), dist = Math.round(17 * sc);
      for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {
        const i = y * W + xx, s = y - dist >= 0 ? sh[(y - dist) * W + xx] * P.shadowOp : 0;
        dark[i] = 1 - (1 - clamp01(s)) * (1 - clamp01(gl[i]) * P.glowOp);
      }
    }
    for (let i = 0; i < N; i++) {
      const a = A[i], fa = a + dark[i] * (1 - a), v = fa > 1e-5 ? x[i] * a / fa : 0;
      out.r[i] = out.g[i] = out.b[i] = v; out.a[i] = fa;
    }
    return out;
  }

  function softenedBase(frame, P, amount) {
    if (!(amount > 0) || !frame.preLight) return frame.lit;
    const { preLight, A, W, H, sc, lum, top } = frame, t = clamp01(amount);
    // 只柔化光照下方的明度底像；保留原高度图与倍率，禁止模糊已照明的像素。
    const smoothBase = surfaceBlur(preLight, preLight, A, W, H, (0.45 + 2.0 * t) * sc, 0.035 + 0.22 * t);
    const lit = Float32Array.from(preLight, (value, i) => value + (smoothBase[i] - value) * t);
    if (!top) for (let i = 0; i < lit.length; i++) lit[i] = applyLighting(lit[i], lum[i], P);
    if (P.usm > 0) {
      const b = blurNorm(lit, A, W, H, 2.0 * sc);
      for (let i = 0; i < lit.length; i++) lit[i] += (lit[i] - b[i]) * P.usm;
    }
    for (let i = 0; i < lit.length; i++) lit[i] = clamp01(lit[i]);
    return lit;
  }
  function finishLayer(frame, A, P, resources, softness = 0) {
    const { W, H, sc, top, lum } = frame, lit = softenedBase(frame, P, softness);
    const x = global.TNOStyles.interior(lit, A, W, H, sc, P, resources, true);
    if (P.softCopy > 0) {
      const b = blurNorm(lit, frame.A, W, H, 0.5 * sc);
      for (let i = 0; i < x.length; i++) x[i] += (clamp01(0.88 * b[i]) - x[i]) * P.softCopy;
    }
    for (let i = 0; i < x.length; i++) {
      const v0 = clamp01(x[i]), v1 = lutInterp(RC.LUTB, lutInterp(RC.LUTA, v0));
      x[i] = clamp01(v0 + (v1 - v0) * P.tone);
    }
    const rim = clamp01(P.rimSoftness ?? 0);
    global.TNOStyles.followGradient(x, A, W, H, P, frame.light);
    adjustContrast(x, P.contrastAdj);
    // 图案是最后一个内部样式；原高度图与光照倍率不受图案强度影响。
    global.TNOStyles.patternOverlay(x, A, W, H, sc, P, resources);
    if (top) for (let i = 0; i < x.length; i++) x[i] = applyLighting(x[i], lum[i], P);
    if (rim > 0) softenRim(x, A, W, H, sc, rim);
    return global.TNOStyles.exterior(x, A, W, H, sc, P);
  }
  global.TNOEngine = { makeImg, fromImageData, toImageData, removeFlatBackground, cleanMatte, hasTransparency, alphaBBox, resizeMaterial, process, decodeLUT, psBW,
    prepare: (work, P, resources, paint) => {
      const out = process(work, null, { ...P, lightTop: 'top', prepareOnly: true }, resources, paint);
      return out.prepared || { W: out.w, H: out.h, A: out.a, lit: out.r, lum: new Float32Array(out.r.length).fill(1), sc: P.boxH / 64, top: false, light: null };
    },
    finishLayer, lightField: lightingGain, applyLight: applyLighting, math: { gaussBlur, blurNorm, bboxOf } };
})(typeof window !== 'undefined' ? window : globalThis);
