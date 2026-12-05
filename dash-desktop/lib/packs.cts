import {readBundledPacks} from "./bootstrap-catalog.cjs";
export {parseDataset} from "./dataset-input.cjs";
import {hash} from "./content-hash.cjs";
import {isDeepStrictEqual} from "node:util";
import {jsonField as field,isRecord,duplicateKey} from "./run-types.cjs";
import type {ScoredPack,CaseRow} from "./run-types.cjs";

export {hash};
function decimal(value:unknown) {
  if (typeof value !== "string" || !/^-?\d+(?:\.\d+)?$/.test(value))
    return undefined;
  let [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  whole = whole.replace(/^0+(?=\d)/, "");
  fraction = fraction.replace(/0+$/, "");
  return (
    (value.startsWith("-") && (whole !== "0" || fraction) ? "-" : "") +
    whole +
    (fraction ? "." + fraction : "")
  );
}
export { field as packField, decimal as packDecimal };
function equal(pack:ScoredPack, key:string, actual:unknown, expected:unknown):boolean {
  if (pack.decimalFields.includes(key) && expected !== null) {
    const target = decimal(expected);
    return target !== undefined && decimal(actual) === target;
  }
  if (isRecord(expected)) {
    return (
      isRecord(actual) &&
      Object.keys(expected).every((k) =>
        equal(pack, key + "." + k, actual[k], expected[k]),
      )
    );
  }
  return isDeepStrictEqual(actual, expected);
}
export function grade(pack:ScoredPack, row:CaseRow, text:string) {
  const reasons = [];
  let output:unknown;
  try {
    output = JSON.parse(text);
    const duplicate = duplicateKey(text);
    if (duplicate !== null) reasons.push("Duplicate output key: " + duplicate);
  } catch {
    reasons.push("Response is invalid JSON");
  }
  if (!isRecord(output))
    reasons.push("Expected a JSON object");
  else {
    for (const check of pack.checks) {
      const target = field(row, check.ref);
      if (
        target === undefined &&
        check.optional &&
        !Object.hasOwn(output, check.key)
      )
        continue;
      if (!equal(pack, check.key, field(output, check.key), target))
        reasons.push("Mismatch in " + check.key);
    }
    for (const key of pack.quotes) {
      const quote = field(output, key);
      if (
        quote != null &&
        (typeof quote !== "string" ||
          !quote.length ||
          !(pack.sourceText && isRecord(row.input) && String(row.input[pack.sourceText] ?? "").includes(quote)))
      )
        reasons.push("Unsupported quote in " + key);
    }
  }
  const proposedAccept = isRecord(output) && output[pack.decisionField] === pack.accept;
  const pass = reasons.length === 0;
  return {
    pass,
    reasons,
    ready: pass && proposedAccept,
    falseAccept: !pass && proposedAccept,
    review: !(pass && proposedAccept),
  };
}
export const loadPacks=readBundledPacks;
