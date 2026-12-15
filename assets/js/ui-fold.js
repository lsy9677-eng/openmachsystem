/* 230MATCH UI fold v1 (2026-12-15)
   긴 화면을 "제목 줄만 보이고, 누르면 상세가 펼쳐지는" 접이식 항목으로 정리.
   - 기존 기능 코드는 건드리지 않음: 정적 섹션에 클래스만 붙이고, 숨김은 CSS(fold.css)가 담당
   - 펼침 상태는 이 기기에 저장(localStorage)되어 다음에 열어도 유지
   - 제목 줄 안의 버튼·입력칸을 누르면 접히지 않고 원래 기능 그대로 동작
   - 되돌리기: index.html에서 ui-fold.js / fold.css 두 줄 삭제 */
(function uiFold(){
  const STORE = '230match-ui-fold-v1';
  // [대상 선택자, 제목 줄 선택자, 저장 키, 기본 펼침]
  const TARGETS = [
    // 홈
    ['#homeTournamentSwitcher', ':scope > .section-head', 'home-tournaments', false],
    ['#stage7121ResultFlowCheck', ':scope > .stage7121-flow-head', 'flow-check', false],
    ['#stage7117OperationHealthcheck', ':scope > .stage7117-healthcheck-head', 'pre-check', false],
    ['#stage5950DataIntegrityCheck', ':scope > .stage7117-healthcheck-head', 'data-check', false],
    ['#view-home .member-reference-panel', ':scope > .section-head', 'records', false],
    ['#stage331OperationDashboard .stage331-dashboard-body > article:nth-child(1)', ':scope > .stage331-list-head', 'dash-alert', true],
    ['#stage331OperationDashboard .stage331-dashboard-body > article:nth-child(2)', ':scope > .stage331-list-head', 'dash-playing', false],
    ['#stage331OperationDashboard .stage332-result-history', ':scope > .stage331-list-head', 'dash-history', false],
    ['#view-home .legacy-tournament-card', ':scope > .legacy-card-head', 'home-status', false],
    ['#view-home .legacy-notice-card', ':scope > .section-head', 'home-notice', false],
    ['#view-home .legacy-court-card', ':scope > .section-head', 'home-court', false],
    ['#stage7133HomeSms', ':scope > .section-head', 'home-sms', false],
    // 시합 결과(더보기)
    ['#view-records .legacy-result-filter-card', ':scope > .section-head', 'records-filter', false],
    // 참가 신청: 숫자 요약은 항상 보이고, 팀 명단은 눌러서 보기
    ['#view-entry .entry-public-status-board', ':scope > .section-head', 'entry-public-list', false, ':scope > .entry-public-summary', '.entry-public-summary'],
    ['#view-entry .entry-admin-manager', ':scope > .section-head', 'entry-admin-list', false, ':scope > .entry-admin-quick-summary', '[data-entry-quick-filter]'],
  ];
  // 다른 화면에서 이 버튼을 누르면 해당 항목을 펼친 채로 이동
  const OPEN_FROM = [['[data-today-entry-filter]', 'entry-admin-list']];

  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch { saved = {}; }
  const persist = () => { try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch {} };

  function apply(){
    for (const [sel, headSel, key, defOpen, keepSel] of TARGETS) {
      const box = document.querySelector(sel);
      if (!box) continue;
      const head = box.querySelector(headSel);
      if (!head) continue;
      if (box.dataset.ufKey !== key) {
        box.dataset.ufKey = key;
        box.classList.add('uf-fold');
        head.classList.add('uf-head');
        head.setAttribute('role', 'button');
        head.setAttribute('tabindex', '0');
      }
      if (keepSel) box.querySelectorAll(keepSel).forEach(el => el.classList.add('uf-keep'));
      const open = key in saved ? saved[key] : defOpen;
      box.classList.toggle('uf-open', open);
      head.setAttribute('aria-expanded', String(open));
    }
  }

  function setOpen(key, open){
    saved[key] = open;
    persist();
    const box = document.querySelector(`.uf-fold[data-uf-key="${key}"]`);
    if (!box) return;
    box.classList.toggle('uf-open', open);
    box.querySelector('.uf-head')?.setAttribute('aria-expanded', String(open));
  }

  function toggle(head){
    const box = head.closest('.uf-fold');
    if (!box) return;
    const open = !box.classList.contains('uf-open');
    box.classList.toggle('uf-open', open);
    head.setAttribute('aria-expanded', String(open));
    saved[box.dataset.ufKey] = open;
    persist();
  }

  const INTERACTIVE = 'button, a, input, select, textarea, label, [data-portal-go]';
  document.addEventListener('click', e => {
    // 펼침 트리거: 요약 숫자(미입금 등)를 누르면 명단을 펼침
    for (const [sel, , key, , , openOn] of TARGETS) {
      if (openOn && e.target.closest(openOn) && e.target.closest(sel)) {
        const box = e.target.closest(sel);
        // 요약 영역 자체가 트리거면 다시 누를 때 접힘, 필터 버튼이면 항상 펼침
        const isSummary = e.target.closest(openOn).matches('.entry-public-summary');
        setOpen(key, isSummary ? !box.classList.contains('uf-open') : true);
      }
    }
    for (const [trigger, key] of OPEN_FROM) if (e.target.closest(trigger)) setOpen(key, true);
    const head = e.target.closest('.uf-head');
    if (!head) return;
    const hit = e.target.closest(INTERACTIVE);
    if (hit && head.contains(hit)) return;      // 제목 줄 안의 버튼은 원래 동작
    toggle(head);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const head = e.target.closest?.('.uf-head');
    if (!head || e.target !== head) return;
    e.preventDefault();
    toggle(head);
  });

  // 화면 전환·재렌더 후에도 클래스가 남아 있도록 가볍게 재적용 (MutationObserver 미사용)
  const reapply = () => setTimeout(apply, 0);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', reapply, { once: true });
  else reapply();
  window.addEventListener('hashchange', reapply);
  window.addEventListener('load', reapply, { once: true });
  setTimeout(apply, 2500);
  window.__uiFoldApply = apply;
})();
