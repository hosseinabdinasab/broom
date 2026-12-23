// ---- server disks (volumes.rs): more disks for images and games disks ----
let vols={volumes:[],disks:[],home:null};
const volFree=s=>s?gbs(Math.max(0,s.total-s.used))+' free':'?';
// The broom disks (Images / Games pages): the pickers for a new image / games disk, shown once there is a second one.
async function loadVols(){try{vols=await j('/api/volumes');}catch(e){return;}
  const up=vols.volumes.filter(x=>x.mounted);
  const opts=`<option value="">${esc(_t('by_priority_list','By the priority list'))}</option><option value="home">${esc(_t('broom_folder','broom folder'))} (${volFree(vols.home&&vols.home.space)})</option>`
    +up.map(x=>`<option value="${esc(x.id)}">${esc(x.id)} (${volFree(x.space)})</option>`).join('');
  for(const id of ['up_vol','gm_vol']){const s=document.getElementById(id);if(s)s.innerHTML=opts;}
  document.querySelectorAll('.vol-pick').forEach(e=>e.hidden=!up.length);}
// The disk an image / games disk is on; another one picked = moved there (a job).
function volCell(kind,name,cur){
  if(!vols.volumes.length&&!cur)return '<span class="mono">'+esc(_t('broom_folder','broom folder'))+'</span>';
  const o=(id,label,dis)=>`<option value="${esc(id)}"${(cur||'')===id?' selected':''}${dis?' disabled':''}>${esc(label)}</option>`;
  return `<select class="form-select form-select-sm w-auto" data-owner data-change="volMove" data-args="${esc(JSON.stringify([kind,name,cur||'']))}">`
    +o('','broom folder')+vols.volumes.map(x=>o(x.id,x.id+(x.mounted?'':' (missing)'),!x.mounted&&x.id!==cur)).join('')+'</select>';}
async function volMove(kind,name,cur,el){const to=el.value,what=(kind==='image'?'image ':'iSCSI disk ')+name;
  if(!await sure(_t('move_to_its_files_are_copied_a_while_for','Move {0} to {1}? Its files are copied (a while for a big one), then the old copy is deleted. Machines using it must be shut down first.',[what,to||_t('the_broom_folder','the broom folder')]))){el.value=cur;return;}
  const job=kind==='image'?name:'games:'+name,m=document.getElementById(kind==='image'?'img_status':'gm_msg');
  try{await j('/api/volumes/move',mk({kind,name,to}));watchJob(job,m,()=>kind==='image'?loadImages():loadGames());}
  catch(e){toast(e.message,true);el.value=cur;}}
