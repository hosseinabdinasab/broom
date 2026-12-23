// ---- machines (filter + client-side paging) ----
let allMachines=[], mPage=1;
// Rows per page (Machines): 15 / 50 / 100 / all (0 → Infinity), remembered in this browser.
let M_PAGE=15;
try{const s=localStorage.getItem('m_psize');if(s!==null)M_PAGE=+s||Infinity;}catch(e){}
function mPageSize(){const n=+document.getElementById('m_psize').value;M_PAGE=n||Infinity;
  try{localStorage.setItem('m_psize',String(n));}catch(e){}mPage=1;renderMachines();}
// Windows images for the base mode picker (Machines page): read once per page load.
let winImages=null;
async function loadStatus(){
  if(!winImages)winImages=(await j('/api/images').catch(()=>[])).filter(i=>i.os==='windows');
  allMachines=await j('/api/status');
  const online=allMachines.filter(m=>m.online).length;
  document.getElementById('onlinecount').textContent=_t('online_count','{0}/{1} online',[online,allMachines.length]);
  if(curPage==='machines')renderMachines();
}
// Machines in a session of the Maintenance page (id → what for), marked in the table; read when the page is opened.
let mMarks={};
async function loadSessionMarks(){
  try{const [d,g]=await Promise.all([j('/api/diskless'),j('/api/games')]),m={};
    for(const x of g.disks)if(x.disk.update!=null)m[x.disk.update]='games update';
    for(const x of d.goldens)if(x.golden.maint!=null)m[x.golden.maint]='maintenance';
    mMarks=m;}catch(e){}}
