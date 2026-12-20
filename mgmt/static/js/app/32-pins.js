// ---- versions of goldens / iSCSI disks (pins.rs): kept until a drive runs short, a group held on one ----
let verData=null;const verOpen=new Set();
async function loadVersions(){verData=await j('/api/versions').catch(()=>verData);return verData;}
const verEntry=(kind,name)=>verData&&(kind==='golden'?verData.goldens:verData.games).find(x=>x.name===name);
const pinOf=(pins,g)=>{for(const [k,x] of Object.entries(pins||{}))if(k.toLowerCase()===String(g).toLowerCase())return x;return null;};
function verOpts(vers,cur){return `<option value=""${cur==null?' selected':''}>newest</option>`+[...vers].sort((a,b)=>b-a).map(x=>`<option value="${esc(x)}"${x===cur?' selected':''}>g${esc(x)}</option>`).join('');}
// The Version column: the newest, how many are kept, the panel's button.
function verCell(kind,name,s){const n=(s.versions&&s.versions.length)||(s.layers+1);
  return `g${esc(s.ver)}${s.merging?' (merging…)':''} <button class="btn btn-sm btn-outline-secondary py-0" ${act('verToggle',kind,name)} title="${esc(_t('versions_kept_which_one_each_group_boots','versions kept, which one each group boots'))}">${esc(n)} kept</button>`;}
function verRow(kind,name,cols){return verOpen.has(kind+':'+name)?`<tr><td colspan="${esc(cols)}">${verPanel(kind,verEntry(kind,name))}</td></tr>`:'';}
function verPanel(kind,e){if(!e)return '<span class="small text-body-secondary">'+esc(_t('no_version_information_not_served_or_the','no version information (not served, or the iSCSI daemon is of an older build)'))+'</span>';
  const held=v=>Object.entries(e.pins||{}).filter(([,x])=>x===v).map(([k])=>k).join(', ');
  const rows=[...(e.versions||[])].reverse().map(x=>`<tr><td class="mono">g${esc(x.ver)}${x.ver===e.newest?' <span class="badge text-bg-primary">newest</span>':''}</td>
    <td class="mono">${esc(x.bytes?gbs(x.bytes):'(in the disk file)')}</td><td class="small">${esc(x.saved?new Date(x.saved*1000).toLocaleString():'')}</td>
    <td class="small">${esc(x.sessions?x.sessions+' on it now':'')}</td><td class="small">${esc(held(x.ver))}</td></tr>`).join('');
  const vers=(e.versions||[]).map(x=>x.ver);
  const fs=e.fs_size?gbs(e.fs_free)+' free of '+gbs(e.fs_size)+' on its drive':'';
  const how=verData.keep?`Every saved version is kept until its drive has less than ${verData.min_free_pct}% free; then the oldest goes — never one a group is held on or a machine is on now.`
    :'Older versions are merged away once no machine is on them (keeping them: Diskless page, Where things are kept). A version a group is held on stays, with every newer one.';
  return `<div class="small mb-1 text-body-secondary">${esc(how)}${esc(fs?' '+fs+'.':'')}</div>
    <div class="table-responsive"><table class="table table-sm w-auto mb-2"><thead><tr><th>${esc(_t('version','Version'))}</th><th>${esc(_t('its_own_data','Its own data'))}</th><th>${esc(_t('saved','Saved'))}</th><th>${esc(_t('in_use','In use'))}</th><th>${esc(_t('held_for','Held for'))}</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="d-flex flex-wrap gap-3 align-items-center"><b class="small">${esc(_t('version_each_group_boots','Version each group boots'))}</b>${verPicks(kind,e,vers)}
    <button class="btn btn-sm btn-outline-danger" data-owner ${act('verDrop',kind,e.name)}>${esc(_t('drop_the_oldest_version','Drop the oldest version'))}</button></div>`;}
// A version picker per group that gets it: changing one holds that group there at once (machines: next boot).
function verPicks(kind,e,vers){return (e.groups||[]).map(g=>`<label class="d-flex align-items-center gap-1 small">${esc(g)} <select class="form-select form-select-sm w-auto py-0" data-perm="versions" data-change="verPin" data-args="${esc(JSON.stringify([kind,e.name,g]))}">${verOpts(vers,pinOf(e.pins,g))}</select></label>`).join('')
    ||'<span class="small text-body-secondary">'+esc(_t('for_every_machine_hold_a_group_on_a_vers','for every machine — hold a group on a version from the Groups page'))+'</span>';}
const verReload=kind=>kind==='golden'?loadDiskless():loadGames();
async function verToggle(kind,name){const k=kind+':'+name;if(verOpen.has(k))verOpen.delete(k);else verOpen.add(k);verReload(kind);}
async function verPin(kind,name,group,el){
  try{const r=await j('/api/versions/pin',mk({kind,name,group,ver:el.value===''?null:+el.value}));toast(r.status);}catch(e){toast(e.message,true);}
  verReload(kind);}
async function verDrop(kind,name){if(!await sure(_t('drop_the_oldest_kept_version_of','Drop the oldest kept version of')+' '+name+' '+_t('now_it_can_no_longer_be_booted_or_gone_b','now? It can no longer be booted or gone back to. (Not possible while a machine is on it or a group is held on it.)')))return;
  try{const r=await j('/api/versions/drop-oldest',mk({kind,name}));toast(r.status);}catch(e){toast(e.message,true);}
  verReload(kind);}
const verKeepFree=()=>post('/api/versions/keep-free',{keep:document.getElementById('ver_keep').checked,pct:+v('ver_pct')},'ver_msg',()=>'saved',loadDiskless);

