// ---- devices (devices.rs): full machine management; the Machines page stays the quick dashboard ----
let dvAll=[], dvImages=[], dvSel=new Set(), dvPending=null, dvOpenId=null;
const dvKey=m=>m.mac;   // selection key (new machines have no id yet)
const imgName=id=>(dvImages.find(i=>i.id===id)||{}).name||'';
async function loadDevices(){
  [dvAll,dvImages]=await Promise.all([j('/api/status'),j('/api/images')]);
  await loadGroupNames();grpFill('dv_bulk_grp','(no group)',true);
  const bi=document.getElementById('dv_bulk_img');
  if(bi)bi.innerHTML='<option value="">(global default image)</option>'+dvImages.map(i=>`<option value="${i.id}">${esc(i.name)}</option>`).join('');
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
    ||'<tr><td colspan=9 class="mono">no matching machines</td></tr>';
  document.getElementById('dv_sel').textContent=dvSel.size+' selected';
  const all=document.getElementById('dv_all'); if(all)all.checked=rows.length>0&&rows.every(m=>dvSel.has(dvKey(m)));
}
function dvToggle(k,on){on?dvSel.add(k):dvSel.delete(k);document.getElementById('dv_sel').textContent=dvSel.size+' selected';}
function dvSelectAll(on){dvFiltered().forEach(m=>on?dvSel.add(dvKey(m)):dvSel.delete(dvKey(m)));dvRender();}
function dvMsg(t){say(document.getElementById('dv_msg'),t);}
const dvPicked=()=>dvAll.filter(m=>dvSel.has(dvKey(m)));
async function dvBulk(action){
  const reg=dvPicked().filter(m=>m.registered);
  if(!reg.length){toast('Select registered machines first',true);return;}
  let value='';
  if(action==='group'){value=v('dv_bulk_grp');if(value===GRP_NEW)value='';}
  if(action==='image')value=document.getElementById('dv_bulk_img').value;
  if(action==='delete'&&!await sure('Delete '+reg.length+' machine(s)? Their DHCP binding and license key go too.'))return;
  try{const r=await j('/api/machines/bulk',mk({ids:reg.map(m=>m.id),action,value}));dvMsg('✓ '+action+': '+r.count+' machine(s)');
    if(action==='delete'){dvSel.clear();dvClose();}loadDevices();}
  catch(e){dvMsg('✗ '+e.message);}
}
async function dvRegister(){
  const macs=dvPicked().filter(m=>!m.registered).map(m=>m.mac);
  if(!macs.length){toast('Select NEW machines (not registered yet)',true);return;}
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
  if(!mac){toast('Enter a MAC',true);return;}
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
  const bootOpt=`<option value="">Automatic${auto?': '+esc(auto.name):' (nothing yet)'}</option>`+bt.entries.map(e=>`<option value="${esc(e.chain)}"${e.chain===bt.choice?' selected':''}>${esc(e.name)}</option>`).join('');
  const nextOpt=NEXT_START.filter(([k])=>k!=='install'||bt.install).map(([k,t])=>`<option value="${esc(k)}"${bt.once&&bt.once.what===k?' selected':''}>${esc(t)}</option>`).join('');
  const nextNow=bt.once?'set: waits for its next start until '+new Date(bt.once.until*1000).toLocaleTimeString():'';
  box.hidden=false;
  const fld=(label,id,input)=>`<div><label class="form-label small mb-1" for="${id}">${label}</label>${input}</div>`;
  box.innerHTML=`<h2 class="h5 mb-3">${who} ${led(st.online)}</h2>
    <div class="d-flex flex-wrap gap-2 align-items-end">
      ${fld('Hostname','dd_host',`<input class="form-control form-control-sm" id="dd_host" value="${esc(m.hostname||'')}" size="12" maxlength="15">`)}
      ${fld('MAC','dd_mac',`<input class="form-control form-control-sm" id="dd_mac" value="${esc(m.mac)}" size="17">`)}
      ${fld('Fixed IP','dd_ip',`<input class="form-control form-control-sm" id="dd_ip" value="${esc(m.ip||'')}" size="12" placeholder="(none)">`)}
      ${fld('Group','dd_grp',`<select class="form-select form-select-sm" id="dd_grp" data-change="grpNew">${grpOpts(m.grp||'','(no group)',true)}</select>`)}
      ${fld('Default image','dd_img',`<select class="form-select form-select-sm" id="dd_img"><option value="">(global default)</option>${opt}</select>`)}
      ${bt.menu===false?fld('Boots','dd_boot',`<select class="form-select form-select-sm" id="dd_boot" title="no boot menu on the PCs (Settings): it boots what is chosen here">${bootOpt}</select>`):''}
      <div class="flex-grow-1" style="min-width:180px"><label class="form-label small mb-1" for="dd_notes">Notes</label><input class="form-control form-control-sm" id="dd_notes" value="${esc(m.notes||'')}" maxlength="200"></div>
    </div>
    <div class="d-flex flex-wrap gap-2 align-items-center mt-2">
      <button class="btn btn-sm btn-primary" ${act('dvSave',id)}>Save</button>
      <button class="btn btn-sm btn-outline-secondary" data-perm="wake" ${act('wake',m.mac)}>Wake</button>
      <button class="btn btn-sm btn-outline-secondary" ${act('setKey',id,name)}>License key</button>
      ${m.license_state==='sent'?`<button class="btn btn-sm btn-outline-secondary" ${act('rearmKey',id,name)}>Re-arm key</button>`:''}
      <button class="btn btn-sm btn-outline-danger" ${act('dvDelete',id,name)}>Delete</button>
      <button class="btn btn-sm btn-outline-secondary" ${act('dvClose')}>Close</button>
      <span id="dd_msg" class="msg"></span>
    </div>
    ${bt.menu===false?`<div class="d-flex flex-wrap gap-2 align-items-end mt-2" data-owner>
      ${fld('Its next start only','dd_next',`<select class="form-select form-select-sm" id="dd_next" title="once, at the PC's next start; dropped if it does not start within the hour">${nextOpt}</select>`)}
      <button class="btn btn-sm btn-outline-secondary" ${act('dvNext',id)}>Set</button>
      <span class="small text-body-secondary">${esc(nextNow)}</span>
    </div>`:''}
    <table class="table table-sm align-middle mt-3 mb-0"><tbody>
      ${bt.menu===false?`<tr><td class="mono">Boots now</td><td class="mono">${esc(bt.boots||'nothing: no system is selected for it')}${bt.work?' (work started for it: this comes before its own choice)':''}</td></tr>`:''}
      <tr><td class="mono">Lease</td><td class="mono">${lease}</td></tr>
      ${st.metrics?`<tr><td class="mono">Health</td><td class="mono" style="white-space:pre-line">${esc(mxText(st.metrics))}</td></tr>`:''}
      ${st.agent_since?`<tr><td class="mono">Up</td><td class="mono">${upFor(st.agent_since)} (agent connected ${new Date(st.agent_since*1000).toLocaleString()})</td></tr>`:''}
      ${st.traffic?`<tr><td class="mono">Traffic</td><td class="mono">${esc(trText(st.traffic))}</td></tr>`:''}
      <tr><td class="mono">License</td><td class="mono" style="white-space:normal">${licCell(m,true)}</td></tr>
      <tr><td class="mono">Remote key</td><td class="mono" style="white-space:normal">${!d.agent_key?'— none yet: its next Windows boot gets one'
        :d.agent_key.delivered?'handed over '+new Date(d.agent_key.delivered*1000).toLocaleString():'new key waiting for its next boot'}
        <button class="btn btn-sm btn-outline-secondary ms-2" ${act('rekey',m.mac,name)} data-owner title="a new key, handed to the machine at its next boot — when it lost its key (new disk) or the old one may have leaked">Re-issue</button></td></tr>
      <tr><td class="mono">Driver packages</td><td class="mono">${d.drivers.length?esc(d.drivers.join(', ')):'—'}</td></tr>
      <tr><td class="mono">Hardware (${d.hwids.length})</td><td class="mono" style="white-space:normal">${d.hwids.length
        ?`<details><summary>IDs its stage reported at the last boot</summary>${d.hwids.map(esc).join('<br>')}</details>`
        :'— (no Windows boot since this was added)'}</td></tr>
    </tbody></table>
    <h3 class="h6 mt-3">Disks</h3><div id="dd_disks" class="msg">…</div>`;
  dvRender();
  dvDisks(m.mac,name);
}
// The machine's local disks as its stage reported them (disks.rs): which one is the Broom disk, pick another one
// (erased at the next boot), hide the others from the guest.
async function dvDisks(mac,name){const el=document.getElementById('dd_disks');if(!el)return;
  let k;try{k=await j('/api/disks?mac='+encodeURIComponent(mac));}catch(e){el.textContent='✗ '+e.message;return;}
  const hide=k.hide==null?'':k.hide?'1':'0';
  const rows=k.disks.map(d=>{const label=`${d.dev} ${gbs(d.size)} ${d.model}`.trim();
    const role=d.broom?'<span class="badge text-bg-primary">Broom disk</span>'
      :k.broom===d.id?'<span class="badge text-bg-warning" title="erased and set up at the next boot">Broom disk at next boot</span>'
      :`<button class="btn btn-sm btn-outline-danger" ${act('dvBroomDisk',mac,d.id,label,name)} title="erase it at the next boot and keep Windows there instead">Use as Broom disk</button>`;
    return `<tr><td class="mono">${esc(d.dev)}</td><td class="mono">${gbs(d.size)}</td><td>${esc(d.model||'—')}</td><td class="mono small">${esc(d.id)}</td><td>${role}</td></tr>`;}).join('');
  el.innerHTML=`<div class="d-flex flex-wrap gap-2 align-items-center mb-2"><label class="small" for="dd_hide">Other disks</label>
      <select class="form-select form-select-sm w-auto" id="dd_hide" data-change="dvHide" data-args="${esc(JSON.stringify([mac]))}">
        <option value="" ${hide===''?'selected':''}>as its group (${k.group_hide?'hidden':'visible'})</option>
        <option value="1" ${hide==='1'?'selected':''}>hidden from the guest</option>
        <option value="0" ${hide==='0'?'selected':''}>visible</option></select>
      <span class="small text-body-secondary">hidden = offline in Windows, gone on a Linux image; applies from the next boot</span><span id="dk_msg" class="msg"></span></div>
    ${rows?`<table class="table table-sm align-middle mb-0"><thead><tr><th>Disk</th><th>Size</th><th>Model</th><th>Id</th><th></th></tr></thead><tbody>${rows}</tbody></table>
      <div class="small text-body-secondary mt-1">reported ${new Date(k.seen*1000).toLocaleString()} (Windows boots)</div>`
      :'<span class="mono">— not reported yet (boot Windows on it once)</span>'}`;}
async function rekey(mac,name){
  if(!await sure(`New Remote key for ${name}? Its agent is refused until its next boot brings the new key.`))return;
  try{await j('/api/vnc/rekey',mk({mac}));toast('New key: '+name+' gets it at its next boot');if(dvOpenId)dvOpen(dvOpenId);}catch(e){toast(e.message,true);}}
async function dvHide(mac,el){const m=document.getElementById('dk_msg');
  try{await j('/api/disks/hide',mk({mac,hide:el.value===''?null:el.value==='1'}));say(m,' ✓ saved');}catch(e){say(m,' ✗ '+e.message);}}
async function dvBroomDisk(mac,id,label,name){
  const t=await ask('Erase a disk',`At its next boot ${name} ERASES ${label} and keeps Windows there; its current Broom disk loses its Broom partitions (only Broom's own files are on it). Type the machine name to confirm.`,'');
  if(t==null)return;
  if(t.trim()!==name){toast('Name does not match — nothing changed',true);return;}
  try{await j('/api/disks/broom',mk({mac,id}));toast('Set: '+label+' becomes the Broom disk at the next boot');dvDisks(mac,name);}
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
