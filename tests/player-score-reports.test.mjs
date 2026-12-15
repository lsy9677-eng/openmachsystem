import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeScoreRequest,getDivision,assertOpen,currentMatch,approvedRegistration,staffCanReview,sameReport,currentGeneration } from '../functions/_lib/player-score-policy.js';
import { matchingReport,scoreReportScopeKey } from '../assets/js/player-score-reports.js';

const input={action:'submit',tournamentId:'T1',divisionId:'D1',phase:'prelim',matchId:'G1',teamAId:'A1',teamBId:'B1',scoreA:6,scoreB:2};
const fixture=()=>{
 const m={id:'G1',status:'playing',teamA:{id:'A1'},teamB:{id:'B1'},startedAt:'2026-12-15T03:00:00Z'};
 return {tournament:{id:'T1',playerScoreReportsEnabled:true},multiDivision:{activeDivisionId:'D1',divisions:[{id:'D1'},{id:'D2',snapshot:{prelim:{lock:{locked:true},matches:[m]}}}]},prelim:{matches:[m]}};
};
test('only scoped regular scores are accepted',()=>{
 assert.equal(decodeScoreRequest(input),input);
 for(const patch of [{scoreA:'6'},{scoreB:6},{scoreB:-1},{phase:'practice'},{divisionId:'../other'},{teamBId:'A1'}])assert.throws(()=>decodeScoreRequest({...input,...patch}),{status:400});
});
test('authoritative match must still be playing and unchanged',()=>{
 const w=fixture(),d=getDivision(w,'D1');
 assertOpen(w,d);
 assert.equal(currentMatch(d,input).id,'G1');
 assert.throws(()=>currentMatch(d,{...input,teamAId:'wrong'}),{status:409});
 d.prelim.matches[0].status='queued';
 assert.throws(()=>currentMatch(d,input),{status:409});
 d.prelim.matches[0].status='completed';
 assert.throws(()=>currentMatch(d,input),{status:409});
 assert.throws(()=>getDivision(w,'UNKNOWN'),{status:404});
});
test('entrant scores default off and cannot change a closed or locked bracket',()=>{
 const w=fixture();delete w.tournament.playerScoreReportsEnabled;
 assert.throws(()=>assertOpen(w,w),{status:403});
 w.tournament.playerScoreReportsEnabled=true; w.operation={readOnly:true};
 assert.throws(()=>assertOpen(w,w),{status:409});
 assert.throws(()=>currentMatch(getDivision(w,'D2'),{...input,divisionId:'D2'}),{status:409});
});
test('registration approvals are scoped; replacement and trash reject old accounts',()=>{
 const valid={status:'approved',ownerUid:'u',divisionId:'D1',tournamentId:'T1'};
 assert(approvedRegistration(valid,'T1','D1'));
 for(const row of [{...valid,status:'pending'},{...valid,trashed:true},{...valid,replacementPendingOwnerClaim:true},{...valid,divisionId:'D2'}])assert(!approvedRegistration(row,'T1','D1'));
});
test('moderator report read is exact-UID and tournament/department scoped',()=>{
 const w=fixture();w.operatorAccess={grants:[{uid:'staff1',status:'active',tournamentId:'T1',scope:'division',divisionId:'D1'},{uid:'staff2',status:'active',tournamentId:'T1',scope:'tournament',expiresAt:'2000-01-01T00:00:00Z'}]};
 assert(staffCanReview({sub:'admin1'},w,input,'admin1,admin2'));
 assert(staffCanReview({sub:'staff1'},w,input));
 assert(!staffCanReview({sub:'staff1'},w,{...input,divisionId:'D2'}));
 assert(!staffCanReview({sub:'staff2'},w,input));
 assert(!staffCanReview({sub:'regular'},w,input));
});
test('identical retries differ from conflicts; UI status follows assignment/generation',()=>{
 assert(sameReport({score_a:6,score_b:2,team_a_id:'A1',team_b_id:'B1'},input));
 assert(!sameReport({score_a:6,score_b:3,team_a_id:'A1',team_b_id:'B1'},input));
 const w=fixture(),m=w.prelim.matches[0];
 const row={...input,generation:currentGeneration(w,'prelim',m)};
 assert.equal(matchingReport([row],w,true,m),row);
 assert.equal(matchingReport([row],w,true,{...m,startedAt:'2026-12-15T03:01:00Z'}),undefined);
 assert.equal(matchingReport([row],w,true,{...m,teamA:{...m.teamA,players:[{name:'New Player'}]}}),undefined);
 assert.notEqual(scoreReportScopeKey({tournamentId:'T1',divisionId:'D1',uid:'one'}),scoreReportScopeKey({tournamentId:'T1',divisionId:'D1',uid:'two'}));
});
