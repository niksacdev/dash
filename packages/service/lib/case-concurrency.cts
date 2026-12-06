import {availableParallelism,freemem,totalmem} from "node:os";
import type {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import type {UiCaseConcurrencySettings} from "../contracts/index.cjs";

const GiB=1024**3;
export const maxCaseConcurrency=4;
const manualLimit=z.number().int().min(1).max(maxCaseConcurrency);
const preference=z.discriminatedUnion("mode",[
  z.strictObject({mode:z.literal("auto")}),
  z.strictObject({mode:z.literal("manual"),limit:manualLimit}),
]);

interface HostCapacity {processors:number;totalBytes:number;freeBytes:number;availableBytes?:number;constrainedBytes?:number}

function readMemory(source:(()=>number)|undefined):number|undefined {
  try {return source?.();} catch {return undefined;}
}

function hostCapacity():HostCapacity|null {
  try {
    return {processors:availableParallelism(),totalBytes:totalmem(),freeBytes:freemem(),
      availableBytes:readMemory(process.availableMemory),constrainedBytes:readMemory(process.constrainedMemory)};
  } catch {return null;}
}

function validBytes(value:unknown):value is number {
  return typeof value==="number" && Number.isSafeInteger(value) && value>=0;
}

export function automaticCaseConcurrency(host:HostCapacity|null=hostCapacity()):Pick<UiCaseConcurrencySettings,"automaticLimit"|"rationale"> {
  if(!host || !Number.isSafeInteger(host.processors) || host.processors<1 || !validBytes(host.totalBytes) || host.totalBytes===0 ||
      (!validBytes(host.availableBytes) && !validBytes(host.freeBytes))) {
    return {automaticLimit:1,rationale:"Hardware capacity is unavailable. Automatic mode uses one case at a time."};
  }
  const budget=validBytes(host.constrainedBytes) && host.constrainedBytes>0
    ?Math.min(host.totalBytes,host.constrainedBytes):host.totalBytes;
  const total=budget/GiB;
  const available=Math.min(budget,validBytes(host.availableBytes)?host.availableBytes:host.freeBytes)/GiB;
  const automaticLimit=Math.max(1,Math.floor(Math.min(maxCaseConcurrency,host.processors/4,total/8,available/4)));
  const rationale="Automatic mode estimates capacity from "+host.processors+" available logical CPUs and "+
    total.toFixed(1)+" GiB of usable memory ("+available.toFixed(1)+" GiB available).";
  return {automaticLimit,rationale};
}

export function caseConcurrencySettings(db:DatabaseSync):UiCaseConcurrencySettings {
  const estimate=automaticCaseConcurrency();
  const table=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='case_concurrency_preference'").get();
  const row=table?db.prepare("SELECT case_limit FROM case_concurrency_preference WHERE singleton=1").get():undefined;
  if(!row)return {mode:"auto",limit:estimate.automaticLimit,...estimate};
  const saved=manualLimit.safeParse(row.case_limit);
  if(!saved.success)return {mode:"manual",limit:1,...estimate,rationale:estimate.rationale+" The saved limit is invalid. DASH uses one case until you choose a new setting."};
  return {mode:"manual",limit:saved.data,...estimate};
}

export function setCaseConcurrency(db:DatabaseSync,raw:unknown):UiCaseConcurrencySettings {
  const input=preference.safeParse(raw);
  if(!input.success)throw Error("Choose Automatic or a whole number of concurrent cases from 1 to "+maxCaseConcurrency+".");
  db.exec("CREATE TABLE IF NOT EXISTS case_concurrency_preference (singleton INTEGER PRIMARY KEY CHECK(singleton=1),case_limit INTEGER NOT NULL CHECK(case_limit BETWEEN 1 AND 4)) STRICT");
  if(input.data.mode==="auto")db.prepare("DELETE FROM case_concurrency_preference WHERE singleton=1").run();
  else db.prepare("INSERT INTO case_concurrency_preference(singleton,case_limit) VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET case_limit=excluded.case_limit").run(input.data.limit);
  return caseConcurrencySettings(db);
}
