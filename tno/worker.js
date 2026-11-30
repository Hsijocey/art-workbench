// Runs the whole TNO icon pipeline (Python) inside the browser with Pyodide.
// archives are published with a .wasm suffix (the host only serves certain file types)
const _f = self.fetch.bind(self);
self.fetch = (u, o) => { const s = String(u && u.url || u); return _f(/\.(whl|zip)$/.test(s) ? s + '.wasm' : u, o); };
importScripts('py/pyodide.js');
let py = null;
const say = (text, pct) => postMessage({ type: 'status', text, pct });
async function init() {
  say('正在加载 Python 运行环境…', 10);
  py = await loadPyodide({ indexURL: new URL('py/', self.location).href });
  say('正在加载计算库（numpy / scipy / Pillow）…', 40);
  await py.loadPackage(['numpy', 'scipy', 'pillow']);
  say('正在加载你的 PSD 预设…', 80);
  const [buf, buf2] = await Promise.all(['bundle.zip.wasm', 'scenes.zip.wasm'].map(async n =>
    (await _f(new URL(n + '?v=20261130pub', self.location))).arrayBuffer()));
  py.unpackArchive(buf, 'zip', { extractDir: '/app' });
  py.unpackArchive(buf2, 'zip', { extractDir: '/app' });
  py.runPython("import sys; sys.path.insert(0,'/app'); import webinit");
  postMessage({ type: 'ready' });
}
const ready = init().catch(e => { postMessage({ type: 'fatal', text: String(e && e.message || e) }); throw e; });
onmessage = async (ev) => {
  const { id, kind, payload } = ev.data;
  try {
    await ready;
    let out;
    if (kind === 'info') out = py.runPython('webinit.info()');
    else {
      py.globals.set('payload', payload);
      out = py.runPython(`webinit.run(${JSON.stringify(kind)}, payload)`);
    }
    postMessage({ type: 'result', id, out });
  } catch (e) {
    postMessage({ type: 'result', id, out: JSON.stringify({ error: String(e && e.message || e).slice(-600) }) });
  }
};
