// ---- benchmark (bench.rs) ----
const BENCH_KINDS={srv_seq:['Server sequential','MB/s'],srv_rand:['Server random 4K','IOPS'],disk:['Disk read','MB/s'],net:['Network','MB/s'],boot:['Boot','s']};
let benchData=null,iscsiES=null;
const bName=mac=>{if(!mac)return 'server';const m=benchData&&benchData.machines.find(x=>x.mac===mac);return (m&&m.hostname)||mac;};
const bVal=r=>r?`${r.value.toLocaleString()} ${BENCH_KINDS[r.kind]?BENCH_KINDS[r.kind][1]:''}`:'—';
// Value + a bar against the best machine (higher = better: disk, network).
const bBar=(r,max)=>r?`${esc(bVal(r))}<div class="progress d-inline-flex align-middle ms-2" style="width:70px;height:6px"><div class="progress-bar" style="width:${Math.round(100*r.value/max)}%"></div></div>`:'—';
const bTime=t=>new Date(t*1000).toLocaleString();
async function loadBench(){
  const d=benchData=await j('/api/bench');
  const seq=document.getElementById('b_seq');if(!seq)return;
  const last=(mac,k)=>d.latest.find(r=>r.mac===mac&&r.kind===k);
  seq.textContent=bVal(last(null,'srv_seq'));document.getElementById('b_rand').textContent=bVal(last(null,'srv_rand'));
  if(d.job&&d.job.startsWith('⏳')&&!jobWatch['bench:server'])watchJob('bench:server',document.getElementById('bench_msg'),benchDone);
  const max=k=>Math.max(1,...d.latest.filter(r=>r.mac&&r.kind===k).map(r=>r.value));
  // Registered machines + any other MAC with results.
  const macs=[...new Set([...d.machines.map(m=>m.mac),...d.latest.filter(r=>r.mac).map(r=>r.mac)])];
  const checked=new Set([...document.querySelectorAll('.b_sel:checked')].map(x=>x.value));
  document.querySelector('#b_clients tbody').innerHTML=macs.map(mac=>{
    const boot=last(mac,'boot'),disk=last(mac,'disk'),net=last(mac,'net');
    const at=Math.max(0,...[boot,disk,net].filter(Boolean).map(r=>r.at));
    const stage=boot&&/stage (\d+)s/.exec(boot.detail);
    return `<tr><td><input type="checkbox" class="b_sel form-check-input" value="${esc(mac)}"${checked.has(mac)?' checked':''}></td>
      <td><b>${esc(bName(mac))}</b> <span class="mono">${esc(mac)}</span>${d.pending.includes(mac)?' <span class="badge rounded-pill text-bg-warning" title="'+esc(_t('measured_at_its_next_boot','measured at its next boot'))+'">waiting</span>':''}</td>
      <td title="${esc(boot?boot.detail:'')}">${esc(bVal(boot))}${stage?` <span class="mono">(stage ${esc(stage[1])} s)</span>`:''}</td>
      <td title="${esc(disk?disk.detail:'')}">${bBar(disk,max('disk'))}</td><td>${bBar(net,max('net'))}</td>
      <td class="mono">${at?esc(bTime(at)):'—'}</td></tr>`;}).join('')||'<tr><td colspan=6 class="mono">'+esc(_t('no_machines_yet','no machines yet'))+'</td></tr>';
  const sel=document.getElementById('b_hmac'),cur=sel.value;
  sel.innerHTML='<option value="">all</option><option value="server">server</option>'+macs.map(m=>`<option value="${esc(m)}">${esc(bName(m))}</option>`).join('');
  sel.value=cur;
  loadBenchHist();
}
// Server page: live load + disk health ("res" SSE), iSCSI now, and its alert / RAM-reserve settings.
function loadServer(){loadIscsi();if(lastRes)showRes(lastRes);loadCafe();drawCharts();loadServices();loadServerDisks();
  if(!svcTimer)svcTimer=setInterval(()=>{if(curPage!=='server'){clearInterval(svcTimer);svcTimer=null;return;}loadServices();},10000);}
