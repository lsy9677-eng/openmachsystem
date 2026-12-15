const KINDS = {
  registration: '접수 완료', wait: '코트 대기 순서', court: '코트 배정', start: '경기 시작', finish: '경기 종료'
};
const rec = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const arr = v => Array.isArray(v) ? v : [];
const clean = (v, max = 90) => String(v ?? '').trim().slice(0, max);
const idOf = v => clean(typeof v === 'object' ? (v?.matchId ?? v?.id) : v, 160);
const regId = v => clean(v?.registrationId || v?.applicationId, 160);
const courtName = c => clean(c?.name || c?.label || c?.id, 115);
function matchTeams(m, teams) {
  return [...new Set([m.teamA,m.teamB].map(t => regId(t) || teams.get(clean(t?.id ?? t,160))).filter(Boolean))].sort();
}
export function captureMatchAlertState(workspace) {
  const result = Object.create(null);
  const multi = rec(workspace.multiDivision);
  const divisions = arr(multi.divisions);
  if (!divisions.length || divisions.length > 40) return result; // Never infer an unidentified division.
  for (const d of divisions) {
    const division = clean(d.id,160);
    if (!division) continue;
    const ws = division === clean(multi.activeDivisionId,160) ? workspace : rec(d.snapshot);
    const clockLocked=ws.settings?.officialStartClockEnabled===true&&!ws.operation?.eventClockStartAt;
    const teams = new Map(arr(ws.teams).map(t=>[clean(t?.id,160),regId(t)]));
    const places = new Map();
    const place = (id, v) => {
      const key = idOf(id);
      if (key && (!places.has(key) || places.get(key).priority < v.priority)) places.set(key,v);
    };
    for (const [vid, q] of Object.entries(rec(ws.venueQueues))) arr(q).forEach((id,i)=>place(id,{position:i+1,queue:'구장 공용대기',priority:1}));
    for (const pool of arr(ws.prelim?.sharedCourtPools)) {
      if(pool?.active===false||pool?.completed===true)continue;
      arr(pool?.queue).forEach((id,i)=>place(id,{position:i+1,queue:clean(pool.label||'예선 공동대기'),priority:2}));
    }
    for (const q of [ws.sharedQueue, ws.prelim?.sharedQueue, ws.prelim?.queue]) arr(q).forEach((id,i)=>place(id,{position:i+1,queue:'공용대기',priority:1}));
    for (const c of [...arr(ws.courts),...arr(ws.prelim?.courts),...arr(ws.unifiedCourts)]) {
      const court = courtName(c);
      if (!court) continue;
      [...new Set([...arr(c.manualQueue),...arr(c.queue)].map(idOf).filter(Boolean))].forEach((id,i)=>place(id,{court,position:i+(c.wait1?2:1),queue:'코트 대기',priority:2}));
      place(c.wait1,{court,position:1,queue:'코트 대기',priority:3});
      place(c.playing,{court,priority:4});
    }
    const prelim = arr(ws.prelim?.matches);
    const main = Object.values(rec(ws.draw?.rounds)).flat().filter(Boolean);
    for (const [phase, matches] of [['예선',prelim],['본선',main]]) for (const m of matches) {
      const id = idOf(m);
      // BYE/placeholders have no verified two-sided pairing yet.
      const reg = matchTeams(m,teams);
      if (!id || reg.length !== 2) continue;
      const p = places.get(id) || {};
      const active = ['playing','in_progress','started','in-progress'].includes(m.status);
      const done = m.status === 'completed';
      const key = JSON.stringify([division,phase,id]);
      result[key] = { division, divisionName:clean(d.name), phase, id, registrations:reg,
        court:clean(p.court || (active||done ? m.court:m.assignedCourt),115), queue:p.queue||'',
        position:p.position||0, onCourt:active||p.priority===4, started:!clockLocked&&(active||(p.priority===4&&Boolean(m.startedAt))), finished:done };
    }
  }
  return result;
}
export function matchAlertEvents(previous, current, { includeNew = true } = {}) {
  const rows=[];
  for (const [key,m] of Object.entries(current||{})) {
    const old = previous?.[key];
    if (!old && (!includeNew || m.finished)) continue;
    const both = old && JSON.stringify(old.registrations) === JSON.stringify(m.registrations);
    const latest = both ? old : null;
    const put = kind => rows.push({ ...m, kind, title:KINDS[kind], key });
    if (m.finished) {
      if (latest && !latest.finished) put('finish');
      continue;
    }
    if (m.court && m.court !== latest?.court) put('court');
    if (m.position && !m.started && (!latest || m.position !== latest.position || m.queue !== latest.queue || m.court !== latest.court)) put('wait');
    if (m.started && !latest?.started) put('start');
  }
  return rows;
}
export function buildAlertBody(tournamentName, event) {
  const title = [clean(tournamentName), clean(event.divisionName), clean(event.phase)].filter(Boolean).join(' · ');
  const fmtCourt = event.court || '코트 미정';
  const message = ({
    registration:'참가 신청이 접수됐어요.',
    wait: fmtCourt === '코트 미정' ? `${event.queue || '공용대기'} ${event.position}번입니다.` : `${fmtCourt} 대기 ${event.position}번입니다.`,
    court:`${fmtCourt}에 배정됐어요.`,
    start: `${fmtCourt} 경기가 시작됐어요.`,
    finish: '경기가 종료됐어요. 내 경기에서 결과를 확인할 수 있습니다.'
  })[event.kind];
  return title ? `${title} · ${message}` : message;
}
export function privateRecipients(row, linkedUids, liveMatch) {
  if (!row || row.trashed === true || row.deletedToTrash === true || row.cancelRequestStatus === 'approved') return [];
  if (liveMatch ? row.status!=='approved' : !['pending','approved','reserve'].includes(row.status)) return [];
  return [...new Set([row.ownerUid, ...arr(linkedUids)].filter(v=>typeof v==='string' && /^[A-Za-z0-9_:-]{1,128}$/.test(v)))];
}
