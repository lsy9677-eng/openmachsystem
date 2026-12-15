import { drainMatchAlerts } from '../../functions/api/match-alerts.js';

const DUE_TOURNAMENTS = `
  SELECT i.tournament_id
  FROM match_alert_inbox i JOIN match_alert_state s ON s.tournament_id=i.tournament_id AND s.enabled=1
  WHERE (i.push_status IN ('pending','retry') AND i.send_after<=?)
     OR (i.push_status='sending' AND COALESCE(i.lease_until,0)<=?)
  GROUP BY i.tournament_id
  ORDER BY MIN(CASE WHEN i.push_status='sending' THEN COALESCE(i.lease_until,0) ELSE i.send_after END), i.tournament_id
  LIMIT 8
`;

export async function runAlertSweep(env, {now=Date.now(),drain=drainMatchAlerts}={}) {
  const db=env.MATCH_PRIVATE_DB;
  if(env.MATCH_ALERT_CRON_ENABLED!=='true'||env.MATCH_ALERTS_ENABLED!=='true'||!db)return {skipped:true};
  const {results=[]}=await db.prepare(DUE_TOURNAMENTS).bind(now,now).all();
  // Share a bounded provider-attempt budget across tournaments and process the oldest work first.
  let budget=24, processed=0, errors=0, tournaments=0;
  for(const {tournament_id:tid} of results){
    if(budget<4)break; // A single user can have up to four device subscriptions.
    if(typeof tid!=='string'||!/^[A-Za-z0-9_-]{1,160}$/.test(tid))continue;
    const allowance=Math.min(budget,12);
    tournaments++;
    try{
      const result=await drain(env,db,tid,{limit:12,tokenBudget:allowance});
      if(!Number.isSafeInteger(result?.attempts)||result.attempts<0||result.attempts>allowance)throw Error('Invalid alert drain statistics');
      budget-=result.attempts;
      processed+=Number(result.processed)||0;
    }catch{
      budget-=allowance; // A failed drain may already have performed part of its work.
      errors++;
    }
  }
  return {tournaments,processed,attempts:24-budget,errors};
}

export default {
  async fetch() { return new Response(null,{status:404,headers:{'cache-control':'no-store'}}); },
  async scheduled(_event,env,ctx) { ctx.waitUntil(runAlertSweep(env)); }
};
