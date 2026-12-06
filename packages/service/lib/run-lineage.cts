import type {DatabaseSync} from "node:sqlite";
import {randomUUID} from "node:crypto";
import {setImmediate as yieldToDesktop} from "node:timers/promises";
import {z} from "zod";
import {transaction} from "./domain-profiles.cjs";
import type {RunManifest} from "./run-types.cjs";

const key=z.string().min(1);
const lineage=z.object({seriesId:z.uuid(),version:z.int().positive(),baselineRunId:key,parentRunId:key.nullable()});
export type RunLineage=z.infer<typeof lineage>;
const identity=z.object({run:key,mode:z.enum(["quick","dataset"]),fixture:z.union([z.literal(0),z.literal(1)]),title:key,candidate:key,
  family:key.nullable(),approved:key.nullable(),source:key.nullable(),parent:key.nullable(),dataset:key.nullable(),
  pack:key.nullable(),industry:key.nullable(),datasetFamily:key.nullable()});
type Identity=z.infer<typeof identity>;
const identityFields=`r.id AS run,json_extract(r.manifest,'$.mode') AS mode,json_extract(r.manifest,'$.fixture') AS fixture,
  json_extract(r.manifest,'$.title') AS title,json_extract(r.manifest,'$.candidates[0].id') AS candidate,
  json_extract(r.manifest,'$.approvedPrompt.familyId') AS family,json_extract(r.manifest,'$.approvedPromptId') AS approved,
  json_extract(r.manifest,'$.approvedPrompt.sourceRunId') AS source,json_extract(r.manifest,'$.parentId') AS parent,
  json_extract(r.manifest,'$.datasetId') AS dataset,json_extract(r.manifest,'$.pack.id') AS pack,
  COALESCE(json_extract(r.manifest,'$.datasetMetadata.industry'),json_extract(r.manifest,'$.industry'),json_extract(r.manifest,'$.approvedPrompt.domain')) AS industry,
  json_extract(r.manifest,'$.datasetMetadata.family') AS datasetFamily`;
const fields="v.series AS seriesId,v.version,root.run AS baselineRunId,v.parent AS parentRunId";
const roots=" JOIN run_series_versions root ON root.series=v.series AND root.version=1";

