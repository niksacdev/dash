import {createHash} from "node:crypto";
import type {DatabaseSync} from "node:sqlite";
import {setImmediate as yieldTurn} from "node:timers/promises";
import {crc32,inflateSync} from "node:zlib";
import {z} from "zod";
import {transaction} from "./domain-profiles.cjs";

export const VISUAL_FRAME_LIMIT=24;
export const VISUAL_FRAME_BYTES=7*1024*1024;
export const VISUAL_TOTAL_BYTES=32*1024*1024;
const frameSide=1280;
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const timestamp=z.number().int().min(0).max(86_400_000);
const camera=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 _-]{0,31}$/);
const kind=z.enum(["images","sampled-video"]);
const geometry=z.number().int().min(1).max(frameSide);
const metadata=z.strictObject({sha256:hash,width:geometry.optional(),height:geometry.optional(),timestampMs:timestamp.optional(),camera:camera.optional()});
const relabelFrames=z.array(z.strictObject({index:z.number().int().min(0).max(VISUAL_FRAME_LIMIT-1),timestampMs:timestamp.optional(),camera:camera.optional()})).min(1).max(VISUAL_FRAME_LIMIT);
const captureFrame=z.strictObject({bytes:z.instanceof(Uint8Array),timestampMs:timestamp.optional(),camera:camera.optional()});
const captureSchema=z.strictObject({kind,frames:z.array(captureFrame).min(1).max(VISUAL_FRAME_LIMIT)});
function validSequence(value:{kind:string;frames:readonly {timestampMs?:number|undefined}[]}):boolean {
  if(value.kind==="images")return true;
  let last=-1;
  return value.frames.length<=4 && value.frames.every(frame=>{
    if(frame.timestampMs===undefined || frame.timestampMs>60_000 || frame.timestampMs<=last)return false;
    last=frame.timestampMs;
    return true;
  });
}
export const visualDescriptorSchema=z.strictObject({
  evidenceId:hash,kind,frames:z.array(metadata).min(1).max(VISUAL_FRAME_LIMIT),
}).refine(validSequence);
export type VisualDescriptor=z.infer<typeof visualDescriptorSchema>;
export type VisualFrameDescriptor=VisualDescriptor["frames"][number];
export interface VisualWireFrame extends VisualFrameDescriptor {dataUrl:string}
const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);
const digest=(value:Buffer|string)=>createHash("sha256").update(value).digest("hex");
const unavailable=()=>Error("Saved visual evidence is missing or has changed. Attach the source again before starting the run.");
const badFrame=()=>Error("This frame could not be decoded safely. Attach a supported image or clip again.");

// Only canonicalizable 8-bit RGB(A) canvas frames cross IPC. Drop all ancillary
// chunks before invoking the native decoder (including profiles, text and EXIF).
function inspectedPng(raw:Uint8Array):{bytes:Buffer;width:number;height:number} {
  const data=Buffer.from(raw.buffer,raw.byteOffset,raw.byteLength);
  if(data.length<45 || data.length>VISUAL_FRAME_BYTES || !data.subarray(0,8).equals(pngSignature))throw badFrame();
  const parts:Buffer[]=[pngSignature],compressed:Buffer[]=[];
  let offset=8,width=0,height=0,channels=0,ended=false,chunks=0;
  while(offset+12<=data.length && ++chunks<=4096) {
    const size=data.readUInt32BE(offset);
    const end=offset+12+size;
    if(end>data.length)throw badFrame();
    if(crc32(data.subarray(offset+4,end-4))!==data.readUInt32BE(end-4))throw badFrame();
    const name=data.toString("latin1",offset+4,offset+8);
    if(offset===8 && name!=="IHDR")throw badFrame();
    if(name==="IHDR") {
      if(offset!==8 || size!==13)throw badFrame();
      width=data.readUInt32BE(offset+8);
      height=data.readUInt32BE(offset+12);
      const color=data[offset+17];
      if(!width || !height || width>frameSide || height>frameSide ||
        data[offset+16]!==8 || (color!==2 && color!==6) || data[offset+18]!==0 || data[offset+19]!==0 || data[offset+20]!==0)throw badFrame();
      channels=color===2?3:4;
    } else if(name==="IDAT") {
      compressed.push(data.subarray(offset+8,end-4));
    } else if(name==="IEND") {
      if(size!==0 || end!==data.length || !compressed.length)throw badFrame();
      ended=true;
    } else {
      if(!/^[a-z][A-Za-z]{3}$/.test(name))throw badFrame();
      offset=end;
      continue;
    }
    parts.push(data.subarray(offset,end));
    offset=end;
  }
  if(!ended)throw badFrame();
  const scanBytes=height*(1+width*channels);
  try {
    if(inflateSync(Buffer.concat(compressed),{maxOutputLength:scanBytes}).length!==scanBytes)throw badFrame();
  } catch {throw badFrame();}
  return {bytes:Buffer.concat(parts),width,height};
}

