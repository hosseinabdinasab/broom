// ---- Diagnostics (diag.rs): a PC's hardware tested at its next start; its report grows here as the PC sends it ----
let dgD=null,dgOpenId=null,dgEv=[],dgTimer=null,dgMs=[];
const dgPicked=new Set();  // the PCs ticked for a check of several
const DG_TEST={ram:'RAM',cpu:'CPU',gpu:'Graphics card',net:'Network'};
const dgWhen=t=>t?new Date(t*1000).toLocaleString():'—';
const dgBadge=r=>{const silent=r.state==='running'&&r.last&&dgD.now-r.last>dgD.silent_s;
  const [c,t]=r.state==='waiting'?['secondary','waiting for the PC to start']:r.state==='running'?(silent?['danger','no word for '+Math.round((dgD.now-r.last)/60)+' min']:['primary','running']):
    r.state==='cancelled'?(r.until&&!r.started?['warning','did not start']:['secondary','cancelled']):r.state==='failed'?['danger','stopped']:['success','finished'];
  return `<span class="badge text-bg-${esc(c)}">${esc(t)}</span>`;};
const dgResult=r=>r.result?`<span class="badge text-bg-${esc({pass:'success',fail:'danger',warn:'warning'}[r.result]||'secondary')}">${esc(r.result.toUpperCase())}</span> ${esc(r.summary||'')}`:esc(r.summary||(r.at&&r.state==='running'?'now: '+r.at:''));
async function loadDiag(){
  let st;[dgD,st]=await Promise.all([j('/api/diag'),j('/api/status').catch(()=>[])]);
  const E=id=>document.getElementById(id);if(!E('dg_pc'))return;
  const fill=(e,h)=>{if(document.activeElement!==e&&e.dataset.h!==h){const keep=e.value;e.innerHTML=h;e.dataset.h=h;if([...e.options].some(o=>o.value===keep))e.value=keep;}};
  const ms=(Array.isArray(st)?st:[]).filter(m=>m.registered&&m.id!=null);
  fill(E('dg_pc'),ms.map(m=>`<option value="${esc(m.id)}">${esc(m.hostname||m.mac)}${m.grp?' · group '+esc(m.grp):''} · ${m.online?'on':'off'}</option>`).join('')||'<option value="">'+esc(_t('no_machine_registered_yet','no machine registered yet'))+'</option>');
  fill(E('dg_min'),dgD.profiles.map(p=>`<option value="${esc(p.minutes)}"${p.name==='standard'?' selected':''}>${esc(p.minutes)} minutes (${esc(p.name)})</option>`).join(''));
  if(!E('dg_tests').dataset.h){E('dg_tests').dataset.h='1';E('dg_tests').innerHTML=dgD.tests.map(t=>`<div class="form-check mb-0"><input class="form-check-input" type="checkbox" id="dg_t_${esc(t)}" value="${esc(t)}" checked><label class="form-check-label" for="dg_t_${esc(t)}">${esc(DG_TEST[t]||t)}</label></div>`).join('');}
  fill(E('dg_golden'),'<option value="">(none)</option>'+dgD.goldens.map(g=>`<option value="${esc(g.name)}"${g.name===dgD.golden?' selected':''}>${esc(g.name)}${g.groups.length?' · also boots groups '+esc(g.groups.join(', ')):''}</option>`).join(''));
  E('dg_golden_txt').textContent=dgD.golden||_t('none_chosen_yet','none chosen yet');
  E('dg_cmd').textContent=_t('curl_fss_http','curl -fsS http://')+dgD.server+_t('broom_diag_sh_sudo_sh','/broom-diag.sh | sudo sh');
  dgMs=ms;E('dg_wait').textContent=Math.round(dgD.batch_wait_s/60);dgPickDraw();
  const on=m=>ms.find(x=>x.id===m)||{};
  const deg=x=>x==null?'':Math.round(x)+' °C';
  const row=r=>{const act_=r.state==='waiting'||r.state==='running',m=on(r.machine);
    return `<tr${r.id===dgOpenId?' class="table-active"':''}><td class="mono text-nowrap">${esc(dgWhen(r.started||r.created))}</td><td>${esc(r.name)}</td><td>${dgBadge(r)}</td><td class="text-wrap text-break small">${dgResult(r)}</td>
      <td class="mono text-end">${esc(deg(r.cpu_peak))}</td><td class="mono text-end">${esc(deg(r.gpu_peak))}</td>
      <td class="text-nowrap text-end">${r.state==='waiting'?`<button class="btn btn-sm btn-outline-primary" data-perm="power" ${act('dgPower',r.name,m.online?'restart':'on',m.mac,r.machine)}>${m.online?esc(_t('restart_it_now','Restart it now')):esc(_t('turn_it_on','Turn it on'))}</button> `:''}
        <button class="btn btn-sm btn-outline-secondary" ${act('dgOpen',r.id)}>${esc(_t('report','Report'))}</button>
        <a class="btn btn-sm btn-outline-secondary" href="/api/diag/log?id=${esc(r.id)}">${esc(_t('download','Download'))}</a>
        ${act_?`<button class="btn btn-sm btn-outline-danger" data-owner ${act('dgCancel',r.id,r.name)}>${esc(_t('cancel','Cancel'))}</button>`:`<button class="btn btn-sm btn-outline-danger" data-owner ${act('dgDelete',r.id,r.name)}>${esc(_t('delete','Delete'))}</button>`}</td></tr>`;};
  // A check of several PCs: one line saying how it went, then its PCs by name.
  const seen=new Set(),rows=[];
  for(const r of dgD.runs){
    if(!r.batch){rows.push(row(r));continue;}
    if(seen.has(r.batch))continue;seen.add(r.batch);
    const rs=dgD.runs.filter(x=>x.batch===r.batch).sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
    const going=rs.filter(x=>x.state==='waiting'||x.state==='running').length;
    rows.push(`<tr class="table-secondary"><td colspan="6"><strong>${esc(_t('check_of','Check of'))} ${esc(rs.length)} ${rs.length===1?'PC':'PCs'}</strong> <span class="small">${esc(dgWhen(r.created))} - ${esc(r.minutes)} min - ${esc(dgTally(rs))}</span></td>
      <td class="text-nowrap text-end">${going?`<button class="btn btn-sm btn-outline-danger" data-owner ${act('dgBatchEnd',r.batch,'cancel')}>${esc(_t('cancel_all','Cancel all'))}</button>`:`<button class="btn btn-sm btn-outline-danger" data-owner ${act('dgBatchEnd',r.batch,'delete')}>${esc(_t('delete_all','Delete all'))}</button>`}</td></tr>`,...rs.map(row));
  }
  document.querySelector('#dg_runs tbody').innerHTML=rows.join('')||'<tr><td colspan="7" class="mono">'+esc(_t('no_run_yet','no run yet'))+'</td></tr>';
  if(dgOpenId)await dgMore();
  clearTimeout(dgTimer);
  if(pageFromPath()==='diagnostics'&&dgD.runs.some(r=>r.state==='waiting'||r.state==='running'))dgTimer=setTimeout(()=>loadDiag().catch(()=>{}),4000);
}
async function dgStart(){const tests=[...document.querySelectorAll('#dg_tests input:checked')].map(e=>e.value);
  await post('/api/diag/start',{machine:+v('dg_pc'),minutes:+v('dg_min'),tests,after:v('dg_after')},'dg_msg',r=>{dgOpenId=r.id;dgEv=[];return 'started: restart the PC (or turn it on) to begin';},loadDiag);}
