const endpoint='https://tennis230.pages.dev/api/match-alert-sweep';
export default {
  async fetch(){return new Response(null,{status:404});},
  async scheduled(_event,env,ctx){
    if(typeof env.MATCH_ALERT_CRON_SECRET!=='string'||env.MATCH_ALERT_CRON_SECRET.length<40)return;
    ctx.waitUntil((async()=>{
      const r=await fetch(endpoint,{method:'POST',headers:{Authorization:'Bearer '+env.MATCH_ALERT_CRON_SECRET},redirect:'manual'});
      if(!r.ok)throw Error('Match alert sweep returned '+r.status);
      console.info('Match alert sweep succeeded: HTTP '+r.status);
    })());
  }
};
