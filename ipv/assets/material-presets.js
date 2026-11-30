(function(global){
 'use strict';
 const DEFAULTS={flag:{version:1,desaturate:0,poleMetalOn:true,gradientOn:true,patternOn:true,bevelOn:true,brushOn:true,gradient:27,gradientScale:56,gradientAngle:93,highlight:79,shadow:67,pattern:20,warmth:100},text:{version:1,desaturate:100,poleMetalOn:false,gradientOn:true,patternOn:true,bevelOn:true,brushOn:true,gradient:42,gradientScale:56,gradientAngle:93,highlight:98,shadow:100,pattern:100,warmth:100}};
 function clean(p){
  if(!p||p.version!==1||!['normal','flag','text'].includes(p.mode))return null;
  const result={version:1,mode:p.mode,normalColor:0,flag:null,text:null};
  if(!Number.isFinite(p.normalColor)||p.normalColor<0||p.normalColor>100)return null;result.normalColor=p.normalColor;
  for(const mode of ['flag','text']){
   const s={desaturate:mode==='flag'?0:100,...p[mode]},bounds={desaturate:[0,100],gradient:[0,100],gradientScale:[10,300],gradientAngle:[0,360],highlight:[0,150],shadow:[0,150],pattern:[0,100],warmth:[0,100]},flags=['poleMetalOn','gradientOn','patternOn','bevelOn','brushOn'];
   if(!s||s.version!==1||flags.some(k=>typeof s[k]!=='boolean')||Object.entries(bounds).some(([k,[lo,hi]])=>!Number.isFinite(s[k])||s[k]<lo||s[k]>hi))return null;
   result[mode]=Object.fromEntries(['version',...flags,...Object.keys(bounds)].map(k=>[k,s[k]]));
  }
  return result;
 }
 function create(){return{version:1,mode:'normal',normalColor:0,flag:{...DEFAULTS.flag},text:{...DEFAULTS.text}};}
 global.TNOMaterialConfig={DEFAULTS,clean,create};
})(typeof window!=='undefined'?window:globalThis);