const sessBadge=m=>mMarks[m.id]?` <a class="badge text-bg-warning text-decoration-none" href="/maintenance" data-click="go" data-args='["maintenance"]' title="${esc(_t('in_a_session_of_the_maintenance_page','In a session of the Maintenance page'))}">${esc(mMarks[m.id])}</a>`:'';
// Per-column filters (the second header row of the machine table). Text = case-insensitive "contains".
const MF=['mf_host','mf_grp','mf_ip','mf_mac','mf_state','mf_lic','mf_reg'];
const mf=id=>((document.getElementById(id)||{}).value||'').trim().toLowerCase();
const licErr=m=>!!m.license_result&&!/activated successfully/i.test(m.license_result);
function filteredMachines(){
  const has=(v,q)=>!q||(v||'').toLowerCase().includes(q);
  const [host,grp,ip,mac,state,lic,reg]=MF.map(mf);
  return allMachines.filter(m=>has(m.hostname,host)&&has(m.grp,grp)&&has(m.ip,ip)&&has(m.mac,mac)
    &&(!state||(state==='on')===!!m.online)
    &&(!lic||(lic==='none'?!m.license_tail:lic==='error'?licErr(m):m.license_state===lic))
    &&(!reg||(reg==='registered')===!!m.registered));
}
function clearMFilters(){MF.forEach(id=>{const e=document.getElementById(id);if(e)e.value='';});mPage=1;renderMachines();}
function renderMachines(){
  const rows=filteredMachines(), pages=Math.max(1,Math.ceil(rows.length/M_PAGE));
  if(mPage>pages)mPage=pages; if(mPage<1)mPage=1;
  const page=rows.slice((mPage-1)*M_PAGE,mPage*M_PAGE);
  document.querySelector('#machines tbody').innerHTML=page.map(m=>
    `<tr>
       <td>${m.registered&&m.id!=null?`<input type="checkbox" class="form-check-input" data-change="mSelOne" data-args="${esc(JSON.stringify([m.id]))}"${mSel.has(m.id)?' checked':''} aria-label="select">`:''}</td>
       <td>${m.hostname?esc(m.hostname):'<span class="mono">—</span>'} ${m.registered?'':'<span class="badge rounded-pill text-bg-warning">'+esc(_t('new','new'))+'</span>'}</td>
       <td class="mono">${m.grp?esc(m.grp):'—'}</td>
       <td class="mono">${esc(m.ip)}</td><td class="mono">${esc(m.mac)}</td>
       <td>${led(m.online)}${m.not_reset?' <span class="badge text-bg-danger" title="Windows started from the SSD without a PXE boot at '+new Date(m.not_reset*1000).toLocaleString()+' — this session was NOT reset (cable out, server down, boot order changed?). Cleared by the next PXE boot.">'+esc(_t('not_reset','not reset'))+'</span>':''}${m.ssd_low?' <span class="badge text-bg-danger" title="SSD almost full during the session: '+gbs(m.ssd_low[0])+' free at '+new Date(m.ssd_low[1]*1000).toLocaleString()+' (the guest wrote a lot; Windows → SSD room). Cleared by the next PXE boot.">'+esc(_t('ssd_full','SSD full'))+'</span>':''}${pwBadge(m)}${mxBadge(m.metrics)}${upBadge(m)}${baseBadge(m)}${sessBadge(m)}</td>
       <td class="mono" title="${esc(m.license_result||'')}">${licCell(m)}</td>
       <td><div class="d-flex gap-1">${m.registered
          ? `<button class="btn btn-sm btn-outline-secondary" data-perm="wake" ${act('wake',m.mac)}>${esc(_t('wake','Wake'))}</button>
             <button class="btn btn-sm btn-outline-secondary" ${act('manage',m.id)} data-owner>${esc(_t('manage','Manage'))}</button>
             ${basePick(m)}
             ${m.remote?`<button class="btn btn-sm btn-outline-primary" data-perm="remote" ${act('remoteTo',m.hostname)} title="${esc(_t('see_and_control_this_machine','See and control this machine'))}">${esc(_t('remote','Remote'))}</button>`:''}
             <button class="btn btn-sm btn-outline-secondary" ${act('hwToggle',m.id)} title="${esc(_t('what_it_is_made_of_sent_by_its_broom_age','What it is made of (sent by its Broom agent)'))}">${esc(_t('hardware','Hardware'))}</button>`
          : `<button class="btn btn-sm btn-outline-primary" ${act('regMachine',m.mac,m.ip,m.hostname)} data-owner>${esc(_t('register','Register'))}</button>`}</div></td>
     </tr>${hwOpen.has(m.id)?`<tr><td></td><td colspan="7">${hwHtml(hwData[m.id],m.id)}</td></tr>`:''}`).join('') || '<tr><td colspan=8 class="mono">'+esc(_t('no_matching_machines','no matching machines'))+'</td></tr>';
  document.getElementById('m_count').textContent=_t('n_machines','{0} machines',[rows.length]);
  mSelCount();
  document.getElementById('m_page').textContent=_t('page','Page')+' '+mPage+'/'+pages;
  const ps=document.getElementById('m_psize');if(ps)ps.value=M_PAGE===Infinity?'0':String(M_PAGE);
}
// Hardware list (inventory.rs): opened under its row, fetched when opened.
const hwOpen=new Set(),hwData={};
async function hwToggle(id){
  if(hwOpen.has(id)){hwOpen.delete(id);renderMachines();return;}
  try{hwData[id]=await j('/api/machines/inventory?id='+encodeURIComponent(id));hwOpen.add(id);renderMachines();}
  catch(e){toast(e.message,true)}}
