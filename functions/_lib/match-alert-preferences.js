const types = ['all','registration','wait','court','start','finish'];
export const DEFAULT_ALERT_MASK = 63;
export const preferencesFromMask = (mask = DEFAULT_ALERT_MASK) =>
  Object.fromEntries(types.map((key,i)=>[key, Boolean(mask & (1<<i))]));
export function maskFromPreferences(p){
  if(!p||typeof p!=='object'||Array.isArray(p)||!types.every(key=>typeof p[key]==='boolean')||Object.keys(p).length!==types.length)return null;
  return types.reduce((mask,k,i)=>mask|(p[k]?(1<<i):0),0);
}
export const allowedAlert = (mask,kind) => mask == null || (Boolean(mask & 1) && (types.indexOf(kind)<1 || Boolean(mask & (1<<types.indexOf(kind)))));
export const qualifyingMaskSQL = kind => `(1 | CASE ${kind} WHEN 'registration' THEN 2 WHEN 'wait' THEN 4 WHEN 'court' THEN 8 WHEN 'start' THEN 16 WHEN 'finish' THEN 32 ELSE 0 END)`;