// Services (sysmon.rs /api/server/status): each one up or down, refreshed every 10 s while the page is open.
let svcTimer=null;
async function loadServices(){const el=document.getElementById('b_svc');if(!el)return;
  let s;try{s=await j('/api/server/status');}catch(e){el.textContent='✗ '+e.message;return;}
  // ok: true running · false down · null off (by choice) · a string = a plain label.
  const row=(name,ok,detail)=>`<tr><td>${name}</td><td><span class="badge ${ok===true?'text-bg-success':ok===false?'text-bg-danger':'text-bg-secondary'}">${typeof ok==='string'?esc(ok):ok===true?'running':ok===false?'down':'off'}</span></td><td class="mono">${esc(detail)}</td></tr>`;
  const i=s.iscsi;
  el.innerHTML=`<table class="table table-sm w-auto mb-0"><tbody>
    ${row('Web admin + boot HTTP',true,`bootrom-mgmt up ${dur(s.uptime)}`+(s.host_uptime!=null?` · server up ${dur(s.host_uptime)}`:''))}
    ${s.dhcp.mode==='full'?row('DHCP server',s.dhcp.running,`:67 on ${s.dhcp.iface||'?'}`+(s.dhcp.running?'':' — could not bind (see Logs)')):row('DHCP server',null,'the LAN\'s own DHCP hands out addresses')}
    ${row('TFTP (iPXE)',s.tftp.running,':69')}
    ${row('iSCSI target',!!i,i?`${i.targets} targets, ${i.sessions} sessions`+(i.clients!=null?`, ${i.clients} clients`:''):'daemon not running')}
    ${s.dns&&s.dns.on?row('DNS (healthy machines)',s.dns.running,s.dns.running?`:53 ${s.dns.recursive?'recursive, '+s.dns.cached+' cached':'passthrough → '+s.dns.upstream.join(', ')} · ${s.dns.allowed} IPs may resolve`:'could not start (see Logs)'):''}
    ${row('Remote agents',String(s.agents),'Windows machines connected')}
    ${row('Golden downloads',String(s.golden.running),`running, ${s.golden.waiting} waiting their turn`)}
  </tbody></table>`;}

// Charts (Chart.js, vendored: chart.umd.min.js). The tab keeps the last RES_KEEP "res" samples (10 min at 2 s), across
// page changes; they are drawn only while the Server page shows.
const RES_KEEP=300, resHist=[], charts={};
const fmtNum=v=>String(Number(v.toFixed(v>=10?0:v>=1?1:2)));
// Per canvas: its lines (sample field, label, Bootstrap color variable) and y axis (max = fixed top, unit).
const CHARTS={
  ch_cpu:[[['cpu','CPU','--bs-primary'],['ram','RAM','--bs-success']],{max:100,unit:'%'}],
  ch_net:[[['tx','out','--bs-primary'],['rx','in','--bs-success'],['iscsi','iSCSI','--bs-warning'],['http','golden HTTP','--bs-danger']],{unit:' MB/s'}],
  ch_disk:[[['busy','busy','--bs-primary']],{max:100,unit:'%'}],
};
// Colors from Bootstrap's variables, read when the chart is made (each visit of the page): light / dark theme follow.
function mkChart(cv,lines,o){
  const css=getComputedStyle(document.documentElement),col=v=>css.getPropertyValue(v).trim()||'#888';
  const fg=col('--bs-secondary-color'),grid=col('--bs-border-color-translucent');
  return new Chart(cv,{type:'line',
    data:{labels:[],datasets:lines.map(([,label,c])=>({label,data:[],borderColor:col(c),backgroundColor:col(c),borderWidth:1.5,pointRadius:0,tension:.2}))},
    options:{animation:false,responsive:true,maintainAspectRatio:false,interaction:{mode:'index',intersect:false},
      plugins:{legend:{labels:{color:fg,boxWidth:10,boxHeight:3}},
        tooltip:{callbacks:{label:c=>`${c.dataset.label}: ${c.parsed.y==null?'—':fmtNum(c.parsed.y)+o.unit}`}}},
      scales:{x:{ticks:{color:fg,maxTicksLimit:6,maxRotation:0},grid:{color:grid}},
        y:{min:0,max:o.max,ticks:{color:fg,maxTicksLimit:5},grid:{color:grid}}}}});}
