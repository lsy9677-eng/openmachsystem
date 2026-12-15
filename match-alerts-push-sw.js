if(self.location.origin!=='https://tennis230.pages.dev')throw new Error('Service workers disabled outside production');
/* Dedicated private alerts scope, independent from the PWA navigation worker. */
importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: "AIzaSyAbc17RiYyxCqgbMBkxkMoiRdNTmy2q65w",
  authDomain: "open-match-manager.firebaseapp.com",
  projectId: "open-match-manager",
  storageBucket: "open-match-manager.firebasestorage.app",
  messagingSenderId: "195671806262",
  appId: "1:195671806262:web:89691574839266cea1a397"
});

function safePath(raw) {
  try {
    const target=new URL(raw||'/?matchAlert=1#my-match',self.location.origin);
    if(target.origin!==self.location.origin||target.pathname!=='/')return '/?matchAlert=1#my-match';
    return target.href;
  }catch{return '/?matchAlert=1#my-match';}
}
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const path=safePath(event.notification.data?.path);
  event.waitUntil((async()=>{
    const pages=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    for(const c of pages){if(new URL(c.url).origin===self.location.origin&&typeof c.focus==='function'&&typeof c.navigate==='function'){
      try{await c.navigate(path);await c.focus();return;}catch{}
    }}
    return self.clients.openWindow(path);
  })());
});
const messaging = firebase.messaging();
messaging.onBackgroundMessage(payload=>{
  // This worker accepts only the new server's data-only messages.
  if(payload.notification || !String(payload.data?.tag||'').startsWith('230match-'))return;
  const test=payload.data?.kind==='test'&&String(payload.data.tag).startsWith('230match-test-');
  return self.registration.showNotification(test?'230MATCH 테스트 알림':'230MATCH 경기 알림',{
    body:test?'이 기기에 보낸 테스트 알림입니다.':'앱에서 새 알림을 확인하세요.',
    icon:'/icon-192.png', badge:'/icon-192.png', tag:payload.data.tag,
    renotify:false, data:{path:safePath(payload.data.path)}
  });
});