const dgGolden=()=>post('/api/diag/golden',{name:v('dg_golden')},'dg_msg',()=>'saved',loadDiag);
// How a check of several PCs went, in words: "6 passed, 1 warning, 1 failed, 1 did not start".
function dgTally(rs){const n={},add=k=>{n[k]=(n[k]||0)+1;};
  for(const r of rs)add(r.state==='waiting'?'waiting for the PC to start':r.state==='running'?(r.last&&dgD.now-r.last>dgD.silent_s?'no word':'running'):
    r.result==='pass'?'passed':r.result==='warn'?'warning':r.result==='fail'||r.state==='failed'?'FAILED':r.until&&!r.started?'did not start':r.state==='cancelled'?'cancelled':'no verdict');
  return ['FAILED','no word','warning','did not start','no verdict','cancelled','running','waiting for the PC to start','passed'].filter(k=>n[k]).map(k=>n[k]+' '+k).join(', ');}
// The PCs to check together: a box per PC under its group, the group's own box ticking all of them.
function dgPickDraw(){const box=document.getElementById('dg_pick');if(!box)return;
  for(const id of [...dgPicked])if(!dgMs.some(m=>m.id===id))dgPicked.delete(id);
  const groups=[...new Set(dgMs.map(m=>m.grp||''))].sort();
  const h=groups.map((g,i)=>{const ms=dgMs.filter(m=>(m.grp||'')===g),all=ms.every(m=>dgPicked.has(m.id));
    return `<div class="mb-2"><div class="form-check mb-1"><input class="form-check-input" type="checkbox" id="dg_g_${esc(i)}" data-change="dgPickGroup" data-args="${esc(JSON.stringify([g]))}"${all?' checked':''}><label class="form-check-label fw-semibold" for="dg_g_${esc(i)}">${esc(g||'no group')}</label> <span class="small text-body-secondary">${esc(ms.filter(m=>!m.online).length)} off, ${esc(ms.filter(m=>m.online).length)} on</span></div>
      <div class="d-flex flex-wrap gap-3 ps-4">${ms.map(m=>`<div class="form-check mb-0"><input class="form-check-input" type="checkbox" id="dg_p_${esc(m.id)}" data-change="dgPickOne" data-args="${esc(JSON.stringify([m.id]))}"${dgPicked.has(m.id)?' checked':''}><label class="form-check-label${m.online?' text-body-secondary':''}" for="dg_p_${esc(m.id)}">${esc(m.hostname||m.mac)}${m.online?' (on)':''}</label></div>`).join('')}</div></div>`;}).join('')||'<span class="mono">'+esc(_t('no_machine_registered_yet','no machine registered yet'))+'</span>';
  if(box.dataset.h!==h&&!box.contains(document.activeElement)){box.innerHTML=h;box.dataset.h=h;}
  const pick=dgMs.filter(m=>dgPicked.has(m.id)),off=pick.filter(m=>!m.online).length,onN=pick.length-off;
  document.getElementById('dg_pick_sum').textContent=pick.length?pick.length+' ticked: '+off+' '+_t('off_woken_and_tested','off (woken and tested)')+(onN?', '+onN+' '+_t('on_skipped','on (skipped)'):''):_t('none_ticked','none ticked');
  const w=document.getElementById('dg_power');w.hidden=off<2;w.textContent=dgPowerText(off);
  document.getElementById('dg_batch_btn').disabled=!off;}
