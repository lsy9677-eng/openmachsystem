const ID=/^[A-Za-z0-9_.:-]{1,160}$/;
export class ScoreReportError extends Error { constructor(status,message){super(message);this.status=status;} }
export const scoreError=(code,message)=>{throw new ScoreReportError(code,message);};
export const idOk=v=>typeof v==='string'&&ID.test(v)&&v!=='.'&&v!=='..';
const str=v=>String(v??'');
export function decodeScoreRequest(x){
 if(!x||!idOk(x.tournamentId)||!idOk(x.divisionId)||!['submit','mine','review'].includes(x.action))scoreError(400,'대회 또는 부서 정보를 확인해 주세요.');
 if(x.action==='submit'&&(!idOk(x.matchId)||!['prelim','main'].includes(x.phase)||!idOk(x.teamAId)||!idOk(x.teamBId)||x.teamAId===x.teamBId||!validScores(x.scoreA,x.scoreB)))scoreError(400,'경기 또는 점수를 확인해 주세요. 한 팀 6점, 상대 팀 0~5점만 가능합니다.');
 return x;
}
export function validScores(a,b){return Number.isInteger(a)&&Number.isInteger(b)&&((a===6&&b>=0&&b<=5)||(b===6&&a>=0&&a<=5));}
export function getDivision(ws,id) {
 const multi=ws?.multiDivision;
 if(!multi||!Array.isArray(multi.divisions)||!multi.divisions.some(d=>str(d.id)===id))scoreError(404,'이 대회의 부서를 찾을 수 없습니다.');
 if(str(multi.activeDivisionId)===id)return ws;
 const chosen=multi.divisions.find(d=>str(d.id)===id);
 if(!chosen?.snapshot||typeof chosen.snapshot!=='object')scoreError(404,'이 부서의 경기 정보를 찾을 수 없습니다.');
 return chosen.snapshot;
}
export function assertOpen(ws,div) {
 if(ws?.tournament?.playerScoreReportsEnabled!==true)scoreError(403,'이 대회는 운영진만 결과를 입력할 수 있습니다.');
 if(ws?.tournament?.completedAt||div?.completion?.completedAt||div?.completion?.completed===true||div?.completion?.readOnly===true||div?.operation?.readOnly===true||div?.operation?.tournamentCompletedAt||div?.tournament?.completedAt)scoreError(409,'종료된 대회에는 결과를 제출할 수 없습니다.');
}
const teamReady=t=>Boolean(t&&idOk(t.id)&&!t.placeholder&&!t.isBye&&!t.bye);
export function currentMatch(div,x) {
 const phase=x.phase,match=(phase==='prelim'?(div.prelim?.matches||[]):Object.values(div.draw?.rounds||{}).flat()).find(m=>str(m?.id)===x.matchId);
 if(!match||!teamReady(match.teamA)||!teamReady(match.teamB))scoreError(404,'출전팀이 확정된 경기를 찾을 수 없습니다.');
 if(match.teamA.id!==x.teamAId||match.teamB.id!==x.teamBId)scoreError(409,'경기 팀이 변경되었습니다. 대진표를 새로고침해 주세요.');
 if(match.status==='completed'||match.completedAt||match.winner||match.winnerId||match.status==='bye')scoreError(409,'이미 확정된 경기입니다. 수정은 운영진에게 알려주세요.');
 if(phase==='prelim'&&div.prelim?.lock?.locked===true)scoreError(409,'예선 결과가 잠겨 있습니다.');
 const playing=(phase==='prelim'?(div.prelim?.courts||[]):[...(div.prelim?.courts||[]),...(div.courts||[])]).some(c=>str(c?.playing)===x.matchId);
 if(match.status!=='playing'&&!playing)scoreError(409,'진행 중인 경기만 결과를 제출할 수 있습니다.');
 return match;
}
export function approvedRegistration(r,tid,did){
 return !!r&&r.tournamentId===tid&&r.divisionId===did&&r.status==='approved'&&r.trashed!==true&&r.deletedToTrash!==true&&r.replacementPendingOwnerClaim!==true;
}
export function staffCanReview(claims,ws,x,uidCsv=''){
 const uid=claims?.sub;if(!uid)return false;
 if(claims.admin===true||claims.role==='admin'||uidCsv.split(',').map(v=>v.trim()).includes(uid))return true;
 const local=ws?.multiDivision?.divisions?.find(d=>d.id===x.divisionId)?.snapshot?.operatorAccess?.grants;
 return [...(ws?.operatorAccess?.grants||[]),...(Array.isArray(local)?local:[])].some(g=>g?.uid===uid&&g.status==='active'&&g.tournamentId===x.tournamentId&&(g.scope==='tournament'||(g.scope==='division'&&g.divisionId===x.divisionId))&&(!g.expiresAt||Date.parse(g.expiresAt)>Date.now()));
}
export function sameReport(a,b){return a?.score_a===b.scoreA&&a?.score_b===b.scoreB&&a?.team_a_id===b.teamAId&&a?.team_b_id===b.teamBId;}
function assignmentSuffix(match){
 const roster=[match?.teamA,match?.teamB].map(t=>[t?.id||'',t?.registrationId||'',t?.name||t?.teamName||'',(Array.isArray(t?.players)?t.players:[]).map(p=>typeof p==='string'?p:p?.name||'')]);
 let h=2166136261;for(const ch of JSON.stringify(roster)){h^=ch.codePointAt(0);h=Math.imul(h,16777619);}return (h>>>0).toString(36);
}
export function currentGeneration(div,phase,match){
 return str(phase==='prelim'?(match?.startedAt||match?.playingAt||div?.prelim?.generatedAt||''):[div?.drawMeta?.createdAt||div?.draw?.createdAt,match?.startedAt].filter(Boolean).join('|'))+'|'+assignmentSuffix(match); 
}
