import {test} from 'node:test';
import assert from 'node:assert/strict';
import {onRequestPost} from '../functions/api/match-alert-sweep.js';
const prod='https://tennis230.pages.dev/api/match-alert-sweep',key='x'.repeat(48);
const call=(url,token,env)=>onRequestPost({request:new Request(url,{method:'POST',headers:token?{Authorization:'Bearer '+token}:{}}),env});
test('only the configured scheduled Worker can use the private sweep',async()=>{
 const base={MATCH_ALERT_CRON_ENABLED:'true',MATCH_ALERT_CRON_SECRET:key};
 assert.equal((await call(prod,key,{})).status,503);
 assert.equal((await call(prod,null,base)).status,403);
 assert.equal((await call(prod,'z'.repeat(48),base)).status,403);
 assert.equal((await call('http://localhost/api/match-alert-sweep',key,base)).status,403);
 assert.deepEqual(await (await call(prod,key,base)).json(),{ok:false,processed:0});
});