const dgPowerText=n=>'Power: '+n+' PCs will run at full CPU and graphics-card load at the same time. Make sure the circuits they are on (and the UPS or generator behind them) can carry that, or check fewer PCs at a time.';
function dgPickOne(id,el){if(el.checked)dgPicked.add(id);else dgPicked.delete(id);dgPickDraw();}
function dgPickGroup(g,el){for(const m of dgMs)if((m.grp||'')===g){if(el.checked)dgPicked.add(m.id);else dgPicked.delete(m.id);}document.getElementById('dg_pick').dataset.h='';dgPickDraw();}
function dgPickNone(){dgPicked.clear();document.getElementById('dg_pick').dataset.h='';dgPickDraw();}
async function dgBatch(){const tests=[...document.querySelectorAll('#dg_tests input:checked')].map(e=>e.value);
  const pick=dgMs.filter(m=>dgPicked.has(m.id)),off=pick.filter(m=>!m.online).length;if(!off)return;
  if(!await sure(_t('wake_and_test','Wake and test')+' '+off+(off===1?' PC':' PCs')+' '+_t('now_2','now (')+v('dg_min')+' '+_t('minutes_of_load_each','minutes of load each)?')+' '+(off>1?dgPowerText(off)+' ':'')+_t('pcs_that_are_on_are_skipped','PCs that are on are skipped.')))return;
  await post('/api/diag/batch',{machines:pick.map(m=>m.id),minutes:+v('dg_min'),tests,after:v('dg_after')},'dg_bmsg',r=>{dgPicked.clear();document.getElementById('dg_pick').dataset.h='';
    return r.started.length+' started and woken'+(r.skipped.length?'; skipped: '+r.skipped.map(x=>x.name+' ('+x.why+')').join(', '):'');},loadDiag);}
