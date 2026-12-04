import {randomInt} from "node:crypto";

// These are surrounding workflow details, never assertions about the active case.
const manufacturing=[
  "I still had the previous job’s traveler open when I pulled up this one.",
  "I keep the old traveler beside the new one because the form only shows its labels after I click a field. I nearly copied the previous row’s part number into the notes box.",
  "The duplicate printout from the last shift is still beside my workstation.",
  "I keep switching between the lot history and the receiving form to find the notes box.",
];
const reporting=[
  "I still have last quarter’s workbook open next to the current release.",
  "I nearly pasted my note into the prior-period column of the workbook.",
  "I left the old earnings deck open because I keep forgetting where the commentary goes.",
  "The two sheets use the same column headings. I was halfway through pasting the prior quarter’s caption when I noticed which tab I was on.",
];
const financialCase=[
  "I still have the prior case’s worksheet open in the next tab.",
  "I started with a copy of the previous case’s worksheet and the columns have moved again. I keep looking for the notes box where the reference field used to be.",
  "I keep switching between the case file and our handoff sheet to find the notes box.",
];
const shipping=[
  "I still have the previous delivery’s worksheet open in the next tab.",
  "The dispatch screen keeps the last delivery open in a second tab. I nearly copied its booking reference while trying to find the handoff field.",
  "My clipboard history still has the last shipment’s booking reference at the top.",
  "The return tab for yesterday’s delivery is still sitting next to this one.",
];
const general=[
  "I still have the previous case open beside the handoff form.",
  "The summary and reference fields look much the same on this form. I almost pasted the caption from the previous row while moving between them.",
  "I had to switch tabs twice to find the box for the handoff note.",
  "I’m still getting used to which field takes a short note on this form.",
];

// A label is necessary: measurements, dates and arbitrary numbers are never used to invent IDs.
const labeledReference=/\b(part|p\/n|lot|sample|shipment|ticket|invoice|order)(?=[\s:#])(?:\s+(?:number|no\.?|id)(?=[\s:#]))?(?:\s*[:#]\s*|\s+)([a-z0-9]+(?:[-_][a-z0-9]+)*)(?![\w-]|[./]\w)/gi;
const identifierParts=/^([a-z][a-z0-9]{0,7}[-_]|[a-z]{1,6}|)(\d{1,9})((?:[-_]?[a-z]{1,4})?)$/i;
function casefold(text:string){
  return text.normalize("NFKC").toLowerCase();
}
function words(text:string):Set<string>{
  return new Set(casefold(text).match(/[a-z0-9]+(?:[-_][a-z0-9]+)*/g) ?? []);
}
interface NoiseOption {kind:"part"|"neighbor"|"form";text:string}
function adjacentReferences(publicText:string):NoiseOption[]{
  const occupied=words(publicText),options:NoiseOption[]=[];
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
      if(type==="part"){
        options.push({kind:"part",text:found===0
          ? "The part-number field on my copy of the previous traveler still says "+ref+". The notes came across with the row when I duplicated it."
          : "I almost pasted "+ref+" from the part label on the previous job’s form. It was still at the top of my clipboard history."});
      }else{
        options.push({kind:"neighbor",text:found===0
          ? "I still had the form for "+type+" "+ref+" open from the previous job."
          : "My clipboard still shows "+type+" "+ref+" from the row I worked on earlier."});
      }
      found++;
    }
    if(options.length>=4)break;
  }
  return options;
}
function noiseCatalogue(domain:string,brief:string,source:string):NoiseOption[]{
  const publicText=brief+"\n"+source;
  let details=general;
  if(/\b(?:earnings|eps|gaap|earnings call|quarterly release)\b/i.test(publicText)){
    details=reporting;
  }else if(/\b(?:shipping|shipment|delivery|dispatch|freight booking|logistics)\b/i.test(publicText)){
    details=shipping;
  }else if(domain==="Manufacturing" && /\b(?:receiving|inspection|lot|shaft|sample|part|drawing|fixture|assembly|workstation)\b/i.test(publicText)){
    details=manufacturing;
  }else if(domain==="Financial Services"){
    details=financialCase;
  }
  const options=adjacentReferences(publicText);
  if(details===reporting){
    const current=/\bQ([1-4])\b/i.exec(publicText);
    if(current){
      const prior="Q"+((Number(current[1])+2)%4+1);
      if(!words(publicText).has(prior.toLowerCase()))
        options.push({kind:"neighbor",text:"The "+prior+" tab from my previous reporting workbook is still open."});
    }
  }
  const parts=options.filter(option=>option.kind==="part");
  const records=parts.length?parts:options;
  return [...records,...details.map(text=>({kind:"form" as const,text}))];
}
export function contextualNoiseOptions(domain:string,brief:string,source:string):string[]{
  return noiseCatalogue(domain,brief,source).map(option=>option.text);
}
// Offer a fresh, small set on each generation. Retries for one request see the same choices.
interface NoiseChoice {id:string;category:"neighboring record"|"form entry";text:string}
export function sampleNoiseOptions(domain:string,brief:string,source:string):NoiseChoice[]{
  const options=noiseCatalogue(domain,brief,source);
  const records=options.filter(option=>option.kind!=="form");
  const forms=options.filter(option=>option.kind==="form");
  const take=(pool:NoiseOption[])=>pool[randomInt(pool.length)];
  const selected=records.length?[take(records),take(forms)]:[take(forms)];
  const rest=options.filter(text=>!selected.includes(text));
  while(selected.length<3 && rest.length)selected.push(...rest.splice(randomInt(rest.length),1));
  for(let i=selected.length-1;i>0;i--){
    const j=randomInt(i+1);
    [selected[i],selected[j]]=[selected[j],selected[i]];
  }
  return selected.map((option,index)=>({id:"N"+(index+1),category:option.kind==="form"?"form entry":"neighboring record",text:option.text}));
}
const pastPeriod=/\b(?:last|previous|prior|earlier|old|other)\s+(?:(?:reporting|fiscal|calendar)\s+)?(?:quarter|period|year|month|week)\b/i;
const pastWork=/\b(?:last|previous|prior|earlier|old|other|neighboring|neighbouring|adjacent)\s+(?:job|lot|part|sample|case|shipment|delivery|bearing|ticket|batch|order|invoice|row)\b/i;
function comparesPeriods(brief:string){
  return /\b(?:compar\w*|versus|vs\.?|between|over|change|trend|from)\b/i.test(brief) &&
    new Set(casefold(brief).match(/\bq[1-4]\b/g)).size>=2;
}
export function asksAboutNoise(question:string,brief:string,options:readonly string[],source=""){
  // An original cross-period task may compare periods. An aside about last quarter or
  // another part may never move a one-case decision onto that other record.
  if(pastWork.test(question) && !pastWork.test(brief))return true;
  if(pastPeriod.test(question) && !pastPeriod.test(brief) && !comparesPeriods(brief))return true;
  const questionWords=words(question),original=words(brief+" "+source);
  if(questionWords.has("noise") && !original.has("noise"))return true;
  const workflowTerms=/^(?:clipboard|paste[ds]?|tabs?|fields?|workstations?|templates?|margin|printouts?|worksheets?|workbooks?)$/;
  for(const token of words(options.join(" "))){
    if((/\d/.test(token) || workflowTerms.test(token)) && questionWords.has(token) && !original.has(token))return true;
  }
  return false;
}
