import type {OccupationalProfiles,OccupationalProfile} from "./occupational-profiles.cjs";
import type {DatabaseSync} from "node:sqlite";
import {agentPin,isDomain,loadAgent} from "../agents/registry.cjs";
import {type RoleStore,transaction} from "./domain-profiles.cjs";
import {hash} from "./content-hash.cjs";
import {extractGdpvalKnowledge,gdpvalKnowledgeExtractorId,validateGdpvalObservation} from "./gdpval-knowledge-extractor.cjs";
import {knowledgeReview,knowledgeText,reviewedKnowledge,type ReviewedKnowledge} from "./expert-knowledge-contract.cjs";
import {gdpvalCollections,type GdpvalTask} from "./gdpval-source.cjs";
import type {LocalCandidate,RuntimeAdapters} from "./runtime-types.cjs";
import {jsonText} from "./run-types.cjs";

export class ExpertKnowledge {
  constructor(private readonly db:DatabaseSync,private readonly roles:RoleStore,private readonly specialists:OccupationalProfiles) {
    db.exec(`CREATE TABLE IF NOT EXISTS gdpval_knowledge_extractions(id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS gdpval_knowledge_observations(
        id TEXT PRIMARY KEY,extraction TEXT NOT NULL REFERENCES gdpval_knowledge_extractions(id),
        domain TEXT NOT NULL,spec TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS gdpval_knowledge_domain ON gdpval_knowledge_observations(domain);
      CREATE INDEX IF NOT EXISTS gdpval_knowledge_batch ON gdpval_knowledge_observations(extraction);`);
  }
  list(domain:unknown):ReviewedKnowledge[] {
    if(!isDomain(domain))throw Error("Choose an existing expert domain.");
    return this.db.prepare("SELECT spec FROM gdpval_knowledge_observations WHERE domain=? ORDER BY rowid DESC").all(domain)
      .map(row=>reviewedKnowledge.parse(jsonText(row.spec)));
  }
  private batch(key:string):ReviewedKnowledge[]|undefined {
    if(!this.db.prepare("SELECT 1 FROM gdpval_knowledge_extractions WHERE id=?").get(key))return undefined;
    return this.db.prepare("SELECT spec FROM gdpval_knowledge_observations WHERE extraction=? ORDER BY rowid").all(key)
      .map(row=>reviewedKnowledge.parse(jsonText(row.spec)));
  }
  extract(task:GdpvalTask,datasetId:string,model:LocalCandidate,adapters:RuntimeAdapters,signal:AbortSignal,traces?:import("./platform-traces.cjs").PlatformTraces):Promise<ReviewedKnowledge[]> {
    const domain=gdpvalCollections.find(c=>c.id===task.collectionId)?.industry;
    if(!domain)throw Error("Choose a GDPval occupation with a supported expert.");
    const identity={id:model.id,model:model.model,provider:model.provider,revision:model.revision ?? null};
    const extractor=agentPin(loadAgent(gdpvalKnowledgeExtractorId));
    const key=hash([datasetId,task.taskId,task.revision,task.sha256,identity,extractor.hash]);
    const cached=this.batch(key);
    if(cached)return Promise.resolve(cached);
    return extractGdpvalKnowledge(task,model,adapters,signal,traces).then(result=>{
      signal.throwIfAborted();
      if(result.extractor.hash!==extractor.hash || result.model.id!==identity.id || result.model.provider!==identity.provider ||
        result.model.model!==identity.model || result.model.revision!==identity.revision)
        throw Error("The extractor or selected model changed while producing observations. Refresh local models and retry.");
      const createdAt=new Date().toISOString();
      const records=result.observations.map(input=>{
        const checked=validateGdpvalObservation(input,task);
        const original={principle:checked.principle,appliesWhen:checked.appliesWhen,evidence:checked.evidence};
        return reviewedKnowledge.parse({...original,original,itemIds:checked.itemIds,id:hash([key,checked]),domain,occupation:task.occupation,
          collectionId:task.collectionId,datasetId,taskId:task.taskId,revision:task.revision,sourceHash:task.sha256,sourceUrl:task.sourceUrl,
          sourceTitle:task.title,model:result.model,extractor:result.extractor,status:"proposed",createdAt,reviewedAt:null,roleVersion:null});
      });
      return transaction(this.db,()=>{
        const previous=this.batch(key);
        if(previous)return previous;
        this.db.prepare("INSERT INTO gdpval_knowledge_extractions(id) VALUES(?)").run(key);
        const insert=this.db.prepare("INSERT INTO gdpval_knowledge_observations(id,extraction,domain,spec) VALUES(?,?,?,?)");
        for(const record of records)insert.run(record.id,key,domain,JSON.stringify(record));
        return records;
      });
    });
  }
  review(raw:unknown,source:(datasetId:string,taskId:string)=>GdpvalTask):ReviewedKnowledge {
    const parsed=knowledgeReview.safeParse(raw);
    if(!parsed.success)throw Error("Choose a saved observation, its current expert version and the reviewed practice, applicability and evidence.");
    const request=parsed.data;
    return transaction(this.db,()=>{
      const receipt=this.db.prepare("SELECT spec FROM gdpval_knowledge_observations WHERE id=?").get(request.id);
      if(!receipt)throw Error("This observation is unavailable. Refresh its expert knowledge list.");
      const original=reviewedKnowledge.parse(jsonText(receipt.spec));
      if(original.id!==request.id)throw Error("The saved observation identity does not match the requested review.");
      const status=request.decision==="adopt" ? "adopted" : "dismissed";
      const edited=request.decision==="adopt" ? knowledgeText.parse({principle:request.principle,appliesWhen:request.appliesWhen,evidence:request.evidence}) : undefined;
      if(original.status!=="proposed"){
        if(original.status===status && (!edited || (original.principle===edited.principle && original.appliesWhen===edited.appliesWhen && original.evidence===edited.evidence)))return original;
        throw Error("This observation has already been reviewed. Refresh to see the recorded decision.");
      }
      let roleVersion:number|null=null;
      let specialist:OccupationalProfile|undefined;
      if(edited){
        const task=source(original.datasetId,original.taskId);
        if(task.revision!==original.revision || task.sha256!==original.sourceHash || task.occupation!==original.occupation ||
          task.collectionId!==original.collectionId || gdpvalCollections.find(c=>c.id===task.collectionId)?.industry!==original.domain)
          throw Error("The original published source could not be verified. Review the pinned GDPval record.");
        const checked=validateGdpvalObservation({...edited,itemIds:original.itemIds},task);
        const role=this.roles.adoptKnowledge(original.domain,request.expectedVersion,{id:original.id,occupation:task.occupation,
          principle:checked.principle,appliesWhen:checked.appliesWhen,evidence:checked.evidence});
        roleVersion=role.version;
        specialist=this.specialists.adopt(role,task.occupation,request.expectedOccupationalVersion);
      }
      const updated=reviewedKnowledge.parse({...original,...edited,status,roleVersion,occupationalVersion:specialist?.version ?? null,occupationalHash:specialist?.hash ?? null,reviewedAt:new Date().toISOString()});
      this.db.prepare("UPDATE gdpval_knowledge_observations SET spec=? WHERE id=?").run(JSON.stringify(updated),request.id);
      return updated;
    });
  }
}
