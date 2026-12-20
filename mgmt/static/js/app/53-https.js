// ---- HTTPS for the web admin (tls.rs; owners) ----
const fpFmt=h=>(h||'').toUpperCase().match(/../g)?.join(':')||'';
async function loadTls(){if(!me.role)await loadMe();const el=document.getElementById('tls_info');if(!el||me.role!=='owner')return;
  let t;try{t=await j('/api/config/tls');}catch(e){say(el,' ✗ '+e.message);return;}
  document.getElementById('tls_on').checked=!!t.https;
  const until=t.until?new Date(t.until*1000):null,soon=until&&until-Date.now()<30*86400e3;
  el.innerHTML=(t.listening?`${ic('ok')} HTTPS on port ${esc(t.port)}`:`${ic('err')} HTTPS is not running (port ${esc(t.port)} taken? see Logs) — the web admin is on plain HTTP`)
    +`<br>${t.kind==='uploaded'?'Your certificate':'Self-signed certificate'+(t.names?.length?' for '+esc(t.names.join(', ')):'')}`
    +(until?` · valid until <span class="${soon?'text-danger fw-semibold':''}">${esc(until.toLocaleDateString())}</span>${t.kind!=='uploaded'?' (renewed by itself)':''}`:'')
    +`<br>SHA-256 <span class="mono" style="word-break:break-all">${esc(fpFmt(t.sha256))}</span>`;}
async function tlsOn(el){const on=el.checked;
  if(!on&&!await sure('Serve the web admin on plain http:// too? Passwords never travel, but the session and every page do, readable on the network.')){el.checked=true;return;}
  await post('/api/config/tls',{https:on},'tls_msg',on?'HTTPS only':'plain HTTP too',loadTls);}
async function tlsUpload(){const m=document.getElementById('tls_msg'),c=document.getElementById('tls_cert').files[0],k=document.getElementById('tls_key').files[0];
  if(!c||!k){say(m,' ✗ pick the certificate and its key');return;}
  if(!await sure('Use this certificate now? Open the page by a name it was made for, or browsers will warn.'))return;
  await post('/api/config/tls',{cert:await c.text(),key:await k.text()},'tls_msg','in use — reload the page',loadTls);
  document.getElementById('tls_key').value='';}
async function tlsSelfSigned(){if(!await sure('Make a new self-signed certificate? Browsers warn again once (new fingerprint).'))return;
  await post('/api/config/tls',{self_signed:true},'tls_msg','new certificate in use — reload the page',loadTls);}
async function setTimeout_(){await j('/api/config/timeout',mk({seconds:+document.getElementById('timeout').value}));say(document.getElementById('to_msg'),' ✓ saved');}
// The boot menu on the PCs (boot.rs): off → each PC boots what the server holds for it, chosen on the Devices page.
async function setPcMenu(el){const on=el.checked;
  if(!on&&!await sure('Turn the boot menu on the PCs off?\n\nEvery PC then boots what the server holds for it, with no menu and no command line on its screen: the system chosen for it on the Devices page, else the automatic one of its group. A PC with nothing to boot waits and says so.')){el.checked=true;return;}
  try{await j('/api/config/boot-menu',mk({on}));toast(on?'The PCs show the boot menu again':'No boot menu on the PCs: the server decides');}catch(e){el.checked=!on;toast(e.message,true);}}
async function setSsd(){const m=document.getElementById('ssd_msg');
  try{await j('/api/config/ssd',mk({room_gb:+v('ssd_room'),warn_gb:+v('ssd_warn'),reboot_gb:+v('ssd_reboot'),pagefile_gb:+v('ssd_pagefile')}));say(m,' ✓ saved');}
  catch(e){say(m,' ✗ '+e.message);}}
// Golden download queue: "auto" (number from the link speed) or the admin's number; 0 = no queue.
let gsAuto=8;
function showGoldenStreams(c){const sel=document.getElementById('gs_mode');if(!sel)return;
  gsAuto=c.golden_streams_auto;const auto=c.golden_streams==='auto';sel.value=auto?'auto':'manual';
  document.getElementById('gs_n').value=auto?gsAuto:c.golden_streams;gsMode();
  document.getElementById('gs_info').textContent=`Auto: ${gsAuto} (${c.golden_link||'no network interface found'}). Now: ${c.golden_active} downloading, ${c.golden_waiting} waiting.`;}
function gsMode(){const auto=document.getElementById('gs_mode').value==='auto',n=document.getElementById('gs_n');
  n.disabled=auto;if(auto)n.value=gsAuto;}
async function setGoldenStreams(){const m=document.getElementById('gs_msg');
  const value=document.getElementById('gs_mode').value==='auto'?'auto':String(+v('gs_n'));
  try{await j('/api/config/golden-streams',mk({value}));say(m,' ✓ saved');}catch(e){say(m,' ✗ '+e.message);}}
async function setAlert(){const m=document.getElementById('al_msg');
  try{await j('/api/config/alert',mk({pct:+document.getElementById('alert_pct').value}));say(m,' ✓ saved');}catch(e){say(m,' ✗ '+e.message);}}
async function setZramReserve(){await j('/api/config/zram-reserve',mk({mb:+document.getElementById('zram_reserve').value}));say(document.getElementById('zr_msg'),' ✓ saved');}

