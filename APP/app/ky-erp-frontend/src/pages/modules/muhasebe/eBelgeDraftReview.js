// Canonical server blockers, distinct from official source reconciliation warnings.
export function draftReviewIssues(payload){
 const list=payload?.blockingWarnings;
 if(!Array.isArray(list)||list.some(x=>typeof x!=="string"||!x.trim()))return ["Taslak kontrol bilgisi doğrulanamadı. Taslağı yeniden kaydedin."];
 return [...new Set(list)];
}
