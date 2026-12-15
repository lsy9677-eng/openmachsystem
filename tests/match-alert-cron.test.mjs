import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runAlertSweep} from '../tools/match-private-db/alert-cron.js';
function setup(ids){
 const db={ prepare(sql){assert.match(sql,/JOIN match_alert_state s/);assert.match(sql,/lease_until/);return{bind(a,b){assert.equal(a,99);assert.equal(b,99);return{async all(){return{results:ids.map(tournament_id=>({tournament_id}))}}}}}}};
 return {MATCH_ALERT_CRON_ENABLED:'true',MATCH_ALERTS_ENABLED:'true',MATCH_PRIVATE_DB:db};
}
test('scheduled delivery is off without both deployment flags',async()=>{
 const r=await runAlertSweep({...setup([]),MATCH_ALERT_CRON_ENABLED:'false'});
 assert.deepEqual(r,{skipped:true});
});
test('shared provider budget bounds processing over due tournaments',async()=>{
 const calls=[];
 const r=await runAlertSweep(setup(['first','invalid/id','second','third']),{now:99,drain:async(_env,_db,id,opt)=>{calls.push([id,opt.tokenBudget]);return{attempts:opt.tokenBudget,processed:4}}});
 assert.deepEqual(calls,[['first',12],['second',12]]);
 assert.deepEqual(r,{tournaments:2,processed:8,attempts:24,errors:0});
});
test('unsuccessful work reserves its budget and allows another tournament',async()=>{
 let calls=0;
 const r=await runAlertSweep(setup(['first','second','third']),{now:99,drain:async()=>{if(++calls===1)throw Error('provider');return{attempts:12,processed:3}}});
 assert.deepEqual(r,{tournaments:2,processed:3,attempts:24,errors:1});
});

test('drain does not start a new tournament below its four-device floor',async()=>{
 let calls=0;
 const r=await runAlertSweep(setup(['first','second','third']),{now:99,drain:async()=>{calls++;return{attempts:11,processed:3}}});
 assert.equal(calls,2);
 assert.equal(r.attempts,22);
});
