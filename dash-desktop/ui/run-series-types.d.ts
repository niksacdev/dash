interface UiHistoryMembership {runId:string; seriesId:string; name:string}
interface UiSeriesSummary {pendingReceipts?:number; id:string; name:string; members:number}
interface UiSeriesMark {key:string; name:string; score:number|null; scored:number; total:number; change?:number}
interface UiSeriesEntry {
  runId:string; candidateId:string; model:string; provider:string; revision:string|null; label:string; created:string;
  title:string; status:string; mode:string; prompt:string; promptHash:string; dataset:string; marks:UiSeriesMark[]; baseline:boolean; comparison:string; gates:number; factors:string[]; modelComparison:boolean;
}
interface UiRunSeries {pendingReceipts?:number; id:string; name:string; page:number; pages:number; baselineEntry:UiSeriesEntry; entries:UiSeriesEntry[]}
type UiSeriesAction =
  | {action:"create"; id:string; name:string; runId:string; candidateId:string; label:string; includePeers?:boolean}
  | {action:"attach"; id:string; runId:string; candidateId:string; label:string; includePeers?:boolean}
  | {action:"baseline"|"remove"; id:string; runId:string; candidateId:string};
