import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureMatchAlertState, matchAlertEvents, privateRecipients } from '../functions/_lib/match-alert-model.js';
import { onRequest, canManageAlertScope } from '../functions/api/match-alerts.js';

const row = (match={}) => ({id:'m1',teamA:{id:'t1'},teamB:{id:'t2'},status:'ready',...match});
function fixture(){
  return { teams:[{id:'t1',registrationId:'r1'},{id:'t2',registrationId:'r2'}], multiDivision:{activeDivisionId:'div1',divisions:[{id:'div1',name:'오픈부'}]}, prelim:{matches:[row()]}, courts:[], draw:{rounds:{}},settings:{},operation:{} };
}
const snapshot=captureMatchAlertState;
const kinds=(a,b,options)=>matchAlertEvents(a,b,options).map(x=>x.kind);
test('shared, exact court, start and finish, unchanged and historical baselines',()=>{
  const x=fixture(), before=snapshot(x);
  x.prelim.sharedCourtPools=[{id:'p1',active:true,label:'예선 공동대기',queue:['mX','m1']}];
  const wait=snapshot(x);assert.deepEqual(kinds(before,wait),['wait']);assert.equal(Object.values(wait)[0].position,2);
  assert.deepEqual(kinds(before,wait,{includeNew:false}),['wait']); // existing pairing changes remain visible
  x.prelim.courts=[{name:'능동1',wait1:'m1'}];const court=snapshot(x);assert.deepEqual(kinds(wait,court),['court','wait']);
  x.prelim.courts=[{name:'능동2',wait1:'m1'}];const moved=snapshot(x);assert.deepEqual(kinds(court,moved),['court','wait']);
  x.prelim.courts=[{name:'능동2',playing:'m1'}];x.prelim.matches[0].status='playing';
  x.settings.officialStartClockEnabled=true;
  const locked=snapshot(x);assert.deepEqual(kinds(moved,locked),[]);
  x.operation.eventClockStartAt='2026-12-15T00:00:00Z';
  const start=snapshot(x);assert.deepEqual(kinds(locked,start),['start']);
  x.prelim.matches[0].status='completed';
  const done=snapshot(x);assert.deepEqual(kinds(start,done),['finish']);assert.deepEqual(kinds(null,done),[]);
  assert.deepEqual(kinds(done,done),[]);assert.deepEqual(kinds({},start,{includeNew:false}),[]);
});
test('only explicit confirmed team IDs and exact participant account IDs',()=>{
  const x=fixture();x.prelim.matches[0].teamA={name:'Same-name'};
  assert.deepEqual(Object.keys(snapshot(x)),[]);
  assert.deepEqual(privateRecipients({status:'approved',ownerUid:'naver:123',phone:'01000000000'},['kakao:456','naver:123'],true),['naver:123','kakao:456']);
  assert.deepEqual(privateRecipients({status:'reserve',ownerUid:'uid'},['partner'],true),[]);
  assert.deepEqual(privateRecipients({status:'reserve',ownerUid:'uid'},['partner'],false),['uid','partner']);
  assert.deepEqual(privateRecipients({status:'approved',ownerUid:'uid',deletedToTrash:true},['partner'],true),[]);
});
test('local, missing bindings and no auth cannot run push/read private data',async()=>{
  const forbiddenBinding = new Proxy({}, { get(){ assert.fail('must not read DB without request auth'); } });
  const env = { MATCH_ALERTS_ENABLED:'true', MATCH_PRIVATE_DB:forbiddenBinding, FIREBASE_PROJECT_ID:'open-match-manager', MATCH_FIREBASE_WEB_API_KEY:'test-key' };
  const send=(origin,used=env,headers={})=>onRequest({request:new Request(origin+'/api/match-alerts',{method:'POST',headers,body:JSON.stringify({action:'inbox'})}),env:used});
  assert.deepEqual(await (await send('http://127.0.0.1:8788')).json(),{available:false});
  assert.deepEqual(await (await send('https://tennis230.pages.dev',{})).json(),{available:false});
  assert.equal((await send('https://tennis230.pages.dev')).status,401);
  assert.equal((await send('https://tennis230.pages.dev',env,{origin:'https://example.test'})).status,403);
});

test('scoped operator writes are limited to a valid tournament and division grant',()=>{
  const g={uid:'naver:staff',status:'active',tournamentId:'tid',scope:'division',divisionId:'division1',permissions:['messaging']};
  const w={operatorAccess:{grants:[g]},multiDivision:{divisions:[{id:'division1'}, {id:'division2'}]}};
  assert.equal(canManageAlertScope(w,g.uid,'tid','division1','link'),true);
  assert.equal(canManageAlertScope(w,g.uid,'tid','division2','link'),false);
  assert.equal(canManageAlertScope(w,g.uid,'tid','division1','configure'),false);
  assert.equal(canManageAlertScope(w,g.uid,'another','division1','observe'),false);
  assert.equal(canManageAlertScope(w,g.uid,'tid','division1','changed'),true);
  g.expiresAt='2020-01-01';
  assert.equal(canManageAlertScope(w,g.uid,'tid','division1','changed'),false);
  delete g.expiresAt;g.scope='tournament';
  assert.equal(canManageAlertScope(w,g.uid,'tid','division1','configure'),true);
  g.permissions=[];assert.equal(canManageAlertScope(w,g.uid,'tid','division1','link'),false);
});
