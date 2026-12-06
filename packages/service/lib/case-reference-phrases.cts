/** Exact, bounded object phrases found in a public work request. Wording is always authored by the selected model. */
export function caseReferencePhrases(brief:string):string[] {
  const words="(?!(?:a|an|the|and|or|should|can|could|would|whether|which|who|to|for|on|in|from|at|with|against|today)\\b)[\\p{L}\\p{N}-]+";
  const object=new RegExp("\\b(?:the|this|that|our|my|an?)\\s+"+words+"(?:\\s+"+words+"){0,3}(?=\\s+(?:for|from|at|against|today|with)\\b|[.?!,])","giu");
  return brief.match(object) ?? [];
}
