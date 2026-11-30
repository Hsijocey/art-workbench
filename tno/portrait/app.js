const $=s=>document.querySelector(s);
let file=null,worker=null,busy=false,urls=[],hasResult=false,jobKind=null;
let toneTimer=null,pendingTone=null,basePreview=null,currentPreview=null;
function downloadsReady(ready){for(const a of document.querySelectorAll('.downloads a'))a.setAttribute('aria-disabled',String(!ready));}
function clearResults(){for(const u of urls)URL.revokeObjectURL(u);urls=[];hasResult=false;$('#result').hidden=true;$('#empty').hidden=false;$('#layers').replaceChildren();}
function showError(message){$('#error').textContent=message;$('#error').hidden=false;}
function state(active,kind='render'){
  jobKind=active?kind:null;
  busy=active;$('#go').disabled=active||!file;$('#input').disabled=active;$('#style').disabled=active;
  for(const id of ['highlights','shadows','auto-tone','reset-tone'])$('#'+id).disabled=(active&&kind==='render')||!hasResult;
  $('#compare-tone').disabled=!hasResult;
  downloadsReady(hasResult&&!active&&!pendingTone&&!toneTimer);
  $('#cancel').hidden=!active;$('#progress').hidden=!active;
}
function setFile(f){
  if(busy)return;if(!f||!/^image\/(png|jpeg|webp)$/.test(f.type)){showError('请选择 PNG、JPEG 或 WebP 图片。');return;}
  if(f.size>30*1024*1024){showError('图片超过30MB，请先缩小后重试。');return;}
  file=f;clearResults();$('#error').hidden=true;$('#filename').textContent=f.name;
  for(const id of ['highlights','shadows']){$('#'+id).value=0;$('#'+id+'-value').value=0;}
  state(false);$('#status').textContent='已选图片，点击生成。';
}
function blob64(s,type='image/png'){return new Blob([Uint8Array.from(atob(s),c=>c.charCodeAt(0))],{type});}
function url(blob){const u=URL.createObjectURL(blob);urls.push(u);return u;}
function display(m){
  const r=m.result;clearResults();
  for(const [id,key] of [['source','source'],['preview','preview'],['highlight-mask','highlight_mask'],['shadow-mask','shadow_mask']])$('#'+id).src=url(blob64(r[key]));
  basePreview=url(blob64(r.tonal_base_preview||r.preview));currentPreview=$('#preview').src;
  $('#compare-tone').setAttribute('aria-pressed','false');$('#compare-tone').textContent='对比未调节';
  $('#preview-caption').textContent='当前成品 · 156×210';
  $('#png').href=url(blob64(r.preview));$('#bw').href=url(blob64(r.bw));$('#ipv').href=url(new Blob([m.ipv],{type:'application/octet-stream'}));
  const stem=file.name.replace(/\.[^.]*$/,'').replace(/[<>:"/\\|?*]/g,'_');
  $('#png').download=stem+'_渲染_156x210.png';$('#bw').download=stem+'_黑白底图_156x210.png';$('#ipv').download=stem+'_分层_156x210.ipv';
  $('#summary').textContent='匹配工程：'+r.reference+' · '+r.layers.length+' 个独立图层 · 156×210 像素';
  r.layers.forEach(L=>{const li=document.createElement('li');li.textContent=L.name+' · '+Math.round(L.opacity*100)+'%'+((L.flags&1)?'':' · 默认隐藏');$('#layers').append(li);});
  const t=r.tonal_report;
  for(const id of ['highlights','shadows']){$('#'+id).value=t[id];$('#'+id+'-value').value=t[id];}
  $('#tone-info').textContent=(t.automatic?'已自动应用':'已应用')+' · 高光 '+t.highlights+' / 暗部 '+t.shadows+'。可点击“对比未调节”核对变化；下载包含当前调节。';
  hasResult=true;$('#result').hidden=false;$('#empty').hidden=true;state(false);$('#status').textContent='完成，可以下载 PNG 原图和分层 IPV。';
}
function ensureWorker(){
  if(worker)return worker;worker=new Worker('worker.js?v=portrait-011-live-tonal');
  worker.onmessage=ev=>{const m=ev.data;
    if(m.type==='status'){if(busy&&m.pct<100){$('#status').textContent=m.text;$('#progress').value=m.pct;}}
    else if(m.type==='error'){pendingTone=null;clearTimeout(toneTimer);toneTimer=null;state(false);showError(m.error);$('#status').textContent='处理未完成，请调整后重试。';}
    else if(m.type==='result'){
      // Keep sliders responsive while the worker exports IPV. Only the most
      // recent requested settings may replace the preview and download files.
      if(pendingTone){state(false);flushTone();}else display(m);
    }
  };
  worker.onerror=e=>{state(false);showError('头像计算环境未能启动：'+e.message);worker?.terminate();worker=null;hasResult=false;};return worker;
}
function flushTone(){
  clearTimeout(toneTimer);toneTimer=null;
  if(busy||!pendingTone||!hasResult)return;
  const request=pendingTone;pendingTone=null;$('#error').hidden=true;state(true,'tonal');ensureWorker().postMessage(request);
}
function retone(automatic=false,immediate=false){
  if(!hasResult||(busy&&jobKind==='render'))return;
  pendingTone={type:'tonal',automatic,highlights:Number($('#highlights').value),shadows:Number($('#shadows').value)};
  downloadsReady(false);$('#tone-info').textContent='正在应用 · 高光 '+pendingTone.highlights+' / 暗部 '+pendingTone.shadows+'…';
  clearTimeout(toneTimer);toneTimer=immediate?null:setTimeout(flushTone,100);
  if(immediate)flushTone();
}
$('#input').onchange=e=>setFile(e.target.files[0]);
$('#drop').ondragover=e=>{e.preventDefault();$('#drop').classList.add('hot');};$('#drop').ondragleave=()=>$('#drop').classList.remove('hot');
$('#drop').ondrop=e=>{e.preventDefault();$('#drop').classList.remove('hot');setFile(e.dataTransfer.files[0]);};
$('#go').onclick=()=>{if(!file||busy)return;clearTimeout(toneTimer);toneTimer=null;pendingTone=null;clearResults();$('#error').hidden=true;state(true);$('#progress').value=0;ensureWorker().postMessage({type:'render',file,reference:$('#style').value});};
for(const id of ['highlights','shadows']){$('#'+id).oninput=e=>{$('#'+id+'-value').value=e.target.value;retone(false);};$('#'+id).onchange=()=>retone(false,true);}
$('#auto-tone').onclick=()=>retone(true,true);
$('#reset-tone').onclick=()=>{for(const id of ['highlights','shadows']){$('#'+id).value=0;$('#'+id+'-value').value=0;}retone(false,true);};
$('#compare-tone').onclick=()=>{if(!hasResult)return;const original=$('#compare-tone').getAttribute('aria-pressed')!=='true';$('#preview').src=original?basePreview:currentPreview;$('#compare-tone').setAttribute('aria-pressed',String(original));$('#compare-tone').textContent=original?'返回当前调节':'对比未调节';$('#preview-caption').textContent=original?'未调节对比 · 156×210':'当前成品 · 156×210';};
for(const a of document.querySelectorAll('.downloads a'))a.addEventListener('click',e=>{if(busy||pendingTone||toneTimer)e.preventDefault();});
$('#cancel').onclick=()=>{clearTimeout(toneTimer);toneTimer=null;pendingTone=null;worker?.terminate();worker=null;clearResults();state(false);$('#status').textContent='已取消，可以重新生成。';};
addEventListener('beforeunload',()=>{clearTimeout(toneTimer);worker?.terminate();urls.forEach(URL.revokeObjectURL);});
