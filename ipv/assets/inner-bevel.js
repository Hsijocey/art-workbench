/* Narrow inner bevel evaluated at the actual export resolution. */
(function(g){
 'use strict';
 const clamp=v=>Math.max(0,Math.min(1,v));
 function field(a,W,H,p={}){
  const strength=Math.max(0,Math.min(2,p.strength??1)),hi=Math.max(0,Math.min(1.5,p.highlight??1)),lo=Math.max(0,Math.min(1.5,p.shadow??1));
  const width=Math.max(0,Math.min(4,p.width??1.3)),opacity=clamp(p.opacity??1),softness=clamp(p.softness??0),direction=((p.direction??120)%360+360)%360;
  if(!p.on||!strength||!width||!opacity||!hi&&!lo)return null;
  const N=W*H,dist=g.TNOIPVWorker.distance(a,W,H),high=new Float32Array(N),low=new Float32Array(N);
  const sample=(x,y)=>x>=0&&x<W&&y>=0&&y<H?a[y*W+x]:0,depth=(x,y)=>x>=0&&x<W&&y>=0&&y<H?dist[y*W+x]:0,theta=direction*Math.PI/180,lx=Math.cos(theta),ly=-Math.sin(theta);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const i=y*W+x;if(!a[i])continue;
   // A width-controlled interior strip. Alpha-derived normals never pick up pores,
   // cloth texture or facial shadows, and cannot grow an exterior white halo.
   const band=clamp(width+1-Math.max(1,dist[i]));if(!band)continue;
   let gx=(sample(x+1,y-1)+2*sample(x+1,y)+sample(x+1,y+1)-sample(x-1,y-1)-2*sample(x-1,y)-sample(x-1,y+1))/8;
   let gy=(sample(x-1,y+1)+2*sample(x,y+1)+sample(x+1,y+1)-sample(x-1,y-1)-2*sample(x,y-1)-sample(x+1,y-1))/8;
   if(Math.hypot(gx,gy)<1e-8){gx=(depth(x+1,y)-depth(x-1,y))*.5;gy=(depth(x,y+1)-depth(x,y-1))*.5;}
   const slope=Math.hypot(gx,gy);if(slope<1e-8)continue;
   const light=(-gx*lx-gy*ly)/slope,amount=band*clamp(slope/.18)*strength,bright=clamp(Math.max(0,light)*hi*amount*.7),dark=clamp(Math.max(0,-light)*lo*amount*.85);
   high[i]=bright;low[i]=dark;
  }
  if(softness){
   // Smooth only the bevel masks, never the source image or its alpha.
   const radius=softness*Math.min(2,.35+width*.65),smoothHigh=g.TNOIPVWorker.normblur(high,a,W,H,radius),smoothLow=g.TNOIPVWorker.normblur(low,a,W,H,radius);
   for(let i=0;i<N;i++)if(a[i]&&dist[i]<width+1){high[i]+=(smoothHigh[i]-high[i])*softness;low[i]+=(smoothLow[i]-low[i])*softness;}
  }
  return {high,low,opacity};
 }
 function applyChannel(values,f){if(f)for(let i=0;i<values.length;i++){const v=values[i],styled=clamp((v+(1-v)*f.high[i])*(1-f.low[i]));values[i]=v+(styled-v)*f.opacity;}return values;}
 function apply(image,p={}){
  const a=Float64Array.from({length:image.width*image.height},(_,i)=>image.data[i*4+3]/255),f=field(a,image.width,image.height,p);if(!f)return image;
  const data=Uint8ClampedArray.from(image.data);
  for(let k=0;k<3;k++){const values=Float32Array.from(a,(_,i)=>data[i*4+k]/255);applyChannel(values,f);for(let i=0;i<a.length;i++)if(a[i])data[i*4+k]=Math.round(values[i]*255);}
  return {width:image.width,height:image.height,data};
 }
 g.TNOEdgeRelief={apply,field,applyChannel};
})(typeof window!=='undefined'?window:globalThis);