function hwHtml(r,id){
  const v=r&&r.inventory,d=(r&&r.display)||{};
  // Resolution + refresh (display.rs): its own setting, from the modes its monitor offers; "" = as its group / Windows.
  const cur=d.own||'';
  const modes=[...new Set([cur,...((r&&r.modes)||[])].filter(Boolean))];
  const disp=`<div class="d-flex flex-wrap gap-2 align-items-center small mb-2"><span class="text-body-secondary">${esc(_t('display','Display'))}</span>
    <select class="form-select form-select-sm w-auto" data-owner data-change="hwDisplay" data-args="${esc(JSON.stringify([id]))}">
      <option value=""${cur?'':' selected'}>${esc(d.group?'as its group ('+d.group+')':'Windows\' choice')}</option>
      ${modes.map(x=>`<option value="${esc(x)}"${x===cur?' selected':''}>${esc(x.replace('x','×').replace('@',' @ ')+' Hz')}</option>`).join('')}</select>
    <span class="text-body-secondary">${esc(d.effective?'applied at each start: '+d.effective:'')}</span></div>`;
  if(!v)return disp+'<span class="text-body-secondary small">'+esc(_t('no_hardware_list_yet_its_broom_agent_sen','No hardware list yet: its Broom agent sends one once it is connected (Remote)'))+'.</span>';
  const GB=b=>(b/2**30).toFixed(0)+' GB',row=(k,input)=>input?`<tr><th class="text-nowrap pe-3 fw-normal text-body-secondary">${esc(k)}</th><td>${input}</td></tr>`:'';
  const list=(a,f)=>(a||[]).map(f).filter(Boolean).join('<br>');
  return `<table class="table table-sm mb-1 small"><tbody>
    ${row('Windows',esc([v.os,v.build].filter(Boolean).join(' ')))}
    ${row('Computer',esc([v.maker,v.model].filter(Boolean).join(' ')))}
    ${row('Board',esc(v.board||''))}${row('BIOS',esc(v.bios||''))}
    ${row('CPU',list(v.cpus,c=>esc(`${c.name} — ${c.cores} cores / ${c.threads} threads`)))}
    ${row('RAM',esc(v.ram_total?GB(v.ram_total):'')+(v.ram&&v.ram.length?'<br>'+list(v.ram,r=>esc(`${r.slot}: ${GB(r.size)} ${r.speed} MT/s ${r.maker} ${r.part}`)):''))}
    ${row('Graphics',list(v.gpus,g=>esc(`${g.name} — driver ${g.driver}`)))}
    ${row('Drives',list(v.drives,d=>esc(`${d.model} — ${GB(d.size)} (${d.bus})`)))}
    ${row('Network',list(v.nics,n=>esc(`${n.name} — ${n.speed?(n.speed/1e6)+' Mb/s':esc(_t('no_link','no link'))}${n.up?'':' (down)'} ${n.mac||''}`)))}
    ${row('Monitors',list(v.monitors,m=>esc(`${m.maker} ${m.name}`)))}
    ${row('Displays',list(v.displays,d=>esc(`${d.device}${d.primary?' (main)':''}: ${d.w}×${d.h} @ ${d.hz} Hz — ${(d.modes||[]).length} modes offered`)))}
    </tbody></table><div class="small text-body-secondary">reported ${esc(new Date(v.at*1000).toLocaleString())}</div>`.replace('<table',disp+'<table');}
async function hwDisplay(id,el){
  try{const r=await j('/api/machines/display',mk({ids:[id],mode:el.value}));toast(el.value?_t('display','Display')+' '+el.value+(r.sent?' sent':' '+_t('set_applied_at_its_next_start','set: applied at its next start')):_t('display_setting_removed','Display setting removed'));
    hwData[id]=await j('/api/machines/inventory?id='+encodeURIComponent(id));renderMachines();}
  catch(e){toast(e.message,true)}}
