import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {crc32,deflateSync} from "node:zlib";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {VisualEvidenceStore,VISUAL_FRAME_BYTES} from "../lib/visual-evidence.cjs";

function chunk(type:string,data:Buffer):Buffer {
  const name=Buffer.from(type);
  const size=Buffer.alloc(4),crc=Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(Buffer.concat([name,data])));
  return Buffer.concat([size,name,data,crc]);
}
function png({width=1,height=1,value=0,extra=Buffer.alloc(0),scan=Buffer.from([0,value,value,value,255])}:{width?:number;height?:number;value?:number;extra?:Buffer;scan?:Buffer}={}):Buffer {
  const header=Buffer.from([0,0,0,0,0,0,0,0,8,6,0,0,0]);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height,4);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),extra,chunk("IDAT",deflateSync(scan)),chunk("IEND",Buffer.alloc(0))]);
}
// Stand-in for Electron's native encoder. The real desktop smoke exercises the native codec.
function encode(source:Buffer):Buffer {
  return Buffer.concat([Buffer.from([255,216]),createHash("sha256").update(source).digest(),Buffer.from([255,217])]);
}
const one={kind:"images",frames:[{bytes:png()}]};

test("normalized pixels deduplicate across cases, but labels, timestamps and order remain immutable after reopening",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"dash-media-"));
  let db=new DatabaseSync(join(dir,"local.db"));
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  let store=new VisualEvidenceStore(db);
  const privateText="private-synthetic-camera-note";
  const source=png({extra:chunk("tEXt",Buffer.from(privateText))});
  const frames=[{bytes:source,camera:"Front",timestampMs:0},{bytes:png({value:90}),camera:"Rear",timestampMs:125}];
  const first=await store.save({kind:"images",frames},normalized=>{
    assert.ok(!normalized.includes(Buffer.from(privateText)));
    return encode(normalized);
  });
  assert.deepEqual(await store.save({kind:"images",frames:[{...frames[0],bytes:png()},frames[1]]},encode),first);
  const reversed=await store.save({kind:"images",frames:[...frames].reverse()},encode);
  assert.notEqual(reversed.evidenceId,first.evidenceId);
  assert.deepEqual(store.revise(first.evidenceId,[{index:1,camera:"Rear",timestampMs:125},{index:0,camera:"Front",timestampMs:0}]),reversed);
  assert.throws(()=>store.revise(first.evidenceId,[{index:0},{index:0}]),/unique/);
  assert.throws(()=>store.revise(first.evidenceId,[{index:3},{index:0}]),/existing frame/);
  const clip=await store.save({kind:"sampled-video",frames},encode);
  assert.notEqual(clip.evidenceId,first.evidenceId);
  assert.throws(()=>store.revise(clip.evidenceId,[{index:0,timestampMs:0},{index:1,timestampMs:50}]),/original sample times/);
  assert.throws(()=>store.revise(clip.evidenceId,[{index:1,timestampMs:125},{index:0,timestampMs:0}]),/original sample times/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM visual_frames").get()?.n,2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM visual_bundles").get()?.n,3);
  assert.deepEqual(Object.keys(first.frames[0]!).sort(),["camera","height","sha256","timestampMs","width"]);
  db.close();
  db=new DatabaseSync(join(dir,"local.db"));
  store=new VisualEvidenceStore(db);
  assert.deepEqual(store.describe(first.evidenceId),first);
  store.verifyFrames(first.evidenceId);
  const wire=store.readFrames(first.evidenceId);
  assert.equal(wire[1]?.dataUrl,store.readFrame(first.evidenceId,1));
  assert.deepEqual(wire.map(item=>createHash("sha256").update(Buffer.from(item.dataUrl.split(",")[1]!,"base64")).digest("hex")),first.frames.map(item=>item.sha256));
  assert.throws(()=>store.readFrame(first.evidenceId,-1),/missing or has changed/);
  db.prepare("UPDATE visual_frames SET bytes=? WHERE sha256=?").run(Buffer.alloc(4),first.frames[0]!.sha256);
  assert.throws(()=>store.verifyFrames(first.evidenceId),/missing or has changed/);
  assert.throws(()=>store.readFrames(first.evidenceId),/missing or has changed/);
  db.prepare("UPDATE visual_bundles SET manifest=? WHERE id=?").run("{}",first.evidenceId);
  assert.throws(()=>store.describe(first.evidenceId),/missing or has changed/);
});