export class RunLineages {
  private readonly catalogAvailable:boolean;
  constructor(private db:DatabaseSync){
    this.catalogAvailable=!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='dataset_catalog'").get();
    transaction(db,()=>{
      const initialized=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='run_series_versions'").get();
      if(initialized)return;
      db.exec(`CREATE TABLE run_series_versions(run TEXT PRIMARY KEY REFERENCES runs(id),series TEXT NOT NULL REFERENCES run_series(id),
        version INTEGER NOT NULL CHECK(version>0),parent TEXT REFERENCES runs(id),family TEXT,approved TEXT,attempts INTEGER NOT NULL DEFAULT 0,
        UNIQUE(series,version));
        CREATE INDEX series_prompt_family ON run_series_versions(family,series,version) WHERE family IS NOT NULL;
        CREATE INDEX series_prompt_revision ON run_series_versions(family,approved) WHERE approved IS NOT NULL;
        CREATE TABLE run_series_legacy_map(original TEXT PRIMARY KEY,canonical TEXT NOT NULL);`);
      db.exec(`CREATE TABLE run_series_import(id INTEGER PRIMARY KEY CHECK(id=1),last_row INTEGER NOT NULL,end_row INTEGER NOT NULL);
        INSERT INTO run_series_import SELECT 1,0,COALESCE(MAX(rowid),0) FROM runs;`);
    });
    this.restoreBatch();
  }
  restoreBatch():boolean {
    const progress=this.db.prepare("SELECT last_row,end_row FROM run_series_import WHERE id=1").get();
    if(!progress || progress.last_row===progress.end_row)return false;
    return transaction(this.db,()=>{
      const cursor=this.db.prepare("SELECT last_row,end_row FROM run_series_import WHERE id=1").get();
      if(!cursor)return false;
      const end=z.int().parse(cursor.end_row),last=z.int().parse(cursor.last_row);
      const rows=this.db.prepare(`WITH page AS (SELECT rowid AS position,* FROM runs WHERE rowid>? AND rowid<=? ORDER BY rowid LIMIT 32)
        SELECT r.position,${identityFields},json_extract(r.manifest,'$.id') AS recordedId,q.series AS legacy
        FROM page r LEFT JOIN quick_repeat_lineage q ON q.run=r.id WHERE json_valid(r.manifest) ORDER BY r.position`).all(last,end);
      // Advance by underlying rowids even when a damaged manifest cannot be read.
      const next=Number(this.db.prepare("SELECT MAX(rowid) AS n FROM (SELECT rowid FROM runs WHERE rowid>? AND rowid<=? ORDER BY rowid LIMIT 32)").get(last,end)?.n ?? end);
      for(const row of rows){
        const item=identity.safeParse(row);
        if(item.success && row.recordedId===item.data.run && !this.forRun(item.data.run))
          this.allocate(item.data,typeof row.legacy==="string"?this.legacySeries(row.legacy,item.data):undefined,true);
      }
      this.db.prepare("UPDATE run_series_import SET last_row=? WHERE id=1").run(next);
      return next<end;
    });
  }
  async restore(signal?:AbortSignal):Promise<void>{
    while(!signal?.aborted && this.restoreBatch())await yieldToDesktop();
  }
  private legacySeries(previous:string,item:Identity):string {
    const saved=this.db.prepare("SELECT canonical FROM run_series_legacy_map WHERE original=?").get(previous);
    let canonical=saved?key.parse(saved.canonical):previous;
    if(!saved){
      const original=this.db.prepare("SELECT name,base_run,base_candidate FROM run_series WHERE id=?").get(previous);
      const extra=this.db.prepare(`SELECT 1 FROM run_series_members m WHERE m.series=? AND
        NOT EXISTS (SELECT 1 FROM quick_repeat_lineage q WHERE q.series=m.series AND q.run=m.run) LIMIT 1`).get(previous);
      const omitted=this.db.prepare(`SELECT 1 FROM quick_repeat_lineage q JOIN runs r ON r.id=q.run
        JOIN json_each(CASE WHEN json_valid(r.manifest) THEN json_extract(r.manifest,'$.candidates') END) c
        WHERE q.series=? AND q.attached=1 AND NOT EXISTS (SELECT 1 FROM run_series_members m
          WHERE m.series=q.series AND m.run=q.run AND m.candidate=json_extract(c.value,'$.id')) LIMIT 1`).get(previous);
      // A pre-version repeat group can contain unrelated persisted members. Keep its original
      // collection and receipts accessible separately from the new verified canonical history.
      const mixed=this.db.prepare(`SELECT 1 FROM (SELECT ${identityFields} FROM quick_repeat_lineage q
        JOIN runs r ON r.id=q.run WHERE q.series=? AND json_valid(r.manifest))
        WHERE mode IS NOT ? OR fixture IS NOT ? OR (? IS NOT NULL AND family IS NOT NULL AND family!=?)
        OR (? IS NOT NULL AND industry IS NOT NULL AND lower(trim(industry))!=lower(trim(?)))
        OR (? IS NOT NULL AND pack IS NOT NULL AND pack!=?) OR (? IS NOT NULL AND datasetFamily IS NOT NULL AND
        lower(trim(datasetFamily))!=lower(trim(?))) LIMIT 1`)
        .get(previous,item.mode,item.fixture,item.family,item.family,item.industry,item.industry,item.pack,item.pack,item.datasetFamily,item.datasetFamily);
      // Preserve a person's curated baseline or extra comparison members at their original link.
      if(!original || !z.uuid().safeParse(previous).success || original.base_run!==item.run || original.base_candidate!==item.candidate || extra || omitted || mixed){
        canonical=randomUUID();
        this.db.prepare("INSERT INTO run_series VALUES(?,?,?,?)").run(canonical,item.title.slice(0,100),item.run,item.candidate);
      }
      this.db.prepare("INSERT INTO run_series_legacy_map VALUES(?,?)").run(previous,canonical);
    }
    return canonical;
  }
  forRun(run:string):RunLineage|undefined {
    const row=this.db.prepare("SELECT "+fields+" FROM run_series_versions v"+roots+" WHERE v.run=?").get(run);
    return row?lineage.parse(row):undefined;
  }
  all(ids?:string[]):Map<string,RunLineage>{
    const where=ids?" WHERE v.run IN (SELECT value FROM json_each(?))":"";
    const rows=this.db.prepare("SELECT v.run,"+fields+" FROM run_series_versions v"+roots+where).all(...(ids?[JSON.stringify(ids)]:[]));
    return new Map(rows.map(row=>[key.parse(row.run),lineage.parse(row)]));
  }
  page(series:string,limit:number,offset:number){
    return this.db.prepare("SELECT v.run AS runId,r.status,r.created,"+fields+" FROM run_series_versions v"+roots+
      " JOIN runs r ON r.id=v.run WHERE v.series=? ORDER BY v.version LIMIT ? OFFSET ?").all(series,limit,offset).map(row=>({
        runId:key.parse(row.runId),created:z.string().parse(row.created),status:key.parse(row.status),lineage:lineage.parse(row)}));
  }
  /** Call within the transaction that inserts the queued run. */
  register(manifest:RunManifest,parent:string|undefined,request:string|undefined,fingerprint:string){
    const prompt=manifest.approvedPrompt;
    const data=identity.parse({run:manifest.id,mode:manifest.mode,fixture:Number(manifest.fixture),title:manifest.title,
      candidate:manifest.candidates[0]?.id,family:prompt?.familyId ?? null,approved:prompt?.id ?? null,
      source:typeof prompt?.sourceRunId==="string"?prompt.sourceRunId:null,parent:parent ?? null,dataset:manifest.datasetId,
      pack:manifest.pack?.id ?? null,datasetFamily:manifest.datasetMetadata?.family ?? null,
      industry:manifest.datasetMetadata?.industry ?? manifest.industry ?? prompt?.domain ?? null});
    return this.allocate(data,undefined,false,request,fingerprint);
  }
  private scopeFor(item:Identity){
    // The snapshot's recorded fields take precedence. Older runs may predate dataset metadata.
    const stored=this.catalogAvailable && item.dataset && (!item.pack || !item.industry || !item.datasetFamily)
      ?this.db.prepare("SELECT pack,industry_key,family_key FROM dataset_catalog WHERE dataset_id=?").get(item.dataset):undefined;
    const normal=(value:unknown)=>typeof value==="string" && value.trim()?value.trim().toLowerCase():null;
    return [normal(item.pack ?? stored?.pack),normal(item.industry ?? stored?.industry_key),normal(item.datasetFamily ?? stored?.family_key)];
  }
  private sameScope(a:Identity,b:Identity){
    if(a.mode!==b.mode || a.fixture!==b.fixture || (a.family && b.family && a.family!==b.family))return false;
    const axes=this.scopeFor(a),other=this.scopeFor(b);
    if(axes.some((v,i)=>v && other[i] && v!==other[i]))return false;
    if(a.mode==="quick")return !!a.family && a.family===b.family || !!a.approved && a.approved===b.approved;
    // A shared snapshot proves identity for historical runs missing family metadata. Different
    // snapshots require the full, verified pack/industry/family tuple.
    return !!a.dataset && !!b.dataset && (a.dataset===b.dataset || axes.every((v,i)=>v!==null && v===other[i]));
  }
  private allocate(item:Identity,legacy?:string,historical=false,request?:string,fingerprint?:string):RunLineage {
    const {run,family,mode,fixture}=item;
    const group=family?JSON.stringify([mode,fixture,family]):null;
    const read=(column:"run"|"series",id:string)=>{
      const row=this.db.prepare(`SELECT ${identityFields},v.series FROM run_series_versions v JOIN runs r ON r.id=v.run
        WHERE v.${column}=? ${column==="series"?"AND v.version=1":""} AND json_valid(r.manifest) AND json_extract(r.manifest,'$.id')=r.id`).get(id);
      const parsed=identity.safeParse(row);
      return parsed.success?{item:parsed.data,series:key.parse(row?.series)}:undefined;
    };
    // On first use of an approved revision, keep the actual run used to prepare it. Reusing
    // that revision later is a new run and normally continues the latest run in its family.
    const firstUse=item.approved && !this.db.prepare("SELECT 1 FROM run_series_versions WHERE family=? AND approved=? LIMIT 1").get(group,item.approved);
    const source=item.parent || (firstUse?item.source:null);
    const origin=source?read("run",source):undefined;
    const valid=origin && this.sameScope(item,origin.item) && (!legacy || origin.series===legacy);
    const incompatible="The source run belongs to a different evaluation workflow or dataset family, or is unavailable. Reopen its report to continue.";
    if(source && !valid && !historical)throw Error(incompatible);
    const isolate=!!source && !valid;
    let series=isolate?undefined:(legacy || (valid?origin.series:undefined)),parent=valid?source:null;
    if(!series && !source && group){
      const known=this.db.prepare("SELECT DISTINCT series FROM run_series_versions WHERE family=? LIMIT 2").all(group);
      if(known.length===1)series=key.parse(known[0].series);
    }
    if(series){
      const baseline=read("series",series);
      const hasBaseline=!!this.db.prepare("SELECT 1 FROM run_series_versions WHERE series=? AND version=1").get(series);
      if(hasBaseline && (!baseline || !this.sameScope(item,baseline.item))){
        if(source && !historical)throw Error(incompatible);
        series=undefined;parent=null;
      }
    }
    const latest=series?this.db.prepare("SELECT run,version FROM run_series_versions WHERE series=? ORDER BY version DESC LIMIT 1").get(series):undefined;
    const version=latest?z.int().positive().parse(latest.version)+1:1;
    if(!parent && latest)parent=key.parse(latest.run);
    if(!series){
      series=randomUUID();
      this.db.prepare("INSERT INTO run_series VALUES(?,?,?,?)").run(series,item.title.slice(0,100),run,item.candidate);
    }
    this.db.prepare("INSERT INTO run_series_versions(run,series,version,parent,family,approved) VALUES(?,?,?,?,?,?)")
      .run(run,series,version,parent,group,item.approved);
    if(legacy)this.db.prepare("UPDATE quick_repeat_lineage SET attached=CASE WHEN series=? THEN attached ELSE 0 END,series=? WHERE run=?")
      .run(series,series,run);
    else this.db.prepare("INSERT INTO quick_repeat_lineage(run,series,request,request_hash,attached) VALUES(?,?,?,?,0)")
      .run(run,series,request ?? null,request?fingerprint ?? null:null);
    const result=this.forRun(run);
    if(!result)throw Error("The run version could not be saved with its baseline.");
    return result;
  }
}
