/* ===================== 一键打光覆盖 =====================
   生成一张半透明的渐变光 PNG（线性 / 径向 / 侧光），整张盖在做好的图上当彩色打光。
   颜色在 OKLab 里插值 + smoothstep 缓入缓出 + ±0.5 级抖动（防色带）。配色与渐变荧光共用 GRAD_PRESETS（index.html 主脚本里）。 */
'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
  // sRGB <-> OKLab
  const toLin = c => (c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  const toSrgb = v => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(Math.max(v, 0), 1 / 2.4) - 0.055);
  function lab(hex) {
    const [r, g, b] = [1, 3, 5].map(i => toLin(parseInt(hex.substr(i, 2), 16)));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  }
  function rgbOf([L, A, B]) {
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.2914855480 * B) ** 3;
    return [toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)];
  }
  const ease = t => t * t * (3 - 2 * t);

  let base = null, center = [0.25, 0.2], timer = 0, urls = [];
  function colors() { const a = [$('ov1').value, $('ov2').value]; if ($('ov3on').checked) a.push($('ov3').value); return a; }

  function build() {
    const W = Math.max(8, Math.min(4096, +$('ovW').value || 170)), H = Math.max(8, Math.min(4096, +$('ovH').value || 150));
    const cols = colors().map(lab), n = cols.length;
    // 预先算 1024 档颜色表（OKLab 插值后转回 sRGB）
    const LUT = new Float32Array(1024 * 3);
    for (let i = 0; i < 1024; i++) {
      const t = i / 1023 * (n - 1), k = Math.min(n - 2, Math.floor(t)), f = t - k;
      const c = rgbOf([0, 1, 2].map(j => cols[k][j] + (cols[k + 1][j] - cols[k][j]) * f));
      LUT[i * 3] = c[0]; LUT[i * 3 + 1] = c[1]; LUT[i * 3 + 2] = c[2];
    }
    const shape = $('ovShape').value, ang = +$('ovAng').value * Math.PI / 180, op = +$('ovOp').value;
    const fall = shape === 'side' ? 1 : +$('ovFall').value, rad = +$('ovRad').value * Math.max(W, H);
    const dx = Math.cos(ang), dy = Math.sin(ang);
    // 线性：投影到方向上，按四个角的投影范围归一
    const pr = [[0, 0], [W, 0], [0, H], [W, H]].map(([x, y]) => x * dx + y * dy), p0 = Math.min(...pr), p1 = Math.max(...pr);
    const cx = center[0] * W, cy = center[1] * H;
    const im = new ImageData(W, H), d = im.data;
    let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let t = shape === 'radial' ? Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / rad : ((x + 0.5) * dx + (y + 0.5) * dy - p0) / (p1 - p0);
      t = clamp01(t);
      const te = ease(t), li = Math.round(te * 1023) * 3, i = (y * W + x) * 4;
      d[i] = LUT[li] + rnd(); d[i + 1] = LUT[li + 1] + rnd(); d[i + 2] = LUT[li + 2] + rnd();
      d[i + 3] = 255 * op * (1 - fall * te) + rnd();
    }
    const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').putImageData(im, 0, 0);
    return c;
  }
  function fit(cv, w, h) { const maxW = Math.max(160, Math.min(420, window.innerWidth - 40)), s = Math.min(maxW / w, 420 / h, 4); cv.width = Math.round(w * s); cv.height = Math.round(h * s); return s; }
  function checker(g, w, h) { for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 8) { g.fillStyle = ((x + y) / 8) % 2 ? '#444' : '#2a2a2a'; g.fillRect(x, y, 8, 8); } }
  function sample(W, H) {                       // 没底图时的示意底：暗色人像剪影
    const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
    const lg = g.createLinearGradient(0, 0, 0, H); lg.addColorStop(0, '#3a3a3a'); lg.addColorStop(1, '#121212'); g.fillStyle = lg; g.fillRect(0, 0, W, H);
    g.fillStyle = '#8a8a8a'; g.beginPath(); g.ellipse(W * 0.5, H * 0.38, W * 0.14, H * 0.2, 0, 0, 7); g.fill();
    g.fillStyle = '#5a5a5a'; g.beginPath(); g.ellipse(W * 0.5, H * 1.02, W * 0.36, H * 0.42, 0, 0, 7); g.fill();
    return c;
  }
  function run() {
    $('ovAngV').textContent = $('ovAng').value + '°'; $('ovOpV').textContent = Math.round(+$('ovOp').value * 100) + '%'; $('ovFallV').textContent = (+$('ovFall').value).toFixed(2);
    const ov = build(), W = ov.width, H = ov.height;
    const cv = $('ovCv'), s = fit(cv, W, H), g = cv.getContext('2d');
    checker(g, cv.width, cv.height); g.imageSmoothingQuality = 'high'; g.drawImage(ov, 0, 0, cv.width, cv.height);
    if ($('ovShape').value === 'radial') { g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.arc(center[0] * cv.width, center[1] * cv.height, 5, 0, 7); g.stroke(); }
    // 合成：底图 + 覆盖层（选的混合模式），再按底图的透明度裁
    const b = base || sample(W, H), comp = document.createElement('canvas'); comp.width = W; comp.height = H; const cg = comp.getContext('2d');
    cg.drawImage(b, 0, 0, W, H); cg.globalCompositeOperation = $('ovMode').value; cg.drawImage(ov, 0, 0);
    cg.globalCompositeOperation = 'destination-in'; cg.drawImage(b, 0, 0, W, H);
    const pv = $('ovPrev'); fit(pv, W, H); const pg = pv.getContext('2d'); checker(pg, pv.width, pv.height); pg.imageSmoothingQuality = 'high'; pg.drawImage(comp, 0, 0, pv.width, pv.height);
    urls.forEach(u => URL.revokeObjectURL(u)); urls = [];
    const show = (canvas, aId, imgId, name, on) => {
      if (!on) { $(aId).style.display = 'none'; $(imgId).style.display = 'none'; return; }
      canvas.toBlob(bl => { const u = URL.createObjectURL(bl); urls.push(u); const a = $(aId); a.href = u; a.download = name; a.style.display = 'inline';
        const im = $(imgId); im.src = u; im.style.cssText = 'display:block;max-width:45%;image-rendering:auto;background:repeating-conic-gradient(#444 0 25%,#2a2a2a 0 50%) 0 0/12px 12px'; }, 'image/png');
    };
    $('ovDl').textContent = `下载覆盖层 PNG（${W}×${H}，半透明）`; $('ovDl2').textContent = `下载合成图 PNG（${W}×${H}）`;
    show(ov, 'ovDl', 'ovImg', `light_overlay_${W}x${H}.png`, true);
    show(comp, 'ovDl2', 'ovImg2', `light_comp_${W}x${H}.png`, !!base);
  }
  const schedule = () => { clearTimeout(timer); timer = setTimeout(run, 40); };

  // 配色下拉（和渐变荧光共用）
  const sel = $('ovPre');
  sel.innerHTML = GRAD_PRESETS.map(([nm, cs], i) => `<option value="${i}">${nm}（${cs.join(' → ')}）</option>`).join('') + '<option value="-1">自定义</option>';
  const apply = () => { const i = +sel.value; if (i < 0) return; const cs = GRAD_PRESETS[i][1]; $('ov1').value = cs[0]; $('ov2').value = cs[1]; $('ov3on').checked = cs.length > 2; $('ov3').value = cs[2] || cs[1]; };
  sel.oninput = () => { apply(); schedule(); };
  ['ov1', 'ov2', 'ov3', 'ov3on'].forEach(id => $(id).addEventListener('input', () => { sel.value = '-1'; schedule(); }));
  ['ovShape', 'ovAng', 'ovOp', 'ovFall', 'ovRad', 'ovW', 'ovH', 'ovMode'].forEach(id => $(id).addEventListener('input', schedule));
  $('ovCv').onclick = e => { const r = e.target.getBoundingClientRect(); center = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; $('ovShape').value = 'radial'; schedule(); };
  const setBase = im => { base = im; $('ovW').value = im.width; $('ovH').value = im.height; schedule(); };
  $('ovBase').onchange = e => { const f = e.target.files[0]; if (!f) return; const im = new Image(); im.onload = () => setBase(im); im.src = URL.createObjectURL(f); };
  $('ovFromPsd').onclick = () => { if (window.psdGradeLast) setBase(window.psdGradeLast); else alert('上面「按 PSD 上色」还没有结果：先在那里上传素材。'); };
  apply(); run();
})();