// The same for the selected machines, or for a group (new machines of it too): picked from two lists, the modes
// the machines' monitors offer (GET /api/machines/modes). Until one machine has sent its hardware list, common ones.
const DISP_COMMON={'1920x1080':[60,75,100,120,144,165,180,240,360],'2560x1440':[60,75,100,120,144,165,180,240,360],'3440x1440':[60,100,120,144,165,175],'3840x2160':[60,120,144,160,240]};
let dispModes={},dispRes={};   // machine id → its modes; resolution → its refresh rates (highest first)
async function loadDispLists(){
  const [md]=await Promise.all([j('/api/machines/modes').catch(()=>({modes:{}})),loadGroupNames()]);
  dispModes=md.modes||{};dispRes={};
  for(const m of Object.values(dispModes).flat()){const [r,hz]=m.split('@');(dispRes[r]=dispRes[r]||new Set()).add(+hz);}
  if(!Object.keys(dispRes).length)for(const [r,l] of Object.entries(DISP_COMMON))dispRes[r]=new Set(l);
  for(const r in dispRes)dispRes[r]=[...dispRes[r]].sort((a,b)=>b-a);
  const e=document.getElementById('m_dres');if(!e)return;
  const px=r=>r.split('x').reduce((a,b)=>a*b,1),keep=e.value;
  e.innerHTML='<option value="">'+esc(_t('remove_the_setting','Remove the setting'))+'</option>'+Object.keys(dispRes).sort((a,b)=>px(b)-px(a))
    .map(r=>`<option value="${esc(r)}"${r===keep?' selected':''}>${esc(r.replace('x',' × '))}</option>`).join('');
  mDispRes();grpFill('m_dgrp',_t('group_ellipsis','Group…'));}
function mDispRes(){const e=document.getElementById('m_dhz'),r=v('m_dres'),keep=e.value;
  e.innerHTML=(dispRes[r]||[]).map(h=>`<option value="${esc(h)}"${String(h)===keep?' selected':''}>${esc(h)} Hz</option>`).join('');e.disabled=!r;}
async function mDisplay(to){
  const out=document.getElementById('m_pres'),res=v('m_dres'),mode=res?res+'@'+v('m_dhz'):'';
  const grp=v('m_dgrp'),body=to==='grp'?{group:grp,mode}:{ids:[...mSel],mode};
  if(to==='sel'&&!body.ids.length){say(out,' ✗ '+_t('select_machines_first_the_boxes_on_the_l','select machines first (the boxes on the left)'));return;}
  if(to==='grp'&&!grp){say(out,' ✗ '+_t('pick_the_group_first','pick the group first'));return;}
  // A machine that has told what its monitor offers, and does not offer this: asked before it is set.
  const aim=allMachines.filter(m=>m.id!=null&&(to==='grp'?grpSame(m.grp,grp):mSel.has(m.id)));
  const lack=mode?aim.filter(m=>dispModes[m.id]&&!dispModes[m.id].includes(mode)).map(m=>m.hostname||m.mac):[];
  if(lack.length&&!await sure(_t('not_offered_by_the_monitor_of','Not offered by the monitor of')+' '+lack.length+' '+_t('of_these_machines','of these machines:')+' '+lack.slice(0,12).join(', ')+(lack.length>12?' …':'')+'.\n\n'+_t('set','Set')+' '+mode+' anyway?'))return;
  try{const r=await j('/api/machines/display',mk(body));say(out,' ✓ display '+(mode||_t('setting_removed','setting removed'))+' — '+_t('sent_to','sent to')+' '+r.sent+' '+_t('running_machine_s_the_others_at_their_ne','running machine(s), the others at their next start'));}
  catch(e){say(out,' ✗ '+e.message);}}
// Power (power.rs): the selected machines (kept across refreshes and pages) → turn on / restart / shut down / cancel.
const mSel=new Set();
function mSelCount(){for(const id of [...mSel])if(!allMachines.some(m=>m.id===id))mSel.delete(id);
  const e=document.getElementById('m_sel');if(e)e.textContent=_t('n_selected','{0} selected',[mSel.size]);}
