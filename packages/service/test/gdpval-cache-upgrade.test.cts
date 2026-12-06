import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdir,mkdtemp,readFile,realpath,rm,stat,symlink,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {loadGdpvalExcerpt,gdpvalExcerptCacheFile} from "../lib/gdpval-knowledge-search.cjs";
import {gdpvalKnowledgePins} from "../lib/gdpval-knowledge-catalog.cjs";
import {gdpvalTaskPins,gdpvalTaskCacheFile} from "../lib/gdpval-source.cjs";
import {verifiedRows} from "./gdpval-search-fixture.cjs";

test("upgrades retain a mixed GDPval prefetch offline and skip corrupt or unlisted legacy entries",async t=>{
  const {restorePrefetchedGdpval}=await import("../scripts/upgrade-gdpval-cache.mjs");
  const root=await realpath(await mkdtemp(join(tmpdir(),"dash-gdpval-upgrade-")));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const legacy=join(root,"dash-desktop/dist/bootstrap/gdpval-source"),current=join(root,"packages/service/dist/bootstrap/gdpval-source");
  assert.equal(await restorePrefetchedGdpval(legacy,current),0);
  await assert.rejects(stat(current),{code:"ENOENT"});
  const [oldPin,newPin,damaged]=[87,101,18].map(row=>gdpvalKnowledgePins.find(pin=>pin.row===row));
  assert.ok(oldPin && newPin && damaged);
  const fetch=verifiedRows([]);
  await loadGdpvalExcerpt(oldPin,legacy,{fetch});
  await loadGdpvalExcerpt(newPin,current,{fetch});
  // A prior download may have files DASH never validated, including a case task with different text.
  const invalidTask=gdpvalTaskCacheFile(gdpvalTaskPins[0]);
  await mkdir(dirname(join(legacy,invalidTask)),{recursive:true});
  await writeFile(join(legacy,invalidTask),'{"prompt":"wrong task"}');
  await writeFile(join(legacy,gdpvalExcerptCacheFile(damaged)),'{"excerpt":"unverified"}');
  await writeFile(join(legacy,"operator-notes.json"),"private");
  const external=join(root,"outside-cache"),linked=join(root,"linked");
  await mkdir(external);await symlink(external,linked,"junction");
  await assert.rejects(restorePrefetchedGdpval(legacy,linked),/linked or non-regular/);
  await assert.rejects(stat(join(external,"gdpval")),{code:"ENOENT"});
  const existing=await stat(join(current,gdpvalExcerptCacheFile(newPin)));
  assert.equal(await restorePrefetchedGdpval(legacy,current),1);
  assert.equal(await restorePrefetchedGdpval(legacy,current),0,"Restart must reuse the verified migrated entry");
  assert.equal((await stat(join(current,gdpvalExcerptCacheFile(newPin)))).mtimeMs,existing.mtimeMs);
  for(const name of ["operator-notes.json",invalidTask,gdpvalExcerptCacheFile(damaged)])
    await assert.rejects(stat(join(current,name)),{code:"ENOENT"});
  assert.equal(await readFile(join(legacy,"operator-notes.json"),"utf8"),"private");
  const offline={bootstrapDirectory:current,offline:true,fetch:async()=>assert.fail("Disconnected lookup called the network")};
  const profile=join(root,"empty-profile");
  for(const pin of [oldPin,newPin])assert.equal((await loadGdpvalExcerpt(pin,profile,offline)).retrievedFrom,"cache");
  await assert.rejects(loadGdpvalExcerpt(damaged,profile,offline),/Missing or invalid GDPval cache/);
  await assert.rejects(stat(profile),{code:"ENOENT"});
});
