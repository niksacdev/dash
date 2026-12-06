import {createHash,randomUUID} from "node:crypto";
import type {DatabaseSync} from "node:sqlite";
import {metadata,type Catalog} from "./catalog.cjs";
import {parseDatasetRow,checkUserDatasetCase} from "./dataset-input.cjs";
import {errorMessage,isCaseRow,jsonText,stringValue,type DatasetCase,type ScenarioPack,type DatasetMetadata} from "./run-types.cjs";
import {maxDatasetFileBytes} from "./workspace-contract.cjs";

export const maxDatasetLineBytes=2_000_000;
export function setupPagedDatasets(db:DatabaseSync){
  db.exec(`CREATE TABLE IF NOT EXISTS paged_datasets(id TEXT PRIMARY KEY REFERENCES datasets(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS paged_dataset_cases(dataset_id TEXT NOT NULL REFERENCES paged_datasets(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL, case_id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(dataset_id,ordinal),
    UNIQUE(dataset_id,case_id)) WITHOUT ROWID`);
}

function storedCase(body:unknown){
  const row=jsonText(body);
  if(!isCaseRow(row))throw Error("Invalid saved dataset case.");
  return row;
}

export interface PagedCases extends Iterable<DatasetCase>{
  id:string;pack:string;name:string;metadata:DatasetMetadata;length:number;first:DatasetCase;readonly ids:string[];
  get(caseId:string):DatasetCase|undefined;page(offset:number,limit:number):DatasetCase[];
}
export function openPagedCases(db:DatabaseSync,id:string):PagedCases|undefined {
  const head=db.prepare(`SELECT d.pack,d.name,c.metadata,n.case_count FROM paged_datasets p
    JOIN datasets d ON d.id=p.id JOIN dataset_catalog c ON c.dataset_id=d.id JOIN dataset_case_counts n ON n.dataset_id=d.id WHERE p.id=?`).get(id);
  if(!head)return;
  const pageStatement=db.prepare("SELECT body FROM paged_dataset_cases WHERE dataset_id=? AND ordinal>=? ORDER BY ordinal LIMIT ?");
  const byId=db.prepare("SELECT body FROM paged_dataset_cases WHERE dataset_id=? AND case_id=?");
  const page=(offset:number,limit:number)=>{
    if(!Number.isSafeInteger(offset) || offset<0 || !Number.isSafeInteger(limit) || limit<1 || limit>200)
      throw Error("Choose a valid case page of 1 to 200 rows.");
    const rows:DatasetCase[]=[];
    let bytes=0;
    for(const row of pageStatement.iterate(id,offset,limit)){
      const body=stringValue(row.body),size=Buffer.byteLength(body);
      if(rows.length && bytes+size>4*1024**2)break;
      rows.push(storedCase(body));bytes+=size;
    }
    return rows;
  };
  const first=page(0,1)[0],length=Number(head.case_count);
  if(!first || !Number.isSafeInteger(length) || length<1)throw Error("Invalid saved dataset row count.");
  return {id,pack:stringValue(head.pack),name:stringValue(head.name),metadata:metadata(jsonText(head.metadata)),length,first,
    get ids(){
      const ids:string[]=[];
      for(const row of db.prepare("SELECT case_id FROM paged_dataset_cases WHERE dataset_id=? ORDER BY ordinal").iterate(id))ids.push(stringValue(row.case_id));
      return ids;
    },
    get(caseId){const found=byId.get(id,caseId);return found?storedCase(found.body):undefined;},page,
    *[Symbol.iterator](){
      for(let at=0;at<length;){
        const batch=page(at,100);
        if(!batch.length)throw Error("The saved dataset is missing cases.");
        yield* batch;at+=batch.length;
      }
    }
  };
}
export interface StagedDataset {
  name:string;pack:string;first:DatasetCase;count:number;
  commit(catalog:Catalog,meta:unknown):string;discard():void;
}

