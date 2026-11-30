/* Whole-current-material-layer LUT controls; state belongs to that layer. */
(function(g){
 'use strict';
 function create({get,doc,change,commit,save}){
  const $=id=>document.getElementById(id),F=g.TNOColorLookup;
  for(const item of F.items)$('lookupId').append(new Option(item.name,item.id));
  function sync(){
   const p=get(),d=doc(),layer=g.TNOLayers.active(d),tone=!!layer.toneLayer;
   $('lookupOn').checked=p.lookupOn;$('lookupId').value=p.lookupId;$('lookupMode').value=p.lookupMode;$('lookupOpacity').value=p.lookupOpacity;$('lookupOpacityOut').textContent=p.lookupOpacity+'%';
   $('lookupLayer').replaceChildren();for(const l of [...d.layers].reverse())if(!l.toneLayer)$('lookupLayer').append(new Option(l.name,l.id));$('lookupLayer').value=tone?'':layer.id;
   for(const id of ['lookupOn','lookupId','lookupMode','lookupOpacity','resetLookup','saveLookup'])$(id).disabled=tone||id==='lookupOpacity'&&!p.lookupOn;
   $('lookupStatus').textContent=tone?'请选择素材图层后调整颜色查找':layer.name+' · '+(p.lookupOn?(p.lookupMode==='normal'?'正常':'叠加')+' · '+p.lookupOpacity+'% · 整层应用':'颜色查找已关闭');
   $('lookupPreviewName').textContent=tone?'请选择素材图层':layer.name+' · 当前层';
  }
  $('lookupLayer').onchange=()=>{doc().activeId=$('lookupLayer').value;commit();};
  for(const id of ['lookupOn','lookupId','lookupMode'])$(id).onchange=()=>{get()[id]=id==='lookupOn'?$(id).checked:$(id).value;sync();commit();};
  $('lookupOpacity').oninput=()=>{get().lookupOpacity=+$('lookupOpacity').value;sync();change();};$('lookupOpacity').onchange=()=>{get().lookupOpacity=+$('lookupOpacity').value;commit();};
  $('resetLookup').onclick=()=>{const p=get(),d=g.TNOIPVConfig.DEFAULTS;for(const key of ['lookupOn','lookupId','lookupMode','lookupOpacity'])p[key]=d[key];commit();};$('saveLookup').onclick=save;
  sync();return{sync};
 }
 g.TNOColorLookupUI={create};
})(typeof window!=='undefined'?window:globalThis);
