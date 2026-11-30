/* IPV6 numeric compositor and experimental content adaptation.
   Raster/adjustment parameters are recovered; adaptation coefficients are fitted,
   never claimed to be ibisPaint's native filter implementation. */
(function (global) {
  'use strict';
  const clamp = x => Math.max(0, Math.min(1, x));
  const gradientCache=new WeakMap(), adjustmentCache=new WeakMap();
  function curve(points, value) {
    const n=points.length, x=points.map(p=>p[0]), y=points.map(p=>p[1]), h=x.slice(1).map((v,i)=>v-x[i]);
    if(n<2 || h.some(v=>v<=0))return value;
    const lower=new Float64Array(n), diag=new Float64Array(n).fill(1), upper=new Float64Array(n), rhs=new Float64Array(n);
    for(let i=1;i<n-1;i++){lower[i]=h[i-1];diag[i]=2*(h[i-1]+h[i]);upper[i]=h[i];rhs[i]=6*((y[i+1]-y[i])/h[i]-(y[i]-y[i-1])/h[i-1]);}
    for(let i=1;i<n;i++){const f=lower[i]/diag[i-1];diag[i]-=f*upper[i-1];rhs[i]-=f*rhs[i-1];}
    const m=new Float64Array(n);m[n-1]=rhs[n-1]/diag[n-1];for(let i=n-2;i>=0;i--)m[i]=(rhs[i]-upper[i]*m[i+1])/diag[i];
    let i=0;while(i<n-2&&value>=x[i+1])i++;const d=h[i],a=(x[i+1]-value)/d,b=(value-x[i])/d;
    return a*y[i]+b*y[i+1]+((a*a*a-a)*m[i]+(b*b*b-b)*m[i+1])*d*d/6;
  }
  function gradient(stops,value) {
    let sorted=gradientCache.get(stops);if(!sorted){sorted=stops.map((v,i)=>({v,i})).sort((a,b)=>a.v[0]-b.v[0]||a.i-b.i).map(x=>x.v);gradientCache.set(stops,sorted);}
    let i=0;while(i<sorted.length-1&&value>=sorted[i+1][0])i++;
    const a=sorted[i],b=sorted[Math.min(i+1,sorted.length-1)],t=b[0]>a[0]?clamp((value-a[0])/(b[0]-a[0])):0;
    return [0,1,2].map(k=>(a[k+1]+(b[k+1]-a[k+1])*t)/255);
  }
  function blend(b,s,mode) {
    if(mode===0)return s;
    if(mode===1)return b+s;
    if(mode===2)return b*s;
    if(mode===5)return b<=.5?2*b*s:1-2*(1-b)*(1-s);
    if(mode===22)return s<=.5?2*b*s:1-2*(1-b)*(1-s);
    throw new Error('尚未验证的混合模式 '+mode);
  }
  function adjust(data,effect,amount) {
    if(!effect||effect.kind==='unknown')return;
    let lut=adjustmentCache.get(effect);if(effect.kind==='curves'&&!lut){lut=effect.channels.map(points=>Float64Array.from({length:4097},(_,i)=>clamp(curve(points,i/4096))));adjustmentCache.set(effect,lut);}
    const at=(table,value)=>{const p=clamp(value)*4096,i=Math.min(4095,Math.floor(p)),t=p-i;return table[i]+(table[i+1]-table[i])*t;};
    for(let i=0;i<data.length;i+=4){const rgb=[data[i],data[i+1],data[i+2]];let v;
      if(effect.kind==='gradientMap')v=gradient(effect.stops,.299*rgb[0]+.587*rgb[1]+.114*rgb[2]);
      else if(lut)v=rgb.map((x,k)=>at(lut[k+1],at(lut[0],x)));
      else throw new Error('未知调整类型');
      for(let k=0;k<3;k++)data[i+k]+= (clamp(v[k])-data[i+k])*amount;
    }
  }
  function over(d,s,opacity,mode){
    for(let i=0;i<d.length;i+=4){const sa=clamp(s[i+3]*opacity),da=d[i+3],a=sa+da*(1-sa);
      for(let k=0;k<3;k++)d[i+k]=a>1e-12?clamp((blend(d[i+k],s[i+k],mode)*sa*da+s[i+k]*sa*(1-da)+d[i+k]*da*(1-sa))/a):0;
      d[i+3]=a;
    }return d;
  }
  function compose(nodes,images,options={}) {
    const W=options.width||150,H=options.height||150,children=new Map(),overrides=options.overrides||{};
    for(const n of nodes){if(!children.has(n.parent))children.set(n.parent,[]);children.get(n.parent).push(n);}
    const zero=()=>new Float64Array(W*H*4), warnings=new Set();
    function stack(parent,depth=0){
      if(depth>32)throw new Error('图层层级过深');const d=zero();let base=null,baseMode=0;
      const flush=()=>{if(base){over(d,base,1,baseMode);base=null;}};
      for(const original of children.get(parent)||[]){const n={...original,...overrides[original.id]};if(!n.visible)continue;
        if(n.kind==='adjustment'){
          if(n.effect?.kind==='unknown')warnings.add(n.id);
          if(n.clip&&base)adjust(base,n.effect,n.opacity);else{flush();adjust(d,n.effect,n.opacity);}continue;
        }
        let s;
        if(n.kind==='folder')s=stack(n.id,depth+1);
        else if(n.empty)s=zero();
        else {const src=images[n.id];if(!src)throw new Error('缺少图层 '+n.id+' 的像素');const bytes=src.data||src;if(bytes.length!==W*H*4)throw new Error('图层尺寸不一致');s=Float64Array.from(bytes,x=>x/255);}
        if(n.clip&&base){for(let i=0;i<base.length;i+=4){const a=s[i+3]*n.opacity;for(let k=0;k<3;k++)base[i+k]+= (blend(base[i+k],s[i+k],n.mode)-base[i+k])*a;}}
        else{flush();base=s.slice();for(let i=3;i<base.length;i+=4)base[i]*=n.opacity;baseMode=n.mode;}
      }
      flush();for(let i=0;i<d.length;i++)d[i]=clamp(d[i]);return d;
    }
    const result=stack(options.root??-5);return {width:W,height:H,data:Uint8ClampedArray.from(result,v=>Math.floor(v*255+.5)),warnings:[...warnings]};
  }
  function gaussian(field,W,H,sigma=.9){
    const r=Math.max(1,Math.ceil(sigma*3)),weights=Array.from({length:2*r+1},(_,i)=>Math.exp(-((i-r)**2)/(2*sigma*sigma))),sum=weights.reduce((a,b)=>a+b,0);for(let i=0;i<weights.length;i++)weights[i]/=sum;
    const mid=new Float64Array(W*H),out=new Float64Array(W*H);
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){let v=0;for(let k=-r;k<=r;k++)v+=field[y*W+Math.max(0,Math.min(W-1,x+k))]*weights[k+r];mid[y*W+x]=v;}
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){let v=0;for(let k=-r;k<=r;k++)v+=mid[Math.max(0,Math.min(H-1,y+k))*W+x]*weights[k+r];out[y*W+x]=v;}return out;
  }
  function features(image){
    const {width:W,height:H,data}=image,N=W*H,a=new Float64Array(N),g=new Float64Array(N),ga=new Float64Array(N);let x0=W,y0=H,x1=0,y1=0;
    for(let i=0;i<N;i++){a[i]=data[i*4+3]/255;g[i]=(.299*data[i*4]+.587*data[i*4+1]+.114*data[i*4+2])/255;ga[i]=g[i]*a[i];if(a[i]>.05){const x=i%W,y=Math.floor(i/W);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}}
    const den=gaussian(a,W,H),num=gaussian(ga,W,H),smooth=Float64Array.from(num,(v,i)=>den[i]>1e-6?v/den[i]:0);
    const F=new Float64Array(N*61), scales=[.45,.9,1.8].map(sigma=>{const d=gaussian(a,W,H,sigma),n=gaussian(ga,W,H,sigma);return Float64Array.from(n,(v,i)=>d[i]>1e-6?v/d[i]:0);});
    for(let yy=0;yy<H;yy++)for(let xx=0;xx<W;xx++){
      const i=yy*W+xx,x=(xx-(x0+x1)/2)/Math.max(1,(x1-x0)/2),y=(yy-(y0+y1)/2)/Math.max(1,(y1-y0)/2);
      // np.roll boundary behavior is matched for independent numerical verification.
      const l=yy*W+(xx+W-1)%W,r=yy*W+(xx+1)%W,t=((yy+H-1)%H)*W+xx,b=((yy+1)%H)*W+xx;
      const dx=(smooth[r]-smooth[l])/2,dy=(smooth[b]-smooth[t])/2,ex=(a[r]-a[l])/2,ey=(a[b]-a[t])/2,n=Math.sqrt(1+100*(dx*dx+dy*dy)),v=g[i];
      const values=[1,v,v*v,v*v*v,v-smooth[i],dx,dy,10*dx/n,10*dy/n,1/n-1,ex,ey,x,y,x*v,y*v];
      for(const cy of [-.7,0,.7])for(const cx of [-.7,0,.7])values.push(Math.exp(-((x-cx)**2+(y-cy)**2)/.65));
      for(const sm of scales){const gx=(sm[r]-sm[l])/2,gy=(sm[b]-sm[t])/2,ln=Math.sqrt(1+100*(gx*gx+gy*gy)),nx=10*gx/ln,ny=10*gy/ln;for(const [ux,uy] of [[1,0],[-1,0],[0,1],[0,-1],[Math.SQRT1_2,Math.SQRT1_2],[-Math.SQRT1_2,Math.SQRT1_2],[Math.SQRT1_2,-Math.SQRT1_2],[-Math.SQRT1_2,-Math.SQRT1_2]])values.push(Math.max(0,nx*ux+ny*uy));values.push(v*nx,v*ny,Math.hypot(gx,gy),v-sm[i]);} F.set(values,i*61);
    }return {F,g,a,W,H};
  }
  function adapt(image,model,options={}){
    const {F,g,a,W,H}=features(image),N=W*H,data=new Uint8ClampedArray(N*4),strength=options.strength??1,relief=options.relief??1,light=options.light??1;
    let values=new Float64Array(N);
    for(let i=0;i<N;i++){let delta=0;for(let k=0;k<61;k++){const amount=(k>=4&&k<=11)||k>=25?relief:k>=12?light:1;delta+=F[i*61+k]*model.coefficients[k]*amount;}const p=g[i]*256,j=Math.min(255,Math.floor(p)),t=p-j,base=model.toneLUT[j]+(model.toneLUT[j+1]-model.toneLUT[j])*t,bound=model.maxResidual;values[i]=clamp(g[i]+((base-g[i])+Math.max(-bound,Math.min(bound,delta)))*strength);}
    if(options.softness>0){const weighted=Float64Array.from(values,(v,i)=>v*a[i]),den=gaussian(a,W,H),num=gaussian(weighted,W,H);for(let i=0;i<N;i++)if(den[i]>1e-6)values[i]+=(num[i]/den[i]-values[i])*options.softness;}
    const shadow=options.shadow?gaussian(a,W,H,Math.max(.5,H/100*1.5)):null;
    for(let i=0;i<N;i++){const extra=shadow?clamp(shadow[i]*.35):0,alpha=a[i]+extra*(1-a[i]),v=alpha>1e-6?values[i]*a[i]/alpha:0;
      for(let k=0;k<3;k++)data[i*4+k]=Math.round(v*255);data[i*4+3]=Math.round(alpha*255);
    }return {width:W,height:H,data};
  }
  global.TNOIPV6={compose,blend,curve,gradient,features,adapt,gaussian,adjust};
})(typeof window!=='undefined'?window:globalThis);
