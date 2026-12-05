import type {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import {agentPin,domains,type AgentPin,type AgentRegistry} from "../agents/registry.cjs";
import {hash} from "./content-hash.cjs";
import {transaction,occupationalKnowledgePin,type DomainRole} from "./domain-profiles.cjs";
import {listOccupationalExperts} from "./occupational-experts.cjs";
import {jsonText} from "./run-types.cjs";
import type {LocalCandidate} from "./runtime-types.cjs";

const digest=z.string().regex(/^[a-f0-9]{64}$/);
const id=z.string().min(1).max(100);
const pinSchema=z.strictObject({id,version:z.int().positive(),hash:digest,path:z.string().min(1).max(240)});
const settings=z.strictObject({
  instructions:z.string().trim().min(1).max(12000),modelId:z.string().min(1).max(400).nullable(),allowGdpvalSearch:z.boolean(),
});
const profileSchema=pinSchema.extend({
  domain:z.enum(domains),occupation:z.string().min(1).max(180),...settings.shape,origin:z.enum(["bundle","local"]),bundle:pinSchema,
  knowledge:z.strictObject({occupation:z.string().min(1),revision:digest,lessonIds:z.array(digest).min(1).max(128)}).optional(),
});
export type OccupationalProfile=z.infer<typeof profileSchema>;
const edit=settings.extend({id,expectedVersion:z.int().positive()});

function revision(profile:Omit<OccupationalProfile,"hash">):OccupationalProfile {
  const {id,domain,occupation,path,version,modelId,allowGdpvalSearch,instructions,bundle,origin,knowledge}=profile;
  const canonical=origin==="bundle" && !knowledge && version===bundle.version && modelId===null && allowGdpvalSearch;
  const stamp=canonical?bundle.hash:hash([id,domain,occupation,path,version,instructions,modelId,allowGdpvalSearch,bundle.hash,origin,knowledge?.revision ?? null]);
  return profileSchema.parse({...profile,hash:stamp});
}
function read(record:Record<string,unknown>|undefined):OccupationalProfile {
  if(!record)throw Error("This occupational expert revision is unavailable. Refresh Domain agents.");
  const spec=profileSchema.parse(jsonText(record.spec));
  if(spec.id!==record.id || spec.version!==record.version || spec.id!==spec.bundle.id || spec.path!==spec.bundle.path ||
    (spec.knowledge && spec.knowledge.occupation!==spec.occupation) || spec.hash!==revision(spec).hash ||
    typeof record.spec!=="string" || hash(record.spec)!==record.digest)throw Error("The occupational expert revision could not be verified. Check the saved workspace.");
  return spec;
}

/** The specialist owns its immutable prompt, inference selection, retrieval policy and adopted lesson set. */
export class OccupationalProfiles {
  constructor(private readonly db:DatabaseSync,private readonly registry:AgentRegistry,existingRoles:DomainRole[]=[]) {
    db.exec(`CREATE TABLE IF NOT EXISTS occupational_profiles(id TEXT NOT NULL,version INTEGER NOT NULL,spec TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(id,version));
      CREATE TABLE IF NOT EXISTS occupational_bundle_releases(id TEXT NOT NULL,release INTEGER NOT NULL,hash TEXT NOT NULL,PRIMARY KEY(id,release));`);
    transaction(db,()=>{
      for(const base of listOccupationalExperts(registry)) {
        const agent=registry.get(base.id);
        const prior=db.prepare("SELECT release,hash FROM occupational_bundle_releases WHERE id=? ORDER BY release DESC LIMIT 1").get(base.id);
        if(prior && typeof prior.release==="number" && prior.release>=base.version){
          if(prior.release===base.version && prior.hash!==base.hash)throw Error("Advance the bundled occupational expert version after changing "+base.id+".");
          continue;
        }
        const saved=db.prepare("SELECT * FROM occupational_profiles WHERE id=? ORDER BY version DESC LIMIT 1").get(base.id);
        const current=saved ? read(saved) : null;
        if(!current || current.origin==="bundle")this.insert(revision({...base,
          version:current?current.version+1:base.version,instructions:agent.instructions,origin:"bundle",bundle:agentPin(agent),
          modelId:null,allowGdpvalSearch:true,...(current?.knowledge && {knowledge:current.knowledge})}));
        db.prepare("INSERT INTO occupational_bundle_releases VALUES(?,?,?)").run(base.id,base.version,base.hash);
      }
      // Carry forward occupation-specific lessons from a workspace that predates specialist profiles.
      for(const role of existingRoles.filter(value=>value.role==="expert")){
        for(const occupation of new Set(role.knowledge?.map(lesson=>lesson.occupation)))this.adopt(role,occupation);
      }
    });
  }
  private insert(record:OccupationalProfile):OccupationalProfile {
    const text=JSON.stringify(record);
    this.db.prepare("INSERT INTO occupational_profiles VALUES(?,?,?,?)").run(record.id,record.version,text,hash(text));
    return record;
  }
  list():OccupationalProfile[] {
    return listOccupationalExperts(this.registry).map(spec=>this.get(spec.id));
  }
  get(idValue:string,version?:number):OccupationalProfile {
    const key=id.parse(idValue);
    return read(version===undefined ? this.db.prepare("SELECT * FROM occupational_profiles WHERE id=? ORDER BY version DESC LIMIT 1").get(key) :
      this.db.prepare("SELECT * FROM occupational_profiles WHERE id=? AND version=?").get(key,z.int().positive().parse(version)));
  }
  pinned(pin:AgentPin):OccupationalProfile {
    const spec=this.get(pin.id,pin.version);
    if(spec.path!==pin.path || spec.hash!==pin.hash)throw Error("The saved occupational expert does not match the requested revision.");
    return spec;
  }
  history(idValue:unknown):OccupationalProfile[] {
    const key=id.parse(idValue);
    const rows=this.db.prepare("SELECT * FROM occupational_profiles WHERE id=? ORDER BY version DESC").all(key);
    if(!rows.length)throw Error("Choose an existing occupational expert.");
    return rows.map(read);
  }
  save(raw:unknown,models:LocalCandidate[]):OccupationalProfile {
    const parsed=edit.safeParse(raw);
    if(!parsed.success)throw Error("Choose an occupational expert and current version, enter 1–12,000 characters of instructions, and review its local model and source lookup setting.");
    const proposed=parsed.data;
    return transaction(this.db,()=>{
      const current=this.get(proposed.id);
      if(current.version!==proposed.expectedVersion)throw Error("This occupational expert changed. Refresh its latest revision before saving your edits.");
      if(proposed.modelId!==current.modelId && proposed.modelId!==null && !models.some(model=>model.id===proposed.modelId && !model.loadIssue &&
        (model.provider==="lmstudio" || model.provider==="ollama")))throw Error("Select a known local LM Studio or Ollama chat model, or use the default planner.");
      if(current.instructions===proposed.instructions && current.modelId===proposed.modelId && current.allowGdpvalSearch===proposed.allowGdpvalSearch)return current;
      return this.insert(revision({...current,version:current.version+1,origin:"local",instructions:proposed.instructions,
        modelId:proposed.modelId,allowGdpvalSearch:proposed.allowGdpvalSearch}));
    });
  }
  adopt(role:DomainRole,occupation:string,expectedVersion?:number):OccupationalProfile {
    if(!this.db.isTransaction)throw Error("Specialist adoption requires the active review transaction.");
    const specialist=listOccupationalExperts(this.registry).find(item=>item.occupation===occupation && item.domain===role.domain);
    if(!specialist)throw Error("Choose an occupational expert for this reviewed source.");
    const current=this.get(specialist.id);
    if(expectedVersion!==undefined && current.version!==expectedVersion)throw Error("The occupational expert changed. Refresh its revision before adopting guidance.");
    const knowledge=occupationalKnowledgePin(role,occupation);
    if(!knowledge.lessonIds.length)throw Error("Adoption needs a reviewed lesson for this occupation.");
    if(current.knowledge?.revision===knowledge.revision)return current;
    return this.insert(revision({...current,version:current.version+1,knowledge}));
  }
}