function drawCharts(){if(curPage!=='server'||typeof Chart==='undefined')return;
  const labels=resHist.map(r=>new Date(r.t).toLocaleTimeString());
  for(const [id,[lines,o]] of Object.entries(CHARTS)){const cv=document.getElementById(id);if(!cv)return;
    let c=charts[id];if(!c||c.canvas!==cv){c?.destroy();c=charts[id]=mkChart(cv,lines,o);} // the page was re-rendered
    c.data.labels=labels;lines.forEach(([k],i)=>{c.data.datasets[i].data=resHist.map(r=>r[k]);});c.update('none');}}
function resSample(d){const mb=b=>b==null?null:b/1e6;
  resHist.push({t:Date.now(),cpu:d.cpu.pct,ram:d.ram.pct,rx:mb(d.net.rx),tx:mb(d.net.tx),
    iscsi:mb(d.egress?.iscsi),http:mb(d.egress?.http),busy:d.disk.busy});
  if(resHist.length>RES_KEEP)resHist.shift();}
async function loadBenchHist(){
  const sel=document.getElementById('b_hmac');if(!sel)return;
  const rows=await j('/api/bench/history?mac='+encodeURIComponent(sel.value));
  document.querySelector('#b_hist tbody').innerHTML=rows.map(r=>`<tr><td class="mono">${esc(bTime(r.at))}</td><td>${esc(bName(r.mac))}</td>
    <td>${esc(BENCH_KINDS[r.kind]?BENCH_KINDS[r.kind][0]:r.kind)}</td><td><b>${esc(bVal(r))}</b></td><td class="mono">${esc(r.detail)}</td></tr>`).join('')
    ||'<tr><td colspan=5 class="mono">'+esc(_t('no_results_yet','no results yet'))+'</td></tr>';
}
// iSCSI now: pushed every second over SSE while the Server page is open (showPage closes it on leaving).
// One stream for every tab showing that page (sharedStream).
function loadIscsi(){
  if(iscsiES)return;
  iscsiES=sharedStream('broom-iscsi','/api/bench/iscsi/live',['iscsi'],(t,d)=>{
    if(t==='iscsi')showIscsi(JSON.parse(d));
    else if(t==='down'){const el=document.getElementById('b_iscsi');if(el)el.textContent='reconnecting...';}},0);
}
function showIscsi(d){
  const el=document.getElementById('b_iscsi');if(!el)return;
  if(d.daemon==='none'){el.textContent=_t('iscsi_daemon_not_running','iSCSI daemon not running');return;}
  if(!d.targets.length&&!d.peers.length){el.textContent=_t('no_client_connected','no client connected');return;}
  const mb=x=>x.toFixed(1)+' MB/s';
  el.innerHTML=`<div class="d-flex flex-wrap align-items-start gap-4">
    <table class="table table-sm w-auto mb-0"><thead><tr><th>${esc(_t('target','Target'))}</th><th>${esc(_t('sessions','Sessions'))}</th><th>${esc(_t('read','Read'))}</th></tr></thead><tbody>${d.targets.map(t=>
      `<tr><td>${esc(t.name)}${t.ram?' <span class="badge text-bg-secondary">RAM</span>':''}</td><td>${t.sessions}</td><td>${mb(t.mbps)}</td></tr>`).join('')}</tbody></table>
    <table class="table table-sm w-auto mb-0"><thead><tr><th>${esc(_t('client','Client'))}</th><th>${esc(_t('read','Read'))}</th></tr></thead><tbody>${d.peers.map(p=>
      `<tr><td>${esc(p.host||p.ip)} <span class="mono">${esc(p.ip)}</span></td><td>${p.mbps>0?mb(p.mbps):'<span class="mono">idle</span>'}</td></tr>`).join('')||'<tr><td colspan=2 class="mono">none</td></tr>'}</tbody></table></div>`;
}
// Server resources (sysmon.rs): "res" on /api/events every 2 s → the alert banner (every page) + "Server now".
let lastRes=null;
function showRes(d){lastRes=d;
  const bar=document.getElementById('alertbar');
  if(bar){bar.hidden=!d.alerts.length;
    if(d.alerts.length)bar.innerHTML=`<b>${ic('warn')} Server at its limit:</b> ${esc(d.alerts.join(', '))} (threshold ${d.limit}%) — clients boot and load slower. <a class="alert-link" href="/server" data-click="go" data-args='["server"]'>${esc(_t('details','Details'))}</a>`;}
  const el=document.getElementById('b_res');if(!el)return;
  // Measured values first; a bar + % only where the whole is known (none for a VM's virtual network card).
  const row=(name,pct,txt)=>`<tr><td>${name}</td><td>${pct==null?'':
    `<div class="progress d-inline-flex align-middle me-2" style="width:140px;height:8px"><div class="progress-bar${pct>=d.limit?' bg-danger':''}" style="width:${Math.min(100,pct).toFixed(0)}%"></div></div>${pct.toFixed(0)}%`}</td><td class="mono">${esc(txt)}</td></tr>`;
  const rate=b=>(b/1e6).toFixed(1)+' MB/s';
  const {cpu:c,ram:r,net:n,disk:k,space:s}=d;
  el.innerHTML=`<table class="table table-sm w-auto mb-0"><tbody>
    ${row('CPU',c.pct,`${c.cores} cores${c.load!=null?`, load ${c.load.toFixed(2)} (1 min)`:''}`)}
    ${row('RAM',r.pct,`${gbs(r.used)} used of ${gbs(r.total)} (+ ${gbs(r.cache)} page cache, given back when needed)`)}
    ${row('Network',n.pct,`${n.iface||'?'}: out ${rate(n.tx)}, in ${rate(n.rx)}`+(n.link?`, link ${n.link>=1000?n.link/1000+' Gbit/s':n.link+' Mbit/s'}`:'')
      +(n.virtual?` — virtual card (${n.virtual})`:''))}
    ${row('Disk busy',k.busy,k.dev?`${k.dev}: read ${rate(k.read)}, write ${rate(k.write)}`:'images on a filesystem without a block device')}
    ${row('Disk space',s.pct,s.total?`${gbs(s.used)} used of ${gbs(s.total)} (image storage)`:'image storage: unknown')}
    ${k.health?`<tr><td>${esc(_t('disk_health','Disk health'))}</td><td class="mono ${srvDiskBad(k.health)?'text-danger':''}">${esc(srvDiskHealth(k.health))}</td><td></td></tr>`:''}
  </tbody></table>`;}