function mSelOne(id,el){el.checked?mSel.add(id):mSel.delete(id);mSelCount();}
function mSelAll(el){for(const m of filteredMachines())if(m.registered&&m.id!=null){el.checked?mSel.add(m.id):mSel.delete(m.id);}renderMachines();}
async function mPower(action){
  const out=document.getElementById('m_pres'),ids=[...mSel];
  if(!ids.length){say(out,' ✗ '+_t('select_machines_first_the_boxes_on_the_l','select machines first (the boxes on the left)'));return;}
  const delay=+document.getElementById('m_delay').value,msg=document.getElementById('m_pmsg').value;
  const names=allMachines.filter(m=>mSel.has(m.id)).map(m=>m.hostname||m.mac);
  const verb={on:'Turn on',restart:'Restart',shutdown:'Shut down',cancel:'Cancel the restart / shutdown of'}[action];
  const when=(action==='restart'||action==='shutdown')?(delay?' in '+delay+' s':' now'):'';
  if(action!=='on'&&!await sure(verb+' '+ids.length+' machine(s)'+when+'? '+names.slice(0,12).join(', ')+(names.length>12?' …':'')))return;
  try{const r=await j('/api/power',mk({action,ids,delay,msg}));const bad=r.results.filter(x=>!x.ok);
    say(out,(r.done?' ✓ ':' ✗ ')+r.done+' of '+r.results.length+(bad.length?' — '+_t('not_done','not done:')+' '+bad.map(x=>x.name+' ('+x.msg+')').join('; '):''));}
  catch(e){say(out,' ✗ '+e.message);}
  loadStatus();}
// The last power action while it plays out, and "booting" (chose from its boot menu, not up yet).
function pwBadge(m){let s='';
  if(m.booting)s+=' <span class="badge text-bg-info" title="'+esc(_t('network_booted_in_the_last_5_minutes_not','network-booted in the last 5 minutes, not up yet'))+'">booting</span>';
  const p=m.power;if(p){const left=Math.ceil(p.at+p.delay-Date.now()/1000);
    const w={on:'turn on sent',restart:'restart',shutdown:'shut down',cancel:'cancel sent'}[p.what]||p.what;
    const t=(p.what==='restart'||p.what==='shutdown')?(left>0?' in '+left+' s':' sent'):'';
    s+=` <span class="badge text-bg-warning" title="sent ${esc(new Date(p.at*1000).toLocaleString())}">${esc(w+t)}</span>`;}
  return s;}
// Base mode (per machine + one Windows image): that image boots its base itself, every change kept over its restarts;
// off → the next boot saves it as the base and resets to it from then on.
const BASE_TIP='Base mode: when this machine boots the chosen Windows image, everything done is KEPT, over as many restarts as needed (Windows Update, apps that restart). Turn it off when done: the next boot saves it as the base, and every boot after resets to that base.';
const baseName=m=>{const i=(winImages||[]).find(i=>i.id===m.base_image);return i?i.name:'#'+m.base_image;};
const baseBadge=m=>m.base_image?` <span class="badge text-bg-warning" title="${esc(BASE_TIP)}">BASE ${esc(baseName(m))}</span>`:'';
function basePick(m){
  if(!winImages||!winImages.length)return'';
  const opts=['<option value="">'+esc(_t('base_off','Base: off'))+'</option>'].concat(winImages.map(i=>`<option value="${i.id}"${i.id===m.base_image?' selected':''}>${esc(_t('base','Base'))}: ${esc(i.name)}</option>`));
  return `<select class="form-select form-select-sm w-auto" data-owner title="${esc(BASE_TIP)}" data-change="setBase" data-args="${esc(JSON.stringify([m.id]))}">${opts.join('')}</select>`;}
async function setBase(id,el){
  const image=el.value?+el.value:null;
  if(image&&!await sure(_t('base_mode_on_every_change_on_this_machin','Base mode ON: every change on this machine (in that image) is kept until you turn it off. Go on?'))){el.value='';return;}
  try{await j('/api/machines/base',mk({id,image}));toast(image?_t('base_mode_on_boot_the_machine_into_that','Base mode on: boot the machine into that image'):_t('base_mode_off_its_next_boot_saves_the_ba','Base mode off: its next boot saves the base'));}
  catch(e){toast(e.message,true);}loadStatus();}
