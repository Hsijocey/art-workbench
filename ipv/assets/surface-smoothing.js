/* Adaptive surface smoothing: hard colour-range barriers, original-sample
 * reconstruction and a rolling guide. No full-image convolution or Gaussian
 * output blur. Alpha and strong colour/tonal boundaries are never averaged. */
(function(g){
 'use strict';
 const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 function process(image){
  const {width:W,height:H,data}=image,N=W*H;
  if(!Number.isInteger(W)||!Number.isInteger(H)||W<1||H<1||N>65536||data.length!==N*4)throw new Error('去杂素材尺寸无效');
  const output={width:W,height:H,data:Uint8ClampedArray.from(data)},original=[new Float32Array(N),new Float32Array(N),new Float32Array(N)],alpha=new Float32Array(N),gray=new Float32Array(N),residuals=[];
  let x0=W,y0=H,x1=-1,y1=-1;
  for(let i=0;i<N;i++){alpha[i]=data[i*4+3]/255;for(let k=0;k<3;k++)original[k][i]=data[i*4+k]/255;gray[i]=.299*original[0][i]+.587*original[1][i]+.114*original[2][i];if(alpha[i]>.1){const x=i%W,y=(i/W)|0;x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}}
  if(x1<0)return{image:output,noise:0,changed:0};
  // Median residual estimates fine grain without treating a clean step edge
  // as texture. Uniform regions and isolated strong structural edges stay put.
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
   const i=y*W+x;if(alpha[i]<.5)continue;const samples=[];
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const xx=x+dx,yy=y+dy;if(xx<0||xx>=W||yy<0||yy>=H)continue;const j=yy*W+xx;if(alpha[j]>.5)samples.push(gray[j]);}
   if(samples.length<5)continue;samples.sort((a,b)=>a-b);const residual=Math.abs(gray[i]-samples[samples.length>>1]);if(residual>1/255&&residual<.24)residuals.push(residual);
  }
  if(residuals.length<Math.max(4,(x1-x0+1)*(y1-y0+1)*.005))return{image:output,noise:0,changed:0};
  residuals.sort((a,b)=>a-b);const noise=residuals[Math.floor((residuals.length-1)*.65)],threshold=clamp(.09+noise*1.7,.12,.24),radius=clamp(Math.round(Math.max(x1-x0+1,y1-y0+1)/60*1.7),2,6),sigma=radius*.8,kernel=[];
  for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){const d=dx*dx+dy*dy;if(d<=radius*radius)kernel.push([dx,dy,Math.exp(-d/(2*sigma*sigma))]);}
  let guide=original.map(c=>Float32Array.from(c));
  for(let pass=0;pass<3;pass++){
   const next=original.map(c=>Float32Array.from(c));
   for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
    const i=y*W+x;if(alpha[i]===0)continue;let total=0,r=0,green=0,b=0;
    for(const [dx,dy,spatial]of kernel){
     const xx=x+dx,yy=y+dy;if(xx<0||xx>=W||yy<0||yy>=H)continue;const j=yy*W+xx;if(alpha[j]===0)continue;
     // The original RGB barrier remains in every pass: a soft guide can never
     // drag a light surface across a dark line, or mix equal-luminance colours.
     const difference=Math.max(Math.abs(original[0][i]-original[0][j]),Math.abs(original[1][i]-original[1][j]),Math.abs(original[2][i]-original[2][j]));
     if(difference>=threshold)continue;
     const guided=Math.max(Math.abs(guide[0][i]-guide[0][j]),Math.abs(guide[1][i]-guide[1][j]),Math.abs(guide[2][i]-guide[2][j])),range=Math.max(0,1-(guided/threshold)**2),guard=1-(difference/threshold)**4,w=spatial*range*range*guard*alpha[j];
     total+=w;r+=original[0][j]*w;green+=original[1][j]*w;b+=original[2][j]*w;
    }
    if(total>0){next[0][i]=r/total;next[1][i]=green/total;next[2][i]=b/total;}
   }guide=next;
  }
  let changed=0;
  for(let i=0;i<N;i++){if(alpha[i]===0)continue;let different=false;for(let k=0;k<3;k++){const value=Math.round(clamp(guide[k][i],0,1)*255);if(Math.abs(value-data[i*4+k])>1)different=true;output.data[i*4+k]=value;}if(different)changed++;}
  return{image:output,noise,changed};
 }
 g.TNOSurfaceClean={process};
})(typeof window!=='undefined'?window:globalThis);
