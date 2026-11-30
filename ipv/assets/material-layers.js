/* 每张素材自己的图层、选区和合成；复制引用同一份预处理内容，不重复烘焙光照或样式。 */
(function (global) {
  'use strict';
  const MAX_LAYERS = 12, MAX_REGIONS = 32;
  const clamp = value => Math.max(0, Math.min(1, value));
  const styles = () => global.TNOStyles;
  function create() {
    return { layers: [{ id: 'base', name: '原始图层', visible: true, opacity: 1, styles: null, mask: null, dx: 0, dy: 0 }], activeId: 'base', sequence: 0, selection: null };
  }
  function ensure(item) { return item.document || (item.document = create()); }
  function active(doc) { return doc.layers.find(layer => layer.id === doc.activeId) || doc.layers[0]; }
  function layerParams(layer, base) {
    const values = { ...base, ...(layer?.styles || {}) };
    if (layer?.softLayer) { values.glowOn = false; values.shadowOn = false; }
    return values;
  }
  function params(doc, base) { return layerParams(active(doc), base); }
  function setStyle(doc, base, key, value) {
    if (!styles().KEY_SET.has(key)) return;
    const layer = active(doc); if (!layer) return;
    if (layer.softLayer && (key === 'glowOn' || key === 'shadowOn')) { if (layer.styles) layer.styles[key] = false; return; }
    if (layer.styles) layer.styles[key] = value; else base[key] = value;
  }
  function setStyles(doc, base, values) {
    for (const key of styles().KEYS) if (Object.hasOwn(values, key)) setStyle(doc, base, key, values[key]);
  }
  function contours(selection) {
    return (selection?.regions || (selection?.points ? [selection.points] : [])).filter(points => points.length >= 3);
  }
  function cloneSelection(selection) {
    if (!selection) return null;
    const regions = contours(selection).map(points => points.map(point => ({ ...point })));
    return regions.length ? { regions, points: regions[0], feather: selection.feather || 0 } : null;
  }
  function addSelection(doc, points, feather = 0, mode = 'add') {
    const regions = mode === 'replace' ? [] : contours(doc.selection).slice();
    if (regions.length >= MAX_REGIONS) throw new Error('最多累加 32 块选区，请先处理或清空选区');
    regions.push(points.map(point => ({ x: clamp(point.x), y: clamp(point.y) })));
    doc.selection = { regions, points: regions[0], feather }; return doc.selection;
  }
  function selectionMask(selection, W, H) {
    const mask = new Float32Array(W * H), coverage = new Uint16Array(W * H);
    for (const points of contours(selection)) {
      const xs = points.map(point => point.x * W), ys = points.map(point => point.y * H);
      const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(W, Math.ceil(Math.max(...xs)));
      const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(H, Math.ceil(Math.max(...ys)));
      // 扫描线四倍采样，避免套索点数多时逐像素反复遍历整条路径。
      for (let y = y0; y < y1; y++) for (let sy = 0; sy < 4; sy++) {
        const yy = (y + (sy + 0.5) / 4) / H, intersections = [];
        for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
          const a = points[i], b = points[j];
          if ((a.y > yy) !== (b.y > yy)) intersections.push((b.x - a.x) * (yy - a.y) / (b.y - a.y) + a.x);
        }
        intersections.sort((a, b) => a - b);
        for (let k = 0; k + 1 < intersections.length; k += 2) {
          const start = Math.max(x0 * 4, Math.ceil(intersections[k] * W * 4 - 0.5));
          const end = Math.min(x1 * 4, Math.ceil(intersections[k + 1] * W * 4 - 0.5));
          // 各轮廓在子像素上取并集，重叠区域不重复增亮，也不产生奇偶镂空。
          for (let xx = start; xx < end; xx++) coverage[y * W + Math.floor(xx / 4)] |= 1 << (sy * 4 + xx % 4);
        }
      }
    }
    for (let i = 0; i < mask.length; i++) {
      let bits = coverage[i]; bits -= (bits >>> 1) & 0x5555; bits = (bits & 0x3333) + ((bits >>> 2) & 0x3333);
      bits = (bits + (bits >>> 4)) & 0x0f0f; mask[i] = ((bits + (bits >>> 8)) & 0x1f) / 16;
    }
    return selection?.feather > 0 ? styles().blur(mask, W, H, Math.min(6, selection.feather)) : mask;
  }
  function layerMask(layer, W, H, bb) {
    const mask = rawLayerMask(layer, W, H, bb);
    if (!mask || !layer.edgeFeather) return mask;
    const scale = bb && layer.anchor ? (bb.y1 - bb.y0) / Math.max(1, layer.anchor.y1 - layer.anchor.y0) : Math.min(W / layer.maskW, H / layer.maskH);
    const radius = Math.max(0, Math.min(6, layer.edgeFeather)) * scale;
    if (layer.feathered?.source === mask && layer.feathered.radius === radius) return layer.feathered.mask;
    const blurred = styles().blur(mask, W, H, radius);
    layer.feathered = { source: mask, radius, mask: blurred }; return blurred;
  }
  function rawLayerMask(layer, W, H, bb) {
    if (!layer.mask) return null;
    const anchored = bb && layer.anchor;
    const key = [W, H, ...(bb ? [bb.x0, bb.y0, bb.x1, bb.y1] : [])].join(',');
    if (layer.maskW === W && layer.maskH === H && (!anchored || ['x0', 'y0', 'x1', 'y1'].every(key => layer.anchor[key] === bb[key]))) return layer.mask;
    if (layer.scaled?.key === key) return layer.scaled.mask;
    const mask = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const sx = anchored ? layer.anchor.x0 + (x + 0.5 - bb.x0) / (bb.x1 - bb.x0) * (layer.anchor.x1 - layer.anchor.x0) - 0.5 : (x + 0.5) / W * layer.maskW - 0.5;
      const sy = anchored ? layer.anchor.y0 + (y + 0.5 - bb.y0) / (bb.y1 - bb.y0) * (layer.anchor.y1 - layer.anchor.y0) - 0.5 : (y + 0.5) / H * layer.maskH - 0.5;
      mask[y * W + x] = styles().sample(layer.mask, layer.maskW, layer.maskH, sx, sy);
    }
    layer.scaled = { key, mask }; return mask;
  }
  function alphaFor(layer, frame) {
    const mask = layerMask(layer, frame.W, frame.H, frame.bb);
    if (!mask) return frame.A;
    return Float32Array.from(frame.A, (a, i) => a * mask[i]);
  }
  function copySelection(doc, frame, base, withEffects = true, options = {}) {
    if (!contours(doc.selection).length) throw new Error('先用套索或矩形圈出要处理的部分');
    if (doc.layers.length >= MAX_LAYERS) throw new Error('每张素材最多 12 个图层，请先删除不需要的图层');
    const source = active(doc), world = selectionMask({ ...doc.selection, feather: options.feather ?? doc.selection.feather }, frame.W, frame.H), existing = layerMask(source, frame.W, frame.H, frame.bb);
    const mask = new Float32Array(world.length), dx = source.dx * frame.W, dy = source.dy * frame.H;
    let pixels = 0;
    for (let y = 0; y < frame.H; y++) for (let x = 0; x < frame.W; x++) {
      const i = y * frame.W + x;
      mask[i] = (existing ? existing[i] : 1) * styles().sample(world, frame.W, frame.H, x + dx, y + dy);
      pixels += mask[i] * frame.A[i];
    }
    if (pixels < 0.01) throw new Error('选区里没有当前图层的主体像素');
    const copiedStyles = styles().snapshot(layerParams(source, base));
    if (!withEffects) copiedStyles.fxEnabled = false;
    const layer = { id: 'copy-' + ++doc.sequence, name: '选区副本 ' + doc.sequence, visible: true, opacity: source.opacity,
      styles: copiedStyles, mask, maskW: frame.W, maskH: frame.H, anchor: { ...frame.bb }, dx: source.dx, dy: source.dy,
      softness: source.softness || 0, softLayer: !!source.softLayer, edgeFeather: 0 };
    doc.layers.splice(doc.layers.indexOf(source) + 1, 0, layer); doc.activeId = layer.id;
    return layer;
  }
  function softenSelection(doc, frame, base, amount = 0.5, feather = 1.2) {
    const layer = copySelection(doc, frame, base, true, { feather: 0 });
    layer.name = '柔化选区 ' + doc.sequence; layer.softLayer = true; layer.softness = clamp(amount); layer.edgeFeather = Math.max(0, Math.min(6, feather));
    layer.styles.glowOn = false; layer.styles.shadowOn = false;
    return layer;
  }
  function duplicate(doc, frame, base, withEffects = true) {
    if (doc.layers.length >= MAX_LAYERS) throw new Error('每张素材最多 12 个图层，请先删除不需要的图层');
    const source = active(doc), mask = source.mask;
    const copiedStyles = styles().snapshot(layerParams(source, base));
    if (!withEffects) copiedStyles.fxEnabled = false;
    const layer = { id: 'copy-' + ++doc.sequence, name: '图层 ' + (doc.sequence + 1) + ' · 副本', visible: true, opacity: source.opacity,
      styles: copiedStyles, mask: mask ? Float32Array.from(mask) : null, maskW: source.maskW || frame.W, maskH: source.maskH || frame.H, anchor: source.anchor ? { ...source.anchor } : null, dx: source.dx, dy: source.dy,
      softness: source.softness || 0, softLayer: !!source.softLayer, edgeFeather: source.edgeFeather || 0 };
    doc.layers.splice(doc.layers.indexOf(source) + 1, 0, layer); doc.activeId = layer.id; return layer;
  }
  function thumbnail(image) {
    const scale = Math.min(1, 56 / Math.max(image.w, image.h)), W = Math.max(1, Math.round(image.w * scale)), H = Math.max(1, Math.round(image.h * scale));
    const out = global.TNOEngine.makeImg(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const from = Math.min(image.h - 1, Math.floor((y + 0.5) / H * image.h)) * image.w + Math.min(image.w - 1, Math.floor((x + 0.5) / W * image.w)), i = y * W + x;
      out.r[i] = out.g[i] = out.b[i] = image.r[from]; out.a[i] = image.a[from];
    }
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { const v = Math.round(clamp(out.r[i]) * 255); data.set([v, v, v, Math.round(clamp(out.a[i]) * 255)], i * 4); }
    return { width: W, height: H, data };
  }
  function remove(doc) {
    const layer = active(doc); if (!layer || layer.id === 'base') return false;
    const index = doc.layers.indexOf(layer); doc.layers.splice(index, 1); doc.activeId = doc.layers[Math.max(0, index - 1)].id; return true;
  }
  function reorder(doc, direction) {
    const layer = active(doc), index = doc.layers.indexOf(layer), target = index + direction;
    if (target < 0 || target >= doc.layers.length) return false;
    doc.layers.splice(index, 1); doc.layers.splice(target, 0, layer); return true;
  }
  function shift(image, dx, dy) {
    if (Math.abs(dx) + Math.abs(dy) < 1e-8) return image;
    const { w: W, h: H } = image, out = global.TNOEngine.makeImg(W, H), premultiplied = new Float32Array(W * H);
    for (let i = 0; i < premultiplied.length; i++) premultiplied[i] = image.r[i] * image.a[i];
    const a = new Float32Array(premultiplied.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, alpha = styles().sample(image.a, W, H, x - dx, y - dy), value = styles().sample(premultiplied, W, H, x - dx, y - dy);
      out.r[i] = out.g[i] = out.b[i] = alpha > 1e-7 ? value / alpha : 0; out.a[i] = clamp(alpha);
      if (image.subA) a[i] = styles().sample(image.subA, W, H, x - dx, y - dy);
    }
    out.subA = a; return out;
  }
  function renderLayer(frame, layer, base, resources) {
    const image = global.TNOEngine.finishLayer(frame, alphaFor(layer, frame), layerParams(layer, base), resources, layer.softness || 0);
    return shift(image, layer.dx * frame.W, layer.dy * frame.H);
  }
  function over(destination, source, opacity) {
    for (let i = 0; i < destination.a.length; i++) {
      const a = source.a[i] * opacity, old = destination.a[i], alpha = a + old * (1 - a);
      const value = alpha > 1e-7 ? (source.r[i] * a + destination.r[i] * old * (1 - a)) / alpha : 0;
      destination.r[i] = destination.g[i] = destination.b[i] = value; destination.a[i] = clamp(alpha);
      const sa = (source.subA?.[i] || 0) * opacity;
      destination.subA[i] = sa + destination.subA[i] * (1 - sa);
    }
  }
  function render(doc, frame, base, resources) {
    const out = global.TNOEngine.makeImg(frame.W, frame.H); out.subA = new Float32Array(frame.W * frame.H);
    let activeImage = null;
    for (const layer of doc.layers) {
      if (!layer.visible && layer.id !== doc.activeId) continue;
      const image = renderLayer(frame, layer, base, resources);
      layer.preview = thumbnail(image);
      if (layer.id === doc.activeId) activeImage = image;
      if (layer.visible && layer.opacity > 0) over(out, image, clamp(layer.opacity));
    }
    out.light = frame.light; out.db = frame.db; out.dbCov = frame.dbCov;
    return { image: out, activeImage };
  }
  global.TNOLayers = { MAX_LAYERS, MAX_REGIONS, create, ensure, active, params, setStyle, setStyles, contours, cloneSelection, addSelection, selectionMask, layerMask, alphaFor, copySelection, softenSelection, duplicate, remove, reorder, shift, renderLayer, render };
})(typeof window !== 'undefined' ? window : globalThis);
