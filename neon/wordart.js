/* ===================== 金属字（两份 PSD 的文字图层样式复原，2026-11-30） =====================
   uhhidkprobablybunchoftrump.psd 的「FLY HIGH / SWEET KING」（铜红）、poklonskaya_focus_3.psd 的「ВОЗЛЕ ТВОЕЙ ЛЮБВИ」（铜金）。
   拆解 / 核对脚本：psd-look/words/（make_gt.py 用本机 PS 2021 把图层一步步渲出来当标准答案，proto.py 是 numpy 原型）。
   每行字按 PSD 的图层顺序算：纯色 145 → 金属图案叠加 → 手绘黑色软刷（下暗上亮）→ 亮度/对比度 → 色阶 38–222
     → 内发光（白、线性光 = 直接相加、大小 1 = 反相 alpha 过一遍 [1 2 1]/4）→ 斜面「大小 0」（90°，高光线性减淡）→ 字下黑色外发光
   再过顶层调色：铜红 = 渐变填充 + 渐变映射(亮度) + 渐变填充 + TealOrange 40% + 红→橙渐变映射叠加(手绘蒙版) + 加深减淡柔光 + ETERNA 40%
                 铜金 = 颜色叠加 #DE9C46 18%(叠加) + 黑刷 + 加深减淡柔光 + ETERNA 40% + 橙色光斑叠加
   坐标单位 = PSD 像素；s = 输出像素 / PSD 像素。边缘高光永远至少 1 个输出像素宽（和原图一样锐）。 */
