/* ===================== 按 PSD 上色 =====================
   照四份参考 PSD（W.Burns / pc09 李作成 / p399 WAR / Trump FLY HIGH）的图层顺序和参数重建，Python 原型与核对脚本：
   psd-look/refs/psd_colorize.py、grade_engine.py、rig_check2.py、grade_curvecheck.py。
   流程：去色（黑白调整默认值）→ 发光体的模糊副本剪贴到素材上（叠加 / 颜色 / 线性减淡，PSD 原不透明度、放大倍数、偏移）
        → 整体调色栈（青：ETERNA LUT 40%；红/铜：渐变填充、渐变映射、TealOrange LUT、红→橙渐变映射、自然饱和度、加深减淡、ETERNA）。
   所有「px」数字都是按 PSD 的 170px 画布量的，换算单位 s = 素材长边 / 170。 */
'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;

  // ---------- LUT（16 位，[r][g][b]，b 最快） ----------
  function decodeLut(o) {
    const bin = atob(o.b64), n = o.n, a = new Float32Array(n * n * n * 3);
    for (let i = 0; i < a.length; i++) a[i] = (bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8)) / 65535 * 1.5 - 0.25;
    return { n, a };
  }
  const LUT_E = decodeLut(LUT_ETERNA), LUT_T = decodeLut(LUT_TEALORANGE);
  const LO = new Float32Array(3);
  function lutAt(L, r, g, b) {                       // 三线性插值 -> LO
    const n = L.n, m = n - 1, a = L.a;
    const x = clamp01(r) * m, y = clamp01(g) * m, z = clamp01(b) * m;
    const i = Math.min(m - 1, x | 0), j = Math.min(m - 1, y | 0), k = Math.min(m - 1, z | 0);
    const fx = x - i, fy = y - j, fz = z - k;
    for (let ch = 0; ch < 3; ch++) {
      const c000 = a[((i * n + j) * n + k) * 3 + ch], c001 = a[((i * n + j) * n + k + 1) * 3 + ch];
      const c010 = a[((i * n + j + 1) * n + k) * 3 + ch], c011 = a[((i * n + j + 1) * n + k + 1) * 3 + ch];
      const c100 = a[(((i + 1) * n + j) * n + k) * 3 + ch], c101 = a[(((i + 1) * n + j) * n + k + 1) * 3 + ch];
      const c110 = a[(((i + 1) * n + j + 1) * n + k) * 3 + ch], c111 = a[(((i + 1) * n + j + 1) * n + k + 1) * 3 + ch];
      const c00 = c000 + (c001 - c000) * fz, c01 = c010 + (c011 - c010) * fz, c10 = c100 + (c101 - c100) * fz, c11 = c110 + (c111 - c110) * fz;
      const c0 = c00 + (c01 - c00) * fy, c1 = c10 + (c11 - c10) * fy;
      LO[ch] = c0 + (c1 - c0) * fx;
    }
  }

  // ---------- 混合模式（Photoshop 公式，单像素，结果写回 C） ----------
  const C = new Float32Array(3), B3 = new Float32Array(3);
  const lum = (r, g, b) => r * 0.3 + g * 0.59 + b * 0.11;
  function clipColor(o) {
    const L = lum(o[0], o[1], o[2]), n = Math.min(o[0], o[1], o[2]), x = Math.max(o[0], o[1], o[2]);
    if (n < 0) { const k = L / Math.max(L - n, 1e-6); for (let i = 0; i < 3; i++) o[i] = L + (o[i] - L) * k; }
    if (x > 1) { const k = (1 - L) / Math.max(x - L, 1e-6); for (let i = 0; i < 3; i++) o[i] = L + (o[i] - L) * k; }
  }
  const ovl = (a, b) => a <= 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b);
  const soft = (a, b) => b <= 0.5 ? 2 * a * b + a * a * (1 - 2 * b) : 2 * a * (1 - b) + Math.sqrt(Math.max(a, 0)) * (2 * b - 1);
  const bl = (mode, a, v) => mode === 'OVERLAY' ? ovl(a, v) : mode === 'SOFT_LIGHT' ? soft(a, v) : mode === 'LINEAR_DODGE' ? Math.min(1, a + v) : v;
  // 把颜色 (r,g,b) 以模式 mode、不透明度 al 叠到 C 上
  function comp(mode, r, g, b, al) {
    if (al <= 0) return;
    if (mode === 'COLOR') {                       // 取上层色相饱和度 + 下层亮度
      const d = lum(C[0], C[1], C[2]) - lum(r, g, b);
      B3[0] = r + d; B3[1] = g + d; B3[2] = b + d; clipColor(B3);
    } else { B3[0] = bl(mode, C[0], r); B3[1] = bl(mode, C[1], g); B3[2] = bl(mode, C[2], b); }
    for (let i = 0; i < 3; i++) C[i] += (clamp01(B3[i]) - C[i]) * al;
  }

  // ---------- 风格（数字全部来自 PSD） ----------
  // 光源副本：[模式, 不透明度/255, 偏移 dx, dy（170px 单位，相对光源中心）, 放大倍数, 先变白(色相饱和度 明度+100), 受脸部保护区影响(原 PSD 带蒙版)]
  const RIGS = {
    wburns: [['OVERLAY', 125, 32, -4.5, 1.48, 1, 0], ['OVERLAY', 125, 8.5, -5, 1.12, 0, 0], ['OVERLAY', 158, -17, -9.5, 1.48, 0, 1],
             ['COLOR', 105, 10, -13, 1.83, 0, 0], ['LINEAR_DODGE', 110, 56.5, -18.5, 2.11, 0, 1]],
    pc09: [['OVERLAY', 176, 0, 0, 1, 1, 0], ['OVERLAY', 115, 0, 0, 1, 0, 0], ['COLOR', 102, 0, 0, 1, 0, 0], ['LINEAR_DODGE', 110, 0, 0, 1, 0, 1]],
    fire: [['OVERLAY', 176, 0, 0, 1, 1, 0]],
    none: [],
  };
  const RED_BASE = { stack: 'red', col: '#ff7828', gm1: [[255, 0, 2], [255, 66, 0]] };
  const STYLES = {
    teal_wburns: { rig: 'wburns', col: '#9df4f9', stack: 'teal' },
    teal_pc09: { rig: 'pc09', col: '#76ecf5', stack: 'teal' },
    red_p399: { ...RED_BASE, rig: 'fire', fill: 'SOFT_LIGHT', angle: 68.91, gm2: 'SOFT_LIGHT', vib: [-8, -5], gmBase: 0.4, gmGain: 0.4, sigK: 1.7 },
    copper_trump: { ...RED_BASE, rig: 'none', fill: 'OVERLAY', angle: 70.77, gm2: 'OVERLAY', vib: null, gmBase: 0.3, gmGain: 0.4, sigK: 1.7 },
    gold: { ...RED_BASE, rig: 'fire', col: '#ffb040', fill: 'SOFT_LIGHT', angle: 68.91, gm2: 'SOFT_LIGHT', vib: [-8, -5], gmBase: 0.4, gmGain: 0.4, sigK: 1.7,
            gm1: [[255, 140, 0], [255, 214, 80]] },
  };
  const rgb2hex = a => '#' + a.map(v => v.toString(16).padStart(2, '0')).join('');
  const MODE_ZH = { OVERLAY: '叠加', COLOR: '颜色', LINEAR_DODGE: '线性减淡', SOFT_LIGHT: '柔光', NORMAL: '正常' };

  let layers = [];                                   // 当前风格的图层表（UI 可改开关 / 不透明度）
  function buildLayers(key) {
    const S = STYLES[key], L = [];
    RIGS[S.rig].forEach((r, i) => L.push({ t: 'copy', i, mode: r[0], op: r[1],
      name: `光源拷贝 ${i + 1}（模糊 15px${r[4] !== 1 ? '，放大 ' + r[4] + '×' : ''}${r[5] ? '，变白' : ''}${r[6] ? '，脸部保护' : ''}）` }));
    if (S.stack === 'teal') {
      L.push({ t: 'self', mode: 'COLOR', op: 255, name: '发光体本身着色（素材里的光晕 / 国徽本来就是彩色的）' });
      L.push({ t: 'lutE', mode: 'NORMAL', op: 102, name: '颜色查找 Fuji ETERNA 250D' });
    } else {
      L.push({ t: 'fill', mode: S.fill, op: 77, name: `渐变填充 1 拷贝（深紫→透明，${S.angle}°，155%）` });
      L.push({ t: 'gm2', mode: S.gm2, op: 38, name: '渐变映射（黑→白 = 亮度）' });
      L.push({ t: 'fill', mode: S.fill, op: 77, name: '渐变填充 1' });
      L.push({ t: 'lutT', mode: 'NORMAL', op: 102, name: '颜色查找 TealOrangePlusContrast' });
      L.push({ t: 'gm1', mode: 'OVERLAY', op: 255, base: S.gmBase, c0: rgb2hex(S.gm1[0]), c1: rgb2hex(S.gm1[1]), name: '渐变映射（暗部色 → 亮部色，手绘蒙版按光源生成）' });
      if (S.vib) L.push({ t: 'vib', mode: 'NORMAL', op: 255, name: `自然饱和度 ${S.vib[0]} / 饱和度 ${S.vib[1]}` });
      L.push({ t: 'dodge', mode: 'SOFT_LIGHT', op: 84, name: '加深减淡层（光源处白、底部黑，按光源生成）' });
      L.push({ t: 'lutE', mode: 'NORMAL', op: 102, name: '颜色查找 Fuji ETERNA 250D' });
    }
    L.forEach(l => { l.on = true; l.op0 = l.op; });
    return L;
  }
  function renderLayers() {
    const box = $('tlLayers');
    box.innerHTML = '<div class="note" style="margin-bottom:2px">图层（从下到上，数字 = PSD 里的不透明度 0–255，可改）：</div>' + layers.map((l, k) =>
      `<div><label style="margin:0"><input type="checkbox" data-k="${k}" class="tlOn" ${l.on ? 'checked' : ''}> ${l.name}</label>
       <span style="color:#888">· ${MODE_ZH[l.mode] || l.mode}</span>
       <input type="number" class="tlOp" data-k="${k}" value="${l.op}" min="0" max="255" style="width:52px">
       ${l.t === 'gm1' ? `<input type="color" class="tlC0" data-k="${k}" value="${l.c0}"> → <input type="color" class="tlC1" data-k="${k}" value="${l.c1}"> <label style="margin-left:6px" title="离光源远处的强度（光源处再 +0.4，范围随光源半径）；p399 ≈ 0.4、Trump ≈ 0.3">蒙版强度 <input type="number" class="tlBase" data-k="${k}" value="${l.base}" min="0" max="1" step="0.05" style="width:56px"></label>` : ''}</div>`).join('');
    box.querySelectorAll('.tlOn').forEach(e => e.onchange = () => { layers[+e.dataset.k].on = e.checked; schedule(); });
    box.querySelectorAll('.tlOp').forEach(e => e.onchange = () => { layers[+e.dataset.k].op = Math.max(0, Math.min(255, +e.value)); schedule(); });
    box.querySelectorAll('.tlC0').forEach(e => e.oninput = () => { layers[+e.dataset.k].c0 = e.value; schedule(); });
    box.querySelectorAll('.tlC1').forEach(e => e.oninput = () => { layers[+e.dataset.k].c1 = e.value; schedule(); });
    box.querySelectorAll('.tlBase').forEach(e => e.onchange = () => { layers[+e.dataset.k].base = clamp01(+e.value); fieldsKey = ''; schedule(); });
  }

  // ---------- 状态 ----------
  let src = null, srcData = null, lightImg = null;   // 素材 / 素材像素 / 光源图
  let lights = [], face = null;                      // 光源 [{x,y,r}]（素材像素坐标）；脸部保护 {x,y,r}
  let gray = null, alphaA = null, selfglow = null;   // 去色后灰度、alpha、素材里的发光体
  let bgMask = null;                                 // 和边框连通的纯色底（PSD 里底是透明的，不该被光源染色）

  function bw(r, g, b) {                             // 黑白调整默认值 R40 Y60 G40 C60 B20 M80
    const mn = Math.min(r, g, b), mx = Math.max(r, g, b), mid = r + g + b - mx - mn;
    const prim = mx === r ? 0.4 : mx === g ? 0.4 : 0.2;
    const sec = mn === b ? 0.6 : mn === r ? 0.6 : 0.8;
    return mn + (mid - mn) * sec + (mx - mid) * prim;
  }
  function boxBlurFull(a, W, H, r) {                 // 积分图盒式均值（边缘按实际面积）
    const I = new Float64Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) { let s = 0; for (let x = 0; x < W; x++) { s += a[y * W + x]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + s; } }
    const o = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(W, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(H, y + r + 1);
      o[y * W + x] = (I[y1 * (W + 1) + x1] - I[y0 * (W + 1) + x1] - I[y1 * (W + 1) + x0] + I[y0 * (W + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    }
    return o;
  }
  function prepSource(im) {
    const W = im.width, H = im.height, c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'); g.drawImage(im, 0, 0); srcData = g.getImageData(0, 0, W, H);
    const p = srcData.data, n = W * H; gray = new Float32Array(n); alphaA = new Float32Array(n);
    for (let i = 0; i < n; i++) { gray[i] = bw(p[i * 4] / 255, p[i * 4 + 1] / 255, p[i * 4 + 2] / 255); alphaA[i] = p[i * 4 + 3] / 255; }
    // 素材里已经画着的发光体（荧光国徽 / 光晕）：只认「大片」的亮区——先按 4px@170 的范围平均，平均亮度 0.55 以上才算，
    // 再乘本像素亮度。脸上、头发上零星的高光平均下来不够亮，不会被当成发光体染成纯青。
    const s = Math.max(W, H) / 170, gb = boxBlurFull(gray, W, H, Math.max(1, Math.round(4 * s)));
    selfglow = new Float32Array(n);
    const SG = window.SGCFG || { t: 0.55, w: 0.2 };   // 在用户的 W.Burns 黑白/彩色同图上调的
    for (let i = 0; i < n; i++) selfglow[i] = clamp01((gb[i] - SG.t) / SG.w) * clamp01((gray[i] - 0.35) / 0.35) * alphaA[i];
    // 纯色底：四角平均色，从边框泛洪（色差 < 7/255），再柔化 1px
    bgMask = null;
    let opaque = true; for (let i = 0; i < n; i++) if (alphaA[i] < 0.99) { opaque = false; break; }
    if (opaque) {
      const cs = [0, W - 1, (H - 1) * W, H * W - 1].map(i => [p[i * 4], p[i * 4 + 1], p[i * 4 + 2]]);
      const ref = [0, 1, 2].map(k => cs.reduce((a, c) => a + c[k], 0) / 4);
      const spread = Math.max(...cs.map(c => Math.max(...c.map((v, k) => Math.abs(v - ref[k])))));
      if (spread < 12) {
        const m = new Uint8Array(n), st = [];
        const near = i => Math.abs(p[i * 4] - ref[0]) < 7 && Math.abs(p[i * 4 + 1] - ref[1]) < 7 && Math.abs(p[i * 4 + 2] - ref[2]) < 7;
        for (let x = 0; x < W; x++) { st.push(x, (H - 1) * W + x); } for (let y = 0; y < H; y++) { st.push(y * W, y * W + W - 1); }
        while (st.length) { const i = st.pop(); if (m[i] || !near(i)) continue; m[i] = 1; const x = i % W;
          if (x > 0) st.push(i - 1); if (x < W - 1) st.push(i + 1); if (i >= W) st.push(i - W); if (i < n - W) st.push(i + W); }
        let cnt = 0; for (let i = 0; i < n; i++) cnt += m[i];
        if (cnt > n * 0.02) { const f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = m[i]; bgMask = boxBlurFull(f, W, H, 1); }
      }
    }
    tlBgMode.disabled = !bgMask;
  }
  function autoLight() {
    if (!src) return;
    const W = src.width, H = src.height; let t = 0, sx = 0, sy = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const a = selfglow[y * W + x]; t += a; sx += a * x; sy += a * y; }
    if (t < 1) { lights = [{ x: W * 0.65, y: H * 0.35, r: Math.max(W, H) * 0.3 }]; return; }
    const cx = sx / t, cy = sy / t; let v = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const a = selfglow[y * W + x]; v += a * ((x - cx) ** 2 + (y - cy) ** 2); }
    lights = [{ x: cx, y: cy, r: Math.min(Math.max(W, H) * 0.6, 2.6 * Math.sqrt(v / t)) }];
  }

  // ---------- 低分辨率「场」：光源副本、脸部保护、红色蒙版 / 加深减淡（都很平滑，算 ≤256px 再双线性取样） ----------
  let F = null, fieldsKey = '';
  function blur3(a, w, h, r) {                       // 3 次盒式模糊 ≈ 高斯，边外按透明（0）算
    if (r < 1) return a;
    let x = a, tmp = new Float32Array(w * h), k = 1 / (2 * r + 1);
    for (let pass = 0; pass < 3; pass++) {
      for (let y = 0; y < h; y++) {                  // 横向
        let s = 0; const o = y * w;
        for (let i = -r; i <= r; i++) if (i >= 0 && i < w) s += x[o + i];
        for (let i = 0; i < w; i++) { tmp[o + i] = s * k; const a1 = i + r + 1, a0 = i - r; if (a1 < w) s += x[o + a1]; if (a0 >= 0) s -= x[o + a0]; }
      }
      const out = new Float32Array(w * h);
      for (let i = 0; i < w; i++) {                  // 纵向
        let s = 0;
        for (let j = -r; j <= r; j++) if (j >= 0 && j < h) s += tmp[j * w + i];
        for (let j = 0; j < h; j++) { out[j * w + i] = s * k; const a1 = j + r + 1, a0 = j - r; if (a1 < h) s += tmp[a1 * w + i]; if (a0 >= 0) s -= tmp[a0 * w + i]; }
      }
      x = out;
    }
    return x;
  }
  function buildFields(styleKey) {
    const W = src.width, H = src.height, S = STYLES[styleKey];
    const f = Math.min(1, 256 / Math.max(W, H)), gw = Math.max(2, Math.round(W * f)), gh = Math.max(2, Math.round(H * f));
    const s = Math.max(W, H) / 170 * f;              // 170px 画布 1px = 低分辨率网格上 s 格
    const P = Math.ceil(3 * 15 * s) + 2, pw = gw + 2 * P, ph = gh + 2 * P, n = pw * ph;   // 加边，免得模糊在画布边缘被截
    // 光源层（预乘）
    const LA = new Float32Array(n), LR = new Float32Array(n), LG = new Float32Array(n), LB = new Float32Array(n);
    const col = $('tlCol').value, cr = parseInt(col.slice(1, 3), 16) / 255, cg = parseInt(col.slice(3, 5), 16) / 255, cb = parseInt(col.slice(5, 7), 16) / 255;
    if (lightImg) {
      const c = document.createElement('canvas'); c.width = gw; c.height = gh; const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high'; g.drawImage(lightImg, 0, 0, gw, gh); const d = g.getImageData(0, 0, gw, gh).data;
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        const q = (y * gw + x) * 4, a = d[q + 3] / 255, o = (y + P) * pw + x + P;
        LA[o] = a; LR[o] = d[q] / 255 * a; LG[o] = d[q + 1] / 255 * a; LB[o] = d[q + 2] / 255 * a;
      }
    } else {
      for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
        let a = 0;
        for (const l of lights) { const d = Math.hypot(x - P - l.x * f, y - P - l.y * f) / (l.r * f); a = Math.max(a, clamp01(1.2 - d)); }
        const o = y * pw + x; LA[o] = a; LR[o] = cr * a; LG[o] = cg * a; LB[o] = cb * a;
      }
    }
    let t = 0, sx = 0, sy = 0;
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) { const a = LA[y * pw + x]; t += a; sx += a * x; sy += a * y; }
    const cx = t > 0 ? sx / t : pw / 2, cy = t > 0 ? sy / t : ph / 2;
    // 脸部保护（原 PSD 带蒙版的光源副本：把强光挡在脸上）
    let lit = null;
    if (face) {
      const e = new Float32Array(n), fr = face.r * f;
      for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
        const dx = (x - P - face.x * f) / fr, dy = (y - P - face.y * f) / (fr * 1.15);
        e[y * pw + x] = dx * dx + dy * dy < 1 ? 1 : 0;
      }
      lit = blur3(e, pw, ph, Math.max(1, Math.round(0.25 * fr)));
      for (let i = 0; i < n; i++) lit[i] = 1 - lit[i];
    }
    // 光源副本：绕光源中心放大 k、再平移、再高斯 15px
    const sigma = 15 * s, br = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
    const copies = RIGS[S.rig].map(([mode, op, dx, dy, k, white, prot]) => {
      const A = new Float32Array(n), R = new Float32Array(n), G = new Float32Array(n), Bc = new Float32Array(n);
      for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
        const sxp = (x - cx - dx * s) / k + cx, syp = (y - cy - dy * s) / k + cy;
        const x0 = Math.floor(sxp), y0 = Math.floor(syp); if (x0 < 0 || y0 < 0 || x0 >= pw - 1 || y0 >= ph - 1) continue;
        const fx = sxp - x0, fy = syp - y0, i00 = y0 * pw + x0, w00 = (1 - fx) * (1 - fy), w01 = fx * (1 - fy), w10 = (1 - fx) * fy, w11 = fx * fy, o = y * pw + x;
        A[o] = LA[i00] * w00 + LA[i00 + 1] * w01 + LA[i00 + pw] * w10 + LA[i00 + pw + 1] * w11;
        R[o] = LR[i00] * w00 + LR[i00 + 1] * w01 + LR[i00 + pw] * w10 + LR[i00 + pw + 1] * w11;
        G[o] = LG[i00] * w00 + LG[i00 + 1] * w01 + LG[i00 + pw] * w10 + LG[i00 + pw + 1] * w11;
        Bc[o] = LB[i00] * w00 + LB[i00 + 1] * w01 + LB[i00 + pw] * w10 + LB[i00 + pw + 1] * w11;
      }
      const Ab = blur3(A, pw, ph, br), Rb = blur3(R, pw, ph, br), Gb = blur3(G, pw, ph, br), Bb = blur3(Bc, pw, ph, br);
      for (let i = 0; i < n; i++) {                  // 去预乘 -> 副本颜色；alpha 乘脸部保护
        const a = Math.max(Ab[i], 1e-4);
        if (white) { Rb[i] = Gb[i] = Bb[i] = 1; } else { Rb[i] = clamp01(Rb[i] / a); Gb[i] = clamp01(Gb[i] / a); Bb[i] = clamp01(Bb[i] / a); }
        if (prot && lit) Ab[i] *= lit[i];
      }
      return { A: Ab, R: Rb, G: Gb, B: Bb };
    });
    // 红 / 铜 / 金：渐变映射的手绘蒙版、加深减淡层（按光源位置生成）
    let gm = null, dodge = null;
    if (S.stack === 'red') {
      const gl = layers.find(l => l.t === 'gm1'), base = gl ? gl.base : S.gmBase, M = Math.max(gw, gh);
      gm = new Float32Array(n); const dg = new Float32Array(n);
      // 蒙版范围跟着光源大小走：校准时 p399 光源半径 0.235（长边）配 sig 0.4、Trump 0.147 配 0.3 -> sig ≈ 1.8 × 半径；加深减淡的白斑 ≈ 1.3 × 半径
      const LL = lightImg ? [{ x: (cx - P) / f, y: (cy - P) / f, r: Math.max(W, H) * 0.25 }] : lights;
      for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
        let near = 0, hot = 0;
        for (const l of LL) {
          const rf = l.r / Math.max(W, H), d = Math.hypot(x - P - l.x * f, y - P - l.y * f) / M;
          near = Math.max(near, Math.exp(-((d / (S.sigK * rf)) ** 2))); hot = Math.max(hot, Math.exp(-((d / (1.3 * rf)) ** 2)));
        }
        const bottom = clamp01(((y - P) / gh - 0.65) / 0.35), o = y * pw + x;
        gm[o] = clamp01(base + S.gmGain * near) * (1 - 0.8 * bottom);
        dg[o] = clamp01(0.5 + 0.55 * hot - 0.5 * bottom - 0.25 * (1 - near));
      }
      const s10 = 10 * s; dodge = blur3(dg, pw, ph, Math.max(1, Math.round((Math.sqrt(4 * s10 * s10 + 1) - 1) / 2)));
      // blur3 边外按 0 算会把边缘压黑；这里用边缘值补：重新按「1 的模糊」归一
      const one = new Float32Array(n).fill(1), nb = blur3(one, pw, ph, Math.max(1, Math.round((Math.sqrt(4 * s10 * s10 + 1) - 1) / 2)));
      for (let i = 0; i < n; i++) dodge[i] /= Math.max(nb[i], 1e-4);
    }
    // 发光体本体的范围：光源圈的内核（半径 × coreK，软边）。光源圈本身故意画大（模拟光晕），国徽本体只占内圈
    const CORE = new Float32Array(n), ck = (window.SGCFG || {}).core || 0.4;
    if (lightImg) { for (let i = 0; i < n; i++) CORE[i] = clamp01(LA[i] * 1.5); }
    else for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) { let a = 0; for (const l of lights) { const d = Math.hypot(x - P - l.x * f, y - P - l.y * f) / (l.r * f * ck); a = Math.max(a, clamp01((1.15 - d) / 0.3)); } CORE[y * pw + x] = a; }
    F = { f, gw, gh, P, pw, ph, copies, gm, dodge, CORE, cx: (cx - P) / f, cy: (cy - P) / f };
  }

  // ---------- 逐像素 ----------
  function render() {
    const styleKey = $('tlStyle').value, S = STYLES[styleKey];
    const key = [styleKey, $('tlCol').value, JSON.stringify(lights), JSON.stringify(face), lightImg ? lightImg.src : '', src.width, src.height,
      (layers.find(l => l.t === 'gm1') || {}).base].join('|');
    if (key !== fieldsKey) { buildFields(styleKey); fieldsKey = key; }
    const W = src.width, H = src.height, n = W * H, out = new ImageData(W, H), o = out.data, p = srcData.data;
    const bgMode = $('tlBgMode').value, match = $('tlKind').value === 'match', on = layers.filter(l => l.on && l.op > 0);
    const { f, P, pw, copies, gm, dodge, CORE } = F;
    const sw = new Float32Array(copies.length);      // 每个副本的当前 alpha（含不透明度）
    // 渐变填充（深紫 43,28,49 → 白，不透明度 100% → 0%，线性，角度 / 缩放 155%）
    let fdx = 0, fdy = 0, fL = 1;
    if (S.stack === 'red') { const th = S.angle * Math.PI / 180; fdx = Math.cos(th); fdy = -Math.sin(th); fL = (Math.abs(W * fdx) + Math.abs(H * fdy)) * 1.55; }
    const gl1 = layers.find(l => l.t === 'gm1'), h2 = h => [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16) / 255);
    const c0 = gl1 ? h2(gl1.c0) : null, c1 = gl1 ? h2(gl1.c1) : null;
    let ft = 0, fa = 0, gmv = 0, dgv = 0, sg = 0;
    const apply = v => {                             // 灰度 v 的素材 -> 走完图层栈 -> C
      C[0] = C[1] = C[2] = v;
      for (const l of on) {
        const op = l.op / 255;
        switch (l.t) {
          case 'copy': { const cp = copies[l.i]; comp(l.mode, cp.r, cp.g, cp.b, sw[l.i] * op); break; }
          case 'self': comp('COLOR', SCOL[0], SCOL[1], SCOL[2], Math.min(1, sg * 1.5) * op); break;
          case 'lutE': lutAt(LUT_E, C[0], C[1], C[2]); comp('NORMAL', LO[0], LO[1], LO[2], op); break;
          case 'lutT': lutAt(LUT_T, C[0], C[1], C[2]); comp('NORMAL', LO[0], LO[1], LO[2], op); break;
          case 'fill': { const g0 = 43.35 / 255, g1 = 28.43 / 255, g2 = 48.96 / 255; comp(l.mode, g0 + (1 - g0) * ft, g1 + (1 - g1) * ft, g2 + (1 - g2) * ft, fa * op); break; }
          case 'gm2': { const L = clamp01(lum(C[0], C[1], C[2])); comp(l.mode, L, L, L, op); break; }
          case 'gm1': { const L = clamp01(lum(C[0], C[1], C[2])); comp('OVERLAY', c0[0] + (c1[0] - c0[0]) * L, c0[1] + (c1[1] - c0[1]) * L, c0[2] + (c1[2] - c0[2]) * L, gmv * op); break; }
          case 'vib': {
            const L = lum(C[0], C[1], C[2]), sat = Math.max(C[0], C[1], C[2]) - Math.min(C[0], C[1], C[2]);
            const kk = (1 + S.vib[1] / 100) * (S.vib[0] >= 0 ? 1 + S.vib[0] / 100 * (1 - sat) : 1 + S.vib[0] / 100);
            for (let i = 0; i < 3; i++) B3[i] = L + (C[i] - L) * kk; clipColor(B3);
            for (let i = 0; i < 3; i++) C[i] += (clamp01(B3[i]) - C[i]) * op; break;
          }
          case 'dodge': comp('SOFT_LIGHT', dgv, dgv, dgv, op); break;
        }
      }
    };
    // 发光体本身：PSD 里荧光国徽 / glow 是饱和的青（24,236,253），比光源副本的平均色（偏白）纯得多 -> 取光源色同色相的满饱和色
    const col = $('tlCol').value, LC = [1, 3, 5].map(i => parseInt(col.slice(i, i + 2), 16) / 255);
    const lmx = Math.max(...LC), lmn = Math.min(...LC), SCOL = lmx - lmn < 1e-3 ? LC : LC.map(v => 0.1 + 0.9 * (v - lmn) / (lmx - lmn));
    for (const cp of copies) { cp.r = 0; cp.g = 0; cp.b = 0; }
    for (let y = 0; y < H; y++) {
      const gy = y * f + P - 0.5 + 0.5 * f, y0 = Math.floor(gy), fy = gy - y0;
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        o[i * 4 + 3] = p[i * 4 + 3];
        if (p[i * 4 + 3] === 0) continue;
        const gx = x * f + P - 0.5 + 0.5 * f, x0 = Math.floor(gx), fx = gx - x0, q = y0 * pw + x0;
        const w00 = (1 - fx) * (1 - fy), w01 = fx * (1 - fy), w10 = (1 - fx) * fy, w11 = fx * fy;
        const smp = a => a[q] * w00 + a[q + 1] * w01 + a[q + pw] * w10 + a[q + pw + 1] * w11;
        sg = selfglow[i] * smp(CORE);                   // 只有光源核心范围里的大片亮区才算发光体本身（别把亮皮肤当光）
        const clip = 1 - sg;                           // 光源副本只打在素材上，不打在发光体本身
        for (let k = 0; k < copies.length; k++) { const cp = copies[k]; sw[k] = smp(cp.A) * clip; cp.r = smp(cp.R); cp.g = smp(cp.G); cp.b = smp(cp.B); }
        if (S.stack === 'red') {
          const pp = (x + 0.5 - W / 2) * fdx + (y + 0.5 - H / 2) * fdy; ft = clamp01(pp / fL + 0.5); fa = 1 - ft;
          gmv = smp(gm); dgv = smp(dodge);
        }
        const target = gray[i], bm = bgMask ? bgMask[i] : 0;
        if (match) {                                 // 反推「打光前的灰度」：上色后的亮度 = 你的灰图
          let lo = 0, hi = 1;
          apply(0); const l0 = lum(C[0], C[1], C[2]);
          apply(1); const l1 = lum(C[0], C[1], C[2]);
          // 比「打光前全黑」还暗的像素（多半是背景）：线性减淡会把黑也抬亮，PSD 里它们根本没被剪贴到 -> 按比例压回原亮度，保住「明暗不变」
          if (target <= l0) { apply(0); const k = l0 > 1e-4 ? target / l0 : 0; C[0] *= k; C[1] *= k; C[2] *= k; }
          else if (target >= l1) { apply(1); const k = l1 < 1 - 1e-4 ? (1 - target) / (1 - l1) : 0; for (let c = 0; c < 3; c++) C[c] = 1 - (1 - C[c]) * k; }
          else {
            for (let it = 0; it < 11; it++) { const m = (lo + hi) / 2; apply(m); if (lum(C[0], C[1], C[2]) < target) lo = m; else hi = m; }
            apply((lo + hi) / 2);
          }
        } else apply(target);
        if (bm > 0 && bgMode === 'keep') { for (let k = 0; k < 3; k++) C[k] += (p[i * 4 + k] / 255 - C[k]) * bm; }
        if (bm > 0 && bgMode === 'clear') o[i * 4 + 3] = Math.round(p[i * 4 + 3] * (1 - bm));
        o[i * 4] = Math.round(clamp01(C[0]) * 255); o[i * 4 + 1] = Math.round(clamp01(C[1]) * 255); o[i * 4 + 2] = Math.round(clamp01(C[2]) * 255);
      }
    }
    const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').putImageData(out, 0, 0);
    return c;
  }

  // ---------- 显示 / 导出 ----------
  let url = null, inScale = 1, timer = 0;
  function drawBg(g, w, h) {
    const bgv = $('tlBg').value;
    if (bgv === 'check') { for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 8) { g.fillStyle = ((x + y) / 8) % 2 ? '#444' : '#2a2a2a'; g.fillRect(x, y, 8, 8); } }
    else { g.fillStyle = bgv; g.fillRect(0, 0, w, h); }
  }
  function show(cv, im, overlay) {
    const maxW = Math.max(160, Math.min(560, window.innerWidth - 40)), s = Math.min(1, maxW / im.width);
    cv.width = Math.round(im.width * s); cv.height = Math.round(im.height * s); const g = cv.getContext('2d');
    drawBg(g, cv.width, cv.height); g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, cv.width, cv.height);
    if (overlay) {
      inScale = s; g.lineWidth = 2;
      for (const l of lights) { g.strokeStyle = '#ffd400'; g.beginPath(); g.arc(l.x * s, l.y * s, l.r * s, 0, 7); g.stroke(); g.beginPath(); g.arc(l.x * s, l.y * s, 3, 0, 7); g.fillStyle = '#ffd400'; g.fill(); }
      if (face) { g.strokeStyle = '#4af'; g.beginPath(); g.ellipse(face.x * s, face.y * s, face.r * s, face.r * 1.15 * s, 0, 0, 7); g.stroke(); }
      if (lightImg) { g.globalAlpha = 0.35; g.drawImage(lightImg, 0, 0, cv.width, cv.height); g.globalAlpha = 1; }
    }
  }
  function run() {
    $('tlRV').textContent = Math.round(+$('tlR').value * 100) + '%';
    if (!src) return;
    show($('tlIn'), src, true);
    const t0 = performance.now(), outc = render(); window.psdGradeLast = outc;
    $('tlBusy').textContent = `（${Math.round(performance.now() - t0)} ms）`;
    show($('tlOut'), outc, false);
    let ex = outc; const tw = +$('tlW').value;
    if (tw >= 8 && tw !== outc.width) {               // 逐级减半缩小
      let cur = outc; const th = Math.round(outc.height * tw / outc.width);
      while (cur.width / 2 > tw) { const nn = document.createElement('canvas'); nn.width = Math.ceil(cur.width / 2); nn.height = Math.ceil(cur.height / 2); const gg = nn.getContext('2d'); gg.imageSmoothingQuality = 'high'; gg.drawImage(cur, 0, 0, nn.width, nn.height); cur = nn; }
      ex = document.createElement('canvas'); ex.width = tw; ex.height = th; const gx = ex.getContext('2d'); gx.imageSmoothingQuality = 'high'; gx.drawImage(cur, 0, 0, tw, th);
    }
    ex.toBlob(b => {
      if (url) URL.revokeObjectURL(url); url = URL.createObjectURL(b);
      const a = $('tlDl'); a.href = url; a.download = `psd_${$('tlStyle').value}_${ex.width}x${ex.height}.png`; a.style.display = 'inline'; a.textContent = `下载 PNG（${ex.width}×${ex.height}）`;
      const im = $('tlImg'); im.src = url; im.style.cssText = 'display:block;margin-top:8px;max-width:100%;background:repeating-conic-gradient(#444 0 25%,#2a2a2a 0 50%) 0 0/12px 12px';
    }, 'image/png');
  }
  function schedule() { $('tlBusy').textContent = '（计算中…）'; clearTimeout(timer); timer = setTimeout(run, 30); }
  function setStyle(resetColor) {
    const k = $('tlStyle').value; layers = buildLayers(k); renderLayers();
    if (resetColor) $('tlCol').value = STYLES[k].col;
    fieldsKey = ''; schedule();
  }

  $('tlUp').onchange = e => {
    const file = e.target.files[0]; if (!file) return;
    const im = new Image();
    im.onload = () => { src = im; prepSource(im); face = null; autoLight(); $('tlR').value = (lights[0].r / Math.max(im.width, im.height)).toFixed(2); fieldsKey = ''; schedule(); };
    im.src = URL.createObjectURL(file);
  };
  $('tlLight').onchange = e => {
    const file = e.target.files[0]; if (!file) { lightImg = null; schedule(); return; }
    const im = new Image(); im.onload = () => { lightImg = im; schedule(); }; im.src = URL.createObjectURL(file);
  };
  $('tlIn').onclick = e => {
    if (!src) return;
    const r = e.target.getBoundingClientRect(), k = e.target.width / r.width;
    const x = (e.clientX - r.left) * k / inScale, y = (e.clientY - r.top) * k / inScale, M = Math.max(src.width, src.height), rad = +$('tlR').value * M;
    const mode = $('tlClick').value;
    if (mode === 'face') face = { x, y, r: M * 0.3 };
    else if (mode === 'add') lights.push({ x, y, r: rad });
    else lights = [{ x, y, r: rad }];
    schedule();
  };
  $('tlR').oninput = () => { if (lights.length) lights[lights.length - 1].r = +$('tlR').value * Math.max(src ? src.width : 1, src ? src.height : 1); schedule(); };
  $('tlAuto').onclick = () => { if (!src) return; autoLight(); $('tlR').value = (lights[0].r / Math.max(src.width, src.height)).toFixed(2); schedule(); };
  $('tlClr').onclick = () => { face = null; schedule(); };
  $('tlStyle').onchange = () => setStyle(true);
  ['tlKind', 'tlBg', 'tlW', 'tlCol', 'tlBgMode'].forEach(id => $(id).oninput = schedule);
  setStyle(true);
  window.psdGrade = { lut: (k, r, g, b) => { lutAt(k === 'T' ? LUT_T : LUT_E, r, g, b); return LO; }, get lights() { return lights; }, set lights(v) { lights = v; }, get face() { return face; }, set face(v) { face = v; }, run, render: () => render(), reprep: () => { prepSource(src); fieldsKey = ''; } };
})();
