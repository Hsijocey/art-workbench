/* Editable, alpha-locked selection paint. It never reprocesses the material. */
(function(g){
 'use strict';
 const E=g.TNOEngine,S=g.TNOStyles,L=g.TNOLayers,clamp=v=>Math.max(0,Math.min(1,v));
 function blend(b,s,mode){
  if(mode==='overlay')return b<=.5?2*b*s:1-2*(1-b)*(1-s);
  if(mode==='hard-light')return s<=.5?2*b*s:1-2*(1-b)*(1-s);
  if(mode==='soft-light'){const d=b<=.25?((16*b-12)*b+4)*b:Math.sqrt(b);return s<=.5?b-(1-2*s)*b*(1-b):b+(2*s-1)*(d-b);}
  return s;
 }
 function create(state,frame,kind){
  const Q=g.TNOIPVEdit,source=L.active(state.doc),p={...Q.lighting(state)},layer=L.copySelection(state.doc,frame,state.base,false,{feather:0});
  layer.name=(kind==='shadow'?'阴影覆盖 ':'高光覆盖 ')+state.doc.sequence;
  layer.toneLayer=true;layer.toneSource=source.toneSource||source.id;layer.softLayer=false;layer.softness=0;layer.opacity=0;layer.edgeFeather=0;
  layer.lighting={...p,lightOn:false,gradOn:false,coverOn:false,paintKind:kind,paintColor:p.paintKind===kind?p.paintColor:kind==='shadow'?'#000000':'#ffffff',paintOpacity:0};
  return layer;
 }
 function render(layer,frame,config){
  const {W,H,A}=frame,N=A.length,mask=L.layerMask({...layer,edgeFeather:0},W,H,frame.bb)||new Float32Array(N).fill(1),scale=layer.anchor?(frame.bb.y1-frame.bb.y0)/Math.max(1,layer.anchor.y1-layer.anchor.y0):1;
  let field=Float32Array.from(mask);
  // Feather fades inward; Gaussian blur spreads the resulting paint outward.
  if(config.paintFeather>0){const d=S.distance(mask,W,H),radius=config.paintFeather*scale;for(let i=0;i<N;i++){const t=clamp((d[i]-.5)/Math.max(.01,radius));field[i]*=t*t*(3-2*t);}}
  if(config.paintAware){
   const gray=Float32Array.from(A,(_,i)=>.3*frame.raw.r[i]+.59*frame.raw.g[i]+.11*frame.raw.b[i]),soft=E.math.blurNorm(gray,A,W,H,.65*scale),samples=[];
   for(let i=0;i<N;i++)if(mask[i]*A[i]>.05)samples.push(soft[i]);samples.sort((a,b)=>a-b);
   const low=samples[Math.floor(samples.length*.05)]??0,high=samples[Math.floor(samples.length*.95)]??1;
   for(let i=0;i<N;i++){const t=high-low>.02?clamp((soft[i]-low)/(high-low)):.5;field[i]*=.2+.8*(config.paintKind==='shadow'?1-t:t);}
  }
  if(config.paintBlur>0)field=S.blur(field,W,H,config.paintBlur*scale);
  const out=E.makeImg(W,H);out.coverage=new Float32Array(N);const rgb=[1,3,5].map(i=>parseInt(config.paintColor.slice(i,i+2),16)/255),dx=layer.dx*W,dy=layer.dy*H;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=y*W+x,sx=x-dx,sy=y-dy;out.coverage[i]=clamp(S.sample(field,W,H,sx,sy));out.a[i]=out.coverage[i]*clamp(S.sample(A,W,H,sx,sy));for(let c=0;c<3;c++)out[['r','g','b'][c]][i]=rgb[c];}
  return out;
 }
 function composite(out,paint,opacity,mode){
  for(let i=0;i<out.a.length;i++){if(!out.a[i])continue;const a=paint.a[i]>0?clamp(paint.coverage[i]*opacity):0;if(!a)continue;for(const k of ['r','g','b'])out[k][i]+=(blend(out[k][i],paint[k][i],mode)-out[k][i])*a;}
 }
 g.TNOTonePaint={blend,create,render,composite};
})(typeof window!=='undefined'?window:globalThis);
