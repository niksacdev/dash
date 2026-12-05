// Materialize pixels exclusively from operator-selected local Files. A saved clip
// is an ordered set of sampled images. Original files and audio never enter IPC.
const visualMiB=1024*1024;
const visualSourceLimits={imageMiB:12,clipMiB:32,batchMiB:96,maxImages:24,clipSeconds:60} as const;
const visualCaptureLimits={frameBytes:7*visualMiB,totalBytes:32*visualMiB,side:1280};
const visualUploadHelp=`Up to ${visualSourceLimits.maxImages} JPEG or PNG images, ${visualSourceLimits.imageMiB} MiB each and ${visualSourceLimits.batchMiB} MiB total. Or one MP4 or WebM clip up to ${visualSourceLimits.clipMiB} MiB and ${visualSourceLimits.clipSeconds} seconds. DASH samples up to four frames per clip.`;

function checkVisualSourceSizes(files:readonly File[]):void {
  const first=files[0];
  if(!first || files.length>visualSourceLimits.maxImages || files.some(file=>!(file instanceof File) || file.size===0))
    throw Error(`Choose one to ${visualSourceLimits.maxImages} images or one short clip.`);
  // A multi-file selection can only be images. Check every size before decoding any of them.
  if(files.length===1 && first.size>visualSourceLimits.clipMiB*visualMiB)
    throw Error(`This file exceeds the upload limit. Resize images to ${visualSourceLimits.imageMiB} MiB or less, or trim clips to ${visualSourceLimits.clipMiB} MiB or less.`);
  if(files.length>1 && files.some(file=>file.size>visualSourceLimits.imageMiB*visualMiB))
    throw Error(`Choose images of ${visualSourceLimits.imageMiB} MiB or less each. Attach a video on its own.`);
  if(files.reduce((sum,file)=>sum+file.size,0)>visualSourceLimits.batchMiB*visualMiB)
    throw Error(`Choose no more than ${visualSourceLimits.batchMiB} MiB of source images per case.`);
}

function visualAbort(signal:AbortSignal):void {
  if(signal.aborted)throw new DOMException("Attachment preparation was cancelled.","AbortError");
}
function visualDimensions(width:number,height:number):void {
  if(!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width<1 || height<1 || width>8192 || height>8192 || width*height>16_777_216)
    throw Error("Choose media up to 16 megapixels and 8,192 pixels per side.");
}

function visualImageSize(bytes:Uint8Array):[number,number]|undefined {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length>=33 && bytes[0]===137 && view.getUint32(0)===0x89504e47 && view.getUint32(4)===0x0d0a1a0a && view.getUint32(8)===13 && view.getUint32(12)===0x49484452)
    return [view.getUint32(16),view.getUint32(20)];
  if(bytes.length<4 || view.getUint16(0)!==0xffd8)return;
  let offset=2;
  while(offset+4<=bytes.length && bytes[offset]===255) {
    while(bytes[offset]===255)offset++;
    const marker=bytes[offset++];
    if(marker===0xd9 || marker===0xda || offset+2>bytes.length)break;
    const length=view.getUint16(offset);
    if(length<2 || offset+length>bytes.length)break;
    if(marker!==undefined && [0xc0,0xc1,0xc2].includes(marker) && length>=8)return [view.getUint16(offset+5),view.getUint16(offset+3)];
    offset+=length;
  }
  throw Error("This JPEG has an unsupported header. Export it as a standard JPEG or PNG.");
}

async function visualCanvasFrame(source:CanvasImageSource,width:number,height:number,signal:AbortSignal):Promise<Uint8Array> {
  visualAbort(signal);
  visualDimensions(width,height);
  const ratio=Math.min(1,visualCaptureLimits.side/Math.max(width,height));
  const canvas=document.createElement("canvas");
  canvas.width=Math.max(1,Math.round(width*ratio));
  canvas.height=Math.max(1,Math.round(height*ratio));
  try {
    const ctx=canvas.getContext("2d",{alpha:false});
    if(!ctx)throw Error("DASH could not prepare the visual frame on this device.");
    ctx.fillStyle="#000";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(source,0,0,canvas.width,canvas.height);
    const png=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error("This frame could not be read.")),"image/png"));
    visualAbort(signal);
    if(png.size>visualCaptureLimits.frameBytes)throw Error("This frame exceeds the 7 MiB image budget.");
    const bytes=new Uint8Array(await png.arrayBuffer());
    visualAbort(signal);
    return bytes;
  } finally {canvas.width=canvas.height=1;}
}