// Server page → Disks: every disk of the server, broom's disks, format a free one / add a mounted folder.
async function loadServerDisks(){const el=document.getElementById('b_disks');if(!el)return;
  let r;try{r=await j('/api/volumes?disks=1');}catch(e){el.textContent='✗ '+e.message;return;}
  vols=r;renderPriority(r);
  const sp=s=>s?`${gbs(s.used)} used of ${gbs(s.total)}`:'not mounted';
  const on=x=>[...x.images.map(n=>'image '+n),...x.games.map(n=>'iSCSI disk '+n)].join(', ');
  const vrows=`<tr><td><b>${esc(_t('broom_folder','broom folder'))}</b></td><td class="mono">${esc(r.home.path)}</td><td class="mono">${sp(r.home.space)}</td><td>${esc(_t('everything_not_on_another_disk','everything not on another disk'))}</td><td></td></tr>`
    +r.volumes.map(x=>`<tr><td><b>${esc(x.id)}</b>${x.mounted?'':' <span class="badge text-bg-danger" title="'+esc(_t('not_mounted_unplugged_what_is_on_it_is_n','not mounted: unplugged? what is on it is not served'))+'">missing</span>'}</td>
      <td class="mono">${esc(x.path)}${x.fstype?' ('+esc(x.fstype)+')':''}</td><td class="mono">${sp(x.space)}</td><td>${esc(on(x))||'—'}</td>
      <td data-owner>${on(x)?'':`<button class="btn btn-sm btn-outline-secondary" ${act('volRemove',x.id)} title="${esc(_t('stop_using_it_its_files_stay','stop using it (its files stay)'))}">${esc(_t('remove','Remove'))}</button>`}</td></tr>`).join('');
  const badge={system:'text-bg-secondary','in use':'text-bg-secondary',broom:'text-bg-primary',free:'text-bg-success'};
  const drows=r.disks.map(d=>`<tr><td class="mono">${esc(d.name)}</td><td class="mono">${gbs(d.size)}</td><td>${esc(d.model||'—')}${d.rotational?' <span class="small text-body-secondary">HDD</span>':''}</td>
      <td class="mono small">${esc([d.mount||'',...d.parts.map(p=>p.name+(p.mount?' → '+p.mount:'')),...d.holders.map(h=>'held by '+h)].filter(Boolean).join(', '))||'—'}</td>
      <td class="small">${d.health?`<span class="${srvDiskBad(d.health)?'text-danger':''}">${esc(srvDiskHealth(d.health))}</span>`:'—'}</td>
      <td><span class="badge ${badge[d.state]}">${esc(d.state)}</span></td>
      <td data-owner>${d.state==='free'?`<button class="btn btn-sm btn-outline-danger" ${act('volFormat',d.name,d.model,d.size,d.old_data)}>${esc(_t('format','Format'))}</button>`:''}</td></tr>`).join('');
  el.innerHTML=`<table class="table table-sm align-middle mb-3"><thead><tr><th>${esc(_t('broom_disk','Broom disk'))}</th><th>${esc(_t('path','Path'))}</th><th>${esc(_t('space','Space'))}</th><th>${esc(_t('on_it','On it'))}</th><th></th></tr></thead><tbody>${vrows}</tbody></table>
    <table class="table table-sm align-middle mb-2"><thead><tr><th>${esc(_t('disk','Disk'))}</th><th>${esc(_t('size','Size'))}</th><th>${esc(_t('model','Model'))}</th><th>${esc(_t('partitions_mounts','Partitions / mounts'))}</th><th>${esc(_t('health','Health'))}</th><th>${esc(_t('state','State'))}</th><th></th></tr></thead><tbody>${drows}</tbody></table>
    <div class="d-flex flex-wrap gap-2 align-items-end" data-owner><div><label class="form-label small mb-1" for="vol_folder">${esc(_t('or_a_folder_you_mounted_yourself_lvm_rai','Or a folder you mounted yourself (LVM, RAID…)'))}</label><input class="form-control form-control-sm" id="vol_folder" size="28" placeholder="/mnt/data/broom"></div>
      <button class="btn btn-sm btn-outline-primary" data-click="volFolder">${esc(_t('add_folder','Add folder'))}</button><span id="vol_msg" class="msg align-self-center"></span></div>`;}
async function volFormat(name,model,size,old){
  const t=await ask(_t('format','Format')+' '+name,_t('erases_everything_on_and_makes_it_a_broo','ERASES everything on {0} ({1} {2}){3} and makes it a broom disk for images and iSCSI disks. Type {4} to confirm.',[name,model||'disk',gbs(size),old?' — '+_t('it_has_partitions_a_filesystem_now','it has partitions / a filesystem now'):'',name]),'');
  if(t==null)return;
  if(t.trim()!==name){toast(_t('name_does_not_match_nothing_changed','Name does not match — nothing changed'),true);return;}
  const m=document.getElementById('vol_msg');say(m,' formatting '+name+'…');
  try{const r=await j('/api/volumes/format',mk({disk:name,confirm:t.trim()}));say(m,' ✓ '+name+' '+_t('is_broom_disk','is broom disk')+' '+r.id+(r.fstype==='ext4'?' — '+_t('formatted_ext4_where_each_image_version','formatted ext4, where each image version takes its full size: install xfsprogs (Diskless page → Server packages) to format XFS, where versions share their data'):''));}catch(e){say(m,' ✗ '+e.message);}
  loadServerDisks();}
async function volFolder(){const m=document.getElementById('vol_msg');
  try{await j('/api/volumes/folder',mk({path:v('vol_folder')}));say(m,' ✓ added');}catch(e){say(m,' ✗ '+e.message);}loadServerDisks();}
async function volRemove(id){if(!await sure(_t('stop_using_broom_disk','Stop using broom disk')+' '+id+_t('it_is_unmounted_if_broom_mounted_it_its','? It is unmounted if broom mounted it; its files stay on it.')))return;
  try{await j('/api/volumes/remove',mk({id}));}catch(e){toast(e.message,true);}loadServerDisks();}

