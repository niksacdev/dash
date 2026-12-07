import assert from "node:assert/strict";
import {test} from "node:test";
import {datasetDigests,hash} from "../lib/content-hash.cjs";

test("paged and inline cases preserve historical input and visual hashes",()=>{
  const rows=[{case_id:"α",prompt:"Sort 📦",reference:"Private"},{case_id:"β",prompt:"Route it",reference:null}];
  const messages=(row:typeof rows[number])=>[{role:"user",content:row.prompt}];
  for(const system of [null,"Instructions"]){
    for(const frames of [[],[{caseId:"β",digest:"demo"}]]){
      const candidate=[system,rows.map(messages)];
      const withFrames=(value:unknown)=>frames.length?[value,frames]:value;
      assert.deepEqual(datasetDigests(rows.values(),system,messages,frames),
        {caseSetHash:hash(withFrames(rows)),promptHash:hash(withFrames(candidate))});
    }
  }
});
