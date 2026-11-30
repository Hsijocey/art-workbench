/* Independent, source-supported relighting. The traditional PS field is kept
   separately; these controls emulate its on-canvas interaction, not its kernel. */
(function(global){
 'use strict';
 const E=global.TNOEngine,clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v)),rad=Math.PI/180;
 const DEFAULTS={lightModel:'free',freeX:.4,freeY:.4,freeWidth:1.5,freeHeight:1.25,freeAngle:45,freeFeather:75,freeFill:35,freePlaced:false};
 const smooth=(lo,hi,v)=>{const t=clamp((v-lo)/(hi-lo));return t*t*(3-2*t);};
 function fit(config,frame){const {bb,W,H}=frame;if(!bb)return;Object.assign(config,{freeX:(bb.x0+(bb.x1-bb.x0)*.35)/Math.max(1,W-1),freeY:(bb.y0+(bb.y1-bb.y0)*.28)/Math.max(1,H-1),freeWidth:1.5,freeHeight:1.25,freeAngle:45,freePlaced:true});}
 function prepare(frame,p){
  const {W,H,A,bb,sc,raw,im}=frame,N=W*H,span=bb?Math.max(bb.x1-bb.x0,bb.y1-bb.y0):Math.min(W,H);
  if(bb&&!p.freePlaced){p={...p};fit(p,frame);}
  const cx=p.freeX*(W-1),cy=p.freeY*(H-1),rx=Math.max(1,span*p.freeWidth/2),ry=Math.max(1,span*p.freeHeight/2),angle=p.freeAngle*rad,ux=Math.cos(angle),uy=Math.sin(angle),weight=new Float32Array(N),backMask=new Float32Array(N),relief=new Float32Array(N).fill(1);
  const extent=Math.max(1,bb?(Math.abs((bb.x1-bb.x0)*ux)+Math.abs((bb.y1-bb.y0)*uy)):span),inner=1-.95*p.freeFeather/100,depthRange=Math.max(.25,p.spotShadowRange/100);
  // Derive relief only from the original texture, with normalized alpha at the
  // silhouette. A copied selection never creates a new artificial height cliff.
  const tex=p.texHeight>0&&p.texChan!=='none'?E.math.blurNorm(raw[p.texChan],im.a,W,H,Math.max(.55,.8*sc)):null;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const i=y*W+x,dx=x+.5-cx,dy=y+.5-cy,r=Math.hypot((dx*ux+dy*uy)/rx,(-dx*uy+dy*ux)/ry),along=(dx*ux+dy*uy)/extent;
   weight[i]=1-smooth(inner,1,r);
   backMask[i]=smooth(-.05,.85,along/depthRange)*(1-.8*weight[i]);
   if(tex){const gx=x>0&&x<W-1?((tex[i+1]-tex[i])*im.a[i+1]+(tex[i]-tex[i-1])*im.a[i-1])/2:0,gy=y>0&&y<H-1?((tex[i+W]-tex[i])*im.a[i+W]+(tex[i]-tex[i-W])*im.a[i-W])/2:0;relief[i]=clamp(1+(gx*ux+gy*uy)*p.texHeight*12*sc,.5,1.5);}
  }
  return{...frame,weight,backMask,relief,light:{model:'free',cx,cy,rx,ry,angle,span,r:Math.max(rx,ry),hx:cx+ux*rx,hy:cy+uy*rx}};
 }
 function apply(base,source,i,p,f){
  const strength=p.lightOn?p.lightStrength/100:0;
  // Only the light's own falloff belongs here. The independent PSD gradient
  // runs afterwards in the compositor so fill/highlights cannot cancel it.
  const shadow=strength>0&&p.spotShadowOn?f.backMask[i]*p.spotShadowDepth/100*.7:0;
  let v=base*(1-shadow);
  if(strength>0){
   const support=clamp(source),fill=clamp(p.freeFill/100*strength)*(.35+.65*f.weight[i]);
   v+=(Math.max(v,support*.72*(1-shadow*.35))-v)*fill;
   const response=.12+.88*Math.sqrt(support),energy=strength*(.42+.28*p.highlightStrength/100)*f.weight[i]*response*f.relief[i],ceiling=Math.max(base,.94-.04*p.highlightSoftness/100);
   v+=(ceiling-v)*(1-Math.exp(-energy));
  }
  return clamp(v);
 }
 // Keep the stored beam angle for old presets; expose the opposite, incoming
 // source direction to the user. This changes the control, never the shader.
 const oppositeAngle=a=>a>=0?a-180:a+180;
 function handles(l){return[{kind:'position',x:l.cx,y:l.cy},{kind:'axis',x:2*l.cx-l.hx,y:2*l.cy-l.hy},{kind:'width',x:l.cx-Math.sin(l.angle)*l.ry,y:l.cy+Math.cos(l.angle)*l.ry}];}
 function hit(l,x,y,radius){let found=null,best=radius;for(const h of handles(l)){const d=Math.hypot(x-h.x,y-h.y);if(d<best){best=d;found=h.kind;}}return found;}
 function drag(p,frame,kind,x,y){
  if(kind==='position'){p.freeX=clamp(x/Math.max(1,frame.W-1),-1,2);p.freeY=clamp(y/Math.max(1,frame.H-1),-1,2);}
  else{const span=Math.max(1,frame.light?.span||(frame.bb?Math.max(frame.bb.x1-frame.bb.x0,frame.bb.y1-frame.bb.y0):Math.min(frame.W,frame.H))),dx=x-p.freeX*(frame.W-1),dy=y-p.freeY*(frame.H-1);if(kind==='axis'){p.freeWidth=clamp(2*Math.hypot(dx,dy)/span,.2,4);p.freeAngle=Math.atan2(-dy,-dx)/rad;}else p.freeHeight=clamp(2*Math.abs(-dx*Math.sin(p.freeAngle*rad)+dy*Math.cos(p.freeAngle*rad))/span,.2,4);}
  p.freePlaced=true;
 }
 global.TNOFreeLight={DEFAULTS,fit,prepare,apply,handles,hit,drag,toSourceAngle:oppositeAngle,fromSourceAngle:oppositeAngle};
})(typeof window!=='undefined'?window:globalThis);
