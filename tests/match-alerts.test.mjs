import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureMatchAlertState, matchAlertEvents, privateRecipients } from '../functions/_lib/match-alert-model.js';
import { onRequest, canManageAlertScope, drainMatchAlerts } from '../functions/api/match-alerts.js';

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

test('inbox, read state and device unlink stay bound to the authenticated UID', async t => {
  let DatabaseSync;try{({DatabaseSync}=await import('node:sqlite'));}catch{return t.skip('node:sqlite not available');}
  const { readFileSync }=await import('node:fs');
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../tools/match-private-db/001-alerts-and-identities.sql',import.meta.url),'utf8'));
  const add=sqlite.prepare('INSERT INTO match_alert_inbox(id,uid,tournament_id,division_id,kind,title,body,created_at,send_after) VALUES (?,?,?,?,?,?,?,?,?)');
  add.run('a'.repeat(64),'alice','t','d','wait','My own wait','Court 1',1000,1000);
  add.run('b'.repeat(64),'bob','t','d','start','Another team','Court 2',2000,2000);
  const token='token-not-real-00000000000000000000000000000000';
  sqlite.prepare('INSERT INTO match_alert_devices(token,uid,updated_at) VALUES(?,?,?)').run(token,'bob',1234);
  let calls=0;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls++;
    assert.match(url,/identitytoolkit\.googleapis\.com/);
    const {idToken}=JSON.parse(options.body);
    if(idToken==='alice-token-padded-0000000000')return Response.json({users:[{localId:'alice'}]});
    return Response.json({}, {status:401});
  });
  const db={prepare(sql){const statement=sqlite.prepare(sql);return{bind(...args){return {
    all:async()=>({results:statement.all(...args)}),first:async()=>statement.get(...args)||null,run:async()=>{
      const r=statement.run(...args);return{meta:{changes:r.changes}};
    }
  };}};}};
  const env={MATCH_ALERTS_ENABLED:'true',MATCH_PRIVATE_DB:db,FIREBASE_PROJECT_ID:'open-match-manager',MATCH_FIREBASE_WEB_API_KEY:'test'};
  const invoke=(body)=>onRequest({request:new Request('https://tennis230.pages.dev/api/match-alerts',{
    method:'POST',headers:{authorization:'Bearer alice-token-padded-0000000000','content-type':'application/json'},body:JSON.stringify(body)
  }),env});
  const my=(await (await invoke({action:'inbox',uid:'bob'})).json());
  assert.equal(my.items.length,1);assert.equal(my.items[0].title,'My own wait');assert.equal(my.unread,1);
  assert.equal((await invoke({action:'read',id:'b'.repeat(64)})).status,200);
  assert.equal(sqlite.prepare('SELECT read_at FROM match_alert_inbox WHERE uid=?').get('bob').read_at,null);
  await invoke({action:'read',id:'a'.repeat(64)});
  assert.ok(sqlite.prepare('SELECT read_at FROM match_alert_inbox WHERE uid=?').get('alice').read_at);
  await invoke({action:'disable-device',token});
  assert.equal(sqlite.prepare('SELECT uid FROM match_alert_devices WHERE token=?').get(token).uid,'bob');
  assert.equal(calls,4);
});

test('bounded outbox drains bulk events across passes and retires unknown expired leases', async t=>{
  let DatabaseSync;try{({DatabaseSync}=await import('node:sqlite'));}catch{return t.skip('node:sqlite not available');}
  const { readFileSync }=await import('node:fs');
  const { generateKeyPairSync }=await import('node:crypto');
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../tools/match-private-db/001-alerts-and-identities.sql',import.meta.url),'utf8'));
  const db={prepare(sql){const statement=sqlite.prepare(sql);return{bind(...args){return {
    all:async()=>({results:statement.all(...args)}),first:async()=>statement.get(...args)||null,run:async()=>{
      const r=statement.run(...args);return{meta:{changes:r.changes}};
    }
  };}};},async batch(stmts){return Promise.all(stmts.map(x=>x.run()));}};
  sqlite.prepare("INSERT INTO match_alert_state(tournament_id,enabled,revision) VALUES ('fixture',1,1)").run();
  const add=sqlite.prepare('INSERT INTO match_alert_inbox(id,uid,tournament_id,division_id,kind,title,body,created_at,send_after) VALUES (?,?,?,?,?,?,?,?,?)');
  const device=sqlite.prepare('INSERT INTO match_alert_devices(token,uid,updated_at) VALUES(?,?,?)');
  const now=Date.now()-100;
  for(let i=0;i<25;i++){add.run('id'+i,'user'+i,'fixture','d','start','제목','팀 전용 내용',now,now);device.run('token-'+i,'user'+i,now);}
  sqlite.prepare("UPDATE match_alert_inbox SET push_status='sending',lease_until=? WHERE id='id0'").run(now);
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
  const env={MATCH_ALERTS_ENABLED:'true',FIREBASE_PROJECT_ID:'test-230match',FIREBASE_CLIENT_EMAIL:'test@example.test',FIREBASE_PRIVATE_KEY:privateKey};
  const pushed=new Set();
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'synthetic-mock'});
    assert.match(url,/fcm\.googleapis\.com/);
    const data=JSON.parse(options.body).message;
    assert.equal(data.notification,undefined);
    assert.equal(data.data.body,'앱에서 새 알림을 확인하세요.');
    assert.equal(pushed.has(data.token),false);
    pushed.add(data.token);return Response.json({name:'accepted'});
  });
  const first=await drainMatchAlerts(env,db,'fixture',{limit:16,tokenBudget:8});
  assert.equal(first.attempts,8);
  assert.equal(first.hasMoreReady,true);
  while(pushed.size<24){const next=await drainMatchAlerts(env,db,'fixture',{limit:16,tokenBudget:8});assert.ok(next.attempts);}
  assert.equal(pushed.size,24);
  assert.equal(sqlite.prepare("SELECT push_status FROM match_alert_inbox WHERE id='id0'").get().push_status,'delivery_uncertain');
  const again=await drainMatchAlerts(env,db,'fixture');
  assert.equal(again.attempts,0);
  assert.equal(pushed.has('token-0'),false);
});
