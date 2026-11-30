/* 把长页面按 <h1> 分成几栏，一次只显示一栏（手机上不用一路滑到底）。网址 #light 等可直达。 */
'use strict';
(() => {
  const DEF = [['neon', '荧光'], ['psd', 'PSD 上色'], ['overlay', '打光覆盖'], ['art', '艺术字'], ['words', '金属字'], ['light', '光照效果']];
  const first = document.body.querySelector('script');
  const nodes = []; for (const n of [...document.body.childNodes]) { if (n === first) break; nodes.push(n); }
  const secs = []; let cur = null;
  for (const n of nodes) {
    if (n.nodeName === 'H1') { cur = document.createElement('section'); cur.className = 'labSec'; secs.push(cur); n.style.marginTop = '4px'; n.style.borderTop = '0'; n.style.paddingTop = '0'; }
    if (cur) cur.appendChild(n);
  }
  secs.forEach(s => document.body.insertBefore(s, first));
  // 「参考（用户截图）」原来夹在艺术字后面，其实是荧光预设的参考 → 归到荧光栏
  const refs = document.getElementById('refs');
  if (refs) [refs.previousElementSibling, refs, refs.nextElementSibling].forEach(e => e && secs[0].appendChild(e));
  const bar = document.createElement('nav'); bar.id = 'labTabs';
  DEF.slice(0, secs.length).forEach(([id, name], i) => { const b = document.createElement('button'); b.textContent = name; b.dataset.id = id; secs[i].id = 'sec-' + id; b.onclick = () => { history.replaceState(null, '', '#' + id); show(id); }; bar.appendChild(b); });
  document.body.insertBefore(bar, document.body.firstChild);
  function show(id) {
    if (!DEF.some(d => d[0] === id)) id = 'neon';
    secs.forEach(s => s.hidden = s.id !== 'sec-' + id);
    bar.querySelectorAll('button').forEach(b => { const on = b.dataset.id === id; b.classList.toggle('on', on); if (on) b.scrollIntoView({ block: 'nearest', inline: 'center' }); });
    scrollTo(0, 0); dispatchEvent(new Event('resize'));
  }
  addEventListener('hashchange', () => show(location.hash.slice(1)));
  show(location.hash.slice(1));
})();
