import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {agentProviderAdapters} from "../lib/agent-provider-registry.cjs";
import {AgentEndpoints} from "../lib/agent-endpoints.cjs";

test("registration pins the discovered identity, keeps credentials in memory and preserves a usable profile after discovery fails",async t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  const key="synthetic-scoped-profile-key";
  const profiles=new AgentEndpoints(db,{...agentProviderAdapters,hermes:{...agentProviderAdapters.hermes,discover:async(endpoint,credential)=>{
    assert.equal(endpoint,"http://127.0.0.1:8642/p/quality/v1");
    if(credential!==key)throw Error("Profile key refused");
    return {model:"packet-reviewer",toolEvents:true,keyRequired:true};
  }}});
  const input={baseUrl:"http://127.0.0.1:8642/p/quality",key,revision:"release-b"};
  const id=await profiles.connect(input);
  assert.equal(profiles.keys.get(id),key);
  const [registered]=profiles.list();
  assert.equal(registered?.revision,"release-b");
  assert.equal(registered?.needsKey,false);
  await assert.rejects(profiles.connect({...input,revision:"release-c",key:"wrong"}),/refused/);
  assert.deepEqual(profiles.list(),[registered]);
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM agent_endpoints").all()).includes(key));
  const reopened=new AgentEndpoints(db);
  assert.deepEqual(reopened.list(),[{...registered,needsKey:true}]);
  assert.equal(reopened.keys.size,0);
  await assert.rejects(profiles.connect({...input,baseUrl:"http://example.com/v1"}),/HTTPS/i);
});

test("a concurrent discovery cannot replace the selected profile's credentials mid-registration",async t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  let allowDiscovery:()=>void=()=>{};
  const gate=new Promise<void>(resolve=>{allowDiscovery=resolve;});
  const profiles=new AgentEndpoints(db,{...agentProviderAdapters,hermes:{...agentProviderAdapters.hermes,discover:async()=>{
    await gate;
    return {model:"document-reviewer",toolEvents:false,keyRequired:false};
  }}});
  const address="http://127.0.0.1:8642";
  const first=profiles.connect({baseUrl:address,key:""});
  await assert.rejects(profiles.connect({baseUrl:address+"/v1",key:"other"}),/already in progress/);
  allowDiscovery();
  const id=await first;
  assert.equal(profiles.list()[0]?.id,id);
  assert.equal(profiles.list()[0]?.needsKey,false);
  assert.equal(profiles.keys.size,0);
});