/** TEMP rows are private to this SQLite connection and disappear on process loss. */
export async function stageDatasetStream(db:DatabaseSync,pack:ScenarioPack,name:string,input:AsyncIterable<Uint8Array>,signal:AbortSignal):Promise<StagedDataset>{
  const table="import_"+randomUUID().replaceAll("-","");
  db.exec("CREATE TEMP TABLE "+table+" (ordinal INTEGER PRIMARY KEY,case_id TEXT UNIQUE NOT NULL,body TEXT NOT NULL)");
  const put=db.prepare("INSERT OR IGNORE INTO temp."+table+" VALUES(?,?,?)");
  const discard=()=>db.exec("DROP TABLE IF EXISTS temp."+table);
  const digest=createHash("sha256").update("[");
  let first:DatasetCase|undefined,count=0,withoutReference=0,withRubric=0,lineNo=0,total=0,partialBytes=0;
  let partial:Buffer[]=[];
  const decoder=new TextDecoder("utf-8",{fatal:true});
  function readLine(fragment:Buffer){
    ++lineNo;
    if(partialBytes+fragment.length>maxDatasetLineBytes)throw Error("Line "+lineNo+" exceeds the 2 MB case limit.");
    const complete=partial.length?Buffer.concat([...partial,fragment],partialBytes+fragment.length):fragment;
    partial=[];partialBytes=0;
    try{
      const line=decoder.decode(complete);
      if(!line.trim())return;
      const row=parseDatasetRow(line,pack);
      checkUserDatasetCase(row);
      if(first && (first.split!==row.split || first.dataset_version!==row.dataset_version))throw Error("Mixed dataset versions or splits");
      const body=JSON.stringify(row);
      if(!put.run(count,row.case_id,body).changes)throw Error("Missing, invalid or duplicate case ID");
      if(count)digest.update(",");
      digest.update(body);
      first??=row;
      ++count;
      if(pack.kind==="reference"){
        if(row.reference==null && row.rubric==null)++withoutReference;
        if(row.rubric!=null)++withRubric;
      }
    }catch(error){throw Error("Line "+lineNo+": "+errorMessage(error));}
  }
  try{
    signal.throwIfAborted();
    for await(const chunk of input){
      signal.throwIfAborted();
      total+=chunk.byteLength;
      if(total>maxDatasetFileBytes)throw Error("Choose a JSONL file up to 2 GiB.");
      const bytes=Buffer.from(chunk.buffer,chunk.byteOffset,chunk.byteLength);
      db.exec("SAVEPOINT append_dataset_lines");
      try{
        let start=0,end:number;
        while((end=bytes.indexOf(10,start))!==-1){readLine(bytes.subarray(start,end));start=end+1;}
        if(start<bytes.length){
          partialBytes+=bytes.length-start;
          if(partialBytes>maxDatasetLineBytes)throw Error("Line "+(lineNo+1)+" exceeds the 2 MB case limit.");
          partial.push(Buffer.from(bytes.subarray(start)));
        }
        db.exec("RELEASE append_dataset_lines");
      }catch(error){db.exec("ROLLBACK TO append_dataset_lines; RELEASE append_dataset_lines");throw error;}
    }
    signal.throwIfAborted();
    if(partial.length)readLine(Buffer.alloc(0));
    if(!first)throw Error("The dataset has no cases.");
    const initial=first;
    const id=pack.id+"-"+digest.update("]").digest("hex");
    return {name,pack:pack.id,first:initial,count,discard,commit(catalog,meta){
      db.exec("BEGIN IMMEDIATE");
      try{
        const added=db.prepare("INSERT OR IGNORE INTO datasets(id,pack,name,rows) VALUES(?,?,?,'[]')").run(id,pack.id,name);
        if(added.changes){
          db.prepare("INSERT INTO paged_datasets(id) VALUES(?)").run(id);
          db.prepare("INSERT INTO paged_dataset_cases SELECT ?,ordinal,case_id,body FROM temp."+table).run(id);
          db.prepare("UPDATE dataset_case_counts SET case_count=?,without_reference=?,with_rubric=? WHERE dataset_id=?").run(count,withoutReference,withRubric,id);
        }
        catalog.register(id,pack.id,initial,meta,"import");
        db.exec("COMMIT");
      }catch(error){db.exec("ROLLBACK");throw error;}
      return id;
    }};
  }catch(error){discard();throw error;}
}
