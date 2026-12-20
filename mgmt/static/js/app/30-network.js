// ---- network ----
// DNS servers: one box each (order = preference), up to 8; sent to the server as one comma-separated list.
const DNS_MAX=8;
function dnsBox(v){const w=document.createElement('div');w.className='input-group input-group-sm w-auto';
  w.innerHTML='<input class="dns form-control" size="14" placeholder="e.g. 1.1.1.1"><button type="button" class="btn btn-outline-secondary" title="remove" aria-label="remove">×</button>';
  w.querySelector('input').value=v||'';w.querySelector('button').onclick=()=>{w.remove();dnsButton();};return w;}
function dnsButton(){const l=document.getElementById('dns_list');if(!l)return;let b=document.getElementById('dns_add');
  if(!b){b=document.createElement('button');b.id='dns_add';b.type='button';b.className='btn btn-sm btn-outline-secondary';b.textContent='+ DNS';
    b.onclick=()=>{l.insertBefore(dnsBox(''),b);dnsButton();};l.appendChild(b);}
  b.style.display=l.querySelectorAll('input.dns').length>=DNS_MAX?'none':'';}
function setDns(csv){const l=document.getElementById('dns_list');if(!l)return;l.innerHTML='';
  const v=(csv||'').split(',').map(s=>s.trim()).filter(Boolean);for(const x of (v.length?v:[''])) l.appendChild(dnsBox(x));dnsButton();}
function getDns(){return [...document.querySelectorAll('#dns_list input.dns')].map(e=>e.value.trim()).filter(Boolean).join(',');}
// DNS for healthy machines only (dns.rs).
async function loadDnsGate(){const box=document.getElementById('dns_groups');if(!box)return;
  let d,g;try{[d,g]=await Promise.all([j('/api/dns'),j('/api/groups')]);}catch(e){return;}
  document.getElementById('dns_mode').value=d.mode;document.getElementById('dns_grace').value=d.grace_min;
  document.getElementById('dns_resolve').value=d.resolve;document.getElementById('dns_up').value=d.upstream.join(', ');
  document.getElementById('dns_ips').value=d.exempt_ips;dnsResolveShow();
  // DNS on: the DHCP card hands out this server — its own DNS list is not used then.
  const on=d.mode==='on';document.getElementById('dhcp_dns_field').hidden=on;document.getElementById('dhcp_dns_self').hidden=!on;
  box.innerHTML=g.groups.map(n=>`<label class="form-check"><input class="form-check-input" type="checkbox" value="${esc(n)}"${d.exempt_groups.some(x=>x.toLowerCase()===n.toLowerCase())?' checked':''}> ${esc(n)}</label>`).join('')||'<span class="mono">'+esc(_t('no_groups_yet','no groups yet'))+'</span>';
  const ups=d.upstream.join(', '),how=d.resolve==='recursive'?`recursive: cache (${d.cached} answers), then ${ups||esc(_t('the_root_servers','the root servers'))}`:`passthrough to ${ups}`;
  document.getElementById('dnsg_state').textContent=d.active
    ?_t('running_on_53_ips_may_resolve_now','Running on {0}:53, {1} · {2} IPs may resolve now',[d.server,how,d.allowed])+(d.dhcp_full?'':' · '+_t('the_dhcp_server_is_off_set_the_router_s','the DHCP server is off: set the router\'s DHCP DNS to {0}',[d.server]))
    :_t('off_clients_use_the_dns_servers_of_the_d','Off: clients use the DNS servers of the DHCP card.');}
function dnsResolveShow(){const l=document.getElementById('dns_up_label');if(l)l.textContent=v('dns_resolve')==='recursive'?_t('asked_on_a_cache_miss_empty_root_servers','Asked on a cache miss (empty = root servers)'):_t('dns_servers','DNS servers');}
async function saveDnsGate(){const m=document.getElementById('dnsg_msg');
  const body={mode:v('dns_mode'),resolve:v('dns_resolve'),upstream:v('dns_up').split(/[\s,]+/).filter(Boolean),
    grace_min:+v('dns_grace'),exempt_ips:document.getElementById('dns_ips').value,
    exempt_groups:[...document.querySelectorAll('#dns_groups input:checked')].map(e=>e.value)};
  try{const r=await j('/api/dns',mk(body));say(m,' ✓ '+(r.status||'saved'));}catch(e){say(m,' ✗ '+e.message);}loadDnsGate();}
