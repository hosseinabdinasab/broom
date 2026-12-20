// ---- server disks (volumes.rs): more disks for images and games disks ----
let vols={volumes:[],disks:[],home:null};
const volFree=s=>s?gbs(Math.max(0,s.total-s.used))+' free':'?';
// The broom disks (Images / Games pages): the pickers for a new image / games disk, shown once there is a second one.
async function loadVols(){try{vols=await j('/api/volumes');}catch(e){return;}
  const up=vols.volumes.filter(x=>x.mounted);
  const opts=`<option value="">broom folder (${volFree(vols.home&&vols.home.space)})</option>`
    +up.map(x=>`<option value="${esc(x.id)}">${esc(x.id)} (${volFree(x.space)})</option>`).join('');
  for(const id of ['up_vol','gm_vol']){const s=document.getElementById(id);if(s)s.innerHTML=opts;}
  document.querySelectorAll('.vol-pick').forEach(e=>e.hidden=!up.length);}
// The disk an image / games disk is on; another one picked = moved there (a job).
function volCell(kind,name,cur){
  if(!vols.volumes.length&&!cur)return '<span class="mono">broom folder</span>';
  const o=(id,label,dis)=>`<option value="${esc(id)}"${(cur||'')===id?' selected':''}${dis?' disabled':''}>${esc(label)}</option>`;
  return `<select class="form-select form-select-sm w-auto" data-owner data-change="volMove" data-args="${esc(JSON.stringify([kind,name,cur||'']))}">`
    +o('','broom folder')+vols.volumes.map(x=>o(x.id,x.id+(x.mounted?'':' (missing)'),!x.mounted&&x.id!==cur)).join('')+'</select>';}
async function volMove(kind,name,cur,el){const to=el.value,what=(kind==='image'?'image ':'iSCSI disk ')+name;
  if(!await sure(`Move ${what} to ${to||'the broom folder'}? Its files are copied (a while for a big one), then the old copy is deleted. Machines using it must be shut down first.`)){el.value=cur;return;}
  const job=kind==='image'?name:'games:'+name,m=document.getElementById(kind==='image'?'img_status':'gm_msg');
  try{await j('/api/volumes/move',mk({kind,name,to}));watchJob(job,m,()=>kind==='image'?loadImages():loadGames());}
  catch(e){toast(e.message,true);el.value=cur;}}
// Server page → Disks: every disk of the server, broom's disks, format a free one / add a mounted folder.
async function loadServerDisks(){const el=document.getElementById('b_disks');if(!el)return;
  let r;try{r=await j('/api/volumes?disks=1');}catch(e){el.textContent='✗ '+e.message;return;}
  vols=r;
  const sp=s=>s?`${gbs(s.used)} used of ${gbs(s.total)}`:'not mounted';
  const on=x=>[...x.images.map(n=>'image '+n),...x.games.map(n=>'iSCSI disk '+n)].join(', ');
  const vrows=`<tr><td><b>broom folder</b></td><td class="mono">${esc(r.home.path)}</td><td class="mono">${sp(r.home.space)}</td><td>everything not on another disk</td><td></td></tr>`
    +r.volumes.map(x=>`<tr><td><b>${esc(x.id)}</b>${x.mounted?'':' <span class="badge text-bg-danger" title="not mounted: unplugged? what is on it is not served">missing</span>'}</td>
      <td class="mono">${esc(x.path)}${x.fstype?' ('+esc(x.fstype)+')':''}</td><td class="mono">${sp(x.space)}</td><td>${esc(on(x))||'—'}</td>
      <td data-owner>${on(x)?'':`<button class="btn btn-sm btn-outline-secondary" ${act('volRemove',x.id)} title="stop using it (its files stay)">Remove</button>`}</td></tr>`).join('');
  const badge={system:'text-bg-secondary','in use':'text-bg-secondary',broom:'text-bg-primary',free:'text-bg-success'};
  const drows=r.disks.map(d=>`<tr><td class="mono">${esc(d.name)}</td><td class="mono">${gbs(d.size)}</td><td>${esc(d.model||'—')}${d.rotational?' <span class="small text-body-secondary">HDD</span>':''}</td>
      <td class="mono small">${esc([d.mount||'',...d.parts.map(p=>p.name+(p.mount?' → '+p.mount:'')),...d.holders.map(h=>'held by '+h)].filter(Boolean).join(', '))||'—'}</td>
      <td class="small">${d.health?`<span class="${srvDiskBad(d.health)?'text-danger':''}">${esc(srvDiskHealth(d.health))}</span>`:'—'}</td>
      <td><span class="badge ${badge[d.state]}">${esc(d.state)}</span></td>
      <td data-owner>${d.state==='free'?`<button class="btn btn-sm btn-outline-danger" ${act('volFormat',d.name,d.model,d.size,d.old_data)}>Format</button>`:''}</td></tr>`).join('');
  el.innerHTML=`<table class="table table-sm align-middle mb-3"><thead><tr><th>Broom disk</th><th>Path</th><th>Space</th><th>On it</th><th></th></tr></thead><tbody>${vrows}</tbody></table>
    <table class="table table-sm align-middle mb-2"><thead><tr><th>Disk</th><th>Size</th><th>Model</th><th>Partitions / mounts</th><th>Health</th><th>State</th><th></th></tr></thead><tbody>${drows}</tbody></table>
    <div class="d-flex flex-wrap gap-2 align-items-end" data-owner><div><label class="form-label small mb-1" for="vol_folder">Or a folder you mounted yourself (LVM, RAID…)</label><input class="form-control form-control-sm" id="vol_folder" size="28" placeholder="/mnt/data/broom"></div>
      <button class="btn btn-sm btn-outline-primary" data-click="volFolder">Add folder</button><span id="vol_msg" class="msg align-self-center"></span></div>`;}
async function volFormat(name,model,size,old){
  const t=await ask('Format '+name,`ERASES everything on ${name} (${model||'disk'} ${gbs(size)})${old?' — it has partitions / a filesystem now':''} and makes it a broom disk for images and iSCSI disks. Type ${name} to confirm.`,'');
  if(t==null)return;
  if(t.trim()!==name){toast('Name does not match — nothing changed',true);return;}
  const m=document.getElementById('vol_msg');say(m,' formatting '+name+'…');
  try{const r=await j('/api/volumes/format',mk({disk:name,confirm:t.trim()}));say(m,' ✓ '+name+' is broom disk '+r.id+(r.fstype==='ext4'?' — formatted ext4, where each image version takes its full size: install xfsprogs (Diskless page → Server packages) to format XFS, where versions share their data':''));}catch(e){say(m,' ✗ '+e.message);}
  loadServerDisks();}
async function volFolder(){const m=document.getElementById('vol_msg');
  try{await j('/api/volumes/folder',mk({path:v('vol_folder')}));say(m,' ✓ added');}catch(e){say(m,' ✗ '+e.message);}loadServerDisks();}
async function volRemove(id){if(!await sure('Stop using broom disk '+id+'? It is unmounted if broom mounted it; its files stay on it.'))return;
  try{await j('/api/volumes/remove',mk({id}));}catch(e){toast(e.message,true);}loadServerDisks();}