test("invalid media and hostile captures fail before codec or persistence",async t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const store=new VisualEvidenceStore(db);
  const brokenCrc=png();brokenCrc[32]^=1;
  const samples=[
    {kind:"images",frames:[{path:"/private/source.png",bytes:png()}]},
    {kind:"images",frames:[{bytes:png(),camera:"../camera"}]},
    {kind:"images",frames:Array(25).fill(one.frames[0])},
    {kind:"images",frames:[{bytes:Buffer.alloc(VISUAL_FRAME_BYTES+1)}]},
    {kind:"images",frames:[{bytes:png({width:1281})}]},
    {kind:"images",frames:[{bytes:png({scan:Buffer.alloc(4096)})}]},
    {kind:"images",frames:[{bytes:Buffer.concat([png(),Buffer.from("hidden")])}]},
    {kind:"images",frames:[{bytes:brokenCrc}]},
    {kind:"images",frames:[{bytes:png().subarray(0,24)}]},
    {kind:"sampled-video",frames:[{bytes:png()}]},
    {kind:"sampled-video",frames:[{bytes:png(),timestampMs:100},{bytes:png(),timestampMs:50}]},
    {kind:"sampled-video",frames:Array(5).fill({bytes:png(),timestampMs:0})},
  ];
  let invoked=0;
  for(const value of samples)await assert.rejects(store.save(value,data=>{invoked++;return encode(data);}));
  assert.equal(invoked,0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM visual_bundles").get()?.n,0);
  assert.throws(()=>store.readFrames("data:text/plain,private"),/missing or has changed/);
});

test("quota rollback leaves earlier evidence readable and reusing existing content incurs no charge",async t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const store=new VisualEvidenceStore(db,{bytes:36,bundles:2});
  const first=await store.save(one,encode);
  assert.deepEqual(await store.save(one,encode),first);
  await assert.rejects(store.save({kind:"images",frames:[{bytes:png({value:77})}]},encode),/store is full/);
  await store.save({kind:"images",frames:[{bytes:png(),camera:"A"}]},encode);
  await assert.rejects(store.save({kind:"images",frames:[{bytes:png(),camera:"B"}]},encode),/store is full/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM visual_frames").get()?.n,1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM visual_bundles").get()?.n,2);
  assert.equal(store.readFrames(first.evidenceId).length,1);
});

test("startup cleanup keeps every run and saved draft reference and their shared frames, then releases discarded private pixels",async t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  db.exec("CREATE TABLE runs(manifest TEXT); CREATE TABLE workbench_drafts(body TEXT)");
  const store=new VisualEvidenceStore(db);
  const run=await store.save(one,encode);
  const draft=await store.save({kind:"images",frames:[{bytes:png({value:8})}]},encode);
  const staleLabels=store.revise(draft.evidenceId,[{index:0,camera:"Old"}]);
  const unused=await store.save({kind:"images",frames:[{bytes:png({value:15})}]},encode);
  db.prepare("INSERT INTO runs VALUES (?)").run(JSON.stringify({visualEvidence:[{caseId:"example",...run}]}));
  db.prepare("INSERT INTO workbench_drafts VALUES (?)").run(JSON.stringify({visualEvidence:[{caseId:"draft-case",evidenceId:draft.evidenceId}]}));
  db.prepare("INSERT INTO runs VALUES (?)").run(JSON.stringify({legacy:true}));
  db.prepare("INSERT INTO runs VALUES (?)").run("damaged record");
  assert.equal(store.pruneUnusedOnStartup(),false);
  assert.equal(store.readFrames(unused.evidenceId).length,1);
  db.prepare("DELETE FROM runs WHERE manifest=?").run("damaged record");
  const ambiguous=JSON.stringify({visualEvidence:[{}]});
  db.prepare("INSERT INTO runs VALUES (?)").run(ambiguous);
  assert.equal(store.pruneUnusedOnStartup(),false);
  db.prepare("DELETE FROM runs WHERE manifest=?").run(ambiguous);
  assert.equal(store.pruneUnusedOnStartup(),true);
  store.verifyFrames(run.evidenceId);store.verifyFrames(draft.evidenceId);
  assert.throws(()=>store.describe(staleLabels.evidenceId),/missing/);
  assert.throws(()=>store.describe(unused.evidenceId),/missing/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM visual_frames").get()?.n,2);
  assert.equal(store.pruneUnusedOnStartup(),true);
});

test("a second import cannot overlap native normalization, and an encoder failure releases the gate",async t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const store=new VisualEvidenceStore(db);
  const active=store.save(one,()=>{throw Error("Synthetic encoder failure");});
  await assert.rejects(store.save(one,encode),/Another attachment/);
  await assert.rejects(active,/Synthetic encoder/);
  assert.equal((await store.save(one,encode)).frames.length,1);
});
