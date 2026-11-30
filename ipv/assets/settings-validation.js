(function(global){
 'use strict';
 // The validator is self-contained so the Worker can use this exact function.
 function clean(p){
  if(!p)return null;p={lookupOn:false,lookupId:'76071f4ade620a05',lookupMode:'normal',lookupOpacity:100,paintKind:'highlight',paintMode:'normal',paintColor:'#ffffff',paintOpacity:0,paintBlur:0,paintFeather:1,paintAware:false,coverOn:false,coverMode:'normal',coverOpacity:100,coverScale:100,glowSpread:0,glowWidth:p.glowSize===0?0:.8,psHeight:0,psWhiteHigh:true,psGloss:25,psMaterial:20,psExposure:0,psAmbience:15,psHotspot:50,psBumpSoft:.45,psTextureSource:'source',lightModel:'traditional',freeX:.4,freeY:.4,freeWidth:1.5,freeHeight:1.25,freeAngle:45,freeFeather:75,freeFill:35,freePlaced:false,spotShadowOn:true,spotShadowDepth:65,spotShadowRange:100,...p};
  const bounds={lookupOpacity:[0,100],paintOpacity:[0,100],paintBlur:[0,8],paintFeather:[0,8],coverOpacity:[0,100],coverScale:[10,300],lightStrength:[0,150],texHeight:[0,4],lightEl:[10,60],spotX:[0,1],spotY:[0,1],spotSize:[.5,2.2],highlightStrength:[0,100],highlightSoftness:[0,100],gradOp:[0,100],gradScale:[10,300],patOp:[0,100],patScale:[5,150],glowOp:[0,100],glowSize:[0,40],glowWidth:[0,3],glowSpread:[0,100],spotShadowDepth:[0,100],spotShadowRange:[25,250]};
  Object.assign(bounds,{freeX:[-1,2],freeY:[-1,2],freeWidth:[.2,4],freeHeight:[.2,4],freeAngle:[-180,180],freeFeather:[25,100],freeFill:[0,100]});
  Object.assign(bounds,{psHeight:[0,100],psGloss:[-100,100],psMaterial:[-100,100],psExposure:[-100,100],psAmbience:[-100,100],psHotspot:[0,100],psBumpSoft:[0,3]});
  const flags=['lookupOn','paintAware','coverOn','lightOn','gradOn','patOn','glowOn','spotShadowOn','freePlaced','psWhiteHigh'];
  if(!p||p.version!==1||!["76071f4ade620a05", "1c0394852a092a29", "1e7309fe83ada534", "757d08167a444909", "2d237159ff1d3498", "964c6195ab14ac9e", "97167b373e4a2d03", "2adf763b8ff7263e"].includes(p.lookupId)||!['normal','overlay'].includes(p.lookupMode)||!['highlight','shadow'].includes(p.paintKind)||!['normal','overlay','hard-light','soft-light'].includes(p.paintMode)||typeof p.paintColor!=='string'||!/^#[0-9a-f]{6}$/i.test(p.paintColor)||!['normal','overlay'].includes(p.coverMode)||!['free','traditional','ps2021'].includes(p.lightModel)||!['source','processed'].includes(p.psTextureSource)||!['r','g','b','none'].includes(p.texChan)||!['ipv','ps','edge'].includes(p.glowKind)||flags.some(k=>typeof p[k]!=='boolean')||Object.entries(bounds).some(([k,[lo,hi]])=>!Number.isFinite(p[k])||p[k]<lo||p[k]>hi))return null;
  return Object.fromEntries(['version','lookupId','lookupMode','paintKind','paintMode','paintColor','coverMode','texChan','glowKind','lightModel','psTextureSource',...flags,...Object.keys(bounds)].map(k=>[k,p[k]]));
 }
 function cleanTones(p){
  const bounds={highlightStrength:[0,150],shadowStrength:[0,150],highlightSpread:[0,3],shadowSpread:[0,3],highlightBlur:[0,3],shadowBlur:[0,3]};
  if(!p||p.version!==1||Object.entries(bounds).some(([k,[lo,hi]])=>!Number.isFinite(p[k])||p[k]<lo||p[k]>hi))return null;
  return Object.fromEntries(['version',...Object.keys(bounds)].map(k=>[k,p[k]]));
 }
 const TONES={version:1,highlightStrength:60,shadowStrength:55,highlightSpread:0,shadowSpread:0,highlightBlur:.3,shadowBlur:.3};
 const LEGACY_TONES={version:1,highlightStrength:100,shadowStrength:100,highlightSpread:0,shadowSpread:0,highlightBlur:0,shadowBlur:0};
 const DEFAULTS={version:1,lookupOn:false,lookupId:'76071f4ade620a05',lookupMode:'normal',lookupOpacity:100,paintKind:'highlight',paintMode:'normal',paintColor:'#ffffff',paintOpacity:0,paintBlur:0,paintFeather:1,paintAware:false,coverOn:false,coverMode:'normal',coverOpacity:100,coverScale:100,lightModel:'free',freeX:.4,freeY:.4,freeWidth:1.5,freeHeight:1.25,freeAngle:45,freeFeather:75,freeFill:35,freePlaced:false,lightOn:false,lightStrength:100,spotShadowOn:true,spotShadowDepth:65,spotShadowRange:100,texHeight:0,lightEl:21,spotX:.25,spotY:.22,spotSize:1,highlightStrength:65,highlightSoftness:70,texChan:'r',gradOn:false,gradOp:46,gradScale:93,patOn:false,patOp:20,patScale:37,glowOn:false,glowOp:92,glowSize:21,glowWidth:.8,glowSpread:0,glowKind:'ps'};
 Object.assign(DEFAULTS,{psHeight:0,psWhiteHigh:true,psGloss:25,psMaterial:20,psExposure:0,psAmbience:15,psHotspot:50,psBumpSoft:.45,psTextureSource:'source'});
 global.TNOIPVConfig={DEFAULTS,clean,TONES,LEGACY_TONES,cleanTones};
})(typeof window!=='undefined'?window:globalThis);
