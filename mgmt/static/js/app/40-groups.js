// ---- groups (Groups page) ----
let grData=null,grCur=null;
const grIn=(x,n)=>x.groups.some(y=>y.toLowerCase()===n.toLowerCase());
// One name a line when there are several: a long list in one line pushed the table (and its buttons) off the page.
const grNames=l=>l.length?(l.length>2?'<div class="small" style="white-space:normal;min-width:12rem;max-height:6.5em;overflow:auto">':'<div>')+l.map(x=>esc(x.name)+(x.letter?' ('+esc(x.letter)+':)':'')).join(l.length>2?'<br>':', ')+'</div>':'—';
async function loadGroups(){const g=grData=await j('/api/groups');const tb=document.querySelector('#groups tbody');if(!tb)return;
  const cnt=n=>g.machines.filter(m=>(m.grp||'').toLowerCase()===n.toLowerCase()).length;
  const nm=(g.new_machines||'').toLowerCase();
  grpNames=g.groups;grpFill('gr_newm','off',false,g.new_machines||'');
  tb.innerHTML=g.groups.map(n=>`<tr><td><b>${esc(n)}</b>${n.toLowerCase()===nm?' <span class="badge text-bg-warning" title="'+esc(_t('unknown_pcs_join_it_by_themselves_and_wa','unknown PCs join it by themselves and wait here for you'))+'">'+esc(_t('new_machines_2','new machines'))+'</span>':''}</td><td class="mono">${cnt(n)}</td>
      <td>${grNames(g.images.filter(x=>grIn(x,n)))}</td><td>${grNames(g.disks.filter(x=>grIn(x,n)))}</td><td>${grNames((g.goldens||[]).filter(x=>grIn(x,n)))}</td><td>${grNames(g.drivers.filter(x=>grIn(x,n)))}</td>
      <td><div class="d-flex gap-1"><button class="btn btn-sm btn-outline-secondary" ${act('editGroup',n)}>${esc(_t('edit','Edit'))}</button> <button class="btn btn-sm btn-outline-secondary" ${act('renameGroup',n)}>${esc(_t('rename','Rename'))}</button> <button class="btn btn-sm btn-outline-danger" ${act('deleteGroup',n)}>${esc(_t('delete','Delete'))}</button></div></td></tr>`).join('')
    +`<tr><td><i>${esc(_t('every_machine','every machine'))}</i></td><td class="mono" title="${esc(_t('machines_without_a_group','machines without a group'))}">${g.machines.filter(m=>!m.grp).length} without</td>
      <td>${grNames(g.images.filter(x=>!x.groups.length))}</td><td>${grNames(g.disks.filter(x=>!x.groups.length))}</td><td title="${esc(_t('a_golden_boots_only_on_the_machines_of_i','a golden boots only on the machines of its groups'))}">—</td><td>${grNames(g.drivers.filter(x=>x.all))}</td><td></td></tr>`;
  if(grCur&&g.groups.some(n=>n===grCur))editGroup(grCur);else closeGroup();}
