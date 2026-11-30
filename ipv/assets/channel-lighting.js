/* PS-style channel lighting. Public control semantics, independent CPU kernel.
   This is not Adobe's proprietary Photoshop 2021 filter implementation. */
(function(global){
 'use strict';
 const E=global.TNOEngine,F=global.TNOFreeLight,clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
 const DEFAULTS={psHeight:0,psWhiteHigh:true,psGloss:25,psMaterial:20,psExposure:0,psAmbience:15,psHotspot:50,psBumpSoft:.45,psTextureSource:'source'};
 function prepare(frame,p){
  const geometry=F.prepare(frame,{...p,texHeight:0}),{W,H,im,raw}=frame,N=W*H,A=im.a,source=p.psTextureSource==='processed'?im:raw;
  // Always derive the height surface from the original subject, not a copied
  // selection's alpha. Transparent neighbors extend the surface, not a cliff.
  const originalBounds=E.math.bboxOf(A,W,H,.02),span=originalBounds?Math.max(originalBounds.x1-originalBounds.x0,originalBounds.y1-originalBounds.y0):Math.min(W,H),map=p.texChan==='none'?new Float32Array(N).fill(.5):Float32Array.from(source[p.texChan]),sigma=p.psBumpSoft*span/60;
  const height=sigma>0?E.math.blurNorm(map,A,W,H,sigma):map,nx=new Float32Array(N),ny=new Float32Array(N),nz=new Float32Array(N),gain=new Float32Array(N),specular=new Float32Array(N),weight=new Float32Array(N);
  const amount=(p.texChan==='none'?0:p.psHeight/100)*span*.35*(p.psWhiteHigh?1:-1),l=geometry.light,ux=Math.cos(l.angle),uy=Math.sin(l.angle),distance=span*2,el=p.lightEl*Math.PI/180,lx=l.cx-ux*Math.cos(el)*distance,ly=l.cy-uy*Math.cos(el)*distance,lz=Math.sin(el)*distance;
  // Keep reflection visible at low elevations and on very small subjects;
  // gloss controls both reflection strength and the concentrated highlight.
  const gloss=(p.psGloss+100)/200,power=Math.pow(2,1+4*gloss),reflectivity=.04+.96*gloss,ambient=p.psAmbience<0?.12*(1+p.psAmbience/100):.12+.8*p.psAmbience/100,exposure=Math.pow(2,p.psExposure/50),hotspot=.98*p.psHotspot/100,reference=Math.max(.2,Math.sin(el));
  const at=(x,y,i)=>{if(x<0||x>=W||y<0||y>=H)return height[i];const j=y*W+x;return A[j]>.001?height[j]:height[i];};
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const i=y*W+x;
   // Sobel derivatives of actual channel values, followed by a unit normal.
   const gx=(at(x+1,y-1,i)+2*at(x+1,y,i)+at(x+1,y+1,i)-at(x-1,y-1,i)-2*at(x-1,y,i)-at(x-1,y+1,i))/8;
   const gy=(at(x-1,y+1,i)+2*at(x,y+1,i)+at(x+1,y+1,i)-at(x-1,y-1,i)-2*at(x,y-1,i)-at(x+1,y-1,i))/8;
   const n=Math.hypot(gx*amount,gy*amount,1);nx[i]=-gx*amount/n;ny[i]=-gy*amount/n;nz[i]=1/n;
   const dx=x+.5-l.cx,dy=y+.5-l.cy,r=Math.hypot((dx*ux+dy*uy)/l.rx,(-dx*uy+dy*ux)/l.ry),t=clamp((r-hotspot)/Math.max(.01,1-hotspot));weight[i]=1-t*t*(3-2*t);
   const vx=lx-x-.5,vy=ly-y-.5,vz=lz,len=Math.hypot(vx,vy,vz),a=vx/len,b=vy/len,c=vz/len,nd=Math.max(0,nx[i]*a+ny[i]*b+nz[i]*c),hn=Math.hypot(a,b,c+1),nh=Math.max(0,(nx[i]*a+ny[i]*b+nz[i]*(c+1))/hn);
   const falloff=clamp(distance*distance/(len*len),.25,2),energy=weight[i]*falloff;
   gain[i]=.85*energy*nd/reference*exposure;
   // A broad rough-surface lobe plus a concentrated gloss lobe. Keeping
   // the broad component avoids losing the entire reflection between the few
   // pixels of a 25px subject, especially at a low light elevation.
   const broad=.45*nh*nh,sharp=(power+2)/8*Math.pow(nh,power),lobe=broad+gloss*sharp;
   specular[i]=nd>0?energy*reflectivity*(1-Math.exp(-lobe))*exposure:0;
  }
  return{...geometry,heightMap:height,normals:{nx,ny,nz},psGain:gain,psSpecular:specular,psAmbient:ambient*exposure,psWeight:weight,light:{...l,model:'ps2021'}};
 }
 function apply(base,i,p,frame){
  const strength=p.lightOn?p.lightStrength/100:0;if(!strength)return base;
  // Metal changes the diffuse/specular balance, not just the colour of an
  // often invisible glint. Ambient illuminates source-supported albedo even
  // where the stylised base has already crushed the shadows. Use luminance
  // support so black-and-white mode cannot regain source chroma.
  const metal=(p.psMaterial+100)/200,source=.3*frame.raw.r[i]+.59*frame.raw.g[i]+.11*frame.raw.b[i],albedo=Math.max(base,source*.45),reflection=(1-metal)+metal*albedo,target=base*frame.psGain[i]*(1-.55*metal)+albedo*frame.psAmbient+reflection*frame.psSpecular[i]*p.highlightStrength/100;
  return clamp(base+(target-base)*strength);
 }
 function heightPreview(frame,p){
  if(!frame?.heightMap)return null;const out=E.makeImg(frame.W,frame.H);
  for(let i=0;i<out.a.length;i++){const v=p.psWhiteHigh?frame.heightMap[i]:1-frame.heightMap[i];out.r[i]=out.g[i]=out.b[i]=v;out.a[i]=frame.im.a[i];}return E.toImageData(out);
 }
 global.TNOPSChannelLight={DEFAULTS,prepare,apply,heightPreview};
})(typeof window!=='undefined'?window:globalThis);
