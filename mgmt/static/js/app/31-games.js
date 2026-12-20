// ---- games disks (Games page) ----
let gmDisks=[];
async function loadGames(){const [g]=await Promise.all([j('/api/games'),loadVols(),loadVersions(),loadGroupNames()]);const tb=document.querySelector('#games tbody');if(!tb)return;
  gmDisks=g.disks;
  grpBoxes('gm_groups',grpTicked('gm_groups'));
  const le=document.getElementById('gm_letter');
  if(le&&!le.options.length)le.innerHTML=[...'DEFGHIJKLMNOPQRSTUVWXYZ'].map(c=>`<option${c==='G'?' selected':''}>${esc(c)}</option>`).join('');
  tb.innerHTML=g.disks.map(x=>{const d=x.disk,s=x.status;
    return `<tr><td>${esc(d.name)}</td><td class="mono">${esc(d.letter)}:</td><td class="mono">${d.size_gb} GB</td>
      <td>${d.groups.length?esc(d.groups.join(', ')):'<span class="mono">all</span>'}</td>
      <td class="mono text-nowrap">${s?verCell('games',d.name,s):'<span class="text-danger">'+esc(_t('not_served','not served'))+'</span>'}</td>
      <td class="mono">${s?s.sessions+(s.old_sessions?` <span title="${esc(_t('still_on_an_older_version_until_they_reb','still on an older version until they reboot'))}">(${s.old_sessions} older)</span>`:''):''}</td>
      <td>${d.update!=null?esc(x.update_name||'machine '+d.update):x.vm?esc(_t('the_vm_on_this_server_2','the VM on this server')):'—'}${d.update!=null&&!x.update_ip?' <span class="text-danger" title="'+esc(_t('no_fixed_ip_or_lease_known','no fixed IP or lease known'))+'">'+esc(_t('no_ip','no IP'))+'</span>':''}${s&&s.update_connected?' <span class="text-success text-nowrap">'+ic('dot','')+' writable now</span>':''}</td>
      <td class="mono">${s&&s.update_bytes?gbs(s.update_bytes)+' <a href="/maintenance" data-click="go" data-args=\'["maintenance"]\'>'+esc(_t('save_it','save it'))+'</a>':'—'}</td>
      <td>${volCell('games',d.name,x.volume)}</td>
      <td data-owner><button class="btn btn-sm btn-outline-secondary" ${act('toggleGamesRam',d.name,!d.ram)} title="RAM: the disk is served from a copy in the server's RAM (loaded in the background; needs about as much free RAM as the data on it — games barely compress). Disk: read from its file (the page cache keeps what is read most).">${d.ram?(s&&s.ram?esc(_t('cache_ram','Cache: RAM')):(s&&s.ram_loading?esc(_t('cache_ram_loading','Cache: RAM (loading…)')):esc(_t('cache_ram_not_loaded','Cache: RAM (not loaded)')))):esc(_t('cache_disk','Cache: disk'))}</button> <button class="btn btn-sm btn-outline-secondary" ${act('editGames',d.name)}>${esc(_t('edit','Edit'))}</button> <button class="btn btn-sm btn-outline-danger" ${act('delGames',d.name)}>${esc(_t('delete','Delete'))}</button></td></tr>`+verRow('games',d.name,10);}).join('')
    ||'<tr><td colspan="10" class="mono">'+esc(_t('no_iscsi_disk_yet','no iSCSI disk yet'))+'</td></tr>';
  const m=document.getElementById('gm_msg');if(m&&g.error)say(m,' ✗ '+_t('not_served_2','not served:')+' '+g.error);}
async function gamesCall(url,body,q){if(q&&!await sure(q))return;await post(url,body,'gm_msg',r=>r.status||'saved',loadGames);}
const saveGames=()=>gamesCall('/api/games/disk',{name:v('gm_name'),letter:v('gm_letter'),size_gb:+v('gm_size'),groups:grpTicked('gm_groups'),volume:v('gm_vol')||null});
const toggleGamesRam=(name,ram)=>gamesCall('/api/games/cache',{name,ram},ram?'Serve iSCSI disk '+name+' from RAM? It is loaded in the background (served from the disk meanwhile) and needs about as much free RAM as the data on it; not enough RAM → it stays on the disk (see the log).':null);
const delGames=name=>gamesCall('/api/games/delete',{name},'Delete iSCSI disk '+name+' and EVERYTHING on it? Machines using it keep it until they reboot.');
function editGames(name){const d=gmDisks.find(x=>x.disk.name===name).disk;
  for(const [k,val] of [['gm_name',d.name],['gm_letter',d.letter],['gm_size',d.size_gb]])document.getElementById(k).value=val;
  grpBoxes('gm_groups',d.groups);}

