import { isDevelopment } from './environment.js';
const URL='/api/match-alerts';
const SCOPE='/match-alerts-push/';
const STORAGE='230match-private-alert-device-v1';
const MSG_URL='https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging.js';
let messagingApi, foregroundOff, currentUid='', hooks=null, contextFor=null, ui=null, available=false, changedQueued=false;
let logoutGeneration=0,lastTestReceipt=0,lastShownTestTag='',testTimer;
async function showForegroundTest(tag, isCurrent) {
  if(document.hidden||tag===lastShownTestTag)return;
  lastShownTestTag=tag;
  const worker=await navigator.serviceWorker.getRegistration(SCOPE);
  if(!isCurrent()||Notification.permission!=='granted')return;
  if(!worker||new URL(worker.scope).pathname!==SCOPE)throw new Error('알림 연결이 준비되지 않았습니다.');
  await worker.showNotification('230MATCH 테스트 알림',{
    body:'이 기기에 보낸 테스트 알림입니다.',
    icon:'/icon-192.png',badge:'/icon-192.png',tag,renotify:false,
    data:{path:'/?matchAlert=1'}
  });
}
const ALERT_KINDS=[['registration','접수 완료'],['wait','코트 대기 순번'],['court','코트 배정·변경'],['start','시합 시작'],['finish','시합 종료']];
const cache=()=>{try{return JSON.parse(localStorage.getItem(STORAGE)||'null')}catch{return null;}};
const save=x=>{try{x?localStorage.setItem(STORAGE,JSON.stringify(x)):localStorage.removeItem(STORAGE)}catch{}};
async function ask(runtime,action,body={}){
  if(isDevelopment)return{available:false};
  const user=runtime?.auth?.currentUser;if(!user)throw new Error('먼저 로그인해 주세요.');
  const response=await fetch(URL,{signal:AbortSignal.timeout(20_000),method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+await user.getIdToken()},body:JSON.stringify({action,...body}),credentials:'same-origin'});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw Object.assign(new Error(data.error||'알림을 불러오지 못했습니다.'),{status:response.status});
  return data;
}
function getMessaging(runtime){return messagingApi.getMessaging(runtime.api.getApp('230match-auth-open-match-manager'));}
function canPush(){return 'Notification'in globalThis&&'serviceWorker'in navigator&&isSecureContext;}
async function bindForeground(runtime){
  if(foregroundOff)return;
  if(!canPush()||Notification.permission!=='granted'||!runtime.auth.currentUser||cache()?.uid!==runtime.auth.currentUser.uid)return;
  const uid=runtime.auth.currentUser.uid;
  messagingApi ||= await import(MSG_URL);
  if(!(await messagingApi.isSupported()))return;
  if(foregroundOff||runtime.auth.currentUser?.uid!==uid)return;
  foregroundOff=messagingApi.onMessage(getMessaging(runtime),payload=>{
    if(runtime.auth.currentUser?.uid!==uid)return;
    if(payload?.data?.kind==='test'&&String(payload.data.tag||'').startsWith('230match-test-')){
      const generation=logoutGeneration;
      const isCurrent=()=>logoutGeneration===generation&&runtime.auth.currentUser?.uid===uid&&cache()?.uid===uid;
      if(!isCurrent())return;
      lastTestReceipt=Date.now();clearTimeout(testTimer);
      if(ui)ui.testInfo.textContent='이 기기에서 테스트 알림을 받았어요.';
      void showForegroundTest(payload.data.tag,isCurrent).catch(()=>{
        if(isCurrent()&&ui)ui.testInfo.textContent='테스트는 도착했지만 휴대폰 알림창에 띄우지 못했어요. 휴대폰의 앱 알림 권한을 확인해 주세요.';
      });
      return;
    }
    void refresh(false);
  });
}
async function enable(runtime,vapidKey,permissionRequest){
  const uid=runtime?.auth?.currentUser?.uid;
  if(!uid)throw new Error('먼저 로그인해 주세요.');
  if(!canPush())throw new Error('이 기기에서는 푸시를 지원하지 않습니다. 알림함은 계속 이용할 수 있어요.');
  if(!vapidKey)throw new Error('대회 앱의 기기 알림 설정이 아직 준비되지 않았습니다.');
  if(Notification.permission!=='granted'&&await permissionRequest!=='granted') throw new Error('기기 알림 권한을 허용해 주세요. 허용하지 않아도 앱 알림함은 사용할 수 있어요.');
  messagingApi ||= await import(MSG_URL);
  if(!(await messagingApi.isSupported())) throw new Error('이 브라우저에서 푸시를 사용할 수 없습니다.');
  const worker=await navigator.serviceWorker.register('/match-alerts-push-sw.js',{scope:SCOPE});
  if(!worker.active){const w=worker.installing||worker.waiting;if(w)await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{w.removeEventListener('statechange',update);reject(new Error('알림 준비 시간이 길어졌습니다. 다시 시도해 주세요.'));},12000);
    function update(){if(w.state==='activated'||w.state==='redundant'){clearTimeout(timer);w.removeEventListener('statechange',update);w.state==='activated'?resolve():reject(new Error('알림 기능을 시작하지 못했습니다.'));}}
    w.addEventListener('statechange',update);update();
  });}
  const messaging=getMessaging(runtime);
  const token=await messagingApi.getToken(messaging,{vapidKey,serviceWorkerRegistration:worker});
  if(!token)throw new Error('이 기기를 연결하지 못했습니다.');
  if(runtime.auth.currentUser?.uid!==uid)throw new Error('로그인 계정이 바뀌었어요. 다시 시도해 주세요.');
  const r=await ask(runtime,'enable-device',{token});
  if(!r.available||!r.ok)throw new Error('이 기기를 알림 서버에 연결하지 못했습니다.');
  if(runtime.auth.currentUser?.uid!==uid)throw new Error('로그인 계정이 바뀌었어요. 다시 시도해 주세요.');
  save({uid,token});
  await bindForeground(runtime);
}
async function disable(runtime,{logout=false}={}){
  const stored=cache(), uid=runtime?.auth?.currentUser?.uid;
  if(!stored||!uid||stored.uid!==uid)return;
  let unlinked=false,deleted=false;
  try{const rec=await ask(runtime,'disable-device',{token:stored.token});unlinked=rec.ok===true;}catch{}
  try{messagingApi ||= await import(MSG_URL);deleted=await messagingApi.deleteToken(getMessaging(runtime));}catch{}
  if(unlinked||deleted) save(null);
  if(foregroundOff){foregroundOff();foregroundOff=null;}
  if(!unlinked&&!deleted&&!logout)throw new Error('기기의 알림 연결을 끄지 못했어요. 다시 시도해 주세요.');
}
export async function logoutMatchAlerts(runtime){
  logoutGeneration++;clearTimeout(testTimer);lastTestReceipt=0;lastShownTestTag='';currentUid='';available=false;
  if(ui){ui.button.hidden=true;ui.dialog.close();ui.list.replaceChildren();}
  // Even a disconnected server must not trap the user in the login session.
  await Promise.race([disable(runtime,{logout:true}),new Promise(resolve=>setTimeout(resolve,3200))]);
}
function qs(sel,root=document){return root.querySelector(sel);}
function el(tag,txt){const n=document.createElement(tag);if(txt)n.textContent=txt;return n;}
function makeButton(txt){const b=el('button',txt);b.type='button';b.className='btn btn-light btn-small';return b;}
function mount(){
  if(ui||!document.body)return;
  if(!qs('#matchPrivateAlertStyle')){const style=el('style');style.id='matchPrivateAlertStyle';style.textContent=`
  #matchPrivateAlertsBtn[hidden]{display:none!important}
  #matchPrivateAlertsBtn{min-height:40px;margin:.15rem .35rem}
  #matchPrivateAlertsDialog{width:min(650px,calc(100vw - 24px));max-height:88dvh;color:#10264a;border:1px solid #c5d4e6;border-radius:18px;padding:0;overflow:auto;box-shadow:0 16px 66px #0f172a55}
  #matchPrivateAlertsDialog::backdrop{background:#0f172a75}
  #matchPrivateAlertsDialog .ma-inner{padding:16px;display:grid;gap:12px}
  #matchPrivateAlertsDialog .ma-head,#matchPrivateAlertsDialog .ma-actions{display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center}
  #matchPrivateAlertsDialog .ma-head{position:sticky;top:0;background:#fff;padding:.25rem 0;z-index:1}
  #matchPrivateAlertsDialog h2{font-size:1.1rem;margin:0}
  #matchPrivateAlertsDialog .ma-list{display:grid;gap:8px}
  #matchPrivateAlertsDialog article{display:grid;gap:6px;border:1px solid #dbe4f0;background:#f8fafc;border-radius:12px;padding:10px}
  #matchPrivateAlertsDialog article[data-unread="1"]{background:#eff6ff;border-color:#99bbf4}
  #matchPrivateAlertsDialog .ma-desc{font-size:.86rem;color:#475569;overflow-wrap:anywhere}
  #matchPrivateAlertsDialog a{align-self:start;font-weight:750}
  #matchPrivateAlertsDialog label{display:grid;gap:4px;margin:.4rem 0}
  #matchPrivateAlertsDialog input{font:inherit;max-width:100%;min-height:34px}
  #matchPrivateAlertsDialog .ma-pref[hidden]{display:none}
  #matchPrivateAlertsDialog .ma-pref{min-width:0;margin:0;border:1px solid #c5d4e6;border-radius:12px;padding:10px 12px}
  #matchPrivateAlertsDialog .ma-pref legend{font-weight:750;padding:0 5px}
  #matchPrivateAlertsDialog .ma-pref label{display:flex;align-items:center;gap:8px;margin:0;min-height:38px}
  #matchPrivateAlertsDialog .ma-pref input{width:18px;min-height:18px;accent-color:#21654e}
  #matchPrivateAlertsDialog .ma-pref-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:0 10px;margin:.25rem 0 .5rem}
  #matchPrivateAlertsDialog .ma-test-note{width:100%;margin:0}
  #matchPrivateAlertsDialog .ma-test-info:empty{display:none}
  `;document.head.append(style);}
  const btn=makeButton('🔔 내 알림');btn.id='matchPrivateAlertsBtn';btn.hidden=true;
  const container=qs('#openSocialLoginBtn')?.parentElement||qs('header .top-actions')||qs('header')||qs('main')||document.body;
  container.append(btn);
  const settingsShortcut=qs('#enablePushBtn');
  if(settingsShortcut)settingsShortcut.textContent='알림 종류 설정 · 이 기기 테스트';
  const dialog=el('dialog');dialog.id='matchPrivateAlertsDialog';dialog.setAttribute('aria-labelledby','matchPrivateAlertsTitle');
  const inner=el('section');inner.className='ma-inner';const head=el('div');head.className='ma-head';
  const title=el('h2','🔔 내 경기 알림');title.id='matchPrivateAlertsTitle';const close=makeButton('닫기 ×');close.addEventListener('click',()=>dialog.close());head.append(title,close);
  const status=el('div');status.className='ma-desc';status.setAttribute('aria-live','polite');
  const actions=el('div');actions.className='ma-actions';const device=makeButton('이 기기 알림 켜기'), reload=makeButton('새로고침');
  const copy=makeButton('내 계정 연결 ID 복사'), test=makeButton('이 기기로 테스트');
  test.disabled=true;
  const testInfo=el('p');testInfo.className='ma-desc ma-test-note ma-test-info';testInfo.setAttribute('role','status');
  const testNote=el('p');testNote.className='ma-desc ma-test-note';actions.append(device,test,reload,copy,testNote,testInfo);
  const prefs=el('fieldset');prefs.className='ma-pref';prefs.hidden=true;prefs.append(el('legend','내 알림 설정'));
  const prefsNote=el('p','전체 수신을 끄면 종류별 설정은 그대로 저장되며, 대회 알림만 받지 않습니다.');
  prefsNote.className='ma-desc';prefs.append(prefsNote);
  const prefGrid=el('div');prefGrid.className='ma-pref-grid';
  const switches={};
  for(const [key,label] of [['all','전체 수신'],...ALERT_KINDS]){
    const row=el('label'), control=el('input');control.type='checkbox';control.dataset.alertKind=key;
    control.checked=true;switches[key]=control;row.append(control,el('span',label));
    (key==='all'?prefs:prefGrid).append(row);
  }
  const savePrefs=makeButton('설정 저장'), prefInfo=el('p');prefInfo.className='ma-desc';prefInfo.setAttribute('role','status');
  prefs.append(prefGrid,savePrefs,prefInfo);
  let preferenceDirty=false;
  const setKindAccess=()=>{for(const [key] of ALERT_KINDS)switches[key].disabled=!switches.all.checked;};
  for(const input of Object.values(switches))input.addEventListener('change',()=>{
    preferenceDirty=true;setKindAccess();prefInfo.textContent='변경한 설정을 저장해 주세요.';
  });
  function renderPrefs(values,force=false){
    if(!values){prefs.hidden=true;preferenceDirty=false;return;}
    prefs.hidden=false;
    if(preferenceDirty&&!force)return;
    preferenceDirty=false;
    for(const [key,control] of Object.entries(switches))control.checked=values[key]!==false;
    setKindAccess();
  }
  const admin=el('details');admin.hidden=true;const adminTitle=el('summary','대회 알림 운영 설정');const toggle=makeButton('');
  const metrics=el('div');metrics.className='ma-desc';
  const adminNote=el('p','팀 동료는 본인이 알려준 로그인 계정 ID를 신원 확인 후 등록해야 합니다. 이름이나 전화번호만으로 자동 연결하지 않습니다.');
  adminNote.className='ma-desc';
  const registration=el('input');registration.placeholder='참가 신청 ID';registration.setAttribute('list','matchAlertTeams');
  const teamOptions=el('datalist');teamOptions.id='matchAlertTeams';
  admin.addEventListener('toggle',()=>{if(admin.open)setTeamOptions(teamOptions);});
  const player=el('select');for(const [value,label]of [[0,'선수 1'],[1,'선수 2']]){const o=el('option',label);o.value=String(value);player.append(o);}
  const uid=el('input');uid.placeholder='선수가 보내 준 로그인 계정 ID';
  const add=makeButton('현재 부서에 연결'),del=makeButton('현재 부서에서 연결 해제');
  const field=(label,input)=>{const l=el('label',label);l.append(input);return l;};
  const linkFields=el('div');
  linkFields.append(adminNote,field('참가 신청 ID (팀 목록에서 선택 가능)',registration),teamOptions,field('선수 자리',player),field('로그인 계정 ID',uid),add,del);
  admin.append(adminTitle,toggle,metrics,linkFields);
  const list=el('div');list.className='ma-list';inner.append(head,status,actions,prefs,admin,list);dialog.append(inner);document.body.append(dialog);
  ui={button:btn,dialog,status,list,device,admin,toggle,teamOptions,metrics,linkFields,test,testInfo,testNote,renderPrefs,prefInfo};
  btn.addEventListener('click',()=>{dialog.showModal();void refresh(true);});
  reload.addEventListener('click',()=>void refresh(true));
  copy.addEventListener('click',async()=>{try{if(!currentUid)throw new Error('먼저 로그인해 주세요.');await navigator.clipboard.writeText(currentUid);status.textContent='로그인 계정 ID를 복사했어요.';}catch(error){status.textContent=error.message||'계정 ID를 복사하지 못했습니다.'; }});
  device.addEventListener('click',async()=>{
    device.disabled=true;
    // Request before a network await so Android/iOS still sees the real user gesture.
    const permissionRequest=canPush()&&contextFor?.vapidKey&&cache()?.uid!==currentUid&&Notification.permission!=='granted'?Notification.requestPermission().catch(()=> 'denied'):null;
    try{
      const rt=await hooks.getRuntime();
      if(cache()?.uid===rt.auth.currentUser.uid){await disable(rt);status.textContent='이 기기 알림을 껐어요. 앱 알림함은 계속 이용할 수 있습니다.';}
      else {await enable(rt,contextFor?.vapidKey,permissionRequest);status.textContent='이 기기 알림을 켰어요.';}
      reflectDevice();
    }catch(e){status.textContent=e.message;}finally{reflectDevice();}
  });
  savePrefs.addEventListener('click',async()=>{
    const generation=logoutGeneration;
    savePrefs.disabled=true;
    try{
      const rt=await hooks.getRuntime();
      if(generation!==logoutGeneration)return;
      const preferences=Object.fromEntries(Object.entries(switches).map(([key,control])=>[key,control.checked]));
      const saved=await ask(rt,'save-preferences',{preferences});
      if(generation!==logoutGeneration)return;
      if(!saved.preferences)throw new Error('알림 설정을 저장하지 못했습니다.');
      if(contextFor)contextFor.preferences=saved.preferences;
      renderPrefs(saved.preferences,true);
      prefInfo.textContent='알림 설정을 저장했어요.';
    }catch(e){if(generation===logoutGeneration)prefInfo.textContent=e.message;}
    finally{savePrefs.disabled=false;}
  });
  test.addEventListener('click',async()=>{
    if(!contextFor?.testAvailable||test.dataset.busy==='1')return;
    const generation=logoutGeneration, begun=Date.now();
    clearTimeout(testTimer);test.dataset.busy='1';reflectDevice();
    const permissionRequest=canPush()&&Notification.permission!=='granted'?Notification.requestPermission().catch(()=> 'denied'):null;
    testInfo.textContent='현재 기기의 테스트 알림을 준비 중이에요.';
    try{
      const rt=await hooks.getRuntime();
      const uid=rt.auth.currentUser?.uid;
      if(!uid||generation!==logoutGeneration)return;
      await enable(rt,contextFor?.vapidKey,permissionRequest);
      const stored=cache();
      if(generation!==logoutGeneration||stored?.uid!==uid||!stored.token)return;
      await bindForeground(rt);
      if(generation!==logoutGeneration)return;
      let result;
      try{result=await ask(rt,'test-device',{token:stored.token});}
      catch(e){
        if(e.status!==409||generation!==logoutGeneration)throw e;
        // A previously cached token might still be returned by the SDK. Replace it once.
        await messagingApi.deleteToken(getMessaging(rt));
        if(generation!==logoutGeneration||rt.auth.currentUser?.uid!==uid)return;
        await enable(rt,contextFor?.vapidKey,null);
        if(generation!==logoutGeneration||cache()?.uid!==uid) return;
        result=await ask(rt,'test-device',{token:cache().token});
      }
      if(generation!==logoutGeneration)return;
      if(!result.accepted)throw new Error('기기 테스트 알림을 접수하지 못했습니다.');
      if(lastTestReceipt<begun){
        testInfo.textContent='발송 요청은 접수됐어요. 휴대폰 수신을 확인하는 중입니다.';
        testTimer=setTimeout(()=>{
          if(generation===logoutGeneration&&lastTestReceipt<begun&&!document.hidden)
            testInfo.textContent='이 화면에서 수신을 확인하지 못했어요. 휴대폰 알림창과 앱 알림 권한을 확인해 주세요.';
        },12000);
      }
    }catch(e){if(generation===logoutGeneration&&lastTestReceipt<begun)testInfo.textContent=e.message;}
    finally{delete test.dataset.busy;reflectDevice();}
  });
  toggle.addEventListener('click',async()=>{
    const env=hooks.context(), on=!contextFor?.enabled;
    if(!env.tid){status.textContent='먼저 대회를 선택해 주세요.';return;}
    toggle.disabled=true;try{
      const rt=await hooks.getRuntime(), outcome=await ask(rt,'configure',{tid:env.tid,div:env.div,enabled:on});
      if(!outcome.available)throw new Error('알림 서버를 준비 중입니다.');
      await refresh(true);
      status.textContent=on?'알림을 켰어요. 지금 이후 새로 바뀌는 경기부터 알립니다.':'대회 자동 알림을 껐어요.';
    }catch(e){status.textContent=e.message;}finally{toggle.disabled=false;}
  });
  async function link(remove){
    const env=hooks.context();
    if(!env.tid||!env.div){status.textContent='먼저 대회와 부서를 선택해 주세요.';return;}
    if(remove&&!confirm('선수의 이 부서 알림·본인 경기 계정 연결을 해제할까요?'))return;
    add.disabled=del.disabled=true;
    try{
      const outcome=await ask(await hooks.getRuntime(),'link',{tid:env.tid,div:env.div,registrationId:registration.value.trim(),playerIndex:Number(player.value),uid:remove?null:uid.value.trim()});
      if(!outcome.available)throw new Error('선수 계정 연결을 사용할 수 없습니다.');
      status.textContent=remove?'선수 연결을 해제했어요.':outcome.registrationNotice?'선수 계정을 연결하고 접수 알림을 알림함에 넣었어요.':'선수 계정을 연결했어요. 대회에서 알림을 켜면 이후 알림을 받을 수 있습니다.';
      uid.value='';
    }catch(e){status.textContent=e.message;}finally{add.disabled=del.disabled=false;}
  }
  add.addEventListener('click',()=>void link(false));del.addEventListener('click',()=>void link(true));
  if(new URLSearchParams(location.search).has('matchAlert')) {
    dialog.showModal();void refresh(true);
  }
}
function setTeamOptions(list){
  const refs=hooks?.context()?.teams||[];
  list.replaceChildren(...refs.slice(0,256).map(t=>{const o=el('option');o.value=String(t.id||'');o.label=String(t.teamName||'');return o;}));
}
function reflectDevice(){
  if(!ui)return;
  const linked=Boolean(currentUid)&&cache()?.uid===currentUid;
  ui.device.textContent=linked?'이 기기 알림 끄기':'이 기기 알림 켜기';
  ui.device.disabled=ui.test.dataset.busy==='1'||!canPush()||(!contextFor?.vapidKey&&!linked);
  ui.test.disabled=ui.test.dataset.busy==='1'||!contextFor?.testAvailable||!canPush()||(!contextFor?.vapidKey&&!linked);
}
function inboxItem(row, runtime){
  const article=el('article');article.dataset.unread=row.read_at?'0':'1';
  article.append(el('strong',(row.read_at?'':'● ')+String(row.title||'')));
  article.append(el('span',String(row.body||'')));
  const at=el('time',new Date(row.created_at).toLocaleString('ko-KR'));at.className='ma-desc';
  const href=el('a',row.kind==='registration'?'참가 신청 보기':'내 경기 보기');
  const params=new URLSearchParams();if(row.tournament_id)params.set('tournament',row.tournament_id);if(row.division_id)params.set('division',row.division_id);
  href.href='/?'+params.toString()+(row.kind==='registration'?'#entry':'#my-match');
  if(!row.read_at){
    const read=makeButton('읽음');read.addEventListener('click',async()=>{read.disabled=true;try{await ask(runtime,'read',{id:row.id});await refresh(false);}catch(e){ui.status.textContent=e.message;read.disabled=false;}});
    article.append(at,href,read);
  }else article.append(at,href);
  return article;
}
async function refresh(includeStatus){
  if(!hooks||isDevelopment)return;
  const run=logoutGeneration;
  try{
    const rt=await hooks.getRuntime(); const uid=rt?.auth?.currentUser?.uid||'';
    if(run!==logoutGeneration)return;
    if(!uid){ui?.dialog.close();if(ui){ui.button.hidden=true;ui.list.replaceChildren();}return;}
    currentUid=uid;
    const current=hooks.context();
    attemptedRoute=current.tid+'|'+current.div;
    const all=await Promise.all([ask(rt,'inbox'),includeStatus?ask(rt,'status',{tid:current.tid,div:current.div,tryManage:current.canOperate===true}):Promise.resolve(contextFor)]);
    if(run!==logoutGeneration||rt.auth.currentUser?.uid!==uid)return;
    available=all[0]?.available===true;
    if(!available){if(ui){ui.button.hidden=true;ui.dialog.close();}return;}
    mount();
    contextFor=all[1]||{};
    ui.button.hidden=false; ui.button.textContent='🔔 내 알림'+(all[0].unread?' '+(all[0].unread>=100?'99+':all[0].unread):'');
    const received=all[0].items?.length?'최근 50개 알림':'아직 받은 경기 알림이 없어요.';
    ui.status.textContent=contextFor.liveAlertsEnabled===false?'운영 대회 알림은 현재 꺼져 있습니다. '+received:received;
    ui.renderPrefs(contextFor.preferences);
    ui.testNote.textContent=!canPush()?'이 브라우저에서는 기기 테스트를 지원하지 않습니다.':!contextFor.testAvailable?'기기 테스트 서비스가 아직 준비되지 않았습니다.':'테스트는 현재 기기에만 보내며, 실제 대회 알림을 켜지 않습니다. 처음에는 기기 알림 허용이 필요합니다.';
    ui.list.replaceChildren(...(all[0].items||[]).map(row=>inboxItem(row,rt)));
    ui.admin.hidden=contextFor.canManage!==true;
    ui.toggle.hidden=contextFor.liveAlertsEnabled!==true||contextFor.canConfigure!==true;
    ui.linkFields.hidden=contextFor.canLink!==true;
    if(contextFor.canManage===true&&ui.admin.open)setTeamOptions(ui.teamOptions);
    const n=contextFor.counts||{};
    ui.metrics.textContent=`최근 24시간 · 푸시 접수 ${n.fcm_accepted||0}건 · 알림함만 ${n.inbox_only||0}건 · 발송 대기 ${(n.pending||0)+(n.retry||0)+(n.sending||0)}건 · 결과 미확인 ${n.delivery_uncertain||0}건. 푸시 접수는 기기 도착 확인이 아닙니다.`+
      (contextFor.unlinked?` 최근 처리에서 계정 미연결 또는 참가 확인 불가로 발송하지 않은 대상 ${contextFor.unlinked}건.`:'');
    ui.toggle.textContent=contextFor.enabled?'이 대회의 자동 알림 끄기':'이 대회의 자동 알림 켜기';
    reflectDevice();
    bindForeground(rt).catch(()=>{});
  }catch(e){if(ui?.dialog.open)ui.status.textContent=e.message;}
}
export function setupMatchAlerts(config){
  hooks=config;
  if(!isDevelopment){
    document.addEventListener('visibilitychange',()=>{if(!document.hidden&&currentUid)void refresh(false);});
    window.addEventListener('hashchange',()=>{if(currentUid)void refresh(true);});
  }
}
let attemptedRoute='';
export function matchAlertViewChanged(){
  if(!hooks||isDevelopment||!currentUid)return;
  const ctx=hooks.context(), key=ctx.tid+'|'+ctx.div;
  if(key===attemptedRoute)return;
  attemptedRoute=key;void refresh(true);
}
export function matchAlertAuthChanged(user){
  attemptedRoute='';
  if(!hooks||isDevelopment)return;
  logoutGeneration++;clearTimeout(testTimer);
  if(foregroundOff){foregroundOff();foregroundOff=null;}
  available=false;contextFor=null;
  if(!user||currentUid!==user.uid){currentUid=user?.uid||'';lastTestReceipt=0;if(ui){ui.button.hidden=true;ui.dialog.close();ui.list.replaceChildren();ui.testInfo.textContent='';ui.prefInfo.textContent='';ui.renderPrefs(null,true);}}
  if(user)void refresh(true);
}
export async function openMatchAlertCenter(){
  await refresh(true);
  if(!available||!ui)return false;
  if(!ui.dialog.open)ui.dialog.showModal();
  return true;
}
export function matchAlertPrimaryActive(tid){return isTournamentMatchAlertsActive(tid);}
export function isTournamentMatchAlertsActive(tid){return available&&contextFor?.liveAlertsEnabled===true&&contextFor.tid===tid&&contextFor.enabled===true;}
export function matchAlertSavedTournament(runtime,tid,div,attempt=0){
  if(isDevelopment||!runtime?.auth?.currentUser||!tid)return;
  if(changedQueued?.tid===tid){changedQueued.retry=true;return;}
  const batch={tid,retry:false,retryConflict:false};changedQueued=batch;
  // Trigger only after successful canonical Firestore write; no listener/poll runs on public spectators.
  void ask(runtime,'changed',{tid,div}).catch(error=>{batch.retryConflict=error?.status===409&&attempt<2;}).finally(()=>{
    if(changedQueued===batch)changedQueued=false;
    if(batch.retry||batch.retryConflict)setTimeout(()=>matchAlertSavedTournament(runtime,tid,div,batch.retry?0:attempt+1),500);
  });
}
export async function matchAlertSavedRegistration(runtime,registrationId){
  if(isDevelopment||!runtime?.auth?.currentUser||!registrationId)return false;
  try{
    const outcome=await ask(runtime,'registration',{registrationId});
    if(outcome.available&&outcome.recorded){
      void refresh(false);
      return true; // Durable inbox write confirmed, not handset delivery.
    }
  }catch{}
  return false;
}