function editGroup(n){if(!grData)return;grCur=n;const g=grData,lc=n.toLowerCase();
  document.getElementById('gr_edit').style.display='';document.getElementById('gr_title').textContent=_t('group','Group')+' '+n;document.getElementById('gr_emsg').textContent='';
  const box=(v,on,label,off,title)=>`<label class="form-check text-nowrap"${title?` title="${esc(title)}"`:''}><input class="form-check-input" type="checkbox" data-v="${esc(String(v))}"${on?' checked':''}${off?' disabled':''}> ${label}</label>`;
  const all=' <span class="mono">('+esc(_t('every_machine_2','every machine)'))+'</span>',allT='for every machine — limit it to groups on its own page';
  document.getElementById('gr_machines').innerHTML=g.machines.map(m=>box(m.id,(m.grp||'').toLowerCase()===lc,
    esc(m.name)+(m.grp&&m.grp.toLowerCase()!==lc?` <span class="mono">(${esc(m.grp)})</span>`:''))).join('')||'—';
  document.getElementById('gr_images').innerHTML=g.images.map(i=>box(i.id,!i.groups.length||grIn(i,n),
    esc(i.name)+' '+osPill(i.os)+(i.groups.length?'':all),!i.groups.length,i.groups.length?'':allT)).join('')||'—';
  // Each with the version this group boots (pins.rs): newest, or held on a kept one.
  const pick=(key,d)=>`<select class="form-select form-select-sm w-auto py-0" data-ver="${esc(key)}" title="${esc(_t('the_version_this_group_s_machines_boot','the version this group\'s machines boot'))}">${verOpts(d.versions||[],pinOf(d.pins,n))}</select>`;
  document.getElementById('gr_disks').innerHTML=g.disks.map(d=>'<div class="d-flex align-items-center gap-2">'+box(d.name,!d.groups.length||grIn(d,n),
    esc(d.name)+' ('+esc(d.letter)+':)'+(d.groups.length?'':all),!d.groups.length,d.groups.length?'':allT)+pick('d'+d.name,d)+'</div>').join('')||'—';
  document.getElementById('gr_goldens').innerHTML=(g.goldens||[]).map(d=>'<div class="d-flex align-items-center gap-2">'+box(d.name,grIn(d,n),esc(d.name)+' '+osPill(d.os))+pick('g'+d.name,d)+'</div>').join('')||'—';
  document.getElementById('gr_drivers').innerHTML=g.drivers.map(d=>box(d.id,d.all||grIn(d,n),
    esc(d.name)+(d.all?all:''),d.all,d.all?'for every machine — change it on the Drivers page':'')).join('')||'—';
  document.getElementById('gr_hide').checked=(g.hide_disks||[]).some(x=>x.toLowerCase()===lc);
  // Empty = the general limit (Diskless → Session limits), shown as the placeholder; 0 = none for this group.
  const sl=document.getElementById('gr_sgb'),mine=Object.entries(g.session_limits||{}).find(([k])=>k.toLowerCase()===lc);
  sl.value=mine?mine[1]:'';
  sl.placeholder=_t('general_limit','general: {0}',[g.session_default_gb||'0']);}
function closeGroup(){grCur=null;const e=document.getElementById('gr_edit');if(e)e.style.display='none';}
async function saveGroup(){const m=document.getElementById('gr_emsg');
  const ids=(id,num)=>[...document.querySelectorAll('#'+id+' input:checked:not(:disabled)')].map(e=>num?+e.dataset.v:e.dataset.v);
  const versions=Object.fromEntries([...document.querySelectorAll('#gr_edit select[data-ver]')].map(e=>[e.dataset.ver,e.value===''?null:+e.value]));
  const body={name:grCur,machines:ids('gr_machines',1),images:ids('gr_images',1),disks:ids('gr_disks',0),goldens:ids('gr_goldens',0),drivers:ids('gr_drivers',1),hide_disks:document.getElementById('gr_hide').checked,session_gb:document.getElementById('gr_sgb').value.trim(),versions};
  try{await j('/api/groups/set',mk(body));say(m,' ✓ saved');}
  catch(e){if(/EVERY machine/.test(e.message)&&await sure(e.message+'.\n\n'+_t('save_anyway','Save anyway?'))){
      try{await j('/api/groups/set',mk({...body,allow_all:true}));say(m,' ✓ saved');}catch(e2){say(m,' ✗ '+e2.message);}}
    else say(m,' ✗ '+e.message);}
  loadGroups();}
const grCall=(url,body,el)=>post(url,body,el||'gr_msg','done',loadGroups);
const saveNewMachines=()=>post('/api/groups/new-machines',{group:v('gr_newm')},'gr_nmsg',()=>v('gr_newm')?_t('unknown_pcs_join_2','unknown PCs join')+' '+v('gr_newm'):'off',loadGroups);
const createGroup=()=>{const n=v('gr_new');if(n)grCall('/api/groups/create',{name:n}).then(()=>{document.getElementById('gr_new').value='';});};
async function renameGroup(n){const to=await ask(_t('rename_group','Rename group')+' '+n,_t('new_name_an_existing_name_merges_the_two','New name (an existing name merges the two):'),n);
  if(to&&to!==n){if(grCur===n)grCur=to.trim();grCall('/api/groups/rename',{from:n,to});}}
async function deleteGroup(n){if(await sure(_t('delete_group','Delete group')+' '+n+_t('its_machines_get_no_group_it_leaves_ever','? Its machines get no group; it leaves every image, iSCSI disk and driver package.')))grCall('/api/groups/delete',{name:n});}

