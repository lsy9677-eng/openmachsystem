import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {test} from 'node:test';

const source = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const origin = 'https://tennis230.pages.dev';
function worker({ offline=false, privateResponse=false }={}) {
  const handlers={}, writes=[], fetches=[], deletes=[];
  const cache={ async put(req){ writes.push(req.url); },async match(req){ return req==='./index.html'?new Response('offline shell'):undefined; } };
  const caches={ async open(){ return cache; }, async keys(){return ['230match-v510127','vendor-stable'];}, async delete(key){deletes.push(key);} };
  const self={location:{origin}, addEventListener(k,v){ handlers[k]=v; }, clients:{async claim(){}}, async skipWaiting(){}};
  vm.runInNewContext(source,{self,caches,URL,Response,fetch:async(req,options)=>{
    fetches.push([req.url,options?.cache]);
    if(offline)throw Error('offline');
    return new Response('network',{headers:privateResponse?{'Cache-Control':'private, no-store'}:{}});
  }});
  return {fetches,writes,deletes,handlers,request(path, options={}){
    let response;
    const req={method:'GET', url:new URL(path,origin).href,mode:'cors',headers:new Headers(), cache:'default',...options};
    handlers.fetch({request:req,respondWith(value){response=value;}});
    return response;
  }};
}

test('personal APIs, authenticated requests and cross-origin assets never enter PWA cache', () => {
  const w=worker();
  for(const path of ['/api/match-alerts','/api/player-score-report/list','/api/private.js','/naver/callback','/kakao/login','https://other.test/asset.js'])assert.equal(w.request(path),undefined);
  assert.equal(w.request('/assets/js/bootstrap.js',{headers:new Headers({authorization:'Bearer fake'})}),undefined);
  assert.equal(w.request('/assets/js/bootstrap.js',{cache:'no-store'}),undefined);
  assert.equal(w.request('/assets/js/bootstrap.js',{method:'POST'}),undefined);
  assert.deepEqual(w.writes,[]);
});

test('release bootstrap is loaded from network and private responses are not stored', async () => {
  let w=worker();
  await w.request('/assets/js/bootstrap.js');
  assert.deepEqual(w.fetches,[[origin+'/assets/js/bootstrap.js','no-store']]);
  assert.deepEqual(w.writes,[origin+'/assets/js/bootstrap.js']);
  w=worker({privateResponse:true});await w.request('/asset.css');
  assert.deepEqual(w.writes,[]);
});

test('offline route still uses current cached shell; foreign caches survive activation', async () => {
  const w=worker({offline:true});
  assert.equal(await (await w.request('/?source=pwa',{mode:'navigate'})).text(),'offline shell');
  let pending;w.handlers.activate({waitUntil(p){pending=p;}});await pending;
  assert.deepEqual(w.deletes,['230match-v510127']);
});
