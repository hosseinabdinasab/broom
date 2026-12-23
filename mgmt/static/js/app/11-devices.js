// ---- devices (devices.rs): full machine management; the Machines page stays the quick dashboard ----
let dvAll=[], dvImages=[], dvSel=new Set(), dvPending=null, dvOpenId=null;
const dvKey=m=>m.mac;   // selection key (new machines have no id yet)
const imgName=id=>(dvImages.find(i=>i.id===id)||{}).name||'';
async function loadDevices(){
  [dvAll,dvImages]=await Promise.all([j('/api/status'),j('/api/images')]);
  await loadGroupNames();grpFill('dv_bulk_grp',_t('no_group','(no group)'),true);
  const bi=document.getElementById('dv_bulk_img');
  if(bi)bi.innerHTML='<option value="">('+esc(_t('global_default_image','global default image)'))+'</option>'+dvImages.map(i=>`<option value="${i.id}">${esc(i.name)}</option>`).join('');
  const keys=new Set(dvAll.map(dvKey)); [...dvSel].forEach(k=>{if(!keys.has(k))dvSel.delete(k);});
  dvRender();
  if(dvPending){const id=dvPending;dvPending=null;dvOpen(id);} else if(dvOpenId)dvOpen(dvOpenId);
}
function dvFiltered(){
  const g=id=>((document.getElementById(id)||{}).value||'').trim().toLowerCase(), has=(val,q)=>!q||(val||'').toLowerCase().includes(q);
  const [host,grp,ip,mac,state,img,lic,notes]=['dvf_host','dvf_grp','dvf_ip','dvf_mac','dvf_state','dvf_img','dvf_lic','dvf_notes'].map(g);
  return dvAll.filter(m=>has(m.hostname,host)&&has(m.grp,grp)&&has(m.ip,ip)&&has(m.mac,mac)&&has(imgName(m.image_id),img)&&has(m.notes,notes)
    &&(!state||(state==='on'?m.online:state==='off'?!m.online:state==='registered'?m.registered:!m.registered))
    &&(!lic||(lic==='none'?!m.license_tail:lic==='error'?licErr(m):m.license_state===lic)));
}
function dvRender(){
  const rows=dvFiltered(), tb=document.querySelector('#devices tbody'); if(!tb)return;
  tb.innerHTML=rows.map(m=>`<tr class="${dvOpenId&&m.id===dvOpenId?'table-active':''}" ${m.registered?`${act('dvOpen',m.id)} style="cursor:pointer"`:''}>
      <td data-click="noop"><input class="form-check-input" type="checkbox" ${dvSel.has(dvKey(m))?'checked':''} data-change="dvToggle" data-args="${esc(JSON.stringify([dvKey(m)]))}"></td>
      <td>${m.hostname?esc(m.hostname):'<span class="mono">—</span>'} ${m.registered?'':'<span class="badge rounded-pill text-bg-warning">new</span>'}</td>
      <td class="mono">${esc(m.grp||'—')}</td><td class="mono">${esc(m.ip)}</td><td class="mono">${esc(m.mac)}</td>
      <td>${led(m.online)}</td>
      <td class="mono">${esc(imgName(m.image_id)||'—')}</td>
      <td class="mono" title="${esc(m.license_result||'')}">${licCell(m)}</td>
      <td style="white-space:normal">${esc(m.notes||'')}</td></tr>`).join('')
    ||'<tr><td colspan=9 class="mono">'+esc(_t('no_matching_machines','no matching machines'))+'</td></tr>';
  document.getElementById('dv_sel').textContent=_t('n_selected','{0} selected',[dvSel.size]);
  const all=document.getElementById('dv_all'); if(all)all.checked=rows.length>0&&rows.every(m=>dvSel.has(dvKey(m)));
}
function dvToggle(k,on){on?dvSel.add(k):dvSel.delete(k);document.getElementById('dv_sel').textContent=_t('n_selected','{0} selected',[dvSel.size]);}
function dvSelectAll(on){dvFiltered().forEach(m=>on?dvSel.add(dvKey(m)):dvSel.delete(dvKey(m)));dvRender();}
function dvMsg(t){say(document.getElementById('dv_msg'),t);}
const dvPicked=()=>dvAll.filter(m=>dvSel.has(dvKey(m)));
async function dvBulk(action){
  const reg=dvPicked().filter(m=>m.registered);
  if(!reg.length){toast(_t('select_registered_machines_first','Select registered machines first'),true);return;}
  let value='';
  if(action==='group'){value=v('dv_bulk_grp');if(value===GRP_NEW)value='';}
  if(action==='image')value=document.getElementById('dv_bulk_img').value;
  if(action==='delete'&&!await sure(_t('delete','Delete')+' '+reg.length+' '+_t('machine_s_their_dhcp_binding_and_license','machine(s)? Their DHCP binding and license key go too.')))return;
  try{const r=await j('/api/machines/bulk',mk({ids:reg.map(m=>m.id),action,value}));dvMsg('✓ '+action+': '+r.count+' machine(s)');
    if(action==='delete'){dvSel.clear();dvClose();}loadDevices();}
  catch(e){dvMsg('✗ '+e.message);}
}
async function dvRegister(){
  const macs=dvPicked().filter(m=>!m.registered).map(m=>m.mac);
  if(!macs.length){toast(_t('select_new_machines_not_registered_yet','Select NEW machines (not registered yet)'),true);return;}
  try{const r=await j('/api/machines/register-bulk',mk({macs,prefix:v('dv_prefix'),start:+v('dv_start')||1,digits:+document.getElementById('dv_digits').value}));
    dvMsg('✓ registered: '+r.registered.map(x=>x.hostname+' ('+x.mac+')').join(', ')+'\nReboot them to get their IP/name.');dvSel.clear();loadDevices();}
  catch(e){dvMsg('✗ '+e.message);}
}
async function dvImport(input){
  const f=input.files[0];input.value='';if(!f)return;
  try{const r=await fetch('/api/machines/import',{method:'POST',headers:{'content-type':'text/csv'},body:await f.text()});
    const t=await r.text();
    if(!r.ok){dvMsg('✗ import refused, nothing was written:\n'+t);return;}
    const o=JSON.parse(t);dvMsg('✓ import: '+o.added+' added, '+o.updated+' updated, '+o.keys+' license key(s) set');loadDevices();}
  catch(e){dvMsg('✗ '+e.message);}
}
async function dvAdd(){
  const mac=v('dv_add_mac'),ip=v('dv_add_ip')||null,hostname=v('dv_add_host')||null;
  if(!mac){toast(_t('enter_a_mac','Enter a MAC'),true);return;}
  if(hostname&&!hostOk(hostname)){dvMsg('✗ '+HOST_RULE);return;}
  try{await j('/api/machines',mk({mac,ip,hostname}));dvMsg('✓ added');['dv_add_mac','dv_add_ip','dv_add_host'].forEach(i=>document.getElementById(i).value='');loadDevices();}
  catch(e){dvMsg('✗ '+e.message);}
}
async function dvOpen(id){
  const box=document.getElementById('dv_detail'); if(!box)return;
  let d; try{d=await j('/api/machines/detail?id='+id);}catch(e){dvClose();return;}
  dvOpenId=id;
  const m=d.machine; m.license_key=d.license_key; // key is skip-serialized on machine; detail returns it separately
  const name=m.hostname||m.mac, who=esc(name), st=dvAll.find(x=>x.id===id)||{};
  const opt=dvImages.map(i=>`<option value="${i.id}" ${i.id===m.image_id?'selected':''}>${esc(i.name)}</option>`).join('');
  const lease=d.lease?esc(d.lease.ip||'—')+' · '+(d.lease.expires_in>0?'expires in '+Math.round(d.lease.expires_in/60)+' min':'expired'):'—';
  // What it boots is decided here, not on the PC (boot.rs): the automatic system of its group, or its own choice.
  const bt=d.boot||{entries:[]},auto=bt.entries.find(e=>e.auto);
  const bootOpt=`<option value="">${esc(_t('automatic','Automatic'))}${auto?': '+esc(auto.name):' ('+esc(_t('nothing_yet','nothing yet)'))}</option>`+bt.entries.map(e=>`<option value="${esc(e.chain)}"${e.chain===bt.choice?' selected':''}>${esc(e.name)}</option>`).join('');
  const nextOpt=NEXT_START.filter(([k])=>k!=='install'||bt.install).map(([k,t])=>`<option value="${esc(k)}"${bt.once&&bt.once.what===k?' selected':''}>${esc(t)}</option>`).join('');
  const nextNow=bt.once?'set: waits for its next start until '+new Date(bt.once.until*1000).toLocaleTimeString():'';
  box.hidden=false;
  const fld=(label,id,input)=>`<div><label class="form-label small mb-1" for="${id}">${label}</label>${input}</div>`;
  box.innerHTML=`<h2 class="h5 mb-3">${who} ${led(st.online)}</h2>
    <div class="d-flex flex-wrap gap-2 align-items-end">
      ${fld('Hostname','dd_host',`<input class="form-control form-control-sm" id="dd_host" value="${esc(m.hostname||'')}" size="12" maxlength="15">`)}
      ${fld('MAC','dd_mac',`<input class="form-control form-control-sm" id="dd_mac" value="${esc(m.mac)}" size="17">`)}
      ${fld('Fixed IP','dd_ip',`<input class="form-control form-control-sm" id="dd_ip" value="${esc(m.ip||'')}" size="12" placeholder="(none)">`)}
      ${fld('Group','dd_grp',`<select class="form-select form-select-sm" id="dd_grp" data-change="grpNew">${grpOpts(m.grp||'',_t('no_group','(no group)'),true)}</select>`)}
      ${fld('Default image','dd_img',`<select class="form-select form-select-sm" id="dd_img"><option value="">(${esc(_t('global_default','global default)'))}</option>${opt}</select>`)}
      ${bt.menu===false?fld('Boots','dd_boot',`<select class="form-select form-select-sm" id="dd_boot" title="${esc(_t('no_boot_menu_on_the_pcs_settings_it_boot','no boot menu on the PCs (Settings): it boots what is chosen here'))}">${bootOpt}</select>`):''}
      <div class="flex-grow-1" style="min-width:180px"><label class="form-label small mb-1" for="dd_notes">${esc(_t('notes','Notes'))}</label><input class="form-control form-control-sm" id="dd_notes" value="${esc(m.notes||'')}" maxlength="200"></div>
    </div>
    <div class="d-flex flex-wrap gap-2 align-items-center mt-2">
      <button class="btn btn-sm btn-primary" ${act('dvSave',id)}>${esc(_t('save','Save'))}</button>
      <button class="btn btn-sm btn-outline-secondary" data-perm="wake" ${act('wake',m.mac)}>${esc(_t('wake','Wake'))}</button>
      <button class="btn btn-sm btn-outline-secondary" ${act('setKey',id,name)}>${esc(_t('license_key','License key'))}</button>
      ${m.license_state==='sent'?`<button class="btn btn-sm btn-outline-secondary" ${act('rearmKey',id,name)}>${esc(_t('re_arm_key','Re-arm key'))}</button>`:''}
      <button class="btn btn-sm btn-outline-danger" ${act('dvDelete',id,name)}>${esc(_t('delete','Delete'))}</button>
      <button class="btn btn-sm btn-outline-secondary" ${act('dvClose')}>${esc(_t('close','Close'))}</button>
      <span id="dd_msg" class="msg"></span>
    </div>
    ${bt.menu===false?`<div class="d-flex flex-wrap gap-2 align-items-end mt-2" data-owner>
      ${fld('Its next start only','dd_next',`<select class="form-select form-select-sm" id="dd_next" title="once, at the PC's next start; dropped if it does not start within the hour">${nextOpt}</select>`)}
      <button class="btn btn-sm btn-outline-secondary" ${act('dvNext',id)}>${esc(_t('set','Set'))}</button>
      <span class="small text-body-secondary">${esc(nextNow)}</span>
    </div>`:''}
    <table class="table table-sm align-middle mt-3 mb-0"><tbody>
      ${bt.menu===false?`<tr><td class="mono">${esc(_t('boots_now','Boots now'))}</td><td class="mono">${esc(bt.boots||'nothing: no system is selected for it')}${bt.work?' ('+esc(_t('work_started_for_it_this_comes_before_it','work started for it: this comes before its own choice)')):''}</td></tr>`:''}
      <tr><td class="mono">${esc(_t('lease','Lease'))}</td><td class="mono">${lease}</td></tr>
      ${st.metrics?`<tr><td class="mono">${esc(_t('health','Health'))}</td><td class="mono" style="white-space:pre-line">${esc(mxText(st.metrics))}</td></tr>`:''}
      ${st.agent_since?`<tr><td class="mono">${esc(_t('up','Up'))}</td><td class="mono">${upFor(st.agent_since)} (agent connected ${new Date(st.agent_since*1000).toLocaleString()})</td></tr>`:''}
      ${st.traffic?`<tr><td class="mono">${esc(_t('traffic','Traffic'))}</td><td class="mono">${esc(trText(st.traffic))}</td></tr>`:''}
      <tr><td class="mono">${esc(_t('license','License'))}</td><td class="mono" style="white-space:normal">${licCell(m,true)}</td></tr>
      <tr><td class="mono">${esc(_t('remote_key','Remote key'))}</td><td class="mono" style="white-space:normal">${!d.agent_key?'— '+esc(_t('none_yet_its_next_windows_boot_gets_one','none yet: its next Windows boot gets one'))
        :d.agent_key.delivered?'handed over '+new Date(d.agent_key.delivered*1000).toLocaleString():esc(_t('new_key_waiting_for_its_next_boot','new key waiting for its next boot'))}
        <button class="btn btn-sm btn-outline-secondary ms-2" ${act('rekey',m.mac,name)} data-owner title="${esc(_t('a_new_key_handed_to_the_machine_at_its_n','a new key, handed to the machine at its next boot — when it lost its key (new disk) or the old one may have leaked'))}">Re-issue</button></td></tr>
      <tr><td class="mono">${esc(_t('driver_packages','Driver packages'))}</td><td class="mono">${d.drivers.length?esc(d.drivers.join(', ')):'—'}</td></tr>
      <tr><td class="mono">${esc(_t('hardware','Hardware'))} (${d.hwids.length})</td><td class="mono" style="white-space:normal">${d.hwids.length
        ?`<details><summary>${esc(_t('ids_its_stage_reported_at_the_last_boot','IDs its stage reported at the last boot'))}</summary>${d.hwids.map(esc).join('<br>')}</details>`
        :'— ('+esc(_t('no_windows_boot_since_this_was_added','no Windows boot since this was added)'))}</td></tr>
    </tbody></table>
    <h3 class="h6 mt-3">${esc(_t('disks','Disks'))}</h3><div id="dd_disks" class="msg">…</div>`;
  dvRender();
  dvDisks(m.mac,name);
}
// The machine's local disks as its stage reported them (disks.rs): which one is the Broom disk, pick another one
// (erased at the next boot), hide the others from the guest.
async function dvDisks(mac,name){const el=document.getElementById('dd_disks');if(!el)return;
  let k;try{k=await j('/api/disks?mac='+encodeURIComponent(mac));}catch(e){el.textContent='✗ '+e.message;return;}
  const hide=k.hide==null?'':k.hide?'1':'0';
  const rows=k.disks.map(d=>{const label=`${d.dev} ${gbs(d.size)} ${d.model}`.trim();
    const role=d.broom?'<span class="badge text-bg-primary">'+esc(_t('broom_disk','Broom disk'))+'</span>'
      :k.broom===d.id?'<span class="badge text-bg-warning" title="'+esc(_t('erased_and_set_up_at_the_next_boot','erased and set up at the next boot'))+'">'+esc(_t('broom_disk_at_next_boot','Broom disk at next boot'))+'</span>'
      :`<button class="btn btn-sm btn-outline-danger" ${act('dvBroomDisk',mac,d.id,label,name)} title="${esc(_t('erase_it_at_the_next_boot_and_keep_windo','erase it at the next boot and keep Windows there instead'))}">${esc(_t('use_as_broom_disk','Use as Broom disk'))}</button>`;
    return `<tr><td class="mono">${esc(d.dev)}</td><td class="mono">${gbs(d.size)}</td><td>${esc(d.model||'—')}</td><td class="mono small">${esc(d.id)}</td><td>${role}</td></tr>`;}).join('');
  el.innerHTML=`<div class="d-flex flex-wrap gap-2 align-items-center mb-2"><label class="small" for="dd_hide">${esc(_t('other_disks','Other disks'))}</label>
      <select class="form-select form-select-sm w-auto" id="dd_hide" data-change="dvHide" data-args="${esc(JSON.stringify([mac]))}">
        <option value="" ${hide===''?'selected':''}>${esc(_t('as_its_group','as its group'))} (${k.group_hide?'hidden':'visible'})</option>
        <option value="1" ${hide==='1'?'selected':''}>${esc(_t('hidden_from_the_guest','hidden from the guest'))}</option>
        <option value="0" ${hide==='0'?'selected':''}>visible</option></select>
      <span class="small text-body-secondary">hidden = offline in Windows, gone on a Linux image; applies from the next boot</span><span id="dk_msg" class="msg"></span></div>
    ${rows?`<table class="table table-sm align-middle mb-0"><thead><tr><th>${esc(_t('disk','Disk'))}</th><th>${esc(_t('size','Size'))}</th><th>${esc(_t('model','Model'))}</th><th>${esc(_t('id','Id'))}</th><th></th></tr></thead><tbody>${rows}</tbody></table>
      <div class="small text-body-secondary mt-1">reported ${new Date(k.seen*1000).toLocaleString()} (Windows boots)</div>`
      :'<span class="mono">— '+esc(_t('not_reported_yet_boot_windows_on_it_once','not reported yet (boot Windows on it once)'))+'</span>'}`;}
async function rekey(mac,name){
  if(!await sure(_t('new_remote_key_for_its_agent_is_refused','New Remote key for {0}? Its agent is refused until its next boot brings the new key.',[name])))return;
  try{await j('/api/vnc/rekey',mk({mac}));toast(_t('new_key','New key:')+' '+name+' '+_t('gets_it_at_its_next_boot','gets it at its next boot'));if(dvOpenId)dvOpen(dvOpenId);}catch(e){toast(e.message,true);}}
async function dvHide(mac,el){const m=document.getElementById('dk_msg');
  try{await j('/api/disks/hide',mk({mac,hide:el.value===''?null:el.value==='1'}));say(m,' ✓ saved');}catch(e){say(m,' ✗ '+e.message);}}
async function dvBroomDisk(mac,id,label,name){
  const t=await ask(_t('erase_a_disk','Erase a disk'),_t('at_its_next_boot_erases_and_keeps_window','At its next boot {0} ERASES {1} and keeps Windows there; its current Broom disk loses its Broom partitions (only Broom\'s own files are on it). Type the machine name to confirm.',[name,label]),'');
  if(t==null)return;
  if(t.trim()!==name){toast(_t('name_does_not_match_nothing_changed','Name does not match — nothing changed'),true);return;}
  try{await j('/api/disks/broom',mk({mac,id}));toast(_t('set_2','Set:')+' '+label+' '+_t('becomes_the_broom_disk_at_the_next_boot','becomes the Broom disk at the next boot'));dvDisks(mac,name);}
  catch(e){toast(e.message,true);}}
function dvClose(){dvOpenId=null;const b=document.getElementById('dv_detail');if(b)b.hidden=true;dvRender();}
async function dvSave(id){
  const img=document.getElementById('dd_img').value, msg=document.getElementById('dd_msg');
  const body={id,mac:v('dd_mac'),ip:v('dd_ip')||null,hostname:v('dd_host')||null,grp:(v('dd_grp')===GRP_NEW?'':v('dd_grp'))||null,notes:v('dd_notes')||null,image_id:img?+img:null};
  if(body.hostname&&!hostOk(body.hostname)){say(msg,' ✗ '+HOST_RULE);return;}
  try{await j('/api/machines/update',mk(body));
    // After the update: a new group changes what it can boot (a choice that is not for it is refused, and said).
    const boot=document.getElementById('dd_boot');if(boot)await j('/api/machines/boot',mk({id,chain:boot.value||null}));
    say(msg,' ✓ saved');loadDevices();}
  catch(e){say(msg,' ✗ '+e.message);}
}
