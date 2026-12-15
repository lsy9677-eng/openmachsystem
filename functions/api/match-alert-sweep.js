import {runAlertSweep} from '../../tools/match-private-db/alert-cron.js';

const respond=(code,data)=>Response.json(data,{status:code,headers:{'Cache-Control':'no-store'}});
const encoder=new TextEncoder();
async function same(a,b) {
  const [x,y]=await Promise.all([a,b].map(s=>crypto.subtle.digest('SHA-256',encoder.encode(s))));
  const f=new Uint8Array(x),g=new Uint8Array(y);let diff=0;
  for(let i=0;i<f.length;i++)diff|=f[i]^g[i];
  return diff===0;
}
export async function onRequestPost({request,env}) {
  if(new URL(request.url).origin!=='https://tennis230.pages.dev')return respond(403,{ok:false});
  const key=env.MATCH_ALERT_CRON_SECRET;
  if(typeof key!=='string'||key.length<40||env.MATCH_ALERT_CRON_ENABLED!=='true')return respond(503,{ok:false});
  const provided=(request.headers.get('Authorization')||'').match(/^Bearer ([A-Za-z0-9_-]{40,128})$/)?.[1];
  if(!provided||!await same(provided,key))return respond(403,{ok:false});
  try {
    const result=await runAlertSweep(env);
    return respond(200,{ok:!result.skipped,processed:result.processed||0});
  } catch {
    return respond(503,{ok:false});
  }
}