// This server's own static address (hostnet.rs).
let hostTimeout=60;
const hv=id=>document.getElementById(id).value.trim();
async function loadHostIp(){const m=document.getElementById('host_msg');if(!m||document.body.dataset.role!=='owner')return;
  let h;try{h=await j('/api/hostnet');}catch(e){say(m,'✗ '+e.message);return;}
  const d=h.distro;hostTimeout=h.timeout;
  document.getElementById('host_distro').textContent=d.name||d.id||'unknown';
  document.getElementById('host_backend').textContent=h.supported?h.backend:h.error;
  const set=(id,val)=>{document.getElementById(id).value=val;};
  set('host_iface',h.iface);set('host_ip',h.ip?h.ip+'/'+h.prefix:'');set('host_gateway',h.gateway||'');set('host_dns',(h.dns||[]).join(', '));
  document.getElementById('host_apply').disabled=!h.supported||!!h.pending;
  document.getElementById('host_rollback').hidden=!h.pending;
  if(h.pending)say(m,'⏳ '+_t('s_to_confirm','{0}: {1} s to confirm',[h.pending.want.ip,h.pending.left]));
  else if(h.last)say(m,(h.last.ok?'✓ ':'✗ ')+h.last.text);}
async function applyHostIp(){const m=document.getElementById('host_msg');
  const [ip,prefix]=hv('host_ip').split('/');
  if(!prefix){say(m,'✗ '+_t('ip_prefix_e_g_10_0_0_5_24','IP / prefix, e.g. 10.0.0.5/24'));return;}
  const body={iface:hv('host_iface'),ip,prefix:+prefix,gateway:hv('host_gateway'),dns:hv('host_dns').split(/[\s,]+/).filter(Boolean)};
  if(!await sure(_t('set_this_server_s_address_to_without_a_c','Set this server\'s address to {0}/{1}? Without a confirmation from the new address within {2} s it is rolled back.',[ip,prefix,hostTimeout])))return;
  let r;try{r=await j('/api/hostnet/apply',mk(body));}catch(e){say(m,'✗ '+e.message);return;}
  document.getElementById('host_apply').disabled=true;
  say(m,'⏳ '+_t('applying','Applying…'));
  // The server applies a second after its reply; give the network time to come up again.
  await new Promise(res=>setTimeout(res,6000));
  if(!r.same_ip){m.innerHTML=`<a href="${esc(r.url)}">${esc(_t('confirm_at','Confirm at'))} ${esc(ip)}</a>`;location.href=r.url;return;}
  try{await j('/api/hostnet/confirm',mk({token:r.token}));}catch(e){toast(e.message,true);}
  loadHostIp();}
async function rollbackHostIp(){try{await j('/api/hostnet/rollback',mk({}));}catch(e){toast(e.message,true);}loadHostIp();}
async function loadDhcp(){loadHostIp();loadDnsGate();const c=await j('/api/dhcp');
  ['mode','iface','server_ip','subnet','netmask','range_start','range_end','gateway'].forEach(k=>{const e=document.getElementById('dhcp_'+k);if(e)e.value=c[k]||'';});
  for(const k of ['ipxe_signed','strict_reset','rapid_commit','ipxe_fast','authoritative','send_hostname']){const e=document.getElementById('dhcp_'+k);if(e)e.checked=!!c[k];}
  setDns(c.dns);
  // Pool vs the machines that need an address from it (registered without a fixed IP + other devices with a lease).
  const pl=document.getElementById('dhcp_pool');
  if(pl){const tight=c.pool_need>c.pool_size*0.9;
    pl.className='small mt-2'+(tight?' alert alert-warning py-1 px-2 mb-0':' text-body-secondary');
    pl.textContent=_t('pool_addresses_machines_devices_need_one','Pool: {0} addresses, {1} machines/devices need one from it.',[c.pool_size,c.pool_need])
      +(tight?' '+_t('too_tight_widen_the_range_or_give_machin','Too tight: widen the range, or give machines a fixed IP (Devices).'):'');}
  const dm=document.getElementById('dhcp_mode');if(dm)dm.onchange=toggleFull;toggleFull();}
function toggleFull(){const dm=document.getElementById('dhcp_mode');if(!dm)return;
  for(const id of ['full_only','full_only_opts']){const e=document.getElementById(id);if(e)e.style.display=dm.value==='full'?'':'none';}}
async function applyDhcp(){const b={};['mode','iface','server_ip','subnet','netmask','range_start','range_end','gateway'].forEach(k=>b[k]=document.getElementById('dhcp_'+k).value);
  for(const k of ['ipxe_signed','strict_reset','rapid_commit','ipxe_fast','authoritative','send_hostname']){const e=document.getElementById('dhcp_'+k);if(e)b[k]=e.checked?'1':'0';}
  b.dns=getDns();
  const m=document.getElementById('dhcp_msg');
  try{const r=await j('/api/dhcp',mk(b));say(m,' ✓ '+(r.status||'applied'));}catch(e){say(m,' ✗ '+e.message);}}

