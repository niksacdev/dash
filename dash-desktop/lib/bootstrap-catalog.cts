import {DatabaseSync} from "node:sqlite";
import {join} from "node:path";
import {decodeAgentManifest} from "../agents/definitions.cjs";
import {decodePack} from "./dataset-input.cjs";
import {BootstrapCatalogError,bootstrapApplicationId,bootstrapSchemaVersion,bootstrapPackIds,packDigest,sha256,type BootstrapDataKey} from "./bootstrap-contract.cjs";

export const bootstrapPath=join(__dirname,"../bootstrap/dash-bootstrap.sqlite");
function readCatalog<T>(path:string, read:(db:DatabaseSync)=>T):T {
  try {
    const db=new DatabaseSync(path,{readOnly:true});
    try {
      if (db.prepare("PRAGMA application_id").get()?.application_id!==bootstrapApplicationId ||
          db.prepare("PRAGMA user_version").get()?.user_version!==bootstrapSchemaVersion)
        throw Error("Unrecognized catalog format.");
      return read(db);
    } finally {db.close();}
  } catch (cause) {
    throw new BootstrapCatalogError(cause);
  }
}

export function readBootstrapData(key:BootstrapDataKey, path=bootstrapPath):unknown {
  return readCatalog(path,db=>{
    const row=db.prepare("SELECT payload_json,sha256 FROM catalog_data WHERE key=?").get(key);
    if (typeof row?.payload_json!=="string" || sha256(row.payload_json)!==row.sha256)
      throw Error("Invalid bootstrap data: "+key);
    return JSON.parse(row.payload_json);
  });
}

export function readBundledAgentRegistry(path=bootstrapPath) {
  return readCatalog(path,db=>{
    const rows=db.prepare("SELECT * FROM agents ORDER BY ordinal").all();
    const manifests:unknown[]=[];
    const instructions=new Map<string,string>();
    for (const row of rows) {
      if (typeof row.manifest_json!=="string" || typeof row.id!=="string" || typeof row.instructions!=="string")
        throw Error("Invalid bundled agent row.");
      manifests.push(JSON.parse(row.manifest_json));
      instructions.set(row.id,row.instructions);
    }
    if (db.prepare("SELECT value FROM metadata WHERE key='agent_manifest_sha256'").get()?.value!==sha256(JSON.stringify(manifests)))
      throw Error("Incomplete bundled agent manifest.");
    const {registry,records}=decodeAgentManifest({schemaVersion:1,agents:manifests},(_path,_guidance,id)=>instructions.get(id) ?? "");
    records.forEach(({definition},i)=>{
      const row=rows[i];
      if (definition.id!==row.id || definition.version!==row.version || definition.path!==row.source_path || definition.hash!==row.sha256)
        throw Error("Bundled agent pin mismatch.");
    });
    return registry;
  });
}

export function readBundledPacks(path=bootstrapPath) {
  return readCatalog(path,db=>{
    const query=db.prepare("SELECT * FROM domain_packs WHERE id=?");
    return bootstrapPackIds.map(id=>{
      const row=query.get(id);
      if (typeof row?.config_json!=="string" || typeof row.cases_jsonl!=="string" || typeof row.replay_json!=="string")
        throw Error("Invalid bundled pack: "+id);
      const source={id,config:row.config_json,cases:row.cases_jsonl,replay:row.replay_json};
      if (row.sha256!==packDigest(source)) throw Error("Bundled domain pack digest mismatch: "+id);
      const bundle=decodePack(source);
      if (row.version!==bundle.pack.version) throw Error("Bundled domain pack version mismatch: "+id);
      return bundle;
    });
  });
}