type NormalizePng=(bytes:Buffer,width:number,height:number)=>Buffer;
export class VisualEvidenceStore {
  private saving=false;
  constructor(private readonly db:DatabaseSync, private readonly limits={bytes:512*1024*1024,bundles:8192}) {
    db.exec("CREATE TABLE IF NOT EXISTS visual_frames(sha256 TEXT PRIMARY KEY, bytes BLOB NOT NULL); CREATE TABLE IF NOT EXISTS visual_bundles(id TEXT PRIMARY KEY, manifest TEXT NOT NULL)");
  }

  async save(raw:unknown,normalize:NormalizePng):Promise<VisualDescriptor> {
    if(this.saving)throw Error("Another attachment is being saved. Try this attachment again when it finishes.");
    // Reject oversized lists before schema parsing walks the elements.
    if(!raw || typeof raw!=="object" || !("frames" in raw) || !Array.isArray(raw.frames) ||
      !raw.frames.length || raw.frames.length>VISUAL_FRAME_LIMIT)throw Error("Choose one to 24 images or one short video.");
    const parsed=captureSchema.safeParse(raw);
    if(!parsed.success || !validSequence(parsed.data))throw Error("Check the frame labels and timestamps before attaching this evidence.");
    const {kind,frames:input}=parsed.data;
    if(input.some(item=>!item.bytes.length || item.bytes.length>VISUAL_FRAME_BYTES) ||
      input.reduce((n,item)=>n+item.bytes.length,0)>VISUAL_TOTAL_BYTES)throw Error("This attachment exceeds the 32 MiB frame budget. Choose fewer or smaller images.");
    this.saving=true;
    try {
      const unique=new Map<string,Buffer>();
      const frames:VisualFrameDescriptor[]=[];
      let bytes=0;
      for(const inputFrame of input) {
        await yieldTurn();
        const png=inspectedPng(inputFrame.bytes);
        const jpeg=normalize(png.bytes,png.width,png.height);
        bytes+=jpeg.length;
        if(jpeg.length<4 || jpeg[0]!==255 || jpeg[1]!==216 || jpeg.at(-2)!==255 || jpeg.at(-1)!==217)throw badFrame();
        if(jpeg.length>VISUAL_FRAME_BYTES || bytes>VISUAL_TOTAL_BYTES)throw Error("The prepared images exceed the visual evidence budget.");
        const sha256=digest(jpeg);
        unique.set(sha256,jpeg);
        frames.push({sha256,width:png.width,height:png.height,...(inputFrame.timestampMs===undefined?{}:{timestampMs:inputFrame.timestampMs}),...(inputFrame.camera?{camera:inputFrame.camera}:{})});
      }
      return transaction(this.db,()=>{
        const put=this.db.prepare("INSERT OR IGNORE INTO visual_frames(sha256,bytes) VALUES (?,?)");
        for(const [key,value] of unique)put.run(key,value);
        return this.saveManifest(kind,frames);
      });
    } finally {this.saving=false;}
  }

  private saveManifest(kind:VisualDescriptor["kind"],frames:VisualFrameDescriptor[]):VisualDescriptor {
    const manifest=JSON.stringify({kind,frames});
    const evidenceId=digest(manifest);
    this.db.prepare("INSERT OR IGNORE INTO visual_bundles(id,manifest) VALUES (?,?)").run(evidenceId,manifest);
    const usage=this.db.prepare("SELECT COALESCE(SUM(length(bytes)),0) AS size,(SELECT COUNT(*) FROM visual_bundles) AS bundles FROM visual_frames").get();
    if(Number(usage?.size)>this.limits.bytes || Number(usage?.bundles)>this.limits.bundles)throw Error("The local visual evidence store is full. Save the drafts you want to keep, quit DASH and reopen it to reclaim unused attachments. If all evidence belongs to saved runs or drafts, reuse an existing attachment.");
    return {evidenceId,kind,frames};
  }