async function dgBatchEnd(batch,what){const rs=dgD.runs.filter(r=>r.batch===batch&&((r.state==='waiting'||r.state==='running')===(what==='cancel')));
  if(!await sure(what==='cancel'?_t('cancel_the_check_for_the','Cancel the check for the')+' '+rs.length+' '+_t('pcs_still_waiting_or_in_the_tests_each_s','PCs still waiting or in the tests? Each stops within seconds and restarts (or turns off, as the check was set). What they reported so far is kept.'):_t('delete_this_check','Delete this check:')+' '+rs.length+' '+_t('runs_and_their_reports','runs and their reports?')))return;
  for(const r of rs){try{await j('/api/diag/'+what,mk({id:r.id}));if(what==='delete'&&dgOpenId===r.id){dgOpenId=null;document.getElementById('dg_report').innerHTML='';}}catch(e){toast(r.name+': '+e.message,true);}}
  loadDiag();}
async function dgPower(name,what,mac,id){try{if(what==='on')await j('/api/wake',mk({mac}));else{const r=await j('/api/power',mk({action:'restart',ids:[id],delay:0,msg:''})),x=r.results[0];if(x&&!x.ok)throw new Error(x.msg||_t('not_restarted','not restarted'));}
  toast(name+': '+(what==='on'?_t('wake_sent','wake sent'):_t('restart_sent','restart sent')));}catch(e){toast(e.message,true);}}
async function dgCancel(id,name){if(!await sure(_t('cancel_the_run_for','Cancel the run for')+' '+name+_t('a_pc_in_the_tests_stops_within_seconds_a','? A PC in the tests stops within seconds and restarts (or turns off, as the run was set); its next start is its normal boot. What it reported so far is kept.')))return;try{await j('/api/diag/cancel',mk({id}));}catch(e){toast(e.message,true);}loadDiag();}
async function dgDelete(id,name){if(!await sure(_t('delete_this_run_of','Delete this run of')+' '+name+' '+_t('and_its_report','and its report?')))return;try{await j('/api/diag/delete',mk({id}));if(dgOpenId===id){dgOpenId=null;document.getElementById('dg_report').innerHTML='';}}catch(e){toast(e.message,true);}loadDiag();}
function dgOpen(id){dgOpenId=id;dgEv=[];loadDiag();}
// The events it does not have yet, then the report drawn from all of them.
async function dgMore(){
  let d;try{do{d=await j('/api/diag/run?id='+dgOpenId+'&from='+dgEv.length);dgEv.push(...d.events);}while(d.events.length&&dgEv.length<d.total);}catch(e){dgOpenId=null;return;}
  dgRender(d.run,d.now);}
