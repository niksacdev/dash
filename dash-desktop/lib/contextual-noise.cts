import type {Scene} from "./simulation-scene.cjs";
// A label is necessary: measurements, dates and arbitrary numbers are never used to invent IDs.
const labeledReference=/\b(part|p\/n|lot|sample|shipment|ticket|invoice|order)(?=[\s:#])(?:\s+(?:number|no\.?|id)(?=[\s:#]))?(?:\s*[:#]\s*|\s+)([a-z0-9]+(?:[-_][a-z0-9]+)*)(?![\w-]|[./]\w)/gi;
const identifierParts=/^([a-z][a-z0-9]{0,7}[-_]|[a-z]{1,6}|)(\d{1,9})((?:[-_]?[a-z]{1,4})?)$/i;
function casefold(text:string){
  return text.normalize("NFKC").toLowerCase();
}
function words(text:string):Set<string>{
  return new Set(casefold(text).match(/[a-z0-9]+(?:[-_][a-z0-9]+)*/g) ?? []);
}
export interface NeighboringIdentifier {kind:string;value:string}
export function neighboringIdentifiers(publicText:string):NeighboringIdentifier[]{
  const occupied=words(publicText),options:NeighboringIdentifier[]=[];
  const matches=[...publicText.matchAll(labeledReference)];
  const category=(label:string)=>/^(?:part|p\/n)$/i.test(label)?"part":label.toLowerCase();
  matches.sort((left,right)=>Number(category(right[1])==="part")-Number(category(left[1])==="part"));
  const seen=new Set<string>();
  for(const match of matches){
    const type=category(match[1]),id=match[2],parts=identifierParts.exec(id);
    if(!parts)continue;
    const [,prefix,digits,suffix]=parts;
    const numericOnly=!prefix && !suffix;
    if(numericOnly && (digits.length<4 || /^(?:19|20)\d\d(?:(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))?$/.test(digits)))continue;
    if(!prefix && /^(?:mm|cm|km|kg|lbs?)$/i.test(suffix))continue;
    const after=publicText.slice(match.index+match[0].length);
    if(/^\s*[×x]\s*\d/i.test(after) || (/^M\d+$/i.test(id) && /^\s+(?:fastener|screw|bolt|thread)\b/i.test(after)))continue;
    if(/^\s*(?:(?:mm|cm|km|inch(?:es)?|met(?:er|re)s?|kg|grams?|lbs?)\b|%)/i.test(after))continue;
    const key=casefold(type+":"+id);
    if(seen.has(key))continue;
    seen.add(key);
    let found=0;
    for(let delta=1;delta<=16 && found<2;delta++){
      const number=String(Number(digits)+delta).padStart(digits.length,"0");
      if(number.length>digits.length)break;
      const ref=prefix+number+suffix;
      if(occupied.has(casefold(ref)))continue;
      options.push({kind:type,value:ref});
      found++;
    }
    if(options.length>=4)break;
  }
  const period=/\bQ([1-4])\b/i.exec(publicText);
  if(period){
    const prior="Q"+((Number(period[1])+2)%4+1);
    if(!occupied.has(prior.toLowerCase()))options.push({kind:"quarter",value:prior});
  }
  return options;
}
const pastPeriod=/\b(?:last|previous|prior|earlier|old|other)\s+(?:(?:reporting|fiscal|calendar)\s+)?(?:quarter|period|year|month|week)\b/i;
const pastWork=/\b(?:last|previous|prior|earlier|old|other|neighboring|neighbouring|adjacent)\s+(?:job|lot|part|sample|case|shipment|delivery|bearing|ticket|batch|order|invoice|row)\b/i;
function comparesPeriods(brief:string){
  return /\b(?:compar\w*|versus|vs\.?|between|over|change|trend|from)\b/i.test(brief) &&
    new Set(casefold(brief).match(/\bq[1-4]\b/g)).size>=2;
}
export function asksAboutNoise(question:string,brief:string,aside:string,source=""){
  // An original cross-period task may compare periods. An aside about last quarter or
  // another part may never move a one-case decision onto that other record.
  if(pastWork.test(question) && !pastWork.test(brief))return true;
  if(pastPeriod.test(question) && !pastPeriod.test(brief) && !comparesPeriods(brief))return true;
  const questionWords=words(question),original=words(brief+" "+source);
  if(questionWords.has("noise") && !original.has("noise"))return true;
  const workflowTerms=/^(?:clipboard|paste[ds]?|tabs?|fields?|workstations?|templates?|margin|printouts?|worksheets?|workbooks?)$/;
  for(const token of words(aside)){
    if((/\d/.test(token) || workflowTerms.test(token)) && questionWords.has(token) && !original.has(token))return true;
  }
  return false;
}

// A distraction may describe handling records, but cannot add an instruction, outcome
// or quantity to the active case. A number is permitted only as a scoped neighboring ID.
const separateRecord=/\b(?:previous|prior|older|old|last|earlier|another|archived|yesterday[’']?s?|neighboring|neighbouring|adjacent|different)\b/i;
const newInstruction=/\b(?:should|must|need(?:s)? to|ensure|therefore|instead|overrid\w*|ignore|disregard|accept(?:ed|ance)?|approve[ds]?|reject(?:ed|ion)?|measur(?:es|ed)|permit(?:s|ted)?|authori[sz]\w+|disposition|release[ds]? (?:it|now|the (?:sample|part|batch|order))|pass(?:ed|es)? (?:inspection|the check)|was (?:signed|certified|repaired|closed)|(?:is|was) (?:safe|valid|in[- ]limit|out[- ]of[- ]limit))\b/i;
const peripheralArtifact=/\b(?:clipboards?|(?:work|spread)?sheets?|workbooks?|tabs?|forms?|files?|folders?|screens?|rows?|lists?|labels?|printouts?|binders?|notes?|stations?|windows?|queues?|pages?|tickets?|desks?|registers?|panels?|copies|copy|checklists?)\b/i;
// Peripheral objects can themselves report decisive facts. An observation must be
// about handling or locating the surrounding material, not what the material says.
const handlingContext=/\b(?:open\w*|switch\w*|scroll\w*|cop(?:y|ied|ying)|past(?:e|ed|ing)|mix(?:ed|ing)? up|pull(?:ed|ing)? (?:up|into)|highlight\w*|toggl\w*|crowd\w*|search\w*|look(?:ing|ed)? (?:through|for|at)|beside|behind|under|next to|on (?:my|the other)|has tabs)\b/i;
const reportedContent=/\b(?:says?|said|states?|claim(?:s|ed)?|confirm(?:s|ed)?|report(?:s|ed)?|mark(?:s|ed)?|indicat(?:es?|ed)|declar(?:es?|ed)|suggest(?:s|ed)?|conclud(?:es?|ed)|proves?)\b/i;
const genericWords=new Set("a an all also an any are as at be by can case check current decide decision determine do does evidence for from give have how i if in is it its me missing next of on or our per please previous providing real record records request review should source state supplied tell that the their then there these this those to using we what when whether which with work would you your".split(" "));
function topicalTokens(text:string):Set<string>{
  return new Set([...words(text)].filter(token=>token.length>=3 && !genericWords.has(token)).map(token=>token.replace(/s$/,"")));
}

// Only individual topic words and typed neighboring IDs cross the aside-writer boundary.
// In particular it never receives the case measurements, a governing statement or a grading key.
export function publicNoiseAnchors(brief:string,source:string):string[] {
  const excluded=/^(?:signed|superseded|active|incorrect|absent|contains?|lists?|included?|provided?|permitted?|limits?|reported?|establish|recheck|disposition|correct|accept|reject|decide|clearance|governing|controlling|measured|whether|send|remains?|after|before|report)$/i;
  return [...new Set([...words(brief),...words(source)])].filter(term=>
    term.length>=3 && !genericWords.has(term) && /^[a-z]+$/.test(term) && !excluded.test(term)).slice(0,12);
}

function handlingClause(clause:string,identifiers:readonly NeighboringIdentifier[],scene?:Scene):boolean{
  // Quoted scene anchors also support unfamiliar human workflows. These observations
  // must belong to the requester or an explicitly different job; neither may assert a
  // status of the current case. Additional clauses pass through the same gate.
  if(scene){
    const self=/^(?:i|my|we|our)\b|^(?:at|on|in) (?:my|our) (?:last|prior|previous|other)\b[^.]{0,60}\b(?:i|we)\b/i.test(clause);
    // An incidental memory is about a specifically separate time or setting. An
    // uncertainty concerns how the requester works, not what the current case proves.
    const prior=/\b(?:a\s+different|an?\s+earlier|a\s+previous|the\s+(?:prior|previous|last|other)|my\s+(?:prior|previous|last|other))\s+[\p{L}-]+|\b(?:yesterday[’']s|last time)\b/iu;
    const personal=/^i(?:[’']m| am| was|[’']ve been| have been) (?:still |only |just )?(?:not (?:quite |really )?(?:sure|used to|familiar with)|(?:unfamiliar|struggling) with|figuring out|getting (?:used|accustomed) to|catching up on|switching between|juggling)\b/i;
    if(self && (personal.test(clause) || prior.test(clause) && !/\b(?:current|today|this)\b/i.test(clause)))return true;
    // A coordinated continuation may omit the speaker's subject, but the scope must
    // still be explicitly historical and grounded in an incidental handling action.
    if(prior.test(clause) && handlingContext.test(clause) && peripheralArtifact.test(clause))return true;
  }
  const occupied=words(clause);
  const neighbor=identifiers.some(id=>occupied.has(casefold(id.value))) && separateRecord.test(clause);
  if(!peripheralArtifact.test(clause) || !handlingContext.test(clause) && !neighbor)return false;
  // A first-person action or an observation about the work artifact is in scope.
  // A location mentioned after a different subject's factual predicate is insufficient.
  if(/^(?:i|we)\b/i.test(clause))return true;
  const subject=clause.match(/^(?:(?:my|our|the|a|an|another|both|those|these|two)\s+)(.+?)\s+(?:is|are|was|were|has|have|had|still|keeps?|opens?|opened|looks?|sat|sits?)\b/i)?.[1];
  return !!subject && peripheralArtifact.test(subject);
}

// A fronted account of a separate job scopes coordinated past actions too. Use
// this signal only while the speaker never pivots back to the active case.
export function explicitlyPeripheral(aside:string,scene:Scene):boolean{
  const text=aside.trim().toLowerCase().replace(/[’]/g,"'");
  const previous=/^(?:(?:during|at|in|on|from|back (?:at|in|on)) (?:my|our|a|an|the) (?:previous|prior|last|other|earlier|different|former) [\p{L}-]+|(?:i|we) (?:once |(?:had |used to )?[^.,;!]{0,65}\b(?:a|the|my|an) (?:previous|prior|last|other|earlier|different|former) [\p{L}-]+))/u;
  const target=topicalTokens(scene.subject);
  const pivot=[...text.matchAll(/\b(?:this|today's|current|these)\s+([\p{L}-]+)/gu)].some(match=>target.has(match[1].replace(/s$/,"")));
  if((previous.test(text) || /^i (?:remember|recall) when (?:i|we) (?:was|were|used to)\b/.test(text)) && /\b(?:i|we|my|our)\b/.test(text) && !pivot &&
    !/\b(?:currently|right now|your|should|must|is|are|contains|includes|remains|therefore|still applies)\b/.test(text))return true;
  const familiarity=/^i(?:'m| am| was) (?:still |only |just )?(?:not (?:[a-z-]+ ){0,2}sure how to|getting used to|unfamiliar with|figuring out how to|learning how to|switching between|juggling)\b/;
  return familiarity.test(text) && !/[,;]|\b(?:if|whether|that|because|which|but|when|already|due to|confirmed|says?)\b/.test(text);
}

export function eligibleForScopeReview(aside:string,brief:string,source:string,identifiers:readonly NeighboringIdentifier[],scene?:Scene):boolean {
  if(/\b(?:public anchors?|neighboring identifiers?|perspective kind)\b/i.test(aside))return false;
  if(aside.length<14 || aside.length>280 || /[\r\n?!;{}<>]|https?:\/\//i.test(aside) || newInstruction.test(aside) || reportedContent.test(aside))return false;
  if((aside.match(/[^.!]+(?:[.!]|$)/g) ?? []).length!==1 || !/\b(?:i|my|we|our)\b/i.test(aside))return false;
  if(/\b(?:no (?:signed|clearance|reconciliation)|(?:signed|completed) (?:recheck|clearance)|active drawing|superseded drawing|was reconciled|we need|please|you (?:can|could|should|must))\b/i.test(aside))return false;
  if(/\b(?:eras(?:e|ed)|alter(?:ed)?|delet(?:e|ed)|clear(?:ed)?)\b[^.!]{0,40}\b(?:records?|logs?|evidence)\b/i.test(aside))return false;
  const anchors=topicalTokens([...publicNoiseAnchors(brief,source),scene?.subject ?? "",scene?.workContext ?? ""].join(" "));
  const target=topicalTokens(brief+" "+(scene?.subject ?? ""));
  const split=aside.split(/[,;:—]|\b(?:and|but|because|since|while|although|unless|when|which|who|that|how(?!\s+to\b)|why|until|so|yet|whereas)\b/i);
  for(const part of split){
    // Explicit factual claims about the target do not become noise merely because
    // they follow a plausible opening about a worksheet or contain an unrelated artifact.
    const claim=part.trim().match(/^(?:(?:my|this|the|that|our|all|these|those)\s+)((?:[\p{L}-]+\s+){0,2}[\p{L}-]+)\s+(?:has|have|is|was|were|had|\p{L}+(?:ed|s))\b/iu);
    if(claim && !peripheralArtifact.test(claim[1]) && [...topicalTokens(claim[1])].some(word=>target.has(word)))return false;
  }
  let grounded=false;
  const numbers=new Set<string>();
  for(const token of words(aside)){
    if(/\d/.test(token)){
      if(!identifiers.some(({value})=>casefold(value)===token) || !separateRecord.test(aside))return false;
      numbers.add(token);grounded=true;
    }
    if(anchors.has(token.replace(/s$/,"")))grounded=true;
  }
  return grounded && numbers.size<=1;
}
export function contextualAside(aside:string,brief:string,source:string,identifiers:readonly NeighboringIdentifier[],scene?:Scene):boolean {
  if(!eligibleForScopeReview(aside,brief,source,identifiers,scene))return false;
  // Validate each proposition independently. A handling verb in the first clause
  // cannot license an assertion about the business object in a reason or consequence.
  const clauses=aside.split(/\s*(?:[,;:—]|\b(?:and|or|but|because|since|while|although|even though|unless|when|which|who|that|before|after|until|so|yet|whereas|as soon as)\b)\s*/i);
  if(clauses.length>2 || reportedContent.test(aside))return false;
  for(const clause of clauses){
    if(!handlingClause(clause,identifiers,scene))return false;
  }
  return true;
}
