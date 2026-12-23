// Runs the whole TNO icon pipeline (Python) inside the browser with Pyodide.
// archives are published with a .wasm suffix (the host only serves certain file types)
const root=new URL('../tno/',self.location.href);
const get=self.fetch.bind(self);
async function _f(src,options){
  const url=new URL(src.url||src,root);
  if(url.origin!==root.origin || !url.pathname.startsWith(root.pathname))return get(src,options);
  let cache;
  try{cache=await caches.open('tno-mobile-20261130-1');const hit=await cache.match(url.href);if(hit)return hit;}catch{}
  for(let attempt=0;attempt<3;attempt++){
    try{
      const r=await get(url.href,options);
      if(!r.ok)throw new Error('HTTP '+r.status);
      if(cache)try{await cache.put(url.href,r.clone());}catch{}
      return r;
    }catch(err){if(attempt===2)throw err;await new Promise(resolve=>setTimeout(resolve,(attempt+1)*850));}
  }
}
self.fetch = (u, o) => { const s = String(u && u.url || u); return _f(/\.(whl|zip)$/.test(s) ? s + '.wasm' : u, o); };
importScripts(new URL('py/pyodide.js',root).href);
let py = null;
const say = (text, pct) => postMessage({ type: 'status', text, pct });
async function init() {
  say('正在准备渲染环境，首次约 70 MB…', 10);
  py = await loadPyodide({ indexURL: new URL('py/', root).href });
  say('正在加载计算库，可先选择图片…', 40);
  await py.loadPackage(['numpy', 'scipy', 'pillow']);
  say('正在加载图标预设…', 80);
  const [buf, buf2] = await Promise.all(['bundle.zip.wasm', 'scenes.zip.wasm'].map(async n =>
    (await _f(new URL(n + '?v=20261130pub', root))).arrayBuffer()));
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
