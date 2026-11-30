/* Worker-derived deterministic processing. No network, image model, or spatial
   regression. Native Emboss and blend constants are measured from IPV705;
   silhouette relief and source-ridge brush work are explicit approximations.
   Research/provenance: research/ipv6/worker-{study,algorithm,history}/. */
(function(global){
 'use strict';
 const X=global.TNOIPV6,clamp=x=>Math.max(0,Math.min(1,x));
 function sample(f,W,H,x,y){x=Math.max(0,Math.min(W-1,x));y=Math.max(0,Math.min(H-1,y));const x0=Math.floor(x),y0=Math.floor(y),x1=Math.min(W-1,x0+1),y1=Math.min(H-1,y0+1),tx=x-x0,ty=y-y0;return(f[y0*W+x0]*(1-tx)+f[y0*W+x1]*tx)*(1-ty)+(f[y1*W+x0]*(1-tx)+f[y1*W+x1]*tx)*ty;}
 function gaussian(f,W,H,sigma){return sigma>.035?X.gaussian(f,W,H,sigma):Float64Array.from(f);}
 function normblur(f,a,W,H,sigma){const num=gaussian(Float64Array.from(f,(v,i)=>v*a[i]),W,H,sigma),den=gaussian(a,W,H,sigma);return Float64Array.from(num,(v,i)=>den[i]>1e-9?v/den[i]:0);}
 function emboss(g,a,W,H,height,amount,direction=[-.1629512161,.9866341352],blur=0){let f=Float64Array.from(g,(v,i)=>v*a[i]+.5*(1-a[i]));if(blur)f=gaussian(f,W,H,blur);const out=new Float64Array(W*H),dx=height*.5*direction[0],dy=height*.5*direction[1];for(let y=0;y<H;y++)for(let x=0;x<W;x++)out[y*W+x]=clamp(.5+amount*(sample(f,W,H,x+dx,y+dy)-sample(f,W,H,x-dx,y-dy)));return out;}
 function surface(g,a,W,H,scale,amount){
  if(amount<=0)return Float64Array.from(g);const radius=Math.max(1,Math.ceil(2*scale)),sigma=Math.max(.5,1.2*scale),kernel=[];
  for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++)if(dx*dx+dy*dy<=radius*radius)kernel.push([dx,dy,Math.exp(-(dx*dx+dy*dy)/(2*sigma*sigma))]);
  const out=new Float64Array(g.length);for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=y*W+x;if(a[i]<1e-9)continue;let n=0,d=0;for(const [dx,dy,spatial]of kernel){const sx=x+dx,sy=y+dy;if(sx<0||sx>=W||sy<0||sy>=H)continue;const j=sy*W+sx,w=spatial*Math.max(0,1-Math.abs(g[j]-g[i])/(26/255))*a[j];n+=g[j]*w;d+=w;}out[i]=g[i]+((d?n/d:g[i])-g[i])*amount;}return out;
 }
 // Rolling Guidance Filter (Zhang et al., ECCV 2014), with alpha-normalized
 // neighborhoods. Start with scale-space smoothing, then recover large edges
 // from the original luminance, guided by the previous pass (never by raw grain).
 function rolling(g,a,W,H,sigma,range=.09,iterations=4){
  const radius=Math.max(1,Math.ceil(2.5*sigma)),kernel=[],lut=new Float64Array(4097);
  for(let k=0;k<lut.length;k++)lut[k]=Math.exp(-Math.pow(k/4096,2)/(2*range*range));
  for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++)kernel.push([dx,dy,Math.exp(-(dx*dx+dy*dy)/(2*sigma*sigma))]);
  let guide=normblur(g,a,W,H,sigma);
  for(let pass=0;pass<iterations;pass++){
   const out=new Float64Array(g.length);
   for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=y*W+x;if(a[i]<1e-9)continue;let n=0,d=0;
    for(const [dx,dy,spatial]of kernel){const sx=x+dx,sy=y+dy;if(sx<0||sx>=W||sy<0||sy>=H)continue;const j=sy*W+sx;if(a[j]<1e-9)continue;const q=Math.min(4096,Math.abs(guide[j]-guide[i])*4096),lo=Math.floor(q),rw=lo===4096?lut[4096]:lut[lo]+(lut[lo+1]-lut[lo])*(q-lo),w=spatial*rw*a[j];n+=g[j]*w;d+=w;}
    out[i]=d?n/d:g[i];
   }guide=out;
  }return guide;
 }
 function texture(g,a,W,H,scale,amount,target=60){
  amount=clamp(amount);if(!amount)return Float64Array.from(g);
  // About half a final pixel: suppress details that cannot survive the selected
  // output size, while keeping the native 56px worker's eyes and facial planes.
  const sigma=Math.max(.85*scale,.55*56*scale/Math.max(25,Math.min(60,target))),sm=rolling(g,a,W,H,sigma);
  return Float64Array.from(g,(v,i)=>v+(sm[i]-v)*amount);
 }
 // Exact positive area integration, including fractional source-pixel coverage.
 // Premultiplied alpha prevents dark fringes; no negative lobes / ringing.
 function resizeMaterial(image,maxSize){
  const W=image.width,H=image.height;let x0=W,y0=H,x1=-1,y1=-1;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(image.data[(y*W+x)*4+3]>0){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}
  if(x1<0)return{width:1,height:1,data:new Uint8ClampedArray(4)};
  const cw=x1-x0+1,ch=y1-y0+1,scale=Math.min(1,maxSize/cw,maxSize/ch),ow=Math.max(1,Math.round(cw*scale)),oh=Math.max(1,Math.round(ch*scale));
  const weights=(start,span,size)=>Array.from({length:size},(_,p)=>{const lo=start+p*span/size,hi=start+(p+1)*span/size,out=[];for(let q=Math.floor(lo);q<Math.ceil(hi);q++){const w=Math.max(0,Math.min(hi,q+1)-Math.max(lo,q));if(w)out.push([q,w/(hi-lo)]);}return out;});
  const wx=weights(x0,cw,ow),wy=weights(y0,ch,oh),tmp=new Float64Array(ow*ch*4),data=new Uint8ClampedArray(ow*oh*4);
  for(let y=0;y<ch;y++)for(let x=0;x<ow;x++){const to=(y*ow+x)*4;for(const [sx,w]of wx[x]){const j=((y+y0)*W+sx)*4,a=image.data[j+3]/255;for(let k=0;k<3;k++)tmp[to+k]+=image.data[j+k]*a*w;tmp[to+3]+=a*w;}}
  for(let y=0;y<oh;y++)for(let x=0;x<ow;x++){const to=(y*ow+x)*4,v=[0,0,0,0];for(const [sy,w]of wy[y]){const j=((sy-y0)*ow+x)*4;for(let k=0;k<4;k++)v[k]+=tmp[j+k]*w;}for(let k=0;k<3;k++)data[to+k]=v[3]>1e-9?Math.round(v[k]/v[3]):0;data[to+3]=Math.round(clamp(v[3])*255);}
  return{width:ow,height:oh,data};
 }
 function contrast(image,amount=0){
  const data=Uint8ClampedArray.from(image.data);if(!Number.isFinite(amount)||amount===0)return{width:image.width,height:image.height,data};
  const power=Math.pow(2,Math.max(-100,Math.min(100,amount))/75),lut=new Uint8ClampedArray(256);
  for(let i=0;i<256;i++){const v=i/255,a=Math.pow(v,power),b=Math.pow(1-v,power);lut[i]=Math.round(255*a/(a+b));}
  for(let i=0;i<data.length;i+=4)if(data[i+3])for(let k=0;k<3;k++)data[i+k]=lut[data[i+k]];
  return{width:image.width,height:image.height,data};
 }
 // Final-size luminance USM, recomputed from the unsharpened composite each
 // time. Normalize by alpha so invisible black pixels cannot create a fringe.
 // This changes contrast, not resolution, and never changes the alpha channel.
 function sharpen(image,p={}){
  if(!p.sharpenOn||!(p.sharpenAmount>0))return image;
  const W=image.width,H=image.height,N=W*H,a=new Float64Array(N),g=new Float64Array(N),data=Uint8ClampedArray.from(image.data);
  for(let i=0;i<N;i++){a[i]=data[i*4+3]/255;g[i]=(.299*data[i*4]+.587*data[i*4+1]+.114*data[i*4+2])/255;}
  const radius=Math.max(.1,Math.min(3,p.sharpenRadius??.6)),blurred=normblur(g,a,W,H,radius),amount=Math.max(0,Math.min(300,p.sharpenAmount))/100,threshold=Math.max(0,Math.min(32,p.sharpenThreshold??3))/255;
  for(let i=0;i<N;i++)if(a[i]>0){const detail=g[i]-blurred[i],weight=threshold===0?1:smoothstep(threshold,threshold+1/255,Math.abs(detail)),delta=amount*detail*weight;for(let k=0;k<3;k++)data[i*4+k]=Math.round(clamp(data[i*4+k]/255+delta)*255);}
  return{width:W,height:H,data};
 }
 const preprocessing=new WeakMap();
 // Exact squared Euclidean distance transform (separable lower envelopes).
 function distance(a,W,H){
  const N=W*H,tmp=new Float64Array(N),out=new Float64Array(N),max=Math.max(W,H),f=new Float64Array(max),d=new Float64Array(max),v=new Int32Array(max),z=new Float64Array(max+1);
  const transform=n=>{let k=0;v[0]=0;z[0]=-Infinity;z[1]=Infinity;for(let q=1;q<n;q++){let s=((f[q]+q*q)-(f[v[k]]+v[k]*v[k]))/(2*q-2*v[k]);while(k>0&&s<=z[k]){k--;s=((f[q]+q*q)-(f[v[k]]+v[k]*v[k]))/(2*q-2*v[k]);}k++;v[k]=q;z[k]=s;z[k+1]=Infinity;}k=0;for(let q=0;q<n;q++){while(z[k+1]<q)k++;d[q]=(q-v[k])**2+f[v[k]];}};
  for(let y=0;y<H;y++){for(let x=0;x<W;x++)f[x]=a[y*W+x]>.5&&x>0&&x<W-1&&y>0&&y<H-1?1e12:0;transform(W);for(let x=0;x<W;x++)tmp[y*W+x]=d[x];}
  for(let x=0;x<W;x++){for(let y=0;y<H;y++)f[y]=tmp[y*W+x];transform(H);for(let y=0;y<H;y++)out[y*W+x]=Math.sqrt(d[y]);}return out;
 }
 function smoothstep(lo,hi,x){const t=clamp((x-lo)/(hi-lo));return t*t*(3-2*t);}
 function rgba(gray,alpha,W,H){const data=new Uint8ClampedArray(W*H*4);for(let i=0;i<gray.length;i++){const v=Math.round(clamp(gray[i])*255);data[i*4]=data[i*4+1]=data[i*4+2]=v;data[i*4+3]=Math.round(clamp(alpha[i])*255);}return{width:W,height:H,data};}
 // Preserve the preprocessed source, and separate the recipe's added light
 // and added darkness relative to its unquantized recipe result. Blurring
 // these influence fields never blurs the source face or changes its alpha.
 function spread(field,a,W,H,radius){
  if(radius<=0)return Float64Array.from(field);const r=Math.ceil(radius),kernel=[],out=new Float64Array(field.length);
  for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){const weight=clamp(radius+.5-Math.hypot(dx,dy));if(weight>0)kernel.push([dx,dy,weight]);}
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=y*W+x;if(a[i]<1e-9)continue;let v=field[i];for(const [dx,dy,w]of kernel){const xx=x+dx,yy=y+dy;if(xx<0||xx>=W||yy<0||yy>=H)continue;const j=yy*W+xx;if(a[j]>1e-9)v=Math.max(v,field[i]+(field[j]-field[i])*w);}out[i]=v;}return out;
 }
 function tones(base,finished,a,W,H,pixelScale,p){
  const high=new Float64Array(base.length),low=new Float64Array(base.length);
  for(let i=0;i<base.length;i++){const b=clamp(base[i]),v=clamp(finished[i]);high[i]=b<1?Math.max(0,v-b)/(1-b):0;low[i]=b>0?Math.max(0,b-v)/b:0;}
  const shape=(f,range,blur)=>normblur(spread(f,a,W,H,Math.max(0,Math.min(3,range||0))*pixelScale),a,W,H,Math.max(0,Math.min(3,blur||0))*pixelScale),h=shape(high,p.highlightSpread,p.highlightBlur),s=shape(low,p.shadowSpread,p.shadowBlur),hs=Math.max(0,Math.min(1.5,(p.highlightStrength??100)/100)),ss=Math.max(0,Math.min(1.5,(p.shadowStrength??100)/100));
  return Float64Array.from(base,(v,i)=>clamp(v+(1-v)*clamp(h[i])*hs-v*clamp(s[i])*ss));
 }
 // Alpha-weighted guided self-filter (He, Sun, Tang): local linear coefficients
 // follow THIS source's edges. No inferred face, normals or fixed light vector.
 function boxsum(f,W,H,r){
  r=Math.max(1,Math.ceil(r));const stride=W+1,sat=new Float64Array((W+1)*(H+1)),out=new Float64Array(W*H);
  for(let y=0;y<H;y++){let row=0;for(let x=0;x<W;x++){row+=f[y*W+x];sat[(y+1)*stride+x+1]=sat[y*stride+x+1]+row;}}
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const x0=Math.max(0,x-r),x1=Math.min(W,x+r+1),y0=Math.max(0,y-r),y1=Math.min(H,y+r+1);out[y*W+x]=sat[y1*stride+x1]-sat[y0*stride+x1]-sat[y1*stride+x0]+sat[y0*stride+x0];}return out;
 }
 function guided(g,a,W,H,r,epsilon=.0025){
  const weight=boxsum(a,W,H,r),mean=f=>{const sum=boxsum(Float64Array.from(f,(v,i)=>v*a[i]),W,H,r);return Float64Array.from(sum,(v,i)=>weight[i]>1e-9?v/weight[i]:0);},m=mean(g),m2=mean(Float64Array.from(g,v=>v*v)),coefficient=Float64Array.from(m,(v,i)=>{const variance=Math.max(0,m2[i]-v*v);return variance/(variance+epsilon);}),intercept=Float64Array.from(m,(v,i)=>(1-coefficient[i])*v),ma=mean(coefficient),mb=mean(intercept);
  return Float64Array.from(g,(v,i)=>a[i]>1e-9?clamp(ma[i]*v+mb[i]):0);
 }
 function sourceStructure(g,a,W,H,scale){
  const fine=guided(g,a,W,H,Math.max(1,.65*scale),.001),broad=guided(g,a,W,H,Math.max(2,4*scale),.025),bright=new Float64Array(g.length),dark=new Float64Array(g.length),detail=new Float64Array(g.length);
  for(let i=0;i<g.length;i++){detail[i]=fine[i]-broad[i];bright[i]=smoothstep(.008,.10,detail[i]);dark[i]=smoothstep(.008,.10,-detail[i]);}return{fine,broad,bright,dark,detail};
 }
 function process(image,options={},recipe={}){
  const W=image.width,H=image.height,N=W*H;if(W<1||H<1||N>160000)throw new Error('处理素材过大，请重新导入');
  // The dedicated source-guide strength blends the two complete recipes.
  // 0% is exactly the v27 path; 100% is the v28 source-guided path.
  const sourceMix=clamp(options.sourceAwareStrength??1);
  if(options.sourceAware&&sourceMix<1){
   const old=process(image,{...options,sourceAware:false},recipe);if(sourceMix===0)return old;
   const next=process(image,{...options,sourceAwareStrength:1},recipe),mix=(a,b)=>{const data=Uint8ClampedArray.from(a.data);for(let i=0;i<data.length;i++)if(i%4!==3)data[i]=Math.round(a.data[i]+(b.data[i]-a.data[i])*sourceMix);return{width:a.width,height:a.height,data};};
   return{image:mix(old.image,next.image),stages:next.stages.map((step,i)=>({...step,...mix(old.stages[i],step)})),scale:next.scale};
  }

  const a=new Float64Array(N),raw=new Float64Array(N);let x0=W,y0=H,x1=-1,y1=-1;
  for(let i=0;i<N;i++){a[i]=image.data[i*4+3]/255;raw[i]=(.299*image.data[i*4]+.587*image.data[i*4+1]+.114*image.data[i*4+2])/255;if(a[i]>.01){const x=i%W,y=Math.floor(i/W);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}}
  if(x1<0)return{image:{width:W,height:H,data:Uint8ClampedArray.from(image.data)},stages:[],scale:1};
  const scale=Math.max(x1-x0+1,y1-y0+1)/56,relief=Math.max(0,Math.min(1.5,options.relief??1)),paint=Math.max(0,Math.min(1.5,options.light??1)),strength=Math.max(0,Math.min(1.5,options.strength??1)),exposure=Math.max(-.4,Math.min(.4,options.exposure??0)),stages=[];
  const softness=clamp(options.softness??.7),target=options.targetSize??60,key=softness+':'+target;let g;
  if(options.prepared){g=surface(raw,a,W,H,scale,softness);if(exposure)for(let i=0;i<N;i++)g[i]=clamp(g[i]+exposure);}
  else{let cache=preprocessing.get(image);if(!cache){cache=new Map();preprocessing.set(image,cache);}if(!cache.has(key)){cache.set(key,texture(raw,a,W,H,scale,softness,target));while(cache.size>6)cache.delete(cache.keys().next().value);}g=Float64Array.from(cache.get(key),v=>clamp(v*.91915-.12414+exposure));}
  // The anchor predates the imported recipe's dark base transformation.
  // A shadow slider at zero can therefore restore real source midtones.
  const anchor=options.tones||options.sourceAware?Float64Array.from(options.prepared?raw:preprocessing.get(image).get(key),v=>clamp(v+exposure)):null;
  let b=g.slice();
  const remember=(id,label,field=b)=>{if(options.stages)stages.push({id,label,...rgba(field,a,W,H)});};
  const layer=(s,mode,opacity,alpha=a)=>{for(let i=0;i<N;i++)b[i]+=(X.blend(b[i],s[i],mode)-b[i])*opacity*alpha[i];};
  if(options.sourceAware){
   const structure=sourceStructure(anchor,a,W,H,scale),{fine,broad,bright,dark,detail}=structure;
   b=Float64Array.from(anchor,v=>clamp(v*.94-.04));remember('base','原图保边底像 · 不推断固定光向');
   if(options.useEmboss!==false)for(let i=0;i<N;i++)b[i]=clamp(b[i]+(anchor[i]-fine[i])*.8*relief);remember('emboss','原图细层次 · 保持明暗方向');
   if(options.useVolume!==false)for(let i=0;i<N;i++)b[i]=clamp(b[i]+.85*relief*.18*Math.tanh(detail[i]/.18));remember('volume','多尺度局部亮面与暗面');
   for(let i=0;i<N;i++)b[i]*=.84+.16*broad[i];remember('shadow','局部暗面 · 保留底图亮面');
   if(options.usePaint!==false)for(let i=0;i<N;i++)b[i]=clamp(b[i]+(1-b[i])*.12*paint*bright[i]);remember('paint','沿原图亮面提亮 · 无固定方向');
   if(options.useRim!==false){const dist=distance(a,W,H);for(let i=0;i<N;i++)b[i]=clamp(b[i]+.055*relief*Math.exp(-dist[i]/Math.max(.6,1.2*scale))*(bright[i]-dark[i]));}remember('rim','原图轮廓明暗 · 不制造整圈白边');
   if(options.useTone!==false)for(let i=0;i<N;i++){const hi=Math.pow(b[i],1.16),lo=Math.pow(1-b[i],1.16);b[i]=hi/(hi+lo);}
   // The original source wins a conflict: a locally bright region cannot be
   // reassigned the recipe's strong darkness; dark valleys cannot turn white.
   for(let i=0;i<N;i++){b[i]=Math.max(b[i],anchor[i]*(.82+.13*bright[i])*bright[i]);b[i]=Math.min(b[i],1-dark[i]*(1-(anchor[i]+(1-anchor[i])*.12)));}
   remember('tone','原图明暗保护 · 亮面不反转');
  }else{
  remember('base','去碎纹预处理与底像明暗');
  const fine=emboss(g,a,W,H,scale,1.72);
  if(options.useEmboss!==false){layer(fine,5,.16*relief);layer(fine,22,.17*relief);}remember('emboss','细浮雕 · 叠加 / 强光');
  if(options.useVolume!==false){
   const dist=distance(a,W,H),height=gaussian(Float64Array.from(dist,v=>Math.pow(clamp(v/(scale*7.2111014)),.8981071)),W,H,3.5402821*scale),nx=new Float64Array(N),ny=new Float64Array(N),nz=new Float64Array(N);
   for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=y*W+x,dx=(height[y*W+Math.min(W-1,x+1)]-height[y*W+Math.max(0,x-1)])/(x===0||x===W-1?1:2),dy=(height[Math.min(H-1,y+1)*W+x]-height[Math.max(0,y-1)*W+x])/(y===0||y===H-1?1:2),u=-1.4920535*scale*dx,v=-1.4920535*scale*dy,n=Math.sqrt(1+u*u+v*v);nx[i]=u/n;ny[i]=v/n;nz[i]=1/n;}
   const render=(e,lx,ly)=>{const lz=Math.sqrt(Math.max(0,1-lx*lx-ly*ly)),hn=Math.hypot(lx,ly,lz+1),hx=lx/hn,hy=ly/hn,hz=(lz+1)/hn;return Float64Array.from(e,(v,i)=>{const lam=Math.max(0,nx[i]*lx+ny[i]*ly+nz[i]*lz),shine=Math.pow(Math.max(0,nx[i]*hx+ny[i]*hy+nz[i]*hz),15.0862479);return clamp(v*(-.8376632+2.3637203*lam)+1.2958975*shine);});};
   const low=render(emboss(g,a,W,H,4*scale,1.72,undefined,.8037727*scale),-.185380220,-.694070458),high=render(emboss(g,a,W,H,2*scale,5,undefined,.2679242*scale),-.221034646,-.881280422);
   layer(low,2,.27*relief);layer(high,1,.60*relief);
  }remember('volume','体积明暗 · 乘法 / 加法');
  layer(Float64Array.from(g,v=>clamp(v*.88457+.0362)),5,.60);layer(new Float64Array(N),5,.30);remember('shadow','保留暗部 · 叠加');
  if(options.usePaint!==false){const local=normblur(g,a,W,H,.5*scale),broad=normblur(g,a,W,H,2.6*scale),mask=Float64Array.from(local,(v,i)=>smoothstep(.018,.135,Math.max(0,v-broad[i]))*smoothstep(.07,.22,v)*(1-smoothstep(.62,.82,v))),soft=normblur(mask,a,W,H,.85*scale);layer(new Float64Array(N).fill(1),1,.26*paint,Float64Array.from(soft,(v,i)=>clamp(v)*a[i]));}remember('paint','沿原图亮面柔笔提亮');
  if(options.useRim!==false){const r=emboss(new Float64Array(N),a,W,H,2*scale,1.72,[-.09552741,-.99542677]),ra=gaussian(a,W,H,(2/3)*scale),rim=gaussian(Float64Array.from(r,(v,i)=>v*a[i]),W,H,(2/3)*scale);for(let i=0;i<N;i++)rim[i]=ra[i]>1e-9?rim[i]/ra[i]:.5;layer(rim,22,.80*relief,ra);}remember('rim','柔和轮廓 · 强光');
  if(options.useTone!==false){const f=new Float64Array(N*4);for(let i=0;i<N;i++){f[i*4]=f[i*4+1]=f[i*4+2]=b[i];f[i*4+3]=a[i];}for(const node of recipe.adjustments||[])X.adjust(f,node.effect,node.opacity);for(let i=0;i<N;i++)b[i]=f[i*4];layer(b.slice(),5,.42);}remember('tone','原工程曲线与渐变映射');
  }
  if(options.tones){b=tones(anchor,b,a,W,H,56*scale/Math.max(25,Math.min(60,target)),options.tones);remember('balanced','独立高光与阴影 · 保留底图层次');}
  const result=new Uint8ClampedArray(N*4),shadow=options.shadow?gaussian(a,W,H,Math.max(.4,3.3333*scale)):null;
  const colorKeep=clamp(options.colorKeep??0);
  for(let i=0;i<N;i++){
   const aa=shadow?clamp(a[i]+shadow[i]*.55*(1-a[i])):a[i],factor=aa>1e-9?a[i]/aa:0,v=clamp(raw[i]+(clamp(b[i])-raw[i])*strength),chroma=[0,1,2].map(k=>image.data[i*4+k]/255-raw[i]);let color=colorKeep;
   // Keep the recipe's luminance; reduce chroma together if it exceeds gamut.
   for(const c of chroma)if(c>0)color=Math.min(color,(1-v)/c);else if(c<0)color=Math.min(color,-v/c);
   for(let k=0;k<3;k++)result[i*4+k]=Math.round(clamp(v+chroma[k]*color)*factor*255);result[i*4+3]=Math.round(aa*255);
  }
  return{image:{width:W,height:H,data:result},stages,scale};
 }
 global.TNOIPVWorker={process,emboss,surface,rolling,texture,resizeMaterial,contrast,sharpen,distance,normblur,sample,tones,spread,guided,sourceStructure};
})(typeof window!=='undefined'?window:globalThis);
