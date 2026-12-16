import { getGoogleAccessToken } from '../_lib/common.js';
import { buildAlertBody, captureMatchAlertState, matchAlertEvents, privateRecipients } from '../_lib/match-alert-model.js';

import { DEFAULT_ALERT_MASK, allowedAlert, maskFromPreferences, preferencesFromMask, qualifyingMaskSQL } from '../_lib/match-alert-preferences.js';

const ALERT_TABLE = 'match_alert_inbox';
const STORE_OFF = { available:false };
const REG = 'matchRegistrationsV1';
const ROLE_LIMIT = 100;
const get = (db,sql,...args)=>db.prepare(sql).bind(...args);
const json = (data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
const validId = (v,max=160)=>typeof v==='string' && v.length<=max && /^[A-Za-z0-9_-]+$/.test(v);
const validUid = v=>typeof v==='string' && /^[A-Za-z0-9_:-]{1,128}$/.test(v);
const validToken = v=>typeof v==='string' && v.length>=40&&v.length<=4096&&/^[A-Za-z0-9:_-]+$/.test(v);
const parse = (v)=>{try{return JSON.parse(v)}catch{return null}};
const fail=(status,message)=>Object.assign(new Error(message),{status});
const fp = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))).map(x=>x.toString(16).padStart(2,'0')).join('');
const organizer = (env,uid) => (env.MATCH_ALERT_OPERATOR_UIDS||'').split(/[\s,]+/).slice(0,ROLE_LIMIT).includes(uid);
const projectEnvOk = env => env.FIREBASE_PROJECT_ID==='open-match-manager' && Boolean(env.MATCH_FIREBASE_WEB_API_KEY);
const serviceEmail = env => env.MATCH_ALERT_FIREBASE_CLIENT_EMAIL || env.FIREBASE_CLIENT_EMAIL;
let tokenHit;
async function oauth(env, now = Date.now()){
  const key = serviceEmail(env);
  if (tokenHit?.key===key && now < tokenHit.until) return tokenHit.promise;
  const entry = { key, until: now+45*60_000, promise:getGoogleAccessToken({...env,FIREBASE_CLIENT_EMAIL:key}) };
  tokenHit=entry;
  try{return await entry.promise}catch(error){if(tokenHit===entry)tokenHit=null;throw error}
}
async function who(request, env){
  const got = request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.-]{20,8192})$/i);
  if(!got) throw fail(401,'먼저 로그인해 주세요.');
  const resp=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='+encodeURIComponent(env.MATCH_FIREBASE_WEB_API_KEY), {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({ idToken:got[1] })});
  const body=await resp.json().catch(()=>null), u=body?.users?.[0];
  if(!resp.ok||!validUid(u?.localId)||u.disabled) throw fail(401,'로그인을 다시 확인해 주세요.');
  return u.localId;
}
function fsValue(x) {
  if(!x||typeof x!=='object') return null;
  if('mapValue' in x) return fsDecode(x.mapValue.fields);
  if('arrayValue'in x) return (x.arrayValue.values||[]).map(fsValue);
  if('integerValue'in x) return Number(x.integerValue);
  return x.stringValue ?? x.doubleValue ?? x.booleanValue ?? x.timestampValue ?? null;
}
function fsDecode(x) { return Object.fromEntries(Object.entries(x||{}).map(([k,v])=>[k,fsValue(v)])); }
const restBase=env=>'https://firestore.googleapis.com/v1/projects/'+env.FIREBASE_PROJECT_ID+'/databases/(default)/documents';
function fsPath(tid){return 'matchRoomsV7/230match-production/tournaments/'+tid;}
async function fsGet(env,token,path) {
  const resp=await fetch(restBase(env)+'/'+path,{headers:{authorization:'Bearer '+token}});
  if(resp.status===404)return null;
  if(!resp.ok)throw fail(502,'대회 데이터를 확인하지 못했습니다.');
  const d=await resp.json();
  return { updateTime:d.updateTime, ...fsDecode(d.fields) };
}
async function fsReadMany(env,token,paths,readTime) {
  const root='projects/'+env.FIREBASE_PROJECT_ID+'/databases/(default)/documents/';
  const ret=new Map();
  for(let i=0;i<paths.length;i+=50){
    const names=paths.slice(i,i+50).map(x=>root+x);
    const response=await fetch(restBase(env)+':batchGet',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({documents:names,...(readTime?{readTime}:{})})});
    if(!response.ok)throw fail(502,'대회 참가팀을 확인하지 못했습니다.');
    const rows=await response.json();
    for(const row of rows) if(row.found?.name?.startsWith(root)) ret.set(row.found.name.slice(root.length),fsDecode(row.found.fields));
  }
  return ret;
}
async function decode(env,token,tid,manifest){
  if (manifest.workspace && typeof manifest.workspace==='object') return manifest.workspace;
  const chunks=manifest.workspaceChunks;
  if (!Array.isArray(chunks) || !chunks.length || chunks.length>42 || !chunks.every(c=>validId(c))) throw fail(422,'대회 저장 형식을 확인할 수 없습니다.');
  const paths=chunks.map(c=>fsPath(c)), rows=await fsReadMany(env,token,paths,manifest.updateTime);
  const segments=paths.map((path,i)=>{const x=rows.get(path);if(x?.ownerTournamentId!==tid||Number(x.index)!==i||Number(x.count)!==paths.length)throw fail(409,'대회 저장이 갱신 중입니다.');return String(x.data||'')});
  const joined=segments.join('');
  if(manifest.workspaceEncoding==='json-v1')return JSON.parse(joined);
  if(manifest.workspaceEncoding!=='gzip-base64-v1')throw fail(422,'대회 압축 형식을 확인할 수 없습니다.');
  const bytes=Uint8Array.from(atob(joined),c=>c.charCodeAt(0));
  const reading=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(), out=[];
  let size=0;
  while(true){const {done,value}=await reading.read();if(done)break;size+=value.byteLength;if(size>24_000_000){void reading.cancel();throw fail(413,'대회 데이터 제한을 초과했습니다.');}out.push(value);}
  return JSON.parse(await new Blob(out).text());
}
function inboxRow(db,row){
  const mask=qualifyingMaskSQL('?');
  return get(db,'INSERT OR IGNORE INTO '+ALERT_TABLE+` (id,uid,tournament_id,division_id,kind,title,body,created_at,send_after)
    SELECT ?,?,?,?,?,?,?,?,? WHERE (COALESCE((SELECT mask FROM match_alert_preferences WHERE uid=?),63) & ${mask}) = ${mask}`,
    row.id,row.uid,row.tid,row.div,row.kind,row.title,row.body,row.at,row.at,row.uid,row.kind,row.kind);
}
async function recipientRows(env,token,db,tid,rows){
  const ids=[...new Set(rows.flatMap(x=>x.registrations))].filter(validIdFixed);
  const records=await fsReadMany(env,token,ids.map(x=>REG+'/'+x));
  const links=(await get(db,'SELECT division_id, registration_id, uid, linked_at FROM match_identity_links WHERE tournament_id=? LIMIT 1000',tid).all()).results;
  const people = new Map();
  for (const row of links||[]) {
    const key=JSON.stringify([row.division_id,row.registration_id]);
    people.set(key,[...(people.get(key)||[]),row]);
  }
  const out=[];let unlinked=0;
  for(const x of rows){
    const memberships=[...new Set(x.registrations.flatMap(id=>{
      const r=records.get(REG+'/'+id);
      return r?.tournamentId===tid&&r?.divisionId===x.division ? privateRecipients(r,verifiedLinks(people.get(JSON.stringify([x.division,id])),r),true) : [];
    }))];
    unlinked+=Math.max(0,(x.registrations.length*2)-memberships.length);
    out.push(...await Promise.all(memberships.map(async uid=>({id:await fp(JSON.stringify([tid,x.revision,x.key,x.kind,uid])),uid,tid,div:x.division,kind:x.kind,title:x.title,body:buildAlertBody(x.tournamentName,x),at:x.at}))));
  }
  return {rows:out,unlinked};
}
function verifiedLinks(links,row){
  const min=Date.parse(row.replacedAt||row.createdAt||'');
  return (links||[]).filter(l=>Number.isFinite(min)&&Date.parse(l.linked_at)>=min).map(l=>l.uid);
}
function validIdFixed(x){return validId(x);}
export function canManageAlertScope(workspace,uid,tid,div,level){
  const multi=workspace?.multiDivision;
  const requested=(multi?.divisions||[]).find(d=>d.id===div);
  const grants=[...(workspace?.operatorAccess?.grants||[]),...(requested?.snapshot?.operatorAccess?.grants||[])];
  return grants.some(g=>{
    const exp=g?.expiresAt?Date.parse(g.expiresAt):Infinity;
    if(g?.uid!==uid||g.status!=='active'||g.tournamentId!==tid||!(exp>Date.now()))return false;
    if(level==='configure')return g.scope==='tournament'&&Array.isArray(g.permissions)&&g.permissions.includes('messaging');
    const scope=g.scope==='tournament'||(g.scope==='division'&&Boolean(requested)&&g.divisionId===div);
    if(level==='link')return scope&&Array.isArray(g.permissions)&&g.permissions.includes('messaging');
    return scope;
  });
}
async function readTournament(env,tid){
  const token=await oauth(env);
  const manifest=await fsGet(env,token,fsPath(tid));
  if(!manifest||manifest.docType!=='tournament')throw fail(404,'저장된 대회를 찾지 못했습니다.');
  return {token,manifest,workspace:await decode(env,token,tid,manifest)};
}
async function receiveRegistration(env,db,uid,id) {
  if(!validId(id))throw fail(400,'참가신청 번호가 올바르지 않습니다.');
  const token=await oauth(env), row=await fsGet(env,token,REG+'/'+id);
  if(!row||!validId(row.tournamentId)||!validId(row.divisionId)||row.ownerUid!==uid)throw fail(403,'본인의 참가 신청만 접수 알림을 기록할 수 있습니다.');
  const fresh = Date.parse(row.createdAt), now=Date.now();
  if(!Number.isFinite(fresh)||fresh>now+120000||now-fresh>30*60_000)return { skipped:true };
  const cfg=await get(db,'SELECT enabled FROM match_alert_state WHERE tournament_id=?',row.tournamentId).first();
  if(cfg?.enabled!==1)return { skipped:true };
  const links=(await get(db,'SELECT uid,linked_at FROM match_identity_links WHERE tournament_id=? AND division_id=? AND registration_id=?',row.tournamentId,row.divisionId,id).all()).results;
  const recipients=privateRecipients(row,verifiedLinks(links,row),false);
  const writes=await Promise.all(recipients.map(async r=>inboxRow(db,{
    id:await fp(JSON.stringify(['registration',row.tournamentId,row.divisionId,id,r])),uid:r,tid:row.tournamentId,div:row.divisionId,
    kind:'registration',title:'접수 완료',body:buildAlertBody(row.tournamentName,{kind:'registration',divisionName:row.tournamentDivision}),at:now
  })));
  const queued=writes.length ? await db.batch(writes) : [];
  return { recorded:queued.some(r=>r.meta?.changes), tid:row.tournamentId };
}
async function syncTournament(env,db,uid,tid,{setting,div}={}) {
  if(!validId(tid))throw fail(400,'대회를 선택해 주세요.');
  const full=organizer(env,uid);
  const old=await get(db,'SELECT enabled, revision, snapshot FROM match_alert_state WHERE tournament_id=?',tid).first();
  if(typeof setting!=='boolean'&&old?.enabled!==1)return {enabled:false};
  const token=await oauth(env);
  const manifest=await fsGet(env,token,fsPath(tid));
  if(!manifest||manifest.docType!=='tournament')throw fail(404,'저장된 대회를 찾지 못했습니다.');
  if(!Number.isSafeInteger(manifest.revision)||manifest.revision<1)throw fail(409,'대회를 먼저 저장해 주세요.');
  if(typeof setting!=='boolean'&&(!full&&manifest.lastWriterUid!==uid))return {enabled:true,recorded:0,dispatch:false};
  if(typeof setting!=='boolean'&&manifest.revision<=old.revision)return {enabled:true,recorded:0,dispatch:false};
  const workspace=await decode(env,token,tid,manifest);
  const level=typeof setting==='boolean'?'configure':'changed';
  if(!full&&(!canManageAlertScope(workspace,uid,tid,div,level)||(level==='changed'&&workspace.multiDivision?.activeDivisionId!==div)))throw fail(403,'이 대회·부서 알림을 관리할 권한이 없습니다.');
  if(setting===false){
    await db.batch([
      get(db,'UPDATE match_alert_state SET enabled=0 WHERE tournament_id=?',tid),
      get(db,"UPDATE "+ALERT_TABLE+" SET push_status='inbox_only' WHERE tournament_id=? AND push_status IN ('pending','retry')",tid)
    ]);
    return {enabled:false};
  }
  if (setting===true && old?.enabled===1) return {enabled:true,baseline:false};
  if(setting===true&&manifest.status==='completed')throw fail(409,'종료한 대회에서는 자동 알림을 시작할 수 없습니다.');
  // The caller cannot supply recipients, scores, court labels, or the match data.
  const snapshot=captureMatchAlertState(workspace), at=Date.now();
  const previous=parse(old?.snapshot)||{};
  if(setting!==true)for(const [key,match] of Object.entries(snapshot)){
    const last=previous[key];
    if(last?.started===true&&match.onCourt&&JSON.stringify(last.registrations)===JSON.stringify(match.registrations))match.started=true;
  }
  const compact=JSON.stringify(snapshot);
  if(compact.length>600000)throw fail(413,'경기 알림 범위를 초과했습니다.');
  if(setting===true){
    await get(db,'INSERT INTO match_alert_state(tournament_id,enabled,revision,snapshot) VALUES(?,1,?,?) ON CONFLICT(tournament_id) DO UPDATE SET enabled=1,revision=excluded.revision,snapshot=excluded.snapshot WHERE enabled=0',tid,manifest.revision,compact).run();
    return {enabled:true,baseline:true};
  }
  const diff=matchAlertEvents(previous,snapshot).map(x=>({...x,revision:manifest.revision,at,tournamentName:manifest.name}));
  const {rows,unlinked}=await recipientRows(env,token,db,tid,diff);
  if(rows.length>5000)throw fail(413,'한 번에 저장할 알림 수를 초과했습니다.');
  // INSERTs and compare-and-swap run in a single D1 transaction. A winning newer revision prevents older inserts.
  const writes=[];
  for(let i=0;i<rows.length;i+=10){
    const part=rows.slice(i,i+10), values=part.map(()=>'(?,?,?,?,?,?,?,?,?)').join(',');
    const mask=qualifyingMaskSQL('column5');
    writes.push(get(db,'INSERT OR IGNORE INTO '+ALERT_TABLE+` (id,uid,tournament_id,division_id,kind,title,body,created_at,send_after)
      SELECT column1,column2,column3,column4,column5,column6,column7,column8,column9 FROM (VALUES ${values})
      WHERE EXISTS(SELECT 1 FROM match_alert_state WHERE tournament_id=? AND enabled=1 AND revision=?)
      AND (COALESCE((SELECT mask FROM match_alert_preferences WHERE uid=column2),63) & ${mask}) = ${mask}`,
    ...part.flatMap(r=>[r.id,r.uid,tid,r.div,r.kind,r.title,r.body,at,at]),tid,old.revision));
  }
  writes.push(get(db,'UPDATE match_alert_state SET revision=?,snapshot=?,last_unlinked=? WHERE tournament_id=? AND enabled=1 AND revision=?',manifest.revision,compact,unlinked,tid,old.revision));
  const res=await db.batch(writes);
  if(!res.at(-1)?.meta?.changes)throw fail(409,'다른 운영 기기에서 먼저 알림을 기록했습니다.');
  return {enabled:true,recorded:res.slice(0,-1).reduce((n,r)=>n+Number(r.meta?.changes||0),0),unlinked,dispatch:true};
}
// One bounded drain per match action; the optional scheduled worker continues the same outbox.
export async function drainMatchAlerts(env,db,tid,{limit=16,tokenBudget=24}={}) {
  const result={processed:0,attempts:0,hasMoreReady:false};
  if(env.MATCH_ALERTS_ENABLED!=='true'||!db||!validId(tid))return result;
  const cfg = await get(db,'SELECT enabled FROM match_alert_state WHERE tournament_id=?',tid).first();
  if(cfg?.enabled!==1)return result;
  const now=Date.now(), age=25*60_000, lease=5*60_000;
  const page=Math.min(Math.max(Math.floor(Number(limit)||16),1),40);
  const budget=Math.min(Math.max(Math.floor(Number(tokenBudget)||24),4),36);
  await db.batch([
    get(db,"UPDATE "+ALERT_TABLE+" SET push_status='delivery_uncertain', lease_until=NULL WHERE tournament_id=? AND push_status='sending' AND lease_until<=?",tid,now),
    get(db,"UPDATE "+ALERT_TABLE+" SET push_status='inbox_only' WHERE tournament_id=? AND push_status IN ('pending','retry') AND created_at<=?",tid,now-age)
  ]);
  const {results}=await get(db,'SELECT id,uid,division_id,kind,created_at,push_attempts FROM '+ALERT_TABLE+" WHERE tournament_id=? AND push_status IN ('pending','retry') AND send_after<=? ORDER BY CASE WHEN kind IN ('start','court') THEN 0 ELSE 1 END, created_at DESC LIMIT ?",tid,now,page).all();
  if(!results.length)return result;
  let accessToken;
  for(const row of results){
    const pref=await get(db,'SELECT mask FROM match_alert_preferences WHERE uid=?',row.uid).first();
    if(!allowedAlert(pref?.mask,row.kind)){
      await get(db,"UPDATE "+ALERT_TABLE+" SET push_status='inbox_only' WHERE id=? AND push_status IN ('pending','retry')",row.id).run();
      result.processed++;
      continue;
    }
    const devices=(await get(db,'SELECT token FROM match_alert_devices WHERE uid=? ORDER BY updated_at DESC LIMIT 4',row.uid).all()).results;
    if(result.attempts+devices.length>budget){result.hasMoreReady=true;break;}
    // Reserve an attempt. Unknown outcomes after interruption are not resent blindly.
    const leaseEnd=Date.now()+lease;
    const {meta}=await get(db,"UPDATE "+ALERT_TABLE+" SET push_status='sending',lease_until=?,push_attempts=push_attempts+1 WHERE id=? AND push_status IN ('pending','retry')",leaseEnd,row.id).run();
    if(!meta?.changes)continue;
    let state='inbox_only';
    if(devices.length){
      let accepted=0,retry=false,uncertain=false;
      try{accessToken ||= await oauth(env);}catch{retry=true;}
      if(accessToken)for(const d of devices){
        result.attempts++;
        try{
          const res=await fetch('https://fcm.googleapis.com/v1/projects/'+env.FIREBASE_PROJECT_ID+'/messages:send',{method:'POST',headers:{authorization:'Bearer '+accessToken,'content-type':'application/json'},
            body:JSON.stringify({message:{token:d.token,data:{title:'230MATCH 경기 알림',body:'앱에서 새 알림을 확인하세요.',path:'/?tournament='+encodeURIComponent(tid)+'&division='+encodeURIComponent(row.division_id)+'&matchAlert=1#my-match',tag:'230match-'+row.id},webpush:{headers:{TTL:'1200',Urgency:'high'}}}})});
          if(res.ok)accepted++;
          else if([429,500,502,503,504].includes(res.status))retry=true;
          else if(res.status===404){const detail=await res.json().catch(()=>null);if(detail?.error?.details?.some(x=>x.errorCode==='UNREGISTERED'))await get(db,'DELETE FROM match_alert_devices WHERE token=? AND uid=?',d.token,row.uid).run();}
        }catch{uncertain=true;}
      }
      state=accepted?'fcm_accepted':uncertain?'delivery_uncertain':retry&&row.push_attempts<2?'retry':'inbox_only';
    }
    await get(db,"UPDATE "+ALERT_TABLE+" SET push_status=?,send_after=?,lease_until=NULL WHERE id=? AND push_status='sending' AND lease_until=?",state,Date.now()+60_000,row.id,leaseEnd).run();
    result.processed++;
  }
  if(!result.hasMoreReady&&results.length===page){
    result.hasMoreReady=Boolean(await get(db,"SELECT 1 FROM "+ALERT_TABLE+" WHERE tournament_id=? AND push_status IN ('pending','retry') AND send_after<=? LIMIT 1",tid,Date.now()).first());
  }
  return result;
}
async function deliver(env,db,tid){
  let remaining=26;
  for(let i=0;i<3;i++){
    const r=await drainMatchAlerts(env,db,tid,{limit:20,tokenBudget:remaining});
    remaining-=r.attempts;
    if(!r.hasMoreReady||remaining<4||!r.processed)break;
  }
}
async function linkRecipient(env,db,actor,body){
  const { tid, div, registrationId, playerIndex, uid } = body;
  if(![tid,div,registrationId].every(validIdFixed)||![0,1].includes(playerIndex)||(uid!==null&&!validUid(uid)))throw fail(400,'팀 연결 정보가 올바르지 않습니다.');
  const token=await oauth(env);
  if(!organizer(env,actor)){
    const {workspace}=await readTournament(env,tid);
    if(!canManageAlertScope(workspace,actor,tid,div,'link'))throw fail(403,'이 부서의 선수 알림 연결 권한이 없습니다.');
  }
  const row=await fsGet(env,token,REG+'/'+registrationId);
  if (!row||row.tournamentId!==tid||row.divisionId!==div||row.trashed||row.deletedToTrash||!Array.isArray(row.players)||!row.players[playerIndex]) throw fail(404,'해당 참가 선수 정보를 찾지 못했습니다.');
  // Owner linking is implicit. Do not mistake the captain account for the partner.
  if (uid===row.ownerUid) throw fail(400,'접수한 계정은 이미 연결되어 있습니다.');
  if(uid===null) {
    await get(db,'DELETE FROM match_identity_links WHERE tournament_id=? AND division_id=? AND registration_id=? AND player_index=?',tid,div,registrationId,playerIndex).run();
  } else {
    if(!await fsGet(env,token,'users/'+encodeURIComponent(uid)))throw fail(404,'해당 회원 계정을 찾지 못했습니다.');
    await get(db,'INSERT INTO match_identity_links (tournament_id,division_id,registration_id,player_index,uid,verified_by,linked_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(tournament_id,division_id,registration_id,player_index) DO UPDATE SET uid=excluded.uid,verified_by=excluded.verified_by,linked_at=excluded.linked_at',tid,div,registrationId,playerIndex,uid,actor,new Date().toISOString()).run();
  }
  if(uid!==null&&privateRecipients(row,[uid],false).includes(uid)){
    const cfg=await get(db,'SELECT enabled FROM match_alert_state WHERE tournament_id=?',tid).first();
    if(cfg?.enabled===1){
      const saved=await inboxRow(db,{id:await fp(JSON.stringify(['registration',tid,div,registrationId,uid])),uid,tid,div,kind:'registration',title:'접수 완료',body:buildAlertBody(row.tournamentName,{kind:'registration',divisionName:row.tournamentDivision}),at:Date.now()}).run();
      return {linked:true,registrationNotice:Boolean(saved.meta?.changes)};
    }
  }
  return {linked:uid!==null,registrationNotice:false};
}
const TEST_COOLDOWN_MS=60_000;
const testAvailable = env => Boolean(env.MATCH_ALERTS_VAPID_KEY && serviceEmail(env) && env.FIREBASE_PRIVATE_KEY);
async function sendDeviceTest(env,db,uid,token){
  if(!testAvailable(env))throw fail(503,'테스트 발송 설정이 아직 준비되지 않았습니다.');
  if(!validToken(token))throw fail(400,'이 기기의 알림 연결을 먼저 확인해 주세요.');
  const owned=await get(db,'SELECT 1 AS owned FROM match_alert_devices WHERE token=? AND uid=?',token,uid).first();
  if(!owned)throw fail(409,'이 기기를 내 계정의 알림 기기로 연결해 주세요.');
  const now=Date.now();
  const reserved=await get(db,`INSERT INTO match_alert_preferences(uid,last_test_at) VALUES(?,?)
    ON CONFLICT(uid) DO UPDATE SET last_test_at=excluded.last_test_at WHERE match_alert_preferences.last_test_at<=?`,uid,now,now-TEST_COOLDOWN_MS).run();
  if(!reserved.meta?.changes)throw fail(429,'테스트 알림은 1분에 한 번 보낼 수 있어요.');
  const bearer=await oauth(env).catch(()=>{throw fail(503,'푸시 인증에 실패했습니다. 잠시 후 다시 시도해 주세요.');});
  const response=await fetch('https://fcm.googleapis.com/v1/projects/'+env.FIREBASE_PROJECT_ID+'/messages:send',{
    method:'POST',redirect:'manual',headers:{authorization:'Bearer '+bearer,'content-type':'application/json'},
    body:JSON.stringify({message:{token,data:{
      kind:'test',title:'230MATCH 테스트 알림',body:'이 기기의 알림이 정상적으로 도착했어요.',
      tag:'230match-test-'+crypto.randomUUID(),path:'/?matchAlert=1'
    },webpush:{headers:{TTL:'90',Urgency:'high'}}}})
  }).catch(()=>{throw fail(503,'테스트 발송 응답을 확인하지 못했습니다.');});
  if(!response.ok){
    if(response.status===404){
      const detail=await response.json().catch(()=>null);
      if(detail?.error?.details?.some(x=>x.errorCode==='UNREGISTERED')){
        await get(db,'DELETE FROM match_alert_devices WHERE token=? AND uid=?',token,uid).run();
        // FCM explicitly rejected this token, so allow an immediate retry with a renewed device.
        await get(db,'UPDATE match_alert_preferences SET last_test_at=0 WHERE uid=? AND last_test_at=?',uid,now).run();
        throw fail(409,'이 기기의 연결이 만료됐어요. 알림을 다시 연결해 주세요.');
      }
    }
    throw fail(503,'푸시 서버가 테스트 발송을 받지 못했습니다.');
  }
  return {accepted:true};
}
const liveActions=new Set(['registration','changed','configure','link']);
export async function onRequest(ctx) {
  const {request,env}=ctx;
  const origin=new URL(request.url).origin;
  if(origin!=='https://tennis230.pages.dev')return json(STORE_OFF);
  if(request.method!=='POST')return json({error:'POST only'},405);
  if(!env.MATCH_PRIVATE_DB||!projectEnvOk(env))return json(STORE_OFF);
  const liveAlertsEnabled=env.MATCH_ALERTS_ENABLED==='true';
  if(request.headers.has('origin')&&request.headers.get('origin')!==origin)return json({error:'허용되지 않은 요청입니다.'},403);
  const db=env.MATCH_PRIVATE_DB;
  try {
    if(Number(request.headers.get('content-length')||0)>15000)throw fail(413,'요청 크기 제한을 초과했습니다.');
    const uid=await who(request,env);
    const raw=await request.text();if(raw.length>15000)throw fail(413,'요청 크기 제한을 초과했습니다.');
    const body=parse(raw);if(!body||typeof body!=='object')throw fail(400,'요청을 확인해 주세요.');
    if(!liveAlertsEnabled&&liveActions.has(body.action))return json({available:true,enabled:false,liveAlertsEnabled:false,skipped:true});
    let result;
    if(body.action==='status'){
      const full=organizer(env,uid);
      let canConfigure=full,canLink=full,canObserve=full;
      if(liveAlertsEnabled&&!full&&body.tryManage===true&&validId(body.tid)&&validId(body.div)){
        try{
          const {workspace}=await readTournament(env,body.tid);
          canConfigure=canManageAlertScope(workspace,uid,body.tid,body.div,'configure');
          canLink=canManageAlertScope(workspace,uid,body.tid,body.div,'link');
          canObserve=canManageAlertScope(workspace,uid,body.tid,body.div,'observe');
        }catch(e){if(e?.status!==404)throw e;}
      }
      const state=liveAlertsEnabled&&validId(body.tid)?await get(db,'SELECT enabled,last_unlinked FROM match_alert_state WHERE tournament_id=?',body.tid).first():null;
      let counts=null;
      if(state&&canObserve){
        const query='SELECT push_status,COUNT(*) AS n FROM '+ALERT_TABLE+' WHERE tournament_id=? AND created_at>? ';
        counts=canConfigure||full
          ? await get(db,query+'GROUP BY push_status',body.tid,Date.now()-24*60*60_000).all()
          : await get(db,query+'AND division_id=? GROUP BY push_status',body.tid,Date.now()-24*60*60_000,body.div).all();
      }
      const pref=await get(db,'SELECT mask FROM match_alert_preferences WHERE uid=?',uid).first();
      result={uid,tid:validId(body.tid)?body.tid:'',canManage:liveAlertsEnabled&&canObserve,canConfigure:liveAlertsEnabled&&canConfigure,canLink:liveAlertsEnabled&&canLink,enabled:state?.enabled===1,liveAlertsEnabled,testAvailable:testAvailable(env),preferences:preferencesFromMask(pref?.mask??DEFAULT_ALERT_MASK),vapidKey:env.MATCH_ALERTS_VAPID_KEY||'',unlinked:canConfigure?Number(state?.last_unlinked||0):0,counts:Object.fromEntries((counts?.results||[]).map(row=>[row.push_status,row.n]))};
    }else if(body.action==='save-preferences'){
      const mask=maskFromPreferences(body.preferences);
      if(mask===null)throw fail(400,'알림 종류 설정을 확인해 주세요.');
      await get(db,'INSERT INTO match_alert_preferences(uid,mask) VALUES(?,?) ON CONFLICT(uid) DO UPDATE SET mask=excluded.mask',uid,mask).run();
      result={ok:true,preferences:preferencesFromMask(mask)};
    }else if(body.action==='test-device'){
      result=await sendDeviceTest(env,db,uid,body.token);
    }else if(body.action==='inbox'){
      const [items, unread] = await Promise.all([get(db,'SELECT id,tournament_id,division_id,kind,title,body,created_at,read_at FROM '+ALERT_TABLE+' WHERE uid=? ORDER BY created_at DESC,id DESC LIMIT 50',uid).all(),
        get(db,'SELECT COUNT(*) AS n FROM (SELECT id FROM '+ALERT_TABLE+' WHERE uid=? AND read_at IS NULL LIMIT 100)',uid).first()]);
      result={items:items.results,unread:Number(unread?.n||0)};
    }else if(body.action==='read'){
      if(!/^[a-f0-9]{64}$/.test(body.id||''))throw fail(400,'알림 번호가 올바르지 않습니다.');
      await get(db,'UPDATE '+ALERT_TABLE+' SET read_at=COALESCE(read_at,?) WHERE uid=? AND id=?',Date.now(),uid,body.id).run();
      result={ok:true};
    }else if(body.action==='enable-device'){
      if(!validToken(body.token)||!env.MATCH_ALERTS_VAPID_KEY)throw fail(400,'기기 알림 연결을 확인해 주세요.');
      const saved=await get(db,'INSERT INTO match_alert_devices(token,uid,updated_at) VALUES(?,?,?) ON CONFLICT(token) DO UPDATE SET updated_at=excluded.updated_at WHERE match_alert_devices.uid=excluded.uid',body.token,uid,Date.now()).run();
      if(!saved.meta?.changes)throw fail(409,'다른 계정에 연결된 기기입니다. 기존 계정에서 알림을 해제해 주세요.');
      await get(db,'DELETE FROM match_alert_devices WHERE uid=? AND token NOT IN (SELECT token FROM match_alert_devices WHERE uid=? ORDER BY updated_at DESC LIMIT 4)',uid,uid).run();
      result={ok:true};
    }else if(body.action==='disable-device'){
      if(!validToken(body.token))throw fail(400,'알림 기기를 확인해 주세요.');
      await get(db,'DELETE FROM match_alert_devices WHERE token=? AND uid=?',body.token,uid).run();
      result={ok:true};
    }else if(body.action==='registration'){
      result=await receiveRegistration(env,db,uid,body.registrationId);
      if(result.tid)ctx.waitUntil(deliver(env,db,result.tid).catch(()=>{}));
    }else if(body.action==='changed'){
      result=await syncTournament(env,db,uid,body.tid,{div:body.div});
      if(result.dispatch)ctx.waitUntil(deliver(env,db,body.tid).catch(()=>{}));
    }else if(body.action==='configure'){
      if(typeof body.enabled!=='boolean')throw fail(400,'알림 설정값이 올바르지 않습니다.');
      result=await syncTournament(env,db,uid,body.tid,{setting:body.enabled,div:body.div});
    }else if(body.action==='link'){
      result=await linkRecipient(env,db,uid,body);
      if(result.registrationNotice)ctx.waitUntil(deliver(env,db,body.tid).catch(()=>{}));
    }else throw fail(400,'알림 요청을 확인해 주세요.');
    return json({available:true,...result});
  }catch(e){
    return json({available:e.status!==401,liveAlertsEnabled,error:e.status?e.message:'알림 서버가 잠시 응답하지 못했습니다.'},e.status||500);
  }
}
