import { getGoogleAccessToken } from '../_lib/common.js';
import { ScoreReportError, scoreError, idOk, decodeScoreRequest, getDivision, assertOpen, currentMatch, approvedRegistration, staffCanReview, sameReport, currentGeneration } from '../_lib/player-score-policy.js';

const keyUrl='https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let keysById=new Map(),keysExpire=0;
const textDecoder=new TextDecoder(),encoder=new TextEncoder();
function asBytes64(v){const t=atob(v.replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(t,c=>c.charCodeAt(0));}
async function verifyToken(headers,projectId) {
 const token=(headers.get('authorization')||'').match(/^Bearer ([\w.\-]+)$/i)?.[1];
 if(!token||token.length>8192)scoreError(401,'회원 로그인이 필요합니다.');
 const parts=token.split('.');
 if(parts.length!==3)scoreError(401,'회원 로그인 정보를 확인할 수 없습니다.');
 let h,c;
 try{h=JSON.parse(textDecoder.decode(asBytes64(parts[0])));c=JSON.parse(textDecoder.decode(asBytes64(parts[1])));}
 catch{scoreError(401,'회원 로그인 정보를 확인할 수 없습니다.');}
 const now=Math.floor(Date.now()/1000);
 if(h?.alg!=='RS256'||typeof h.kid!=='string'||h.kid.length>150||c?.iss!=='https://securetoken.google.com/'+projectId||c?.aud!==projectId||typeof c.sub!=='string'||!c.sub||c.sub.length>128||!Number.isInteger(c.exp)||c.exp<=now||!Number.isInteger(c.iat)||c.iat>now+30||!Number.isInteger(c.auth_time)||c.auth_time>now+30||c.firebase?.sign_in_provider==='anonymous')scoreError(401,'회원 로그인 정보를 확인할 수 없습니다.');
 if(now>=keysExpire){
  const response=await fetch(keyUrl);
  if(!response.ok)scoreError(503,'로그인 인증 서비스에 연결하지 못했습니다.');
  const j=await response.json();
  keysById=new Map((j.keys||[]).map(k=>[k.kid,k]));
  keysExpire=now+Math.min(3600,Math.max(30,Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1]||120)));
 }
 const jwk=keysById.get(h.kid);if(!jwk)scoreError(401,'회원 로그인 정보를 확인할 수 없습니다.');
 const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
 if(!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,asBytes64(parts[2]),encoder.encode(parts[0]+'.'+parts[1]))))scoreError(401,'회원 로그인 정보를 확인할 수 없습니다.');
 return c;
}
function fields(f){
 const unwrap=v=>{
  if('stringValue'in v)return v.stringValue;if('booleanValue'in v)return v.booleanValue;
  if('integerValue'in v)return Number(v.integerValue);if('doubleValue'in v)return Number(v.doubleValue);
  if('timestampValue'in v)return v.timestampValue;if('arrayValue'in v)return (v.arrayValue.values||[]).map(unwrap);
  if('mapValue'in v)return fields(v.mapValue.fields||{});return null;
 };
 return Object.fromEntries(Object.entries(f||{}).map(([k,v])=>[k,unwrap(v)]));
}
function fsClient(projectId,accessToken){
 const base='https://firestore.googleapis.com/v1/projects/'+encodeURIComponent(projectId)+'/databases/(default)/documents';
 return async path=>{
  const r=await fetch(base+'/'+path.split('/').map(encodeURIComponent).join('/'),{headers:{authorization:'Bearer '+accessToken}});
  if(r.status===404)return null;
  if(!r.ok)scoreError(503,'최신 대회 자료를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.');
  const doc=await r.json();return {data:fields(doc.fields),updated:doc.updateTime};
 };
}
const pathOf=id=>'matchRoomsV7/230match-production/tournaments/'+id;
async function decodePayload(text,encoding) {
 if(encoding!=='gzip-base64-v1')return JSON.parse(text);
 const reader=new Blob([asBytes64(text)]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
 let size=0,out=''; const decoder=new TextDecoder();
 try { for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>20_000_000)scoreError(503,'대회 자료가 너무 큽니다. 운영진에게 알려주세요.');out+=decoder.decode(value,{stream:true});} return JSON.parse(out+decoder.decode()); }
 finally { await reader.cancel().catch(()=>{}); }
}
async function fetchWorkspace(read,tid){
 const doc=await read(pathOf(tid));
 if(!doc||doc.data?.docType==='workspace-chunk')scoreError(404,'대회 정보를 찾을 수 없습니다.');
 const p=doc.data;
 if(p.workspace&&typeof p.workspace==='object')return {doc,ws:p.workspace};
 if(typeof p.workspaceJson==='string')return {doc,ws:await decodePayload(p.workspaceJson,p.workspaceEncoding)};
 const ids=p.workspaceChunks;
 if(!Array.isArray(ids)||!ids.length||ids.length>30||!ids.every(idOk)||new Set(ids).size!==ids.length)scoreError(503,'대회 자료를 안전하게 읽을 수 없습니다.');
 const chunks=[];
 for(let at=0;at<ids.length;at+=5)chunks.push(...await Promise.all(ids.slice(at,at+5).map(id=>read(pathOf(id)))));
 if(chunks.some((s,i)=>s?.data?.docType!=='workspace-chunk'||s.data.ownerTournamentId!==tid||s.data.index!==i||s.data.count!==ids.length||typeof s.data.data!=='string'))scoreError(503,'대회 자료가 갱신 중입니다. 잠시 후 다시 시도해 주세요.');
 const latest=await read(pathOf(tid));
 if(latest?.updated!==doc.updated)scoreError(409,'대회 자료가 변경되었습니다. 잠시 후 다시 시도해 주세요.');
 return {doc,ws:await decodePayload(chunks.map(c=>c.data.data).join(''),p.workspaceEncoding)};
}
async function teamIdentity(db,read,team,x,uid) {
 const id=team.registrationId;
 if(!idOk(id))return false;
 const doc=await read('matchRegistrationsV1/'+id);
 if(!approvedRegistration(doc?.data,x.tournamentId,x.divisionId))return false;
 const r=doc.data;
 if(r.ownerUid===uid&&team.ownerUid===uid)return true;
 // A typed partner phone/name, or a UID from the client application row, never establishes a player link.
 // Replacements invalidate old links: organizer provisioning must attest the current registration revision.
 const linked=await db.prepare('SELECT 1 AS ok FROM match_identity_links WHERE tournament_id=? AND division_id=? AND registration_id=? AND uid=? AND linked_at >= ? LIMIT 1')
  .bind(x.tournamentId,x.divisionId,id,uid,r.replacedAt||r.createdAt||'9999').first();
 return !!linked;
}
function ok(data,status=200){return new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff'}});}
async function assignmentKey(match) {
 const sides=[match.teamA,match.teamB].map(t=>[t.registrationId||'',t.ownerUid||'',t.name||t.teamName||'',t.phone||'',t.playerPhones||[],(Array.isArray(t.players)?t.players:[]).map(p=>typeof p==='string'?p:[p?.name||'',p?.phone||'',p?.uid||p?.userUid||p?.memberUid||''])]);
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify(sides))));
 return Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
}
const summary='phase,match_id AS matchId,team_a_id AS teamAId,team_b_id AS teamBId,score_a AS scoreA,score_b AS scoreB,created_at AS createdAt,generation';
export async function onRequestPost({request,env}) {
 try {
  const projectId=env.FIREBASE_PROJECT_ID;
  const db=env.MATCH_PRIVATE_DB;
  if(!projectId||!db)scoreError(503,'선수 결과 제출 서비스가 연결되지 않았습니다. 운영진에게 알려주세요.');
  if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))scoreError(415,'결과 제출 형식이 올바르지 않습니다.');
  if(Number(request.headers.get('content-length')||0)>4096)scoreError(413,'결과 제출 정보가 너무 큽니다.');
  let x;
  try{const raw=await request.text();if(raw.length>4096)scoreError(413,'결과 제출 정보가 너무 큽니다.');x=JSON.parse(raw);}
  catch(e){if(e instanceof ScoreReportError)throw e;scoreError(400,'결과 제출 형식이 올바르지 않습니다.');}
  decodeScoreRequest(x);
  const user=await verifyToken(request.headers,projectId), uid=user.sub;
  if(x.action==='mine'){
   const rows=await db.prepare('SELECT '+summary+' FROM player_score_reports WHERE tournament_id=? AND division_id=? AND submitted_by=? ORDER BY created_at DESC LIMIT 100').bind(x.tournamentId,x.divisionId,uid).all();
   const linked=await db.prepare('SELECT DISTINCT registration_id AS registrationId FROM match_identity_links WHERE tournament_id=? AND division_id=? AND uid=? LIMIT 150').bind(x.tournamentId,x.divisionId,uid).all();
   return ok({reports:rows.results||[],linkedRegistrationIds:(linked.results||[]).map(r=>r.registrationId)});
  }
  const oauth=await getGoogleAccessToken(env),read=fsClient(projectId,oauth);
  const {doc,ws}=await fetchWorkspace(read,x.tournamentId);
  const div=getDivision(ws,x.divisionId);
  if(x.action==='review'){
   if(!staffCanReview(user,ws,x,env.MATCH_SCORE_ADMIN_UIDS||''))scoreError(403,'이 부서 결과를 확인할 운영 권한이 필요합니다.');

   // Don't let many already-finalized reports hide an older result that's still awaiting review.
   const playing=new Set([...(div.prelim?.courts||[]),...(div.courts||[])].map(c=>String(c?.playing||'')).filter(Boolean));
   const active=[...(div.prelim?.matches||[]),...Object.values(div.draw?.rounds||{}).flat()];
   const ids=[...new Set(active.filter(m=>m&&idOk(m.id)&&!m.completedAt&&!m.winner&&m.status!=='completed'&&(m.status==='playing'||playing.has(m.id))).map(m=>m.id))];
   const results=[];
   for(let at=0;at<ids.length;at+=80){
    const page=ids.slice(at,at+80), placeholders=page.map(()=>'?').join(',');
    const rows=await db.prepare('SELECT '+summary+', assignment_key FROM player_score_reports WHERE tournament_id=? AND division_id=? AND match_id IN ('+placeholders+') ORDER BY created_at DESC LIMIT 500').bind(x.tournamentId,x.divisionId,...page).all();
    results.push(...(rows.results||[]));
   }
   const reports=(await Promise.all(results.map(async r=>{try{const m=currentMatch(div,r);if(currentGeneration(div,r.phase,m)!==r.generation||await assignmentKey(m)!==r.assignment_key)return null;const {assignment_key,...record}=r;return record;}catch{return null;}}))).filter(Boolean);
   return ok({reports});
  }
  assertOpen(ws,div);
  const match=currentMatch(div,x);
  // Match-side IDs come only from the freshly read, committed workspace.
  const members=await Promise.all([teamIdentity(db,read,match.teamA,x,uid),teamIdentity(db,read,match.teamB,x,uid)]);
  if(!members.some(Boolean))scoreError(403,'참가 신청 또는 운영진이 연결한 계정으로 본인 경기에만 제출할 수 있습니다.');
  if(members.every(Boolean))scoreError(409,'양쪽 팀에 연결된 계정은 운영진에게 문의해 주세요.');
  if((await read(pathOf(x.tournamentId)))?.updated!==doc.updated)scoreError(409,'경기 정보가 변경됐습니다. 새로고침 후 다시 시도해 주세요.');
  const generation=currentGeneration(div,x.phase,match);
  const identity=[x.tournamentId,x.divisionId,x.phase,x.matchId,x.teamAId,x.teamBId,generation,await assignmentKey(match)];
  const lookup='tournament_id=? AND division_id=? AND phase=? AND match_id=? AND team_a_id=? AND team_b_id=? AND generation=? AND assignment_key=?';
  const created=new Date().toISOString();
  const inserted=await db.prepare('INSERT INTO player_score_reports (tournament_id,division_id,phase,match_id,team_a_id,team_b_id,generation,assignment_key,submitted_by,score_a,score_b,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING').bind(...identity,uid,x.scoreA,x.scoreB,created).run();
  if(inserted.meta?.changes===1)return ok({queued:true},201);
  const existing=await db.prepare('SELECT score_a,score_b,team_a_id,team_b_id FROM player_score_reports WHERE '+lookup).bind(...identity).first();
  if(sameReport(existing,x))return ok({queued:true,duplicate:true});
  return ok({error:'이 경기는 다른 점수로 먼저 제출됐습니다. 운영진에게 확인해 주세요.'},409);
 } catch(e) {
  if(e instanceof ScoreReportError)return ok({error:e.message},e.status);
  console.error('[score reports] operation failed',e?.name||'Error');
  return ok({error:'결과 제출 서비스를 이용할 수 없습니다. 잠시 후 다시 시도해 주세요.'},503);
 }
}