function dgRender(r,now){
  const box=document.getElementById('dg_report');if(!box)return;
  const tests={},order=[];let info={},last=null;const probs=[],kern=[],out=[];
  for(const e of dgEv){
    if(e.t==='test'){if(!tests[e.name]){tests[e.name]={};order.push(e.name);}Object.assign(tests[e.name],e);}
    else if(e.t==='info')Object.assign(info,e.data||{});
    else if(e.t==='s')last=e;
    else if(e.t==='problem')probs.push(e);
    else if(e.t==='k'){if(e.bad)kern.push(e);}
    else if(e.t==='out'){for(const l of (e.lines||[e.line]))out.push((e.bad?'!! ':'')+'['+e.name+'] '+l);}
    else if(e.t==='start'&&e.boot>1)out.push('--- the PC started again (start '+e.boot+') ---');
  }
  const tRow=n=>{const t=tests[n],badge=t.state==='start'?'<span class="badge text-bg-primary">running</span>':t.ok===true?'<span class="badge text-bg-success">ok</span>':t.ok===false?'<span class="badge text-bg-danger">FAILED</span>':'<span class="badge text-bg-secondary">skipped</span>';
    return `<tr><td>${esc(n)}</td><td>${badge}</td><td>${esc(t.detail||'')}</td><td class="mono text-nowrap">${t.secs!=null?esc(t.secs<90?t.secs+' s':Math.round(t.secs/6)/10+' min'):''}</td></tr>`;};
  const kv=o=>Object.entries(o||{}).filter(([,x])=>x!=null&&x!=='').map(([k,x])=>`${esc(k)}: ${esc(x)}`).join(' · ');
  const rows=order.map(tRow).join('')||'<tr><td colspan="4" class="mono">'+esc(_t('nothing_reported_yet','nothing reported yet'))+'</td></tr>';
  const mem=info.memory||{},g=last&&last.gpu;
  const silent=r.state==='running'&&r.last&&now-r.last>dgD.silent_s;
  box.innerHTML=`<div class="card card-body mb-3">
    <div class="d-flex flex-wrap gap-2 align-items-center mb-2"><h2 class="h6 text-uppercase text-body-secondary mb-0">${esc(_t('report','Report'))}</h2><b>${esc(r.name)}</b> ${dgBadge(r)} <span>${dgResult(r)}</span></div>
    <div class="small text-body-secondary mb-2">${esc(_t('started','Started'))} ${esc(dgWhen(r.started))}${r.ended?' &middot; ended '+esc(dgWhen(r.ended)):''} &middot; ${esc(r.minutes)} min of load: ${esc(r.tests.map(t=>DG_TEST[t]||t).join(', '))} &middot; ${esc(r.events)} lines received${r.boots>1?' &middot; the PC started '+esc(r.boots)+' times in this run':''}</div>
    ${silent?`<div class="alert alert-danger py-2">${esc(_t('nothing_has_come_from_this_pc_for','Nothing has come from this PC for'))} ${esc(Math.round((now-r.last)/60))} minutes. It was in: <b>${esc(r.at||'?')}</b>. A PC that hangs or loses power stops like this; everything up to that moment is below.</div>`:''}
    ${probs.length?`<ul class="mb-2">${probs.map(p=>`<li><span class="badge text-bg-${p.sev==='fail'?'danger':'warning'}">${esc(p.sev)}</span> ${esc(p.text)}</li>`).join('')}</ul>`:''}
    <div class="table-responsive"><table class="table table-sm align-middle mb-3"><thead><tr><th>${esc(_t('test','Test'))}</th><th></th><th>${esc(_t('what_it_found','What it found'))}</th><th>${esc(_t('took','Took'))}</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${last?`<div class="mono small mb-3">${esc(_t('last_readings','Last readings'))} (${esc(new Date(last.ts*1000).toLocaleTimeString())}): CPU ${esc(last.cpu_c??'?')} &deg;C &middot; ${esc(last.mhz??'?')} MHz &middot; load ${esc(last.load)} &middot; memory free ${esc(last.mem_avail_mb??'?')} MB${last.throttled?' &middot; slowed down for heat '+esc(last.throttled)+'&times;':''}${g?` &middot; graphics ${esc(g.temp)} &deg;C, fan ${esc(g.fan_pct)} %, ${esc(g.watt)} W, ${esc(g.util_pct)} % busy, ${esc(g.mem_mb)} MB used`:''}</div>`:''}
    ${info.board?`<table class="table table-sm align-middle mb-3"><tbody>
      <tr><td class="mono">${esc(_t('board','Board'))}</td><td>${kv(info.board)} &middot; BIOS ${kv(info.bios)}</td></tr>
      <tr><td class="mono">CPU</td><td>${kv(info.cpu)}</td></tr>
      <tr><td class="mono">${esc(_t('memory','Memory'))}</td><td>${esc(mem.total_mb)} MB usable${(mem.modules||[]).map(m=>`<div class="small">${kv(m)}</div>`).join('')}</td></tr>
      ${info.gpu?`<tr><td class="mono">${esc(_t('graphics','Graphics'))}</td><td>${kv(info.gpu)}</td></tr>`:''}
      <tr><td class="mono">${esc(_t('network','Network'))}</td><td>${(info.network||[]).map(n=>`<div class="small">${kv(n)}</div>`).join('')}</td></tr>
      ${info.link?`<tr><td class="mono">${esc(_t('link','Link'))}</td><td>${kv(info.link)}</td></tr>`:''}
      <tr><td class="mono">${esc(_t('devices','Devices'))}</td><td>${(info.pci||[]).map(l=>`<div class="small mono">${esc(l)}</div>`).join('')}${(info.usb||[]).map(l=>`<div class="small mono">USB ${esc(l)}</div>`).join('')}</td></tr>
      <tr><td class="mono">${esc(_t('system','System'))}</td><td>${kv(info.system)} &middot; Secure Boot ${info.secure_boot==null?'?':info.secure_boot?'on':'off'} &middot; kernel ${esc(info.kernel)}</td></tr></tbody></table>`:''}
    ${kern.length?`<details open><summary class="small">${esc(_t('hardware_messages_from_the_kernel','Hardware messages from the kernel'))} (${esc(kern.length)})</summary><pre class="small mb-2">${esc(kern.slice(-200).map(k=>'['+k.kt+'] '+k.msg).join('\n'))}</pre></details>`:''}
    <details><summary class="small text-body-secondary">${esc(_t('what_the_tools_printed_last','What the tools printed (last'))} ${esc(Math.min(out.length,400))} of ${esc(out.length)} lines)</summary><pre class="small mb-0">${esc(out.slice(-400).join('\n'))}</pre></details>
  </div>`;}
// What a machine's next start can be instead of its normal boot (boot.rs ONCE_WHAT), once.
const NEXT_START=[['','Normal'],['capture','Capture / deploy its disk (owner sign-in on its screen)'],['install','The installer of its golden (maintenance machine)'],['shell','iPXE command line (technical)']];
async function dvNext(id){const what=v('dd_next')||null,msg=document.getElementById('dd_msg');
  try{await j('/api/machines/next',mk({id,what}));toast(what?_t('set_for_its_next_start_only','Set for its next start only'):_t('its_next_start_is_a_normal_one','Its next start is a normal one'));dvOpen(id);}
  catch(e){say(msg,' ✗ '+e.message);}}
async function dvDelete(id,who){if(!await sure(_t('delete','Delete')+' '+who+_t('its_dhcp_binding_and_license_key_go_too','? Its DHCP binding and license key go too.')))return;
  try{await j('/api/machines/delete',mk({ids:[id]}));dvClose();loadDevices();}catch(e){toast(e.message,true);}}

