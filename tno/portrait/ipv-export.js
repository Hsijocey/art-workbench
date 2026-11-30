// Same layer records as the validated local export. Keep the paper sentinel
// unchanged and use native numeric layer labels for editor compatibility.
export async function buildPortraitProject(result) {
  const I=globalThis.IPV,{Writer}=I.util,w=156,h=210;
  const rgba=await Promise.all(result.layers.map(async L=>L.png?(await I.pngDecode(Uint8Array.from(atob(L.png),c=>c.charCodeAt(0)))).data:new Uint8Array(w*h*4)));
  const bytes=await I.buildNew(rgba.map(data=>({name:'',data})),{width:w,height:h,title:'头像渲染_156x210',embedHistory:true,nameLayers:false});
  const base=I.readProject(bytes);
  const properties=result.layers.map((L,id)=>{
    if(!L.adjustment)return {sub:2,payload:I.buildP({id,flags:L.flags,opacity:L.opacity,blend:L.blend,parent:-5})};
    const p=Uint8Array.from(atob(L.raw),c=>c.charCodeAt(0)),d=new DataView(p.buffer),n=d.getUint16(21);
    d.setInt32(0,id);d.setInt32(75+n,id);
    return {sub:2,payload:p};
  });
  const preview=Uint8Array.from(atob(result.preview),c=>c.charCodeAt(0));
  const records=base.records.filter(r=>{
    if(r.kind!==1||r.type!==5)return true;
    const d=new DataView(r.payload.buffer,r.payload.byteOffset,r.payload.byteLength),id=d.getInt32(8),kind=d.getInt32(12);
    return !(kind===1&&id>=0&&result.layers[id].adjustment);
  }).map(r=>{
    if(r.kind===1&&r.type===6)return {...r,payload:I.buildFooter({...base.footer,layers:[...properties,base.footer.layers.at(-1)],nBitmaps:rgba.filter((_,i)=>result.layers[i].png).length})};
    if(r.kind===1&&r.type===5){const d=new DataView(r.payload.buffer,r.payload.byteOffset,r.payload.byteLength);if(d.getInt32(12)===0)return {...r,payload:new Writer(22+preview.length).f64(base.footer.t1).i32(-1).i32(0).u16(0).u32(preview.length).bytes(preview).result()};}
    return r;
  });
  const out=I.serializeRecords(records),check=I.readProject(out);
  if(check.canvas.w!==156||check.canvas.h!==210||check.stack.length!==result.layers.length)throw Error('工程文件核对失败，请重新生成。');
  for(let i=0;i<check.stack.length;i++){
    const L=check.stack[i],E=result.layers[i];if(L.flags!==E.flags||L.blend!==E.blend||Math.abs(L.opacity-E.opacity)>1e-6)throw Error('图层属性核对失败');
    if(E.png){const p=(await I.decodeLayer(check,L)).data,e=rgba[i];for(let j=0;j<p.length;j+=4)if(p[j+3]!==e[j+3]||(e[j+3]&&[0,1,2].some(c=>p[j+c]!==e[j+c])))throw Error('图层像素核对失败');}
  }
  return out;
}
