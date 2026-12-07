import {jsonField as field,isRecord,isCaseRow,isScenarioPack,objectValue,errorMessage,jsonText,duplicateKey,validTurns} from "./run-types.cjs";
import type {ScenarioPack,DatasetCase} from "./run-types.cjs";

function nonempty(value:unknown):value is string { return typeof value === "string" && !!value.trim(); }

export function validateCase(row:Record<string,unknown>, pack:ScenarioPack) {
  for (const key of ["rubric", "sme_rationale"]) {
    if (row[key] != null && !nonempty(row[key])) throw Error(key + " must be nonempty text");
  }
  if (row.prompt !== undefined && !nonempty(row.prompt)) throw Error("prompt must be nonempty text");
  if (pack.kind !== "reference") {
    if (row.messages !== undefined) throw Error("Import chat messages using Prompt and reference evaluation");
    return;
  }
  if ((row.prompt !== undefined) === (row.messages !== undefined))
    throw Error("Provide either a prompt or a messages array ending with a user turn");
  if (row.messages !== undefined) {
    if (!validTurns(row.messages) || !row.messages.length || row.messages.at(-1)?.role !== "user")
      throw Error("messages must end with a user turn. Put the expected answer in reference");
    for (const [i,m] of row.messages.entries()) {
      if (!m || !["system","user","assistant"].includes(m.role) || !nonempty(m.content) ||
          (m.role === "system" && i !== 0)) throw Error("Invalid role or content in messages");
    }
    if (row.input != null) throw Error("Include case inputs in the chat messages");
  }
  if (typeof row.reference === "string" && !row.reference.trim()) throw Error("The reference answer is empty");
}

export function checkUserDatasetCase(row:DatasetCase){
  if(isRecord(row.source_locator) && ["gdpval-content-v1","dash-gdpval-variation-v1"].includes(String(row.source_locator.kind)))
    throw Error("Use the GDPval catalogue to import a published or approved case.");
}

export function parseDatasetRow(line:string,pack:ScenarioPack):DatasetCase {
  let parsed:unknown;
  try{parsed=jsonText(line);}catch{throw Error("Invalid JSON");}
  const row=objectValue(parsed,"case");
  if (duplicateKey(line) !== null) throw Error("Duplicate JSON key");
  if(typeof row.case_id!=="string" || !/^[\w.-]{1,100}$/.test(row.case_id))throw Error("Missing, invalid or duplicate case ID");
  validateCase(row, pack);
  if (pack.kind !== "reference") {
    if(!isRecord(row.input) || !isRecord(row.gold))throw Error("Expected input and gold objects");
    if (pack.sourceText && typeof row.input[pack.sourceText] !== "string")
      throw Error("Missing source text");
    for(const check of pack.checks){
      if(!check.optional && field(row,check.ref)===undefined)throw Error("Missing "+check.ref);
    }
    if (![pack.accept, pack.review].includes(String(row.gold[pack.decisionField])))
      throw Error("Invalid gold decision");
  }
  if (!isCaseRow(row) || !row.dataset_version.trim()) throw Error("Expected split and dataset_version");
  return row;
}

export function parseDataset(text:string, pack:ScenarioPack):DatasetCase[] {
  if (Buffer.byteLength(text) > 2_000_000)
    throw Error("Maximum dataset size is 2 MB.");
  const seen = new Set();
  const rows:DatasetCase[] = [];
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      const row=parseDatasetRow(line,pack);
      if(seen.has(row.case_id))throw Error("Missing, invalid or duplicate case ID");
      if (
        rows.length &&
        (rows[0].split !== row.split ||
          rows[0].dataset_version !== row.dataset_version)
      )
        throw Error("Mixed dataset versions or splits");
      if (rows.length >= 200) throw Error("Limit is 200 cases");
      rows.push(row);
      seen.add(row.case_id);
    } catch (e) {
      throw Error("Line " + (i + 1) + ": " + errorMessage(e));
    }
  }
  if (!rows.length) throw Error("The dataset has no cases.");
  return rows;
}
export interface PackSource {id:string; config:string; cases:string; replay:string}
export function decodePack(source:PackSource) {
  const {casesFile:_, ...pack}=objectValue(jsonText(source.config),"scenario pack");
  if (!isScenarioPack(pack) || pack.kind==="reference" || pack.id!==source.id)
    throw Error("Invalid domain scenario pack: "+source.id);
  const rows=parseDataset(source.cases,pack);
  const replay=objectValue(jsonText(source.replay),"fixture replay");
  if (rows[0].dataset_version!==pack.datasetVersion || Object.keys(replay).length!==rows.length ||
      !rows.every(row=>Object.hasOwn(replay,row.case_id))) throw Error("Mismatched cases or replay for domain pack: "+source.id);
  return {pack,rows,replay};
}