function visualVideoEvent(video:HTMLVideoElement,eventName:string,signal:AbortSignal,start:()=>void):Promise<void> {
  visualAbort(signal);
  return new Promise((resolve,reject)=>{
    const finish=(error?:Error)=>{
      clearTimeout(timer);
      video.removeEventListener(eventName,onReady);
      video.removeEventListener("error",onError);
      signal.removeEventListener("abort",onAbort);
      if(error)reject(error);else resolve();
    };
    const onReady=()=>finish();
    const onError=()=>finish(Error("This clip could not be decoded. Choose a supported MP4 or WebM video."));
    const onAbort=()=>finish(new DOMException("Attachment preparation was cancelled.","AbortError"));
    const timer=setTimeout(()=>finish(Error("The clip did not finish decoding. Choose a shorter clip or upload its frames.")),15000);
    video.addEventListener(eventName,onReady,{once:true});
    video.addEventListener("error",onError,{once:true});
    signal.addEventListener("abort",onAbort,{once:true});
    try {start();} catch {onError();}
  });
}

async function decodedVisualFrame(video:HTMLVideoElement,timestampMs:number,signal:AbortSignal):Promise<VideoFrame> {
  const targetUs=timestampMs*1000;
  // A loaded or seeked element can still paint black or expose the preceding frame.
  // Explicitly seek even at zero. Retry the seek once if the decoder has not caught up.
  for(let attempt=0;attempt<2;attempt++) {
    await visualVideoEvent(video,"seeked",signal,()=>{video.currentTime=timestampMs/1000;});
    visualAbort(signal);
    let frame:VideoFrame;
    try {frame=new VideoFrame(video);}
    catch(error) {
      if(error instanceof DOMException && error.name==="InvalidStateError")continue;
      throw error;
    }
    // Presentation intervals include their start and exclude their end. A timestamp
    // rounded up by one microsecond can still represent the requested start.
    const offsetUs=targetUs-frame.timestamp;
    if((offsetUs>=-1 && offsetUs<=0) || (offsetUs>0 && frame.duration!==null && offsetUs<frame.duration))return frame;
    frame.close();
  }
  throw Error(`The video decoder could not confirm the frame at ${timestampMs} ms. Export the clip again or upload its frames.`);
}

async function captureVisualVideo(file:File,signal:AbortSignal):Promise<UiVisualCapture> {
  const video=document.createElement("video");
  video.preload="metadata";
  video.muted=true;
  video.playsInline=true;
  const url=URL.createObjectURL(file);
  try {
    // Validate declared frame dimensions at metadata time, before seeking.
    await visualVideoEvent(video,"loadedmetadata",signal,()=>{video.src=url;video.load();});
    visualDimensions(video.videoWidth,video.videoHeight);
    if(!Number.isFinite(video.duration) || video.duration<=0 || video.duration>visualSourceLimits.clipSeconds)
      throw Error(`Choose a clip with a known duration of up to ${visualSourceLimits.clipSeconds} seconds, or upload individual frames.`);
    const times=[...new Set([0,1,2,3].map(i=>Math.floor(video.duration*1000*i/4)))];
    if(video.readyState<video.HAVE_CURRENT_DATA)await visualVideoEvent(video,"loadeddata",signal,()=>{video.preload="auto";});
    const frames:UiVisualCapture["frames"]=[];
    for(const timestampMs of times) {
      const frame=await decodedVisualFrame(video,timestampMs,signal);
      try {frames.push({timestampMs,bytes:await visualCanvasFrame(frame,video.videoWidth,video.videoHeight,signal)});}
      finally {frame.close();}
    }
    return {kind:"sampled-video",frames};
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function captureVisualFiles(files:readonly File[],signal:AbortSignal):Promise<UiVisualCapture> {
  visualAbort(signal);
  checkVisualSourceSizes(files);
  const frames:UiVisualCapture["frames"]=[];
  let total=0;
  for(const file of files) {
    visualAbort(signal);
    const header=new Uint8Array(await file.slice(0,512*1024).arrayBuffer());
    visualAbort(signal);
    const size=visualImageSize(header);
    if(!size) {
      const webm=header[0]===0x1a && header[1]===0x45 && header[2]===0xdf && header[3]===0xa3;
      const mp4=header[4]===0x66 && header[5]===0x74 && header[6]===0x79 && header[7]===0x70;
      if(!webm && !mp4)throw Error("Choose JPEG or PNG images, or one MP4 or WebM video.");
      if(files.length!==1)throw Error("Attach one video at a time, or attach an ordered set of images.");
      return captureVisualVideo(file,signal);
    }
    if(file.size>visualSourceLimits.imageMiB*visualMiB)
      throw Error(`Resize this image to ${visualSourceLimits.imageMiB} MiB or less and attach it again.`);
    visualDimensions(...size);
    let bitmap:ImageBitmap;
    try {bitmap=await createImageBitmap(file);} catch {throw Error("This image could not be decoded. Export it as JPEG or PNG.");}
    try {
      const bytes=await visualCanvasFrame(bitmap,bitmap.width,bitmap.height,signal);
      total+=bytes.length;
      if(total>visualCaptureLimits.totalBytes)throw Error("The prepared frames exceed 32 MiB. Choose fewer images.");
      frames.push({bytes});
    } finally {bitmap.close();}
  }
  return {kind:"images",frames};
}
