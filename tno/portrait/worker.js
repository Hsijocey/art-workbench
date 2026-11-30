const originalFetch=self.fetch.bind(self);
self.fetch=(u,o)=>{const s=String(u?.url||u);return originalFetch(/\.(whl|zip)$/.test(s)?s+'.wasm':u,o);};
importScripts('../py/pyodide.js','vendor/ipv-core.js','vendor/delaunator.js');
let runtime,face,segmenter,ready;
const status=(text,pct)=>postMessage({type:'status',text,pct});
async function checked(url){const r=await originalFetch(url);if(!r.ok)throw Error('加载文件失败：'+url+' ('+r.status+')');return new Uint8Array(await r.arrayBuffer());}
async function init(){
  status('正在准备头像计算环境…',5);
  runtime=await loadPyodide({indexURL:new URL('../py/',self.location).href});
  await runtime.loadPackage(['numpy','scipy','pillow']);status('正在加载九套工程的图层和曲线…',22);
  runtime.unpackArchive(await checked('portrait.zip.wasm?v=portrait-011-live-tonal'),'zip',{extractDir:'/app/portrait'});
  runtime.runPython("import sys;sys.path.insert(0,'/app/portrait');import portrait_web");
  status('正在加载脸眼识别和人物分区模型…',35);
  const [vision,fm,sm]=await Promise.all([import('./vendor/vision_bundle.js'),checked('face_landmarker.task.wasm'),checked('selfie_multiclass_256x256.tflite.wasm')]);
  const files=await vision.FilesetResolver.forVisionTasks(new URL('vendor/wasm/',self.location).href);
  face=await vision.FaceLandmarker.createFromOptions(files,{baseOptions:{modelAssetBuffer:fm,delegate:'CPU'},runningMode:'IMAGE',numFaces:2,minFaceDetectionConfidence:.25,minFacePresenceConfidence:.25,outputFaceBlendshapes:false});
  segmenter=await vision.ImageSegmenter.createFromOptions(files,{baseOptions:{modelAssetBuffer:sm,delegate:'CPU'},runningMode:'IMAGE',outputConfidenceMasks:true,outputCategoryMask:false});
}
function visionCanvas(bitmap){const c=new OffscreenCanvas(bitmap.width,bitmap.height);c.getContext('2d').drawImage(bitmap,0,0);return c;}
onmessage=async ev=>{
  const m=ev.data;if(!['render','tonal'].includes(m.type))return;
  try{
    await (ready??=init().catch(e=>{ready=null;throw e;}));
    if(m.type==='tonal'){
      status('按识别区域调节高光与暗部…',75);runtime.globals.set('tonal_options',JSON.stringify(m));
      const result=JSON.parse(runtime.runPython('portrait_web.retone(tonal_options)'));
      const {buildPortraitProject}=await import('./ipv-export.js');const ipv=await buildPortraitProject(result);
      postMessage({type:'result',result,ipv},[ipv.buffer]);status('明暗调节完成',100);return;
    }
    status('先转黑白，保留原图透明度…',50);
    const ext=/\.jpe?g$/i.test(m.file.name)?'jpg':'png';runtime.FS.writeFile('/tmp/portrait_input.'+ext,new Uint8Array(await m.file.arrayBuffer()));
    runtime.globals.set('input_path','/tmp/portrait_input.'+ext);
    const size=JSON.parse(runtime.runPython('portrait_web.prepare(input_path)'));
    const png=runtime.FS.readFile('/tmp/portrait_vision.png');
    const bitmap=await createImageBitmap(new Blob([png],{type:'image/png'}));const canvas=visionCanvas(bitmap);bitmap.close();
    const scale=Math.max(1,Math.round(650/size.height));let faceCanvas=canvas;
    if(scale>1){faceCanvas=new OffscreenCanvas(size.width*scale,size.height*scale);faceCanvas.getContext('2d').drawImage(canvas,0,0,faceCanvas.width,faceCanvas.height);}
    status('识别人脸、眼睛、皮肤、头发和衣物…',58);
    const detected=face.detect(faceCanvas);
    if(!detected.faceLandmarks.length)throw Error('没有识别到清晰人脸，请换一张正面或侧转角度较小的单人头像。');
    if(detected.faceLandmarks.length>1)throw Error('识别到多张人脸，请先裁成单人头像。');
    const lm=detected.faceLandmarks[0],triangles=Array.from(Delaunator.from(lm.slice(0,468),p=>p.x,p=>p.y).triangles);
    let maskWidth,maskHeight;
    segmenter.segment(canvas,res=>{if(res.confidenceMasks.length!==6)throw Error('人物分区模型输出不完整。');res.confidenceMasks.forEach((mask,i)=>{maskWidth=mask.width;maskHeight=mask.height;const a=mask.getAsFloat32Array();runtime.FS.writeFile('/tmp/mask'+i+'.bin',new Uint8Array(a.buffer,a.byteOffset,a.byteLength));});});
    status('按工程色阶、曲线和各颜色层合成…',70);
    runtime.globals.set('portrait_vision',JSON.stringify({landmarks:lm.map(p=>[p.x,p.y,p.z]),triangles,maskWidth,maskHeight,reference:m.reference||'auto'}));
    const result=JSON.parse(runtime.runPython('portrait_web.render(portrait_vision)'));
    status('正在生成并核对分层 IPV 工程…',90);
    const {buildPortraitProject}=await import('./ipv-export.js');const ipv=await buildPortraitProject(result);
    postMessage({type:'result',result,ipv},[ipv.buffer]);status('处理完成',100);
  }catch(e){postMessage({type:'error',error:String(e.message||e).split('\n').filter(Boolean).slice(-2).join(' ').slice(-500)});}
};