const srvDiskBad=h=>/fail/i.test(h.status)||(h.realloc||0)>0||(h.pending||0)>0;
function srvDiskHealth(h){const p=[];
  p.push(h.status||'SMART: no overall result');
  if(h.temp!=null)p.push(h.temp+'°C');
  if(h.realloc!=null||h.pending!=null)p.push('bad sectors '+(h.realloc||0)+' reallocated / '+(h.pending||0)+' pending');
  return p.join(' · ');}
const benchDone=()=>{if(curPage==='benchmark')loadBench();};
async function benchServer(){const el=document.getElementById('bench_msg');
  try{await j('/api/bench/server',{method:'POST'});watchJob('bench:server',el,benchDone);}catch(e){say(el,' ✗ '+e.message);}}
async function benchAsk(cancel){const m=document.getElementById('bq_msg');
  const macs=[...document.querySelectorAll('.b_sel:checked')].map(x=>x.value);
  if(!macs.length){toast(_t('tick_the_machines_first','Tick the machines first'),true);return;}
  try{await j('/api/bench/request',mk({macs,cancel}));say(m,cancel?' ✓ cancelled':' ✓ '+_t('machine_s_measured_at_their_next_boot','{0} machine(s) measured at their next boot',[macs.length]));}
  catch(e){say(m,' ✗ '+e.message);}
  loadBench();}
function bSelAll(el){document.querySelectorAll('.b_sel').forEach(x=>x.checked=el.checked);}

