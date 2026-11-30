(function(global){
 'use strict';
 const Q=global.TNOIPVEdit,C=global.TNOIPVConfig,L=global.TNOLayers,S=global.TNOStyles,F=global.TNOFreeLight,clamp=v=>Math.max(0,Math.min(1,v));
 function create(hooks){
  const $=id=>document.getElementById(id),state=Q.create(),overlay=$('editOverlay'),stack=$('canvasStack'),dialog=$('materialEditor');
  let tool='view',draft=[],gesture=null,last=null,resources={},home=null,oldOverflow='',oldScroll=0,lastSurface=null,lastGlowImage=null;
  const stage=$('materialEditorStage'),touches=new Map();
  const liveRanges=new Set();
  document.addEventListener('pointerdown',e=>{if(e.target.matches?.('input[type="range"]'))liveRanges.add(e.target);},true);
  for(const event of ['pointerup','pointercancel'])document.addEventListener(event,()=>liveRanges.clear(),true);
  for(const event of ['change','blur'])document.addEventListener(event,e=>liveRanges.delete(e.target),true);
  window.addEventListener('blur',()=>liveRanges.clear());
  function valueOf(el,value){if(el.type==='range'&&liveRanges.has(el))return;if(el.value!==String(value))el.value=value;}
  function disabledOf(el,value){if(el.disabled!==value)el.disabled=value;}

  let viewport={zoom:1,x:0,y:0},pinch=null,pinchBlocked=false,fitSize=100;
  const configFields=['lightModel','freeWidth','freeHeight','freeAngle','freeFeather','freeFill','lightOn','lightStrength','spotShadowOn','spotShadowDepth','spotShadowRange','texHeight','lightEl','spotSize','highlightStrength','highlightSoftness','texChan','gradOn','gradOp','gradScale','psHeight','psWhiteHigh','psGloss','psMaterial','psExposure','psAmbience','psHotspot','psBumpSoft','psTextureSource'];
  const focusLightFields={focusLightStrength:'lightStrength',focusSpotDepth:'spotShadowDepth',focusSpotRange:'spotShadowRange',focusTexHeight:'texHeight',focusGradOp:'gradOp',focusGradScale:'gradScale',focusFreeWidth:'freeWidth',focusFreeHeight:'freeHeight',focusFreeAngle:'freeAngle',focusFreeFeather:'freeFeather',focusFreeFill:'freeFill',focus_psHeight:'psHeight',focus_psGloss:'psGloss',focus_psMaterial:'psMaterial',focus_psExposure:'psExposure',focus_psAmbience:'psAmbience',focus_psHotspot:'psHotspot',focus_psBumpSoft:'psBumpSoft',focusPSElevation:'lightEl',focusPSHighlight:'highlightStrength'};
  const unitFor=key=>key==='psBumpSoft'?' px':['psHeight','psGloss','psMaterial','psExposure','psAmbience','texHeight'].includes(key)?'':key==='freeAngle'||key==='lightEl'?'°':['freeWidth','freeHeight','spotSize'].includes(key)?'×':'%';
  const uiValue=(config,key)=>key==='freeAngle'?F.toSourceAngle(config[key]):config[key];
  const focusLightFlags={focusLightOn:'lightOn',focusGradOn:'gradOn',quickLayerLightOn:'lightOn',quickLayerGradOn:'gradOn'};
  const styleFields={patOn:['patOn',1],patOp:['patOp',100],patScale:['patScale',1],glowOn:['glowOn',1],glowOp:['glowOp',100],glowSize:['glowSize',1],glowWidth:['glowWidth',1],glowSpread:['glowSpread',1]};
  const note=t=>{$('selectionInfo').textContent=t;$('focusSelectionInfo').textContent=t;};
  const changed=()=>{sync();hooks.change();};
  const lookupUI=global.TNOColorLookupUI.create({get:()=>Q.lighting(state),doc:()=>state.doc,change:()=>hooks.preview(),commit:changed,save:()=>hooks.save()});
  const ready=new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>{try{const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const x=c.getContext('2d');x.drawImage(im,0,0);const data=x.getImageData(0,0,c.width,c.height).data,d=new Float32Array(c.width*c.height);for(let i=0;i<d.length;i++)d[i]=(.3*data[i*4]+.59*data[i*4+1]+.11*data[i*4+2])/255;resources={patterns:{s2:{w:c.width,h:c.height,d}}};c.width=c.height=0;resolve();}catch(e){reject(e);}};im.onerror=()=>reject(new Error('原 PSD 金属贴图读取失败'));im.src=global.TNOIPV_PATTERN;});
  const paintEnabled=()=>$('remainingPaintOn')?.checked!==false,softenEnabled=()=>$('remainingSoftenOn')?.checked!==false;
  const selectionFeather=()=>softenEnabled()?+$('localFeather').value:0;
  function sync(){
   lookupUI.sync();
   const config=Q.lighting(state);
   const solo=$('previewLayerOnly').checked;$('layerPreviewNotice').hidden=!solo;$('layerPreviewName').textContent=L.active(state.doc).name;$('savePNG').textContent=solo?'保存全部图层 PNG':'保存透明 PNG';
   const tone=L.active(state.doc).toneLayer;
   for(const pre of ['paint','focusPaint']){
    for(const [name,key]of Object.entries({Mode:'paintMode',Color:'paintColor',Opacity:'paintOpacity',Blur:'paintBlur',Feather:'paintFeather',Aware:'paintAware'})){
     const el=$(pre+name);if(name==='Aware')el.checked=config[key];else el.value=name==='Opacity'&&tone?Math.round(L.active(state.doc).opacity*100):config[key];
     const out=$(pre+name+'Out');if(out)out.textContent=el.value+(name==='Opacity'?'%':' px');
    }
    $(pre+'Status').textContent=tone?L.active(state.doc).name+' · '+Math.round(L.active(state.doc).opacity*100)+'%'+(L.active(state.doc).opacity===0?' · 调高不透明度后可见':''):'先圈选或全选，再添加覆盖层；新层不透明度默认 0%。';
   }
   $('focusPaintPanel').hidden=tool==='light';$('focusPaintPanel').inert=!paintEnabled();$('focusSoftness').disabled=$('focusFeather').disabled=!softenEnabled();
   document.querySelectorAll('[data-ipv-tool="light"]').forEach(b=>b.disabled=!!tone);$('quickLayerEditLight').disabled=!!tone;$('softenRegion').disabled=$('focusSoften').disabled=!!tone;

   $('coverPatternImage').src=global.TNOUserPatternImage;for(const key of ['coverOn','coverMode','coverOpacity','coverScale']){const el=$(key);if(key==='coverOn')el.checked=!!config[key];else el.value=config[key];if(key==='coverOpacity'||key==='coverScale')$(key+'Out').textContent=config[key]+'%';el.disabled=key!=='coverOn'&&!config.coverOn;}const coverLayer=L.active(state.doc);$('coverStatus').textContent=coverLayer.name+' · '+(config.coverOn?(config.coverMode==='normal'?'正常':'叠加')+' · 不透明度 '+config.coverOpacity+'%':'图案覆盖已关闭');
   $('enablePSLight').disabled=$('psBumpPreset').disabled=$('psOpenLight').disabled=false;const ps=config.lightModel==='ps2021',psActive=ps&&config.lightOn,free=config.lightModel!=='traditional';$('focusPSControls').hidden=!ps;for(const el of document.querySelectorAll('[data-legacy-light]'))el.hidden=ps;for(const el of document.querySelectorAll('[data-soft-light]'))el.hidden=ps;$('freeLightControls').hidden=!free;$('traditionalLightControls').hidden=free;$('focusFreeControls').hidden=!free;$('focusLightModel').value=config.lightModel;$('lightHome').textContent=free?'适配当前图层':'光圈回左上';$('focusFitLight').textContent=free?'适配当前图层':'光圈回左上';
   $('focusLightControls').hidden=tool!=='light';$('focusSelectionControls').hidden=tool==='light'||tool==='view';for(const [id,key]of Object.entries(focusLightFields)){valueOf($(id),uiValue(config,key));$(id+'Out').textContent=uiValue(config,key)+unitFor(key);}
   for(const [id,key]of Object.entries(focusLightFlags))$(id).checked=config[key];
  for(const key of configFields){const el=$('fx_'+key);if(el.type==='checkbox')el.checked=config[key];else valueOf(el,uiValue(config,key));const out=$(el.id+'Out');if(out)out.textContent=el.value+unitFor(key);}
   const psFields=['psHeight','psWhiteHigh','psGloss','psMaterial','psExposure','psAmbience','psHotspot','psBumpSoft','psTextureSource'];for(const key of configFields)disabledOf($('fx_'+key),psFields.includes(key)&&!psActive);
   $('psTopChannel').value=$('focusPSChannel').value=config.texChan;$('psTopChannel').disabled=!psActive;$('psTopElevation').value=config.lightEl;$('psTopElevation').disabled=!psActive;$('psTopElevationOut').textContent=config.lightEl+'°';for(const [id,key]of [['psTopStrength','lightStrength'],['psTopHighlight','highlightStrength']]){$(id).value=config[key];$(id).disabled=!psActive;$(id+'Out').textContent=config[key]+'%';}$('focusPSWhiteHigh').checked=config.psWhiteHigh;for(const el of $('focusPSControls').querySelectorAll('input,select'))disabledOf(el,!psActive);
   $('enablePSLight').setAttribute('aria-pressed',ps&&config.lightOn);$('psModeStatus').textContent=ps?'当前层 · PS 式通道光照'+(config.lightOn?'已开启':'已关闭 · 开启后这些参数才生效')+' · 高度 '+config.psHeight+' / 100':'当前使用'+(free?'自由柔光':'传统光圈')+'；点击上方按钮切换到新通道光照。';$('psHeightFigure').hidden=!ps||!$('showPSHeight').checked;
   if(ps&&$('showPSHeight').checked&&lastSurface?.heightMap){const image=global.TNOPSChannelLight.heightPreview(lastSurface,config),canvas=$('psHeightPreview');canvas.width=image.width;canvas.height=image.height;canvas.getContext('2d').putImageData(image,0,0);}
   for(const id of ['psLiveCanvas','focusPSLiveCanvas'])if(lastGlowImage){const c=$(id);c.width=lastGlowImage.width;c.height=lastGlowImage.height;c.getContext('2d').putImageData(lastGlowImage,0,0);}
   const lightNote=!ps?'请启用 PS 式通道光照':!config.lightOn?'本层光照已关闭':config.lightStrength===0?'本层光照强度为 0':config.highlightStrength===0?'反射强度为 0 · 光泽暂不反光':'当前层实时预览 · 焦点 '+config.psHotspot+'% · 光泽 '+config.psGloss+' · 材质 '+config.psMaterial;
   $('psLiveStatus').textContent=$('focusPSLiveStatus').textContent=lightNote;
   const p=Q.activeParams(state),active=L.active(state.doc);$('fx_glowKind').value=p.glowKind||'ipv';$('fx_glowKind').disabled=!!active.softLayer;for(const [id,[key,mult]]of Object.entries(styleFields)){const el=$('fx_'+id);if(el.type==='checkbox')el.checked=!!(p.fxEnabled&&p[key]);else el.value=+((p[key]??(key==='glowWidth'?.8:0))*mult).toFixed(6);el.disabled=!!active?.softLayer&&id.startsWith('glow');const out=$(el.id+'Out');if(out)out.textContent=(+el.value).toFixed(['glowSize','glowWidth'].includes(id)?2:0)+(id==='patScale'||id==='glowSpread'||id.endsWith('Op')?'%':['glowSize','glowWidth'].includes(id)?'px':'');}
   const blackOn=!!(p.fxEnabled&&p.glowOn);$('blackGlowQuick').disabled=$('resetPSDGlow').disabled=!!active.softLayer;$('blackGlowQuick').setAttribute('aria-pressed',blackOn);$('blackGlowState').textContent=active.softLayer?active.name+' · 柔化层不应用外发光':active.name+' · '+(p.fxEnabled&&p.glowOn?'细黑外发光 · '+Math.round(p.glowOp*100)+'% · 宽度 '+(p.glowWidth??.8)+' px · 扩散 '+(p.glowSpread??0)+'%':'黑色外发光未开启');
   $('glowPreviewFigure').hidden=!lastGlowImage||!p.fxEnabled||!p.glowOn||!!active.softLayer;if(lastGlowImage){const canvas=$('glowPreview');canvas.width=lastGlowImage.width;canvas.height=lastGlowImage.height;canvas.getContext('2d').putImageData(lastGlowImage,0,0);}
   for(const [id,key,mult]of [['quickGlowSize','glowWidth',1],['quickGlowSpread','glowSpread',1],['quickGlowOp','glowOp',100]]){$(id).disabled=!!active.softLayer;$(id).value=+((p[key]??(key==='glowWidth'?.8:0))*mult).toFixed(6);$(id+'Out').textContent=$(id).value+(id==='quickGlowSize'?' px':'%');}
   $('copyAutoLight').disabled=!$('copyAppearance').checked;$('currentLayerLightStatus').textContent='当前层：'+active.name+' · 光照'+(config.lightOn?'已开':'已关')+' · 明暗过渡'+(config.gradOn?'已开':'已关');$('layerName').value=active.name;$('lightingLayerInfo').textContent='正在调整：'+active.name+' · 光圈与明暗过渡仅影响此层';$('layerOpacity').value=Math.round(active.opacity*100);$('layerOpacityOut').textContent=$('layerOpacity').value+'%';$('deleteEditLayer').disabled=active.id==='base';
   if(active.softLayer){$('localSoftness').value=Math.round(active.softness*100);$('localFeather').value=active.edgeFeather||0;}
   $('focusSoftness').value=$('localSoftness').value;$('focusFeather').value=$('localFeather').value;$('localSoftnessOut').textContent=$('localSoftness').value+'%';$('localFeatherOut').textContent=$('localFeather').value+'px';
   $('layerList').replaceChildren();$('focusLayerSelect').replaceChildren();
   for(const layer of [...state.doc.layers].reverse()){
    const row=document.createElement('div');row.className='edit-layer'+(layer.id===state.doc.activeId?' active':'');const eye=document.createElement('input');eye.type='checkbox';eye.checked=layer.visible;eye.setAttribute('aria-label','显示'+layer.name);eye.onchange=()=>{layer.visible=eye.checked;changed();};
    const canvas=document.createElement('canvas');canvas.width=canvas.height=48;if(layer.preview){canvas.width=layer.preview.width;canvas.height=layer.preview.height;canvas.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(layer.preview.data),canvas.width,canvas.height),0,0);}
    const button=document.createElement('button');button.textContent=layer.name+(layer.softLayer?' · 柔化':'');button.setAttribute('aria-pressed',layer.id===state.doc.activeId);button.onclick=()=>{state.doc.activeId=layer.id;changed();};const light=Q.lighting(state,layer),badge=document.createElement('small');badge.className='layer-light-badge';badge.textContent=layer.toneLayer?({normal:'正常',overlay:'叠加','hard-light':'强光','soft-light':'柔光'}[light.paintMode]+' · '+Math.round(layer.opacity*100)+'%'):'光照'+(light.lightOn?'开':'关')+' · 渐变'+(light.gradOn?'开':'关');row.append(eye,canvas,button,badge);$('layerList').append(row);$('focusLayerSelect').append(new Option(layer.name,layer.id));
   }$('focusLayerSelect').value=state.doc.activeId;
   for(const id of ['patternCoverControls','blackGlowControls','layerLightQuickControls','psChannelControls']){$(id).inert=!!active.toneLayer;$(id).classList.toggle('paint-inactive',!!active.toneLayer);}if(active.toneLayer){for(const key of configFields)$('fx_'+key).disabled=true;$('currentLayerLightStatus').textContent='当前是明暗覆盖层 · 请用上方覆盖参数调整；选择素材图层可继续打光';}
   const count=L.contours(state.doc.selection).length,possible=count>0||draft.length>=3;for(const pre of ['paint','focusPaint'])for(const name of ['Highlight','Shadow'])$(pre+name).disabled=!paintEnabled()||!last||!possible;for(const id of ['copyRegion','focusCopy','softenRegion','focusSoften'])$(id).disabled=!last||!possible||((active.toneLayer||!softenEnabled())&&['softenRegion','focusSoften'].includes(id));
   note('当前层：'+active.name+' · 已选 '+count+' 块'+(draft.length?' · 当前 '+draft.length+' 个点':'')+'。'+(tool==='poly'?'单指点选；双指缩放或拖动，点首点或“闭合本块”。':tool==='light'?(free?'拖照射中心移动；“来光”手柄放在哪侧，光就从哪侧来，侧点调宽度。':'拖动光圈中心，阴影过渡自动跟随。')+'预览隐藏手柄。':''));
   document.querySelectorAll('[data-ipv-tool]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.ipvTool===tool));overlay.style.touchAction=tool==='view'?'pan-y':'none';draw();
  }
  function draw(){
   if(!last)return;const rect=overlay.getBoundingClientRect(),dpr=Math.min(2,window.devicePixelRatio||1),resolution=Math.max(last.W,Math.min(2048,Math.round(rect.width*dpr)));overlay.width=resolution;overlay.height=Math.round(resolution*last.H/last.W);const ctx=overlay.getContext('2d'),unit=last.W/Math.max(1,rect.width);ctx.setTransform(overlay.width/last.W,0,0,overlay.height/last.H,0,0);ctx.clearRect(0,0,last.W,last.H);ctx.lineWidth=1.4*unit;
   if(last.light&&tool==='light'){
    const l=last.light;ctx.strokeStyle='#d0ae60';ctx.fillStyle='#d0ae60';ctx.setLineDash([5*unit,4*unit]);ctx.beginPath();
    if(['free','ps2021'].includes(l.model)){for(let j=0;j<=72;j++){const a=j/72*Math.PI*2,x=l.cx+Math.cos(a)*l.rx*Math.cos(l.angle)-Math.sin(a)*l.ry*Math.sin(l.angle),y=l.cy+Math.cos(a)*l.rx*Math.sin(l.angle)+Math.sin(a)*l.ry*Math.cos(l.angle);j?ctx.lineTo(x,y):ctx.moveTo(x,y);}}else ctx.arc(l.cx,l.cy,l.r,0,Math.PI*2);
    ctx.stroke();ctx.setLineDash([]);ctx.beginPath();const source=['free','ps2021'].includes(l.model)?F.handles(l).find(h=>h.kind==='axis'):{x:l.hx,y:l.hy};ctx.moveTo(source.x,source.y);ctx.lineTo(l.cx,l.cy);ctx.stroke();
    if(['free','ps2021'].includes(l.model)){const dx=l.cx-source.x,dy=l.cy-source.y,len=Math.hypot(dx,dy);if(len>1e-6){const vx=dx/len,vy=dy/len,tx=source.x+dx*.7,ty=source.y+dy*.7,size=Math.min(7*unit,len*.2);ctx.beginPath();ctx.moveTo(tx-vx*size-vy*size*.55,ty-vy*size+vx*size*.55);ctx.lineTo(tx,ty);ctx.lineTo(tx-vx*size+vy*size*.55,ty-vy*size-vx*size*.55);ctx.stroke();}}
    if(['free','ps2021'].includes(l.model)){for(const h of F.handles(l)){ctx.beginPath();ctx.arc(h.x,h.y,6*unit,0,Math.PI*2);ctx.fillStyle='#151915';ctx.fill();ctx.stroke();ctx.fillStyle='#e9cb7a';ctx.font=12*unit+'px sans-serif';ctx.fillText?.({position:'照射中心',axis:'来光方向/长度',width:'宽度'}[h.kind],h.x+9*unit,h.y-9*unit);}}else{ctx.beginPath();ctx.arc(l.cx,l.cy,4*unit,0,Math.PI*2);ctx.fill();}
   }
   ctx.strokeStyle='#8dd6dd';ctx.fillStyle='#8dd6dd';const path=(points,close)=>{if(!points.length)return;ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p.x*last.W,p.y*last.H):ctx.moveTo(p.x*last.W,p.y*last.H));if(close)ctx.closePath();ctx.stroke();};
   for(const points of L.contours(state.doc.selection))path(points,true);path(draft,false);for(const p of draft){ctx.beginPath();ctx.arc(p.x*last.W,p.y*last.H,3*unit,0,Math.PI*2);ctx.fill();}
   if(gesture?.tool==='rect'){const a=gesture.start,b=gesture.end||a;path([a,{x:b.x,y:a.y},b,{x:a.x,y:b.y}],true);}
  }
  function closeRegion(){if(draft.length<3)return false;L.addSelection(state.doc,draft,selectionFeather(),'add');draft=[];changed();return true;}
  function selectAll(){draft=[];L.addSelection(state.doc,[{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}],0,'replace');changed();}
  function act(kind){try{if(kind==='soft'&&!softenEnabled())throw new Error('请先在页面底部的剩余功能中开启局部柔化');if(draft.length&&!closeRegion())throw new Error('至少点击三个点，再闭合选区');if(!last)throw new Error('请先导入素材');Q.copy(state,last,kind,+$('localSoftness').value/100,selectionFeather(),$('copyAppearance').checked,$('copyAutoLight').checked);$('previewLayerOnly').checked=false;changed();}catch(e){note(e.message);}}
  function setTool(next,expand=true){if(next==='light'&&L.active(state.doc).toneLayer){note('当前是明暗覆盖层，请选择素材图层再调整光圈。');return;}tool=next;gesture=null;const config=Q.lighting(state),enable=next==='light'&&!config.lightOn&&!config.gradOn;if(enable)config.lightOn=true;sync();if(enable)hooks.change();if(expand&&['light','poly','rect','move'].includes(next))openEditor(false);if(dialog.open)fit();}
  function placeLight(p){const config=Q.lighting(state),layer=L.active(state.doc);if(config.lightModel!=='traditional'){F.drag(config,last,gesture?.lightKind||'position',p.x*last.W-layer.dx*last.W+(gesture?.offsetX||0),p.y*last.H-layer.dy*last.H+(gesture?.offsetY||0));}else{config.spotX=clamp(p.x-layer.dx);config.spotY=clamp(p.y-layer.dy);}}
  function position(e){const r=overlay.getBoundingClientRect();return{x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)};}
  // Stage capture sees both fingers, including touches outside the scaled
  // canvas. A pinch cancels the provisional first-finger edit before zooming.
  function updateViewport(){
   const maxX=Math.max(0,(fitSize*viewport.zoom-Math.min(stage.clientWidth,fitSize))/2),maxY=Math.max(0,(fitSize*viewport.zoom-Math.min(stage.clientHeight,fitSize))/2);
   viewport.x=Math.max(-maxX,Math.min(maxX,viewport.x));viewport.y=Math.max(-maxY,Math.min(maxY,viewport.y));
   stack.style.transform=dialog.open?`translate(${viewport.x}px,${viewport.y}px) scale(${viewport.zoom})`:'';
   $('canvasZoomOutValue').textContent=Math.round(viewport.zoom*100)+'%';$('canvasZoomOut').disabled=viewport.zoom<=1;$('canvasZoomIn').disabled=viewport.zoom>=8;draw();
  }
  function zoomTo(value){const zoom=Math.max(1,Math.min(8,value)),ratio=zoom/viewport.zoom;viewport={zoom,x:viewport.x*ratio,y:viewport.y*ratio};updateViewport();}
  function pair(){const [a,b]=[...touches.values()],r=stage.getBoundingClientRect();return{x:(a.x+b.x)/2-r.left-r.width/2,y:(a.y+b.y)/2-r.top-r.height/2,distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};}
  function block(e){e.preventDefault();e.stopImmediatePropagation();}
  stage.addEventListener('pointerdown',e=>{
   if(!dialog.open||e.pointerType!=='touch')return;
   touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
   if(touches.size>=2){
    if(gesture){const layer=L.active(state.doc);if(gesture.beforeLight)Object.assign(Q.lighting(state),gesture.beforeLight);layer.dx=gesture.dx;layer.dy=gesture.dy;gesture=null;hooks.preview();}
    if(!pinch){pinch={...pair(),view:{...viewport}};pinchBlocked=true;}
    stage.setPointerCapture?.(e.pointerId);block(e);
   }else if(pinchBlocked)block(e);
  },{capture:true,passive:false});
  stage.addEventListener('pointermove',e=>{
   if(!touches.has(e.pointerId))return;touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
   if(pinch&&touches.size>=2){const p=pair(),zoom=Math.max(1,Math.min(8,pinch.view.zoom*p.distance/pinch.distance)),ratio=zoom/pinch.view.zoom;viewport={zoom,x:p.x-(pinch.x-pinch.view.x)*ratio,y:p.y-(pinch.y-pinch.view.y)*ratio};updateViewport();block(e);}else if(pinchBlocked)block(e);
  },{capture:true,passive:false});
  function endTouch(e){if(!touches.has(e.pointerId))return;touches.delete(e.pointerId);if(pinchBlocked){block(e);if(touches.size<2)pinch=null;if(!touches.size)pinchBlocked=false;}}
  stage.addEventListener('pointerup',endTouch,{capture:true,passive:false});stage.addEventListener('pointercancel',endTouch,{capture:true,passive:false});
  $('canvasZoomIn').onclick=()=>zoomTo(viewport.zoom*1.4);$('canvasZoomOut').onclick=()=>zoomTo(viewport.zoom/1.4);$('canvasZoomFit').onclick=()=>{viewport={zoom:1,x:0,y:0};updateViewport();};
  overlay.addEventListener('pointerdown',e=>{if(tool==='view'||!last||pinchBlocked)return;e.preventDefault();overlay.setPointerCapture(e.pointerId);const p=position(e),l=L.active(state.doc);gesture={tool,id:e.pointerId,start:p,px:e.clientX,py:e.clientY,dx:l.dx,dy:l.dy,beforeLight:tool==='light'?{...Q.lighting(state)}:null};if(tool==='light'){if(['free','ps2021'].includes(last.light?.model)){const config=Q.lighting(state);if(!config.freePlaced){config.freeX=(last.light.cx-l.dx*last.W)/Math.max(1,last.W-1);config.freeY=(last.light.cy-l.dy*last.H)/Math.max(1,last.H-1);config.freePlaced=true;}const hit=F.hit(last.light,p.x*last.W,p.y*last.H,22*last.W/Math.max(1,overlay.getBoundingClientRect().width));gesture.lightKind=hit||'position';if(hit==='position'){gesture.offsetX=last.light.cx-p.x*last.W;gesture.offsetY=last.light.cy-p.y*last.H;}if(hit&&hit!=='position')return;}placeLight(p);hooks.preview();}});
  overlay.addEventListener('pointermove',e=>{if(!gesture||gesture.id!==e.pointerId)return;e.preventDefault();const p=position(e);gesture.end=p;if(tool==='light'){placeLight(p);hooks.preview();}else if(tool==='move'&&L.active(state.doc).id!=='base'){const l=L.active(state.doc);l.dx=gesture.dx+p.x-gesture.start.x;l.dy=gesture.dy+p.y-gesture.start.y;hooks.preview();}else draw();});
  overlay.addEventListener('pointerup',e=>{if(!gesture||gesture.id!==e.pointerId)return;e.preventDefault();const g=gesture,p=position(e);if(g.tool==='light')placeLight(p);gesture=null;if(g.tool==='poly'&&Math.hypot(e.clientX-g.px,e.clientY-g.py)<18){const r=overlay.getBoundingClientRect(),first=draft[0];if(first&&draft.length>=3&&Math.hypot((first.x-p.x)*r.width,(first.y-p.y)*r.height)<16)closeRegion();else if(draft.length<128)draft.push(p);sync();}else if(g.tool==='rect'){if(Math.abs(g.start.x-p.x)*last.W<.1||Math.abs(g.start.y-p.y)*last.H<.1)return;L.addSelection(state.doc,[g.start,{x:p.x,y:g.start.y},p,{x:g.start.x,y:p.y}],selectionFeather(),'add');changed();}else changed();});
  overlay.addEventListener('pointercancel',()=>{gesture=null;draw();});
  function configInput(key,el){
   Q.lighting(state)[key]=el.type==='checkbox'?el.checked:el.tagName==='SELECT'?el.value:key==='freeAngle'?F.fromSourceAngle(+el.value):+el.value;
   const out=$(el.id+'Out');if(out)out.textContent=el.value+unitFor(key);hooks.preview();
  }
  for(const key of configFields){const el=$('fx_'+key);el.oninput=()=>configInput(key,el);el.onchange=()=>{el.oninput();changed();};}
  for(const [id,key]of Object.entries({...focusLightFields,...focusLightFlags})){const el=$(id);el.oninput=()=>configInput(key,el);el.onchange=()=>{el.oninput();changed();};}
  $('enablePSLight').onclick=()=>{const config=Q.lighting(state);if(config.lightModel==='ps2021')config.lightOn=!config.lightOn;else{config.lightModel='ps2021';config.lightOn=true;}changed();};
  $('psBumpPreset').onclick=()=>{const config=Q.lighting(state);Object.assign(config,{lightModel:'ps2021',lightOn:true,lightStrength:100,highlightStrength:45,lightEl:30,psHeight:15,psWhiteHigh:true,psGloss:0,psMaterial:20,psExposure:-10,psAmbience:20,psHotspot:50,psBumpSoft:.75});if(config.texChan==='none')config.texChan='r';changed();};
  $('psOpenLight').onclick=()=>{if(Q.lighting(state).lightModel!=='ps2021')Q.lighting(state).lightModel='ps2021';setTool('light');changed();};
  for(const [id,key]of [['psTopChannel','texChan'],['focusPSChannel','texChan'],['psTopElevation','lightEl'],['psTopStrength','lightStrength'],['psTopHighlight','highlightStrength'],['focusPSWhiteHigh','psWhiteHigh']]){$(id).oninput=()=>configInput(key,$(id));$(id).onchange=()=>{$(id).oninput();changed();};}
  for(const key of ['coverOn','coverMode','coverOpacity','coverScale']){const el=$(key);el.oninput=()=>{const p=Q.lighting(state);p[key]=key==='coverOn'?el.checked:key==='coverMode'?el.value:+el.value;if(key==='coverOpacity'||key==='coverScale')$(key+'Out').textContent=p[key]+'%';hooks.preview();};el.onchange=()=>{el.oninput();changed();};}
  function addPaint(kind){try{if(!paintEnabled())throw new Error('请先在页面底部的剩余功能中开启选区覆盖');if(draft.length&&!closeRegion())throw new Error('至少点击三个点，再闭合选区');if(!last)throw new Error('请先导入素材');global.TNOTonePaint.create(state,last,kind);$('previewLayerOnly').checked=false;tool='view';changed();}catch(e){note(e.message);}}
  for(const pre of ['paint','focusPaint']){
   $(pre+'Select').onclick=()=>setTool('poly');$(pre+'Highlight').onclick=()=>addPaint('highlight');$(pre+'Shadow').onclick=()=>addPaint('shadow');
   for(const [name,key]of Object.entries({Mode:'paintMode',Color:'paintColor',Opacity:'paintOpacity',Blur:'paintBlur',Feather:'paintFeather',Aware:'paintAware'})){
    const el=$(pre+name);el.oninput=()=>{const c=Q.lighting(state);c[key]=name==='Aware'?el.checked:['Mode','Color'].includes(name)?el.value:+el.value;if(name==='Opacity'&&L.active(state.doc).toneLayer)L.active(state.doc).opacity=c[key]/100;for(const other of ['paint','focusPaint']){if(name==='Aware')$(other+name).checked=c[key];else $(other+name).value=el.value;const out=$(other+name+'Out');if(out)out.textContent=el.value+(name==='Opacity'?'%':' px');}hooks.preview();};el.onchange=()=>{el.oninput();changed();};
   }
  }
  $('paintSavePreset').onclick=()=> $('saveSettings').click();
  $('coverSavePreset').onclick=()=> $('saveSettings').click();
  $('showPSHeight').onchange=()=>sync();
  $('focusLightModel').onchange=()=>{const el=$('fx_lightModel');el.value=$('focusLightModel').value;el.onchange();};
  for(const [id,[key,mult]]of Object.entries(styleFields)){const el=$('fx_'+id);el.oninput=()=>{const active=L.active(state.doc);if(active.softLayer&&id.startsWith('glow'))return;L.setStyle(state.doc,state.base,'fxEnabled',true);L.setStyle(state.doc,state.base,key,el.type==='checkbox'?el.checked:+el.value/mult);const out=$(el.id+'Out');if(out)out.textContent=el.value;hooks.preview();};el.onchange=()=>{el.oninput();changed();};}
  $('fx_glowKind').onchange=()=>{const l=L.active(state.doc);if(l.softLayer)return;const p=l.styles||state.base;p.glowKind=$('fx_glowKind').value;p.glowSize=p.glowKind==='edge'?4:p.glowKind==='ps'?21:10;p.glowOp=p.glowKind==='edge'?.85:p.glowKind==='ps'?.52:.55;changed();};
  $('blackGlowQuick').onclick=()=>{const p=Q.activeParams(state);if(Q.setBlackGlow(state,!(p.fxEnabled&&p.glowOn)))changed();};$('resetPSDGlow').onclick=()=>{if(Q.setBlackGlow(state,true,true))changed();};$('quickGlowBackdrop').onclick=()=> $('toggleBackdrop').click();
  for(const [id,key,mult]of [['quickGlowSize','glowWidth',1],['quickGlowSpread','glowSpread',1],['quickGlowOp','glowOp',100]]){$(id).oninput=()=>{if(L.active(state.doc).softLayer)return;const value=+$(id).value;L.setStyle(state.doc,state.base,'fxEnabled',true);L.setStyle(state.doc,state.base,'glowOn',true);L.setStyle(state.doc,state.base,key,value/mult);$('fx_'+key).value=value;$(id+'Out').textContent=value+(key==='glowWidth'?' px':'%');hooks.preview();};$(id).onchange=()=>{$(id).oninput();changed();};}
  document.querySelectorAll('[data-ipv-tool]').forEach(b=>b.onclick=()=>setTool(b.dataset.ipvTool));for(const id of ['closeRegion','focusCloseRegion'])$(id).onclick=closeRegion;for(const id of ['copyRegion','focusCopy'])$(id).onclick=()=>act('copy');for(const id of ['softenRegion','focusSoften'])$(id).onclick=()=>act('soft');
  for(const id of ['allRegion','focusAll'])$(id).onclick=selectAll;
  for(const id of ['clearRegion','focusClear'])$(id).onclick=()=>{draft=[];state.doc.selection=null;changed();};for(const id of ['undoPoint','focusUndoPoint'])$(id).onclick=()=>{if(draft.length){draft.pop();sync();}else{const regions=L.contours(state.doc.selection).slice(0,-1);state.doc.selection=regions.length?{regions,points:regions[0],feather:state.doc.selection.feather}:null;changed();}};
  $('copyAppearance').onchange=()=>sync();$('quickLayerEditLight').onclick=()=>setTool('light');$('duplicateEditLayer').onclick=()=>act('duplicate');$('deleteEditLayer').onclick=()=>{if(L.remove(state.doc))changed();};$('raiseEditLayer').onclick=()=>{if(L.reorder(state.doc,1))changed();};$('lowerEditLayer').onclick=()=>{if(L.reorder(state.doc,-1))changed();};$('resetLayerPosition').onclick=()=>{const l=L.active(state.doc);l.dx=l.dy=0;changed();};
  $('layerName').onchange=()=>{L.active(state.doc).name=$('layerName').value.trim().slice(0,40)||'图层';changed();};$('layerOpacity').oninput=()=>{L.active(state.doc).opacity=+$('layerOpacity').value/100;if(L.active(state.doc).toneLayer)Q.lighting(state).paintOpacity=+$('layerOpacity').value;$('layerOpacityOut').textContent=$('layerOpacity').value+'%';hooks.preview();};$('layerOpacity').onchange=changed;$('previewLayerOnly').onchange=()=>{sync();hooks.preview();};$('showAllLayers').onclick=()=>{$('previewLayerOnly').checked=false;sync();hooks.preview();};$('focusLayerSelect').onchange=()=>{state.doc.activeId=$('focusLayerSelect').value;changed();};
  for(const [id,other,key,mult]of [['localSoftness','focusSoftness','softness',100],['localFeather','focusFeather','edgeFeather',1],['focusSoftness','localSoftness','softness',100],['focusFeather','localFeather','edgeFeather',1]]){$(id).oninput=()=>{$(other).value=$(id).value;const l=L.active(state.doc);if(l.softLayer){l[key]=+$(id).value/mult;hooks.preview();}$('localSoftnessOut').textContent=$('localSoftness').value+'%';$('localFeatherOut').textContent=$('localFeather').value+'px';};$(id).onchange=()=>{if(L.active(state.doc).softLayer)changed();};}
  $('toggleBackdrop').onclick=()=>{const light=document.querySelector('.canvases').classList.toggle('light-backdrop');$('materialEditorStage').classList.toggle('light-backdrop',light);$('toggleBackdrop').textContent=$('quickGlowBackdrop').textContent=light?'返回黑底':'浅底检查';};
  function fitLight(){const config=Q.lighting(state);if(config.lightModel!=='traditional'&&last){const bb=global.TNOEngine.math.bboxOf(L.alphaFor(L.active(state.doc),last),last.W,last.H,.02);F.fit(config,{...last,bb});}else{config.spotX=.25;config.spotY=.22;}setTool('light');changed();}
  $('lightHome').onclick=fitLight;$('focusFitLight').onclick=fitLight;$('editLight').onclick=()=>setTool('light');
  function fit(){if(!dialog.open){draw();return;}fitSize=Math.max(60,Math.min(stage.clientWidth-10,stage.clientHeight-10,650));stack.style.width=fitSize+'px';updateViewport();}
  function openEditor(selectTool=true){if(dialog.open)return;home={parent:stack.parentNode,next:stack.nextSibling};oldOverflow=document.body.style.overflow;oldScroll=window.scrollY;viewport={zoom:1,x:0,y:0};touches.clear();pinch=null;pinchBlocked=false;dialog.showModal();stage.append(stack);document.body.style.overflow='hidden';if(selectTool&&tool==='view')tool='poly';fit();sync();}
  $('openMaterialEditor').onclick=()=>openEditor();
  $('closeMaterialEditor').onclick=()=>{if(draft.length>=3)closeRegion();dialog.close();};dialog.addEventListener('close',()=>{if(home){home.parent.insertBefore(stack,home.next);home=null;}stack.style.width='';stack.style.transform='';touches.clear();pinch=null;pinchBlocked=false;gesture=null;tool='view';document.body.style.overflow=oldOverflow;window.scrollTo?.(0,oldScroll);sync();});window.addEventListener('resize',fit);
  sync();
  return{ready,state,getPreset:()=>Q.preset(state),applyPreset:(p,shadow)=>{Q.applyPreset(state,p,shadow);sync();},getHistory:()=>Q.history(state),restore:h=>{Q.restore(state,h);draft=[];gesture=null;sync();},resetDocument:()=>{$('previewLayerOnly').checked=false;state.doc=L.create();state.config.coverOn=false;for(const k of ['lookupOn','lookupId','lookupMode','lookupOpacity'])state.config[k]=C.DEFAULTS[k];draft=[];gesture=null;lastGlowImage=null;sync();},clearSelection:()=>{draft=[];state.doc.selection=null;sync();},reset:()=>{Q.applyPreset(state,C.DEFAULTS);sync();},render:(image,raw,contrast,options={})=>{const r=Q.render(state,image,raw,resources,contrast,false,options);r.isolatedPreview=$('previewLayerOnly').checked;r.activeOpacity=L.active(state.doc).toneLayer?1:L.active(state.doc).opacity;last=r.frame;lastSurface=r.activeSurface;lastGlowImage=r.activeImage;sync();return r;},getFrame:()=>last};
 }
 global.TNOIPVEditor={create};
})(typeof window!=='undefined'?window:globalThis);