function mPrev(){if(mPage>1){mPage--;renderMachines();}}
function mNext(){const pages=Math.max(1,Math.ceil(filteredMachines().length/M_PAGE));if(mPage<pages){mPage++;renderMachines();}}
// Windows computer name (NetBIOS). Keep in sync with hostname_ok() in machines.rs.
const HOST_RULE='Hostname: 1-15 characters, only letters/digits/"-", must not start or end with "-", not all digits';
const hostOk=h=>/^[A-Za-z0-9-]{1,15}$/.test(h)&&!/^-|-$/.test(h)&&!/^[0-9]+$/.test(h);
async function regMachine(mac,ip,host){
  let hostname=host||'PC';
  do{hostname=await ask(_t('hostname_for','Hostname for')+' '+mac,hostOk(hostname)?'':HOST_RULE,hostname);if(hostname===null)return;hostname=hostname.trim();}
  while(!hostOk(hostname));
  try{await j('/api/machines',mk({mac,ip:ip||null,hostname}));}catch(e){toast(e.message,true);return;}
  toast(_t('registered_reboot_the_machine_to_get_its','Registered. Reboot the machine to get its IP/name (full DHCP mode).'));refreshMachines();
}
// Whichever machine page is open reloads after a change (Machines = quick dashboard, Devices = management).
function refreshMachines(){return curPage==='devices'?loadDevices():loadStatus();}
// Machines → Devices page with this machine's detail open.
function manage(id){dvPending=id;history.pushState(null,'','/devices');showPage('devices');}
async function wake(mac){await j('/api/wake',mk({mac}));toast(_t('wol_sent_to','WOL sent to')+' '+mac)}
// Windows license key: handed out ONCE to the machine's IP when its base is rebuilt (next boot). The full key +
// activation result are shown to the logged-in operator. Keep keyOk in sync with key_ok() in license.rs.
const KEY_RULE='License key: 25 letters/digits as XXXXX-XXXXX-XXXXX-XXXXX-XXXXX (empty = remove)';
const keyOk=k=>/^[A-Z0-9]{5}(-[A-Z0-9]{5}){4}$/.test(k);
// Compact by default (lists): state + masked key tail + badge, full result on hover (title). full=true (detail
// page only): whole key + the full activation result inline.
function licCell(m,full){if(!m.license_tail)return '—';
  const ok=/activated successfully/i.test(m.license_result||'');
  const badge=ok?' '+ic('ok'):licErr(m)?' <span class="badge rounded-pill text-bg-danger">'+esc(_t('error','error'))+'</span>':'';
  const state=m.license_state?_t(m.license_state,m.license_state):'';
  if(!full)return `${esc(state)} …${esc(m.license_tail)}${badge}`;
  const res=m.license_result?`<div class="mono mt-1" style="white-space:pre-wrap">${esc(m.license_result)}</div>`:'';
  return `${esc(state)} ${esc(m.license_key||('…'+m.license_tail))}${badge}${res}`;}
async function setKey(id,who){
  let k='';
  do{k=await ask(_t('windows_license_key_for','Windows license key for')+' '+who,k===''||keyOk(k)?'':KEY_RULE,k);if(k===null)return;k=k.trim().toUpperCase();}
  while(k&&!keyOk(k));
  try{await j('/api/machines/license',mk({id,key:k}));
    toast(k?_t('key_saved_it_is_installed_when','Key saved. It is installed when')+' '+who+' '+_t('boots_next_its_base_is_rebuilt_once','boots next (its base is rebuilt once).'):_t('key_removed','Key removed.'));refreshMachines();}
  catch(e){toast(e.message,true)}}
async function rearmKey(id,who){if(!await sure(_t('hand_the_key_to','Hand the key to')+' '+who+' '+_t('once_more_its_base_is_rebuilt_on_the_nex','once more? Its base is rebuilt on the next boot.')))return;
  try{await j('/api/machines/license/rearm',mk({id}));refreshMachines();}catch(e){toast(e.message,true)}}