  // Called once, under Electron's per-profile single-instance lock, before the
  // first renderer opens. Never collect while an editor may hold unsaved refs.
  pruneUnusedOnStartup():boolean {
    if(!this.db.prepare("SELECT 1 AS present FROM visual_bundles LIMIT 1").get())return true;
    return transaction(this.db,()=>{
      const records="WITH records(body) AS (SELECT manifest FROM runs UNION ALL SELECT body FROM workbench_drafts) ";
      const ambiguous=this.db.prepare(records+
        "SELECT 1 AS present FROM records WHERE CASE WHEN body IS NULL OR NOT json_valid(body) THEN 1 "+
        "WHEN json_type(body)!='object' THEN 1 WHEN json_type(body,'$.visualEvidence') IS NULL THEN 0 "+
        "WHEN json_type(body,'$.visualEvidence')!='array' THEN 1 ELSE EXISTS ("+
        "SELECT 1 FROM json_each(body,'$.visualEvidence') e WHERE CASE WHEN e.type!='object' THEN 1 "+
        "ELSE COALESCE(json_type(e.value,'$.evidenceId')='text' AND length(json_extract(e.value,'$.evidenceId'))=64 "+
        "AND json_extract(e.value,'$.evidenceId') NOT GLOB '*[^a-f0-9]*',0)=0 END) END LIMIT 1").get();
      if(ambiguous)return false;
      // Unknown or damaged references can still matter during workspace recovery.
      const pinned=records+", pinned(id) AS (SELECT DISTINCT json_extract(e.value,'$.evidenceId') FROM records JOIN json_each(body,'$.visualEvidence') e) ";
      if(this.db.prepare(pinned+"SELECT 1 FROM pinned WHERE id NOT IN (SELECT id FROM visual_bundles) LIMIT 1").get())return false;
      const keep=this.db.prepare(pinned+"SELECT id FROM pinned");
      for(const row of keep.iterate()){
        try {this.describe(row.id);} catch {return false;}
      }
      const removed=this.db.prepare(pinned+"DELETE FROM visual_bundles WHERE id NOT IN (SELECT id FROM pinned)").run();
      if(!removed.changes)return true;
      this.db.exec("DELETE FROM visual_frames WHERE sha256 NOT IN (SELECT json_extract(e.value,'$.sha256') FROM visual_bundles JOIN json_each(manifest,'$.frames') e)");
      return true;
    });
  }

  revise(id:unknown,raw:unknown):VisualDescriptor {
    const source=this.describe(id);
    if(!Array.isArray(raw) || raw.length!==source.frames.length)throw Error("Keep every frame when revising evidence.");
    const parsed=relabelFrames.safeParse(raw);
    if(!parsed.success || new Set(parsed.data.map(row=>row.index)).size!==source.frames.length)throw Error("Each frame needs a unique position, a valid camera label and a non-negative time.");
    const frames=parsed.data.map((row,position)=>{
      const prior=source.frames[row.index];
      if(!prior)throw Error("Choose an existing frame from this attachment.");
      if(source.kind==="sampled-video" && (row.index!==position || row.timestampMs!==prior.timestampMs))throw Error("Keep the original sample times and order for a video.");
      return {sha256:prior.sha256,width:prior.width,height:prior.height,...(row.timestampMs===undefined?{}:{timestampMs:row.timestampMs}),...(row.camera?{camera:row.camera}:{})};
    });
    return transaction(this.db,()=>this.saveManifest(source.kind,frames));
  }

  describe(id:unknown):VisualDescriptor {
    const key=hash.safeParse(id);
    if(!key.success)throw unavailable();
    const row=this.db.prepare("SELECT manifest FROM visual_bundles WHERE id=? AND length(manifest)<=12000").get(key.data);
    if(typeof row?.manifest!=="string" || row.manifest.length>12_000 || digest(row.manifest)!==key.data)throw unavailable();
    try {
      const manifest:unknown=JSON.parse(row.manifest);
      if(!manifest || typeof manifest!=="object")throw unavailable();
      return visualDescriptorSchema.parse({...manifest,evidenceId:key.data});
    } catch {throw unavailable();}
  }

  private frameBytes(frame:VisualFrameDescriptor):Buffer {
    const row=this.db.prepare("SELECT bytes FROM visual_frames WHERE sha256=? AND length(bytes) BETWEEN 4 AND ?").get(frame.sha256,VISUAL_FRAME_BYTES);
    if(!(row?.bytes instanceof Uint8Array))throw unavailable();
    const value=Buffer.from(row.bytes.buffer,row.bytes.byteOffset,row.bytes.byteLength);
    if(digest(value)!==frame.sha256)throw unavailable();
    return value;
  }

  // Verify saved rows, including the total transmitted size when identical frames repeat.
  private *verifiedFrames(id:unknown):Generator<[VisualFrameDescriptor,Buffer]> {
    let total=0;
    for(const frame of this.describe(id).frames){
      const bytes=this.frameBytes(frame);
      total+=bytes.length;
      if(total>VISUAL_TOTAL_BYTES)throw unavailable();
      yield [frame,bytes];
    }
  }

  verifyFrames(id:unknown):void {
    for(const _frame of this.verifiedFrames(id)){ /* Verify bytes without retaining them. */ }
  }

  readFrame(id:unknown,index:unknown):string {
    const frame=typeof index==="number" && Number.isSafeInteger(index)?this.describe(id).frames[index]:undefined;
    if(!frame)throw unavailable();
    return "data:image/jpeg;base64,"+this.frameBytes(frame).toString("base64");
  }

  readFrames(id:unknown):VisualWireFrame[] {
    return Array.from(this.verifiedFrames(id),([frame,bytes])=>({...frame,dataUrl:"data:image/jpeg;base64,"+bytes.toString("base64")}));
  }
}
