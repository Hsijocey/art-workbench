/* Native IPV pixels are processed once. Masks copy that same content; the PS
   circle field, independent gradient and fixed pattern are applied afterwards. */
(function(global){
 'use strict';
 const E=global.TNOEngine,S=global.TNOStyles,L=global.TNOLayers,W=global.TNOIPVWorker,C=global.TNOIPVConfig,F=global.TNOFreeLight,clamp=v=>Math.max(0,Math.min(1,v));
 const metalCache=new Map();
 function metal(values,A,width,height,scale,p,resources){
  if(!p.fxEnabled||!p.patOn||!p.patOp||!resources.patterns?.s2)return;
  const key=[width,height,scale,p.patScale].join(':');let pattern=metalCache.get(key);
  if(!pattern){
   // Integrate nine samples of the SAME fixed PSD pattern per final pixel.
   // Otherwise a subpixel steel texture would alias back into 25px portraits.
   const f=3,ww=width*f,hh=height*f,field=new Float32Array(ww*hh).fill(.5),alpha=new Float32Array(field.length).fill(1);
   S.patternOverlay(field,alpha,ww,hh,scale*f,{...p,patOp:1},resources);pattern=new Float32Array(width*height);
   for(let y=0;y<height;y++)for(let x=0;x<width;x++){let sum=0;for(let dy=0;dy<f;dy++)for(let dx=0;dx<f;dx++)sum+=field[(y*f+dy)*ww+x*f+dx];pattern[y*width+x]=sum/(f*f);}metalCache.set(key,pattern);while(metalCache.size>8)metalCache.delete(metalCache.keys().next().value);
  }
  for(let i=0;i<values.length;i++){const v=values[i],s=pattern[i],mixed=v<.5?2*v*s:1-2*(1-v)*(1-s);values[i]+=(mixed-v)*p.patOp;}
 }
 function styles(p){return {...S.DEFAULTS,fxEnabled:true,bevel:false,gradOn:false,shadowOn:false,patOn:p.patOn,patOp:p.patOp/100,patScale:p.patScale,glowOn:p.glowOn,glowOp:p.glowOp/100,glowSize:p.glowSize,glowWidth:p.glowWidth??.8,glowSpread:p.glowSpread??0,glowKind:p.glowKind};}
 function create(){return{config:{...C.DEFAULTS},base:styles(C.DEFAULTS),doc:L.create()};}
 function activeParams(state){const p=L.params(state.doc,state.base);return{...p,glowWidth:Number.isFinite(p.glowWidth)?p.glowWidth:(p.glowSize===0?0:.8)};}
 function setBlackGlow(state,on=true,reset=false){const layer=L.active(state.doc);if(layer.softLayer)return false;const p=layer.styles||state.base;if(on&&reset)Object.assign(p,{glowKind:'ps',glowOp:.92,glowSize:S.DEFAULTS.glowSize,glowSpread:0,glowWidth:.8});Object.assign(p,{fxEnabled:true,glowOn:on});return true;}
 // Base settings are retained for new documents. Every copied layer owns a
 // snapshot, including legacy history layers first opened in this version.
 function lighting(state,layer=L.active(state.doc)){return layer.id==='base'?state.config:(layer.lighting||(layer.lighting={...state.config}));}
 function preset(state){const p=activeParams(state);return{...lighting(state),patOn:!!(p.fxEnabled&&p.patOn),patOp:+(p.patOp*100).toFixed(6),patScale:p.patScale,glowOn:!!(p.fxEnabled&&p.glowOn),glowOp:+(p.glowOp*100).toFixed(6),glowSize:p.glowSize,glowWidth:p.glowWidth??.8,glowSpread:p.glowSpread??0,glowKind:p.glowKind||'ipv'};}
 function copy(state,frame,kind,amount=.5,feather=1.2,withEffects=true,autoLight=false){
  const original=L.active(state.doc),source=activeParams(state),config={...lighting(state)},wasLit=config.lightOn,layer=kind==='soft'?L.softenSelection(state.doc,frame,state.base,amount,feather):kind==='duplicate'?L.duplicate(state.doc,frame,state.base,withEffects):L.copySelection(state.doc,frame,state.base,withEffects);
  if(original.toneLayer){layer.toneLayer=true;layer.toneSource=original.toneSource;layer.lighting=config;config.paintOpacity=Math.round(layer.opacity*100);return layer;}
  layer.styles.glowKind=source.glowKind||'ipv';layer.styles.glowWidth=source.glowWidth;layer.lighting=config;
  if(!withEffects&&kind!=='soft'){config.lightOn=false;config.gradOn=false;config.coverOn=false;config.lookupOn=false;}
  else if(autoLight&&kind!=='soft'){
   config.lightOn=true;config.gradOn=true;
   if(config.lightStrength<=0)config.lightStrength=C.DEFAULTS.lightStrength;
   if(config.gradOp<=0)config.gradOp=C.DEFAULTS.gradOp;
   const bb=E.math.bboxOf(L.alphaFor(layer,frame),frame.W,frame.H,.02);
   if(bb){
    const traditional=config.lightModel==='traditional',x=(traditional?config.spotX:config.freeX)*(frame.W-1),y=(traditional?config.spotY:config.freeY)*(frame.H-1),outside=x<bb.x0||x>bb.x1||y<bb.y0||y>bb.y1;
    if(!wasLit||outside||(!traditional&&!config.freePlaced)){
     if(traditional){config.spotX=(bb.x0+(bb.x1-bb.x0)*.35)/Math.max(1,frame.W-1);config.spotY=(bb.y0+(bb.y1-bb.y0)*.28)/Math.max(1,frame.H-1);}
     else{const geometry={freeAngle:config.freeAngle,freeWidth:config.freeWidth,freeHeight:config.freeHeight};F.fit(config,{...frame,bb});Object.assign(config,geometry);}
    }
   }
  }
  return layer;
 }
 function applyPreset(state,p,legacyShadow=false){const clean=C.clean(p),config={...(clean||C.DEFAULTS)},layer=L.active(state.doc);if(!clean){config.glowOn=!!legacyShadow;if(legacyShadow)Object.assign(config,{glowKind:'ipv',glowOp:55,glowSize:10});}if(layer.id==='base'){state.config=config;state.base=styles(config);}else{layer.lighting=config;layer.styles=styles(config);}}
 function history(state){return{config:{...state.config},base:{...state.base},doc:{activeId:state.doc.activeId,sequence:state.doc.sequence,selection:L.cloneSelection(state.doc.selection),layers:state.doc.layers.map(l=>Object.fromEntries(Object.entries(l).filter(([k])=>!['preview','scaled','feathered'].includes(k)).map(([k,v])=>[k,k==='mask'&&v?Array.from(v):['lighting','styles','anchor'].includes(k)&&v?{...v}:v])))}};}
 function restore(state,h){if(!h?.doc)return;state.config=C.clean(h.config)||{...C.DEFAULTS,...h.config};state.base={...h.base};state.doc={...h.doc,layers:h.doc.layers.map(l=>({...l,lighting:l.id==='base'?undefined:C.clean(l.lighting||h.config)||{...state.config},styles:l.styles?{...l.styles}:null,mask:l.mask?Float32Array.from(l.mask):null}))};}
 function prepare(image,raw,config,alpha=null){
  const im=E.fromImageData(image),source=E.fromImageData(raw),{w:W,h:H}=im,A=alpha||im.a,bb=E.math.bboxOf(A,W,H,.02),N=W*H,G=new Float32Array(N),height=new Float32Array(N);
  // A selection changes the light's bounds, never the original height texture.
  for(let i=0;i<N;i++){G[i]=.3*source.r[i]+.59*source.g[i]+.11*source.b[i];if(config.texChan!=='none')height[i]=source[config.texChan][i]*im.a[i];}
  const params={lightMode:'manual',lightAz:135,lightEl:config.lightEl,spotX:config.spotX*(W-1),spotY:config.spotY*(H-1),spotSize:config.spotSize,texHeight:config.texHeight,light:config.lightOn?config.lightStrength/100:0,highlightStrength:config.highlightStrength/100,highlightSoftness:config.highlightSoftness/100,rimSoftness:0};
  const sc=bb?(bb.y1-bb.y0)/64:1,field=bb&&config.lightModel==='traditional'?E.lightField(G,height,A,W,H,bb,sc,params):{lum:new Float32Array(N).fill(1),info:null};
  const spotWeight=new Float32Array(N).fill(1),backMask=new Float32Array(N);
  if(bb&&field.info&&config.spotShadowOn){
   const l=field.info,cx=(bb.x0+bb.x1)/2,cy=(bb.y0+bb.y1)/2;let ux=l.cx-cx,uy=l.cy-cy,len=Math.hypot(ux,uy);if(len<1e-5){ux=Math.cos(l.az*Math.PI/180);uy=-Math.sin(l.az*Math.PI/180);}else{ux/=len;uy/=len;}
   const span=Math.max(1,(Math.abs((bb.x1-bb.x0)*ux)+Math.abs((bb.y1-bb.y0)*uy))*(config.spotShadowRange??100)/100),radius=Math.max(1,l.r*.8),smooth=(lo,hi,v)=>{const t=clamp((v-lo)/(hi-lo));return t*t*(3-2*t);};
   for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=y*W+x,distance=Math.hypot(x-l.cx,y-l.cy)/radius,opposite=clamp(.5-((x+.5-cx)*ux+(y+.5-cy)*uy)/span);spotWeight[i]=Math.exp(-.5*distance*distance);backMask[i]=smooth(.15,.95,opposite)*smooth(.25,1.3,distance);}
  }
  const frame={W,H,A,bb,sc,im,raw:source,height,lum:field.lum,light:field.info,params,spotWeight,backMask};return config.lightModel==='ps2021'?global.TNOPSChannelLight.prepare(frame,config):config.lightModel==='free'?F.prepare(frame,config):frame;
 }
 function render(state,image,raw,resources={},contrast=0,onlyActive=false,options={}){
  const frame=prepare(image,raw,state.config),{W:width,H:height,A,im,sc}=frame,N=A.length,out=E.makeImg(width,height);
  const remaining=options.remainingEffects||{};
  let activeImage=null,activeLight=null,activeSurface=null;
  for(const layer of state.doc.layers){
   if(layer.softLayer&&remaining.soften===false){const empty=E.makeImg(width,height);layer.preview=E.toImageData(empty);if(layer.id===state.doc.activeId){activeImage=empty;activeSurface=frame;activeLight=null;}continue;}
   if(layer.toneLayer){
    const config=lighting(state,layer),paint=remaining.paint===false?E.makeImg(width,height):global.TNOTonePaint.render(layer,frame,config);layer.preview=E.toImageData(paint);
    if(layer.id===state.doc.activeId){const preview=E.makeImg(width,height);for(const k of ['r','g','b'])preview[k]=paint[k];preview.a=Float32Array.from(paint.a,a=>a*layer.opacity);activeImage=preview;activeLight=null;activeSurface=frame;}
    if(layer.visible&&!onlyActive)global.TNOTonePaint.composite(out,paint,layer.opacity,config.paintMode);
    else if(onlyActive&&layer.id===state.doc.activeId){for(const k of ['r','g','b'])out[k]=paint[k];out.a=Float32Array.from(paint.a,a=>a*layer.opacity);}
    continue;
   }
   if(!layer.visible&&layer.id!==state.doc.activeId&&!onlyActive)continue;const p=L.params({...state.doc,activeId:layer.id},state.base),alpha=L.alphaFor(remaining.soften===false?{...layer,edgeFeather:0}:layer,frame),config=lighting(state,layer),field=layer.id==='base'?frame:prepare(image,raw,config,alpha),channels=[],edgeField=options.edgeRelief?.on?global.TNOEdgeRelief.field(alpha,width,height,options.edgeRelief):null,colorLight=options.materialMode==='flag'&&config.lightModel==='free'&&config.lightOn;
   for(const key of ['r','g','b']){
    let values=Float32Array.from(im[key]);
    if(remaining.soften!==false&&layer.softness>0){const t=clamp(layer.softness),blurred=E.math.blurNorm(values,A,width,height,Math.max(.45,(.6+1.3*t)*sc));for(let i=0;i<N;i++)values[i]+=(blurred[i]-values[i])*t;}
    if(contrast){const power=Math.pow(2,Math.max(-100,Math.min(100,contrast))/75);for(let i=0;i<N;i++){const v=clamp(values[i]),a=Math.pow(v,power),b=Math.pow(1-v,power);values[i]=a/(a+b);}}
    metal(values,alpha,width,height,sc,p,resources);
    if(config.coverOn)global.TNOUserPattern.apply(values,alpha,width,height,field.bb,config);
    if(edgeField)global.TNOEdgeRelief.applyChannel(values,edgeField);
    if(config.lightModel==='ps2021'){if(config.lightOn)for(let i=0;i<N;i++)values[i]=global.TNOPSChannelLight.apply(values[i],i,config,field);}
    else if(config.lightModel==='free'){if(config.lightOn&&!colorLight)for(let i=0;i<N;i++)values[i]=F.apply(values[i],.3*field.raw.r[i]+.59*field.raw.g[i]+.11*field.raw.b[i],i,config,field);}
    else if(config.lightOn)for(let i=0;i<N;i++){
     const base=values[i],lit=E.applyLight(base,field.lum[i],field.params);
     values[i]=config.spotShadowOn?(base+(lit-base)*(lit>base?field.spotWeight[i]:1))*(1-(config.spotShadowDepth??65)/100*field.backMask[i]):lit;
    }
    // Use the SAME PSD colour + alpha stops and layer-centred extent as PS.
    // Keep this after lighting: no fill, highlight or max(shadow) can erase it.
    if(!colorLight)S.followGradient(values,alpha,width,height,{fxEnabled:true,gradOn:config.gradOn,gradFollow:true,gradOp:config.gradOp/100,gradScale:config.gradScale},field.light);
    channels.push(values);
   }
   if(colorLight){
    // The portrait light's shared white ceiling is suitable for its grayscale
    // recipe, but adding it separately to RGB washes dark coloured cloth gray.
    // Evaluate the SAME field/relief once on the current RGB peak, then scale
    // all channels together. Zero albedo stays black; colourKeep=0 stays gray.
    // Use the styled RGB (after user patterns), never restore raw source colour.
    for(let i=0;i<N;i++){
     const peak=Math.max(channels[0][i],channels[1][i],channels[2][i]),source=.3*field.raw.r[i]+.59*field.raw.g[i]+.11*field.raw.b[i],lit=F.apply(peak,source,i,config,field),gain=peak>1e-8?lit/peak:0;
     for(const values of channels)values[i]*=gain;
    }
    for(const values of channels)S.followGradient(values,alpha,width,height,{fxEnabled:true,gradOn:config.gradOn,gradFollow:true,gradOp:config.gradOp/100,gradScale:config.gradScale},field.light);
   }
   // One compact, zero-offset black glow behind this material. Colour lookup
   // grades the material first; it must not lift the external black into grey.
   const widthPx=Number.isFinite(p.glowWidth)?p.glowWidth:(p.glowSize===0?0:.8),external=p.fxEnabled&&p.glowOn&&!layer.softLayer&&p.glowOp>0&&widthPx>0,halo=external?S.compactGlow(alpha,width,height,widthPx,p.glowSpread??0):null;
   const rendered=E.makeImg(width,height);
   for(let i=0;i<N;i++){rendered.a[i]=alpha[i];for(let k=0;k<3;k++)rendered[['r','g','b'][k]][i]=clamp(channels[k][i]);}
   if(config.lookupOn)global.TNOColorLookup.applyFloat(rendered,config);
   for(let i=0;i<N;i++){const a=alpha[i],oa=halo?clamp(a+halo[i]*p.glowOp*(1-a)):a;rendered.a[i]=oa;for(const k of ['r','g','b'])rendered[k][i]=oa>1e-8?rendered[k][i]*a/oa:0;}
   const dx=layer.dx*width,dy=layer.dy*height,shifted=E.makeImg(width,height);
   if(dx||dy){for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=y*width+x;shifted.a[i]=S.sample(rendered.a,width,height,x-dx,y-dy);}for(const key of ['r','g','b']){const pm=Float32Array.from(rendered[key],(v,i)=>v*rendered.a[i]);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=y*width+x;shifted[key][i]=shifted.a[i]>1e-8?S.sample(pm,width,height,x-dx,y-dy)/shifted.a[i]:0;}}}else for(const key of ['r','g','b','a'])shifted[key]=rendered[key];
   layer.preview=E.toImageData(shifted);if(layer.id===state.doc.activeId){activeImage=shifted;activeSurface=field;const l=field.light;activeLight=l?{...l,cx:l.cx+dx,cy:l.cy+dy,hx:l.hx+dx,hy:l.hy+dy}:null;}
   if((onlyActive?layer.id===state.doc.activeId:layer.visible)&&layer.opacity>0)for(let i=0;i<N;i++){const a=shifted.a[i]*layer.opacity,old=out.a[i],oa=a+old*(1-a);for(const key of ['r','g','b'])out[key][i]=oa>1e-8?(shifted[key][i]*a+out[key][i]*old*(1-a))/oa:0;out.a[i]=oa;}
  }
  return{image:E.toImageData(out),activeImage:activeImage?E.toImageData(activeImage):null,activeSurface,frame:{...frame,light:activeLight}};
 }
 global.TNOIPVEdit={create,styles,activeParams,setBlackGlow,lighting,preset,copy,applyPreset,history,restore,prepare,render};
})(typeof window!=='undefined'?window:globalThis);
