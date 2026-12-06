import {DatabaseSync} from "node:sqlite";
import {existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,renameSync,rmSync,statSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {readAgentSources,isRecord} from "../agents/definitions.cjs";
import {validateBootstrapSeed,validateGdpvalSources} from "../lib/bootstrap-seeds.cjs";
import {decodePack} from "../lib/dataset-input.cjs";
import {bootstrapApplicationId,bootstrapDataKeys,bootstrapPackIds,bootstrapSchemaVersion,packDigest,sha256,type BootstrapDataKey} from "../lib/bootstrap-contract.cjs";

function publicFile(root:string,relative:string,maxBytes:number):string {
  const path=join(root,relative);
  const file=statSync(path);
  if (realpathSync(path)!==path || !file.isFile() || file.nlink!==1 || file.size>maxBytes)
    throw Error("Invalid public bootstrap file: "+relative);
  return readFileSync(path,"utf8").replace(/\r\n/g,"\n");
}

function populate(db:DatabaseSync,root:string):void {
  db.exec(`
    PRAGMA application_id=${bootstrapApplicationId};
    PRAGMA user_version=${bootstrapSchemaVersion};
    CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT;
    CREATE TABLE agents(ordinal INTEGER PRIMARY KEY,id TEXT NOT NULL UNIQUE,version INTEGER NOT NULL,source_path TEXT NOT NULL,
      manifest_json TEXT NOT NULL,instructions TEXT NOT NULL,sha256 TEXT NOT NULL) STRICT;
    CREATE TABLE domain_packs(id TEXT PRIMARY KEY,version TEXT NOT NULL,config_json TEXT NOT NULL,cases_jsonl TEXT NOT NULL,
      replay_json TEXT NOT NULL,sha256 TEXT NOT NULL) STRICT;
    CREATE TABLE catalog_data(key TEXT PRIMARY KEY,source_path TEXT NOT NULL,payload_json TEXT NOT NULL,sha256 TEXT NOT NULL) STRICT;
    BEGIN;
  `);
  const agentDir=join(root,"agents");
  if (realpathSync(agentDir)!==agentDir) throw Error("Expected the repository's bundled agents directory.");
  const {records}=readAgentSources(agentDir);
  const agent=db.prepare("INSERT INTO agents VALUES(?,?,?,?,?,?,?)");
  for (const [i,{manifest,definition}] of records.entries()) {
    agent.run(i,definition.id,definition.version,definition.path,JSON.stringify(manifest),definition.instructions,definition.hash);
  }
  db.prepare("INSERT INTO metadata VALUES('agent_manifest_sha256',?)").run(sha256(JSON.stringify(records.map(row=>row.manifest))));
  const pack=db.prepare("INSERT INTO domain_packs VALUES(?,?,?,?,?,?)");
  for (const id of bootstrapPackIds) {
    const read=(name:string)=>publicFile(root,"packs/"+id+"/"+name,2_000_000);
    const config=read("pack.json");
    const data:unknown=JSON.parse(config);
    if (!isRecord(data)) throw Error("Invalid pack config: "+id);
    const casesFile=data.casesFile ?? "cases.jsonl";
    if (typeof casesFile!=="string" || !/^[a-z0-9_-]+\.jsonl$/.test(casesFile)) throw Error("Invalid pack case filename: "+id);
    const source={id,config,cases:read(casesFile),replay:read("replay.json")};
    const bundle=decodePack(source);
    pack.run(id,bundle.pack.version,source.config,source.cases,source.replay,packDigest(source));
  }
  const catalog=db.prepare("INSERT INTO catalog_data VALUES(?,?,?,?)");
  const seeds=new Map<BootstrapDataKey,unknown>();
  for (const key of bootstrapDataKeys) {
    const relative="bootstrap/sources/"+key+".json";
    const value:unknown=JSON.parse(publicFile(root,relative,2_000_000));
    validateBootstrapSeed(key,value);
    seeds.set(key,value);
    const payload=JSON.stringify(value);
    catalog.run(key,relative,payload,sha256(payload));
  }
  validateGdpvalSources(seeds.get("gdpval-launch"),seeds.get("gdpval-knowledge"));
  db.exec("COMMIT");
}

// The output is completed and closed before publication. Custom destinations must be new files.
export function buildBootstrapCatalog(root:string,target?:string):string {
  root=realpathSync(root);
  const output=target===undefined ? join(root,"dist/bootstrap/dash-bootstrap.sqlite") : resolve(target);
  mkdirSync(dirname(output),{recursive:true});
  const stage=mkdtempSync(join(dirname(output),".dash-bootstrap-"));
  try {
    const file=join(stage,"catalog.sqlite");
    const db=new DatabaseSync(file);
    try {populate(db,root);} finally {db.close();}
    if (target===undefined) renameSync(file,output);
    else linkSync(file,output);
    return output;
  } finally {rmSync(stage,{recursive:true,force:true});}
}

if (process.argv[1] && realpathSync(process.argv[1])===fileURLToPath(import.meta.url)) {
  const args=process.argv.slice(2);
  if (args.length!==0 && (args.length!==2 || args[0]!=="--output" || !args[1]))
    throw Error("Usage: npm run bootstrap --workspace @dash/service [-- --output /path/to/new.sqlite]");
  const serviceRoot=fileURLToPath(new URL("../../",import.meta.url));
  console.log("Public DASH bootstrap catalog: "+buildBootstrapCatalog(serviceRoot,args[1]));
  if(!args.length){
    const legacy=resolve(serviceRoot,"../../dash-desktop/dist/bootstrap/gdpval-source");
    if(existsSync(legacy)){
      // GDPval's readers use the newly built catalogue for revision and content pins.
      const {restorePrefetchedGdpval}=await import("./upgrade-gdpval-cache.mjs");
      const restored=await restorePrefetchedGdpval(legacy,join(serviceRoot,"dist/bootstrap/gdpval-source"));
      if(restored)console.log("Restored "+restored+" verified GDPval cache entries from the previous desktop layout.");
    }
  }
}
