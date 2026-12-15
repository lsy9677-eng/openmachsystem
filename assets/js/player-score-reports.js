export function scoreReportScope(state,user) {
  if(!user?.uid||!state?.tournament?.id||!state?.multiDivision?.activeDivisionId)return null;
  return {tournamentId:String(state.tournament.id),divisionId:String(state.multiDivision.activeDivisionId),uid:String(user.uid)};
}
export const scoreReportScopeKey=s=>s?JSON.stringify([s.tournamentId,s.divisionId,s.uid]):'';
export function reportPhase(isPrelim){return isPrelim?'prelim':'main';}
function clientAssignmentSuffix(match){
 const roster=[match?.teamA,match?.teamB].map(t=>[t?.id||'',t?.registrationId||'',t?.name||t?.teamName||'',(Array.isArray(t?.players)?t.players:[]).map(p=>typeof p==='string'?p:p?.name||'')]);
 let h=2166136261;for(const ch of JSON.stringify(roster)){h^=ch.codePointAt(0);h=Math.imul(h,16777619);}return (h>>>0).toString(36);
}
export function scoreMatchGeneration(state,isPrelim,m){return String((isPrelim?(m?.startedAt||m?.playingAt||state.prelim?.generatedAt):[state.drawMeta?.createdAt||state.draw?.createdAt,m?.startedAt].filter(Boolean).join('|'))||'')+'|'+clientAssignmentSuffix(m);}
export function matchingReport(rows,state,isPrelim,m){return (rows||[]).find(r=>r.phase===reportPhase(isPrelim)&&String(r.matchId)===String(m?.id)&&String(r.teamAId)===String(m?.teamA?.id)&&String(r.teamBId)===String(m?.teamB?.id)&&r.generation===scoreMatchGeneration(state,isPrelim,m));}
export async function playerScoreRequest(user,scope,payload) {
  const token=await user?.getIdToken?.(); if(!token||!scope)throw new Error('회원 로그인이 필요합니다.');
  const response=await fetch('/api/player-score-reports',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},cache:'no-store',body:JSON.stringify({tournamentId:scope.tournamentId,divisionId:scope.divisionId,...payload})});
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data)throw new Error(data?.error||'결과 제출 서비스에 연결하지 못했습니다.');
  return data;
}
