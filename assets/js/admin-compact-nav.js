/* Compact desktop administrator navigation. Keep original controls as routing sources. */
export function mountCompactAdminNav(doc=document) {
  const legacy=doc.querySelector('main.app-shell > nav.mode-tabs');
  const hub=doc.getElementById('adminSettingsHub');
  if (!legacy||!hub||doc.getElementById('adminCompactNav')) return;
  const version='510130';
  const nav=doc.createElement('nav');
  nav.id='adminCompactNav';
  nav.dataset.version=version;
  nav.className='panel';
  nav.setAttribute('aria-label','관리자 주요 메뉴');
  const main=[['home','홈'],['tournaments','대회 목록'],['entry','참가 접수'],['operation','코트 현황'],['prelim-public','예선 현황'],['bracket','본선 대진표']];
  const extras=[['board','공지사항'],['guide','대회 요강'],['print','출력 센터'],['records','대회 기록'],['participants','선수 기록'],['my-match','내 경기']];
  const button=([id,label])=>`<button type="button" data-compact-view="${id}">${label}</button>`;
  nav.innerHTML=`${main.map(button).join('')}<details><summary>자료·기록 <span aria-hidden="true">▾</span></summary><div>${extras.map(button).join('')}</div></details><button type="button" id="adminCompactTools" aria-haspopup="dialog" aria-controls="adminSettingsHub">운영 도구</button>`;
  const details=nav.querySelector('details');
  const summary=details.querySelector('summary');
  const tools=nav.querySelector('#adminCompactTools');
  const currentRole=()=>doc.body.dataset.role==='admin';
  const refresh=()=>{
    const view=doc.body.dataset.currentView||'home';
    for(const btn of nav.querySelectorAll('[data-compact-view]')){
      if(btn.dataset.compactView===view)btn.setAttribute('aria-current','page');
      else btn.removeAttribute('aria-current');
    }
    details.classList.toggle('current',extras.some(([id])=>id===view));
    tools.classList.toggle('current',!main.concat(extras).some(([id])=>id===view));
    if(!currentRole())details.open=false;
    if(settings)settings.hidden=!currentRole();
  };
  const settingsGrid=hub.querySelector('.simplified-settings-hub .settings-hub-group .settings-hub-grid');
  let settings;
  if(settingsGrid&&!settingsGrid.querySelector('[data-settings-view="settings"]')){
    settings=doc.createElement('button');
    settings.type='button';
    settings.dataset.settingsView='settings';
    settings.dataset.adminOnly='true';
    settings.innerHTML='대회 관리 화면<small>현재 대회의 운영 설정</small>';
    settingsGrid.insertBefore(settings,settingsGrid.children[1]||null);
  }
  nav.addEventListener('click',e=>{
    const target=e.target.closest?.('[data-compact-view]');
    if ((!target&&e.target!==tools)||!currentRole()) return;
    const fromDropdown=target&&details.contains(target);
    details.open=false;
    if(target){
      if(fromDropdown)summary.focus();
      legacy.querySelector(`[data-view="${target.dataset.compactView}"]`)?.click();
    } else doc.getElementById('openAdminSettingsHubBtn')?.click();
  });
  doc.addEventListener('click',e=>{if(details.open&&!details.contains(e.target))details.open=false;});
  doc.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.key!=='Escape'||!details.open)return;
    details.open=false;
    if(nav.contains(doc.activeElement)){e.preventDefault();summary.focus();}
  });
  const style=doc.createElement('style');
  style.textContent=`
    #adminCompactNav{display:none}
    @media(min-width:701px){
      body[data-role="admin"].admin-compact-nav-ready main.app-shell > nav.mode-tabs,
      body[data-role="admin"].admin-compact-nav-ready #openAdminSettingsHubBtn{display:none!important}
      body[data-role="admin"].admin-compact-nav-ready #adminCompactNav{
        display:flex;align-items:center;flex-wrap:wrap;gap:3px 7px;position:relative;z-index:10;
        margin:0 0 14px;padding:5px 8px;overflow:visible
      }
      #adminCompactNav>button,#adminCompactNav summary{
        display:flex;align-items:center;justify-content:center;gap:6px;min-height:42px;
        padding:7px 12px;border:0;border-radius:8px;background:transparent;color:inherit;
        font:inherit;font-weight:650;white-space:nowrap;cursor:pointer;list-style:none
      }
      #adminCompactNav summary::-webkit-details-marker{display:none}
      #adminCompactNav button:focus-visible,#adminCompactNav summary:focus-visible{outline:2px solid #1e6950;outline-offset:2px}
      #adminCompactNav button:hover,#adminCompactNav summary:hover{background:#eef3ec}
      #adminCompactNav button[aria-current="page"],#adminCompactNav .current>summary,#adminCompactNav>button.current{
        background:#e5efe8;color:#164c3c;box-shadow:inset 0 -2px #2b6a55
      }
      #adminCompactNav details>div{
        position:absolute;right:8px;top:calc(100% + 3px);z-index:2;min-width:168px;
        padding:5px;background:#fff;color:#172b25;border:1px solid #d5e0d8;border-radius:10px;
        box-shadow:0 8px 24px #15372524
      }
      #adminCompactNav details:not([open])>div{display:none}
      #adminCompactNav details button{
        display:block;width:100%;padding:9px 12px;text-align:left;border:0;border-radius:6px;
        background:#fff;color:inherit;font:inherit;cursor:pointer
      }
      #adminCompactNav details button:hover{background:#eef3ec}
    }`;
  doc.head.appendChild(style);
  legacy.before(nav);
  doc.body.classList.add('admin-compact-nav-ready');
  new MutationObserver(refresh).observe(doc.body,{attributes:true,attributeFilter:['data-current-view','data-role']});
  refresh();
}