'use strict';
(() => {
  const $ = id => document.getElementById(id), C1 = v => v < 0 ? 0 : v > 1 ? 1 : v;
  const CFG = WORDS_CFG, BC = WORDS_BC, SIZES = [50, 60, 70, 80, 100, 120, 150];
  const STY = {
    copper: { tone: 'trump', lines: ['fly', 'king'], text: 'FLY HIGH\nSWEET KING', font: '"Bebas Neue WA","Oswald WA",Impact,"Arial Narrow",sans-serif', px: 24, skew: -0.119, track: 0, pitch: 19.713, xs: [70.687, 79.284], base: 93.683, cap: 16.8, gSig: 3.46, gRng: .5, wz: .3, hk: .6, sk: 0, upper: true, align: 'stagger' },
    gold: { tone: 'pok', lines: ['pok'], text: 'ВОЗЛЕ ТВОЕЙ\nЛЮБВИ', font: '"Balkara Free Condensed","BalkaraFreeCondensed","Ruslan Display WA",serif', px: 20.47, skew: 0, track: 1.02, pitch: 25, base: 25, cap: 17, gSig: 2.45, gRng: .4, wz: 1, hk: .8, sk: .9, upper: true, align: 'center', glyph: true },
  };
  let pat3 = null, pat1 = null, pokIm = null, lineIm = null, userFont = '', urls = [], timer = 0;
  const sty = () => STY[$('waStyle').value];

  // ---------- 工具 ----------
  function loadGray(src) { return new Promise((ok, no) => { const im = new Image(); im.onerror = no; im.onload = () => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data, v = new Float32Array(c.width * c.height); for (let i = 0; i < v.length; i++) v[i] = d[i * 4] / 255; ok({ w: c.width, h: c.height, v }); }; im.src = src; }); }
  const loadImg = src => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = src; });
  const wrap = (a, n) => ((a % n) + n) % n;
  const mirror = (a, n) => { a = wrap(a, 2 * n); return a < n ? a : 2 * n - 1 - a; };
  function samp(p, x, y, mir) {                      // 图案双线性取样；metal3 只带了 PSD 画布那一角，超出就镜像
    const f = mir ? mirror : wrap, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, a = f(x0, p.w), b = f(x0 + 1, p.w), c = f(y0, p.h) * p.w, d = f(y0 + 1, p.h) * p.w;
    return (p.v[c + a] * (1 - fx) + p.v[c + b] * fx) * (1 - fy) + (p.v[d + a] * (1 - fx) + p.v[d + b] * fx) * fy;
  }
  function grid(g, u, v) {                           // 低分辨率场（归一化到文字外框），双线性，边缘延伸
    const h = g.length, w = g[0].length, x = Math.min(w - 1, Math.max(0, u * w - .5)), y = Math.min(h - 1, Math.max(0, v * h - .5)), i = Math.min(w - 2, x | 0), j = Math.min(h - 2, y | 0), fx = x - i, fy = y - j;
    return (g[j][i] * (1 - fx) + g[j][i + 1] * fx) * (1 - fy) + (g[j + 1][i] * (1 - fx) + g[j + 1][i + 1] * fx) * fy;
  }
  const ov = (a, b) => a <= .5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b);
  const soft = (a, b) => b <= .5 ? 2 * a * b + a * a * (1 - 2 * b) : 2 * a * (1 - b) + Math.sqrt(Math.max(a, 0)) * (2 * b - 1);
  const lum = c => c[0] * .3 + c[1] * .59 + c[2] * .11;
  const hex3 = h => [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16) / 255);

  // ---------- 排版：每行画成一张 alpha ----------
  function layout(S) {
    const raw = $('waText').value.replace(/\r/g, ''), st = STY[$('waStyle').value];
    let lines = raw.split('\n').filter(l => l.trim()); if (!lines.length) lines = [' '];
    if (S.upper) lines = lines.map(l => l.toUpperCase());
    const useGlyph = $('waFont').value === 'psd' && st.glyph && pokIm && raw.trim().toUpperCase() === st.text;
    const fam = userFont && $('waFont').value === 'user' ? `"${userFont}",${S.font}` : S.font;
    const m = document.createElement('canvas').getContext('2d'), FP = 200; m.font = `${FP}px ${fam}`;
    // 不同字体大小写高度不一样：按「Н / H」的实际高度缩到 PSD 里的字高
    const cm = m.measureText('H'), capR = (cm.actualBoundingBoxAscent || FP * .7) / FP, px = S.cap / capR;
    const hs = S.tone === 'pok' && fam === S.font ? .62 : 1;                // Ruslan Display 比 Balkara Condensed 宽很多，横向压窄
    const ws = lines.map(l => m.measureText(l).width / FP * px * hs + S.track * ([...l].length - 1));
    const mx = Math.max(...ws), al = $('waAlign').value;
    const useRaster = S.tone === 'trump' && $('waFont').value === 'psd' && al === 'stagger' && lineIm && raw.trim().toUpperCase() === S.text;
    return { useGlyph, useRaster, fam, px, hs, lines: lines.map((t, i) => {
      let x;
      if (al === 'stagger') x = (S.xs || [72, 80])[i % 2];
      else x = 72 + (al === 'left' ? 0 : al === 'right' ? mx - ws[i] : (mx - ws[i]) / 2);
      return { t, x, w: ws[i], base: S.base + i * S.pitch, cfg: CFG[S.lines[Math.min(i, S.lines.length - 1)]] };
    }) };
  }
  function drawAlpha(S, L, idx, box, s, W, H) {      // box = [x0,y0]：PSD 坐标原点；idx = 行号（原版字形一次画两行）
    const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
    if (L.useGlyph) {
      g.imageSmoothingQuality = 'high'; g.drawImage(pokIm, (53 - box[0]) * s, (0 - box[1]) * s, pokIm.width * s, pokIm.height * s);
    } else if (L.useRaster && s <= 1.5) {                 // 原文 + 接近原尺寸：直接用 PSD 里的字形（PS 的抗锯齿和浏览器不一样）
      g.imageSmoothingQuality = 'high'; const im = lineIm[idx]; g.drawImage(im, (60 - box[0]) * s, (70 - box[1]) * s, im.width * s, im.height * s);
    } else {
      const rows = S.tone === 'pok' ? L.lines : [L.lines[idx]];
      g.fillStyle = '#fff'; g.textBaseline = 'alphabetic';
      for (const l of rows) {
        g.setTransform(s * L.hs, 0, S.skew * s, s, (l.x - box[0]) * s, (l.base - box[1]) * s); g.font = `${L.px}px ${L.fam}`;
        if ('letterSpacing' in g && S.track) { g.letterSpacing = S.track / L.hs + 'px'; g.fillText(l.t, 0, 0); }
        else if (S.track) { let x = 0; for (const ch of l.t) { g.fillText(ch, x, 0); x += g.measureText(ch).width + S.track / L.hs; } }
        else g.fillText(l.t, 0, 0);
      }
    }
    const d = g.getImageData(0, 0, W, H).data, A = new Float32Array(W * H), gain = L.useGlyph && s > 1 ? Math.min(3, .5 + s * .6) : 1;   // 原版字形只有 20px 高，放大后收一下边
    for (let i = 0; i < A.length; i++) { const a = d[i * 4 + 3] / 255; A[i] = gain > 1 ? C1((a - .5) * gain + .5) : !L.useGlyph && !L.useRaster && s <= 1.5 ? C1((a - .5) * 1.4 + .42) : a; }   // 小尺寸：PS 的抗锯齿更硬，半透明边少
    return A;
  }
  function inkBox(A, W, H) { let x0 = W, y0 = H, x1 = -1, y1 = -1; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (A[y * W + x] > .4) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1]; }
  const tri = (a, W, H) => { const t = new Float32Array(W * H), o = new Float32Array(W * H), at = (b, x, y) => b[Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) t[y * W + x] = (at(a, x - 1, y) + 2 * a[y * W + x] + at(a, x + 1, y)) / 4;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) o[y * W + x] = (at(t, x, y - 1) + 2 * t[y * W + x] + at(t, x, y + 1)) / 4; return o; };

  // ---------- 一层文字（灰色金属 + 黑外光） ----------
  function metal(S, cfg, A, W, H, box, s, opt, ref) {
    const N = W * H, e = Math.max(1, s), inv = new Float32Array(N); for (let i = 0; i < N; i++) inv[i] = 1 - A[i];
    const ig = e <= 1.2 ? tri(inv, W, H) : gblur(inv, W, H, .707 * e);
    const soft1 = e <= 1.2 ? A : gblur(A, W, H, .29 * e);       // 放大时先抹到「1 个 PSD 像素」的粒度再求坡度
    const E = Math.max(1, Math.round(e)), glow = gblur(A, W, H, S.gSig * s), v = new Float32Array(N), kk = [S.wz / (1 + 2 * S.wz), 1 / (1 + 2 * S.wz)];
    const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? 0 : soft1[y * W + x];
    const [ix0, iy0, ix1, iy1] = ref, ref0 = cfg.box;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; if (A[i] < .004) continue;
      // 图案坐标：把这行字的左上角对到 PSD 里那行字的左上角，文字换了图案也从同一处开始
      const X = (x + .5 - ix0) / s + ref0[0], Y = (y + .5 - iy0) / s + ref0[1]; let c = 145 / 255;
      if (S.tone === 'trump') { c += (ov(c, samp(pat3, X - .5, Y - .5, true)) - c) * 115 / 255; c = ov(c, samp(pat1, X - .5, Y - .5)); }
      else c = ov(c, samp(pat1, (X + 25.594) / 1.44 - .5, (Y + .2458) / 1.44 - .5));
      const u = (x + .5 - ix0) / (ix1 - ix0), w = (y + .5 - iy0) / (iy1 - iy0);
      c *= 1 - C1(grid(cfg.D, u, w) * opt.paint);
      const b = C1(c) * 255, bi = Math.min(254, b | 0), T = BC[cfg.bc]; c = (T[bi] + (T[bi + 1] - T[bi]) * (b - bi));
      c = C1((c - 38) / 184); c = C1(c + ig[i] * opt.edge);
      let dy = 0, gx = 0;
      for (let k = -1; k <= 1; k++) { const q = k ? kk[0] : kk[1]; dy += q * (at(x + k * E, y + E) - at(x + k * E, y - E)) / 2; gx += q * (at(x + E, y + k * E) - at(x - E, y + k * E)) / 2; }
      const f = 2 * dy / Math.sqrt(1 + 4 * (dy * dy + gx * gx));
      c = C1(c + Math.max(0, f) * S.hk * opt.edge) * (1 - C1(Math.max(0, -f) * S.sk * opt.edge)); v[i] = c;
    }
    for (let i = 0; i < N; i++) glow[i] = C1(C1(glow[i] / S.gRng) * opt.glow);
    return { v, glow };
  }
  // ---------- 顶层调色（PSD 的图层逐个算） ----------
  const lutMix = (c, which, op) => { const o = psdGrade.lut(which, c[0], c[1], c[2]); for (let k = 0; k < 3; k++) c[k] = c[k] + (o[k] - c[k]) * op; };
  function tone(S, cfg, c, u, w, opt) {
    const blend = (fn, col, a) => { for (let k = 0; k < 3; k++) c[k] += (C1(fn(c[k], col[k])) - c[k]) * a; };
    if (S.tone === 'trump') {
      const t = grid(cfg.T, u, w), fc = [43.35, 28.43, 48.96].map(q => q / 255 + (1 - q / 255) * t), fa = (1 - t) * 77 / 255;
      blend(ov, fc, fa); let l = lum(c); blend(ov, [l, l, l], 38 / 255); blend(ov, fc, fa);
      lutMix(c, 'T', .4); l = lum(c);
      const a = opt.col || [1, 0, .0001], b = opt.col ? opt.col.map(q => C1(q + .26 * (1 - q) * 1)) : [1, .2588, 0];
      blend(ov, a.map((q, k) => q + (b[k] - q) * l), C1(grid(cfg.gm, u, w) * opt.tint));
      const la = grid(cfg.L73a, u, w), lc = grid(cfg.L73c, u, w); blend(soft, [lc, lc, lc], la);
      lutMix(c, 'E', .4);
    } else {
      blend(ov, opt.col || [222 / 255, 156 / 255, 70.5 / 255], C1(.18 * opt.tint));
      const g5 = grid(cfg.L55[0], u, w); blend((a, b) => b, [g5, g5, g5], grid(cfg.L55[1], u, w));
      const g4 = grid(cfg.L40[0], u, w); blend(soft, [g4, g4, g4], grid(cfg.L40[1], u, w));
      lutMix(c, 'E', .4);
      let o = [0, 1, 2].map(k => grid(cfg.L56[k], u, w)); if (opt.col) { const q = lum(o) / Math.max(.05, lum(opt.col)); o = opt.col.map(z => C1(z * q)); }
      blend(ov, o, C1(grid(cfg.L56[3], u, w) * opt.tint));
    }
    for (let k = 0; k < 3; k++) c[k] = C1(c[k]);
  }
  // 返回 { c: canvas, ink: [x,y,w,h] 字身外框 }
  function render(s, colored) {
    const S = sty(), L = layout(S), P = 14;
    const opt = { paint: +$('waPaint').value, edge: +$('waEdge').value, glow: +$('waGlow').value, tint: +$('waTint').value, col: $('waColOn').checked ? hex3($('waCol').value) : null };
    let bx0, by0, bx1, by1;
    if (L.useGlyph) { bx0 = 53; by0 = 0; bx1 = 200; by1 = 56; }
    else { bx0 = Math.min(...L.lines.map(l => l.x)) - 6; bx1 = Math.max(...L.lines.map(l => l.x + l.w)) + 6; by0 = L.lines[0].base - S.cap * 1.5; by1 = L.lines[L.lines.length - 1].base + S.cap * .5; }
    bx0 = Math.floor(bx0); by0 = Math.floor(by0); const box = [bx0 - P, by0 - P], W = Math.max(4, Math.ceil((bx1 - bx0 + 2 * P) * s)), H = Math.max(4, Math.ceil((by1 - by0 + 2 * P) * s)), N = W * H;
    const R = new Float32Array(N * 4); let ink = null;   // 预乘 RGBA
    const groups = S.tone === 'pok' ? [0] : L.lines.map((_, i) => L.lines.length - 1 - i);   // PSD 里上面一行压在下面一行之上
    for (const gi of groups) {
      const cfg = S.tone === 'pok' ? CFG.pok : L.lines[gi].cfg, A = drawAlpha(S, L, gi, box, s, W, H), ib = inkBox(A, W, H); if (!ib) continue;
      ink = ink ? [Math.min(ink[0], ib[0]), Math.min(ink[1], ib[1]), Math.max(ink[2], ib[2]), Math.max(ink[3], ib[3])] : ib.slice();
      const { v, glow } = metal(S, cfg, A, W, H, box, s, opt, ib), c = [0, 0, 0];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x, a = A[i], al = a + glow[i] * (1 - a); if (al < .002) continue;
        const q = v[i] * a / al; c[0] = c[1] = c[2] = q;
        if (colored) tone(S, cfg, c, (x + .5 - ib[0]) / (ib[2] - ib[0]), (y + .5 - ib[1]) / (ib[3] - ib[1]), opt);
        const j = i * 4; for (let k = 0; k < 3; k++) R[j + k] = c[k] * al + R[j + k] * (1 - al); R[j + 3] = al + R[j + 3] * (1 - al);
      }
    }
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d'), im = g.createImageData(W, H);
    for (let i = 0; i < N; i++) { const j = i * 4, a = R[j + 3]; if (a > 0) for (let k = 0; k < 3; k++) im.data[j + k] = Math.round(C1(R[j + k] / a) * 255); im.data[j + 3] = Math.round(a * 255); }
    g.putImageData(im, 0, 0);
    return { c: cv, ink: ink || [0, 0, W, H], s };
  }
  // 裁切框：含黑外光 = alpha > 3 的外框；否则字身外框
  function cropBox(r) {
    const W = r.c.width, H = r.c.height; if (!$('waHalo').checked) return [r.ink[0] - 1, r.ink[1] - 1, r.ink[2] + 1, r.ink[3] + 1];
    const d = r.c.getContext('2d').getImageData(0, 0, W, H).data; let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 3) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return x1 < 0 ? [0, 0, W, H] : [x0, y0, x1 + 1, y1 + 1];
  }
  function exportAt(N, colored, probe) {             // 直接按目标尺寸渲染（不是大图缩小），边缘 1px 高光才锐
    const pad = Math.max(0, +$('waPad').value || 0), sq = $('waShape').value === 'sq', pb = cropBox(probe), pw = (pb[2] - pb[0]) / probe.s, ph = (pb[3] - pb[1]) / probe.s;
    const s0 = Math.max(.05, (N - 2 * pad) / (sq ? Math.max(pw, ph) : pw));
    let s = s0, r, b; for (let t = 0; t < 3; t++) { r = render(s, colored); b = cropBox(r); const over = sq ? Math.max(b[2] - b[0], b[3] - b[1]) : b[2] - b[0]; if (over <= N - 2 * pad) break; s *= (N - 2 * pad) / over * .995; }
    const w = b[2] - b[0], h = b[3] - b[1], c = document.createElement('canvas'); c.width = N; c.height = sq ? N : h + 2 * pad;
    const g = c.getContext('2d'); if ($('waBg').value === 'black') { g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); }
    g.drawImage(r.c, b[0], b[1], w, h, Math.round((N - w) / 2), Math.round((c.height - h) / 2), w, h); return c;
  }
  function run() {
    if (!pat1) return; const t0 = performance.now();
    [['waC1', true], ['waC0', false]].forEach(([id, col]) => { const r = render(4, col), cv = $(id); cv.width = r.c.width; cv.height = r.c.height; const g = cv.getContext('2d'); g.fillStyle = '#1e1e1e'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(r.c, 0, 0); });
    urls.forEach(u => URL.revokeObjectURL(u)); urls = [];
    const sizes = SIZES.slice(), cu = +$('waCustom').value; if (cu >= 8 && cu <= 2048) sizes.push(cu);
    const tag = ($('waText').value.replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_]/gu, '') || 'text').slice(0, 24), probe = render(2, false);
    [['waOut1', true, 'color'], ['waOut0', false, 'metal']].forEach(([id, col, mode]) => {
      const box = $(id); box.innerHTML = '';
      sizes.forEach(N => {
        const c = exportAt(N, col, probe), cell = document.createElement('div'); cell.style.textAlign = 'center';
        cell.innerHTML = `<div style="font-size:12px;color:#aaa;margin-bottom:4px">${c.width}×${c.height}</div>`; box.appendChild(cell);
        c.toBlob(b => {
          const u = URL.createObjectURL(b); urls.push(u); const im = new Image(); im.src = u; im.width = c.width; im.height = c.height; im.alt = `${tag} ${c.width}×${c.height}`;
          im.style.cssText = 'display:block;margin:0 auto;background:repeating-conic-gradient(#444 0 25%,#2a2a2a 0 50%) 0 0/8px 8px';
          const a = document.createElement('a'); a.href = u; a.download = `${tag}_${mode}_${c.width}x${c.height}.png`; a.textContent = '下载'; a.style.cssText = 'display:inline-block;padding:10px 12px;color:#9cf'; cell.append(im, a);
        }, 'image/png');
      });
    });
    $('waBusy').textContent = `（${Math.round(performance.now() - t0)} ms）`;
  }
  const schedule = () => { $('waBusy').textContent = '（计算中…）'; clearTimeout(timer); timer = setTimeout(run, 180); };
  function setStyle() { const S = sty(); $('waText').value = S.text; $('waAlign').value = S.align; $('waFont').options[0].textContent = S.glyph ? 'PSD 原版字形（改字后换 Ruslan Display）' : 'Bebas Neue（PSD 用的字体）'; schedule(); }
  $('waStyle').oninput = setStyle;
  ['waText', 'waAlign', 'waFont', 'waPaint', 'waEdge', 'waGlow', 'waTint', 'waColOn', 'waShape', 'waBg', 'waPad', 'waCustom', 'waHalo'].forEach(id => $(id).oninput = schedule);
  $('waCol').oninput = () => { $('waColOn').checked = true; schedule(); };
  $('waFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { const n = 'WAUser' + Date.now(), ff = new FontFace(n, await f.arrayBuffer()); await ff.load(); document.fonts.add(ff); userFont = n; $('waFont').value = 'user'; schedule(); } catch (err) { $('waBusy').textContent = '（这个字体文件打不开）'; } e.target.value = ''; };
  const fonts = [['Bebas Neue WA', 'BebasNeue-Regular.ttf'], ['Ruslan Display WA', 'RuslanDisplay.ttf'], ['Oswald WA', 'Oswald.ttf', { weight: '200 700' }]].map(([n, f, d]) => new FontFace(n, `url(words/${f})`, d).load().then(x => document.fonts.add(x)).catch(() => {}));
  let started = false;
  function start() { if (started || location.hash !== '#words' && !$('waStyle').offsetParent) return; started = true;   // 打开这一栏才算，别拖慢别的栏
    Promise.all([loadGray('words/pat_metal3.png'), loadGray('words/pat_metal1.png'), loadImg('words/pok_glyph.png'), loadImg('words/fly_glyph.png'), loadImg('words/king_glyph.png'), ...fonts]).then(([a, b, c, f, k]) => { pat3 = a; pat1 = b; pokIm = c; lineIm = [f, k]; setStyle(); }).catch(() => { started = false; $('waBusy').textContent = '（素材加载失败，刷新再试）'; }); }
  addEventListener('resize', start); start();
  window.wordArt = { render, exportAt, run, STY };
})();
