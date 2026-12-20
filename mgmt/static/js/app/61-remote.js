// ---- remote (vnc.rs): watch + control a Windows machine over a WebSocket ----
let rmWs=null, rmCtx=null, rmW=0, rmH=0;
const rmProto=()=>location.protocol==='https:'?'wss:':'ws:';
async function loadRemote(){
  try{rmAgents=await j('/api/vnc/agents');}catch(e){rmAgents=[];}
  // PCs in a session of the Maintenance page. One whose Windows (C:) is open for changes runs no agent (its key
  // would be saved into the golden): it gets a marked tile without a screen, so nobody looks for it in vain. A
  // games disk's update PC runs its agent as always: its screen stays, marked.
  rmMaint=[];rmMark={};
  try{const [d,g]=await Promise.all([j('/api/diskless'),j('/api/games')]);
    for(const x of d.goldens)if(x.golden.maint!=null){const m=d.machines.find(m=>m.id===x.golden.maint);if(!m)continue;
      if(rmAgents.some(a=>grpSame(a.host,m.name)))rmMark[m.name.toLowerCase()]='maintenance at its next start';
      else rmMaint.push({host:m.name,grp:m.group||'',maint:x.golden.name});}
    for(const x of g.disks)if(x.disk.update!=null&&x.update_name)rmMark[x.update_name.toLowerCase()]=rmMark[x.update_name.toLowerCase()]||'games update';
  }catch(e){}
  document.getElementById('rm_hosts').innerHTML=rmAgents.map(a=>`<option value="${esc(a.host)}">`).join('');
  // Group filter: the groups of the machines with an agent (the choice is kept when still there).
  const gs=document.getElementById('rm_wgrp'),cur=gs.value||rmWallGrp;
  const groups=[...new Set([...rmAgents,...rmMaint].map(a=>a.grp).filter(Boolean))].sort();
  gs.innerHTML='<option value="">'+esc(_t('all_2','All'))+'</option>'+groups.map(g=>`<option value="${esc(g)}">${esc(g)}</option>`).join('');
  gs.value=groups.includes(cur)?cur:'';rmWallGrp=gs.value;
  rmWallSizeInit();
  const q=new URLSearchParams(location.search).get('host');
  if(q){openOne(q);}else{showWall();}
}
// Wall: a low-rate thumbnail of every machine running the agent, page by page; click one to control it. Only the
// screens of the page shown are streamed: leaving a page closes its sockets, so those agents stop capturing and the
// browser decodes nothing for them. A hidden tab streams nothing either.
let rmAgents=[], rmMaint=[], rmMark={}, rmWall=[], rmWallPg=1, rmWallGrp='', rmWallN=12, rmWallGen=0;
function closeWall(){rmWallGen++;for(const w of rmWall){w.onclose=null;w.onerror=null;w.close();}rmWall=[];}
const rmWallList=()=>[...rmMaint,...rmAgents].filter(a=>!rmWallGrp||a.grp===rmWallGrp);
function rmWallSizeInit(){
  let n=12;try{n=+localStorage.getItem('rm_wall_n')||12;}catch(e){}
  rmWallN=Math.min(200,Math.max(1,n));
  const sel=document.getElementById('rm_wsize'),inp=document.getElementById('rm_wsize_n');
  const preset=[...sel.options].some(o=>o.value===String(rmWallN));
  sel.value=preset?String(rmWallN):'custom';inp.value=rmWallN;inp.classList.toggle('d-none',preset);
}
function rmWallSize(){
  const sel=document.getElementById('rm_wsize'),inp=document.getElementById('rm_wsize_n');
  const custom=sel.value==='custom';inp.classList.toggle('d-none',!custom);
  const n=Math.min(200,Math.max(1,Math.round(+(custom?inp.value:sel.value)||12)));
  if(custom)inp.value=n;
  rmWallN=n;try{localStorage.setItem('rm_wall_n',String(n));}catch(e){}
  rmWallPg=1;showWall();
}
function rmWallFilter(){rmWallGrp=document.getElementById('rm_wgrp').value;rmWallPg=1;showWall();}
function rmWallPrev(){if(rmWallPg>1){rmWallPg--;showWall();}}
function rmWallNext(){if(rmWallPg<Math.ceil(rmWallList().length/rmWallN)){rmWallPg++;showWall();}}
function showWall(){
  closeWall();rmClose(true);
  document.getElementById('rm_one').classList.add('d-none');
  document.getElementById('rm_wall_box').classList.remove('d-none');
  const list=rmWallList(),pages=Math.max(1,Math.ceil(list.length/rmWallN));
  if(rmWallPg>pages)rmWallPg=pages;
  const first=(rmWallPg-1)*rmWallN,page=list.slice(first,first+rmWallN);
  document.getElementById('rm_wall_n').textContent=rmAgents.length?'('+rmAgents.length+')':'';
  document.getElementById('rm_wall_empty').classList.toggle('d-none',rmAgents.length+rmMaint.length>0);
  document.getElementById('rm_wpage').textContent=list.length?_t('of','{0}–{1} of {2}',[first+1,first+page.length,list.length]):'0';
  const grid=document.getElementById('rm_wall');grid.innerHTML='';
  if(document.hidden)return;   // nothing streams in a hidden tab; shown again → visibilitychange redraws
  const gen=rmWallGen;
  for(const a of page){
    const fig=document.createElement('figure');fig.className='m-0 text-center position-relative';fig.style.cursor='pointer';
    if(a.maint){   // no screen to show: the tile says why, and leads to its session
      fig.title=_t('the_session_of','The session of')+' '+a.host+' ('+_t('maintenance_page','Maintenance page)');fig.onclick=()=>{history.pushState(null,'','/maintenance');showPage('maintenance');};
      fig.innerHTML=`<div class="border border-warning border-2 rounded d-flex align-items-center justify-content-center small text-body-secondary bg-body-tertiary px-3" style="width:320px;max-width:100%;aspect-ratio:16/9">${esc(_t('no_live_screen_windows_c_of','no live screen: Windows (C:) of'))} ${esc(a.maint)} is open for changes on this PC</div>
        <figcaption class="small mono mt-1">${esc(a.host)} <span class="badge text-bg-warning">${esc(_t('maintenance','Maintenance'))}</span></figcaption>`;
      grid.appendChild(fig);continue;}
    fig.title=_t('control','Control')+' '+a.host;fig.onclick=()=>remoteTo(a.host);
    const cv=document.createElement('canvas');cv.width=320;cv.height=180;
    cv.className='border rounded';cv.style.width='320px';cv.style.maxWidth='100%';cv.style.height='auto';cv.style.background='#111';
    const note=document.createElement('div');note.className='position-absolute top-50 start-50 translate-middle small text-white d-none';
    note.textContent=_t('in_use_2','in use');
    const cap=document.createElement('figcaption');cap.className='small mono mt-1';cap.textContent=a.host;
    const mark=rmMark[(a.host||'').toLowerCase()];
    if(mark){const b=document.createElement('span');b.className='badge text-bg-warning ms-1';b.textContent=mark;cap.appendChild(b);}
    fig.append(cv,note,cap);grid.appendChild(fig);
    if(a.busy)wallBusy(a.host,cv,note,gen);else wallTile(a.host,cv,note,gen);
  }
}
// Someone controls this machine (or it refused the thumbnail): say so, try again in 15 s while this page is shown.
function wallBusy(host,cv,note,gen){note.classList.remove('d-none');
  setTimeout(()=>{if(gen===rmWallGen&&!document.hidden){note.classList.add('d-none');wallTile(host,cv,note,gen);}},15000);}
// One thumbnail stream: low quality, scaled to 320px wide, acked slowly so it refreshes ~1/s.
function wallTile(host,cv,note,gen){
  const ws=new WebSocket(`${rmProto()}//${location.host}/api/vnc/view?host=${encodeURIComponent(host)}&q=35&w=320`);
  ws.binaryType='arraybuffer';rmWall.push(ws);
  let ctx=null;
  ws.onmessage=ev=>{const b=new Uint8Array(ev.data);
    if(b[0]===2){cv.width=b[1]|b[2]<<8;cv.height=b[3]|b[4]<<8;ctx=cv.getContext('2d');return;}
    if(b[0]===1&&ctx){const x=b[1]|b[2]<<8,y=b[3]|b[4]<<8;
      createImageBitmap(new Blob([b.subarray(9)],{type:'image/jpeg'})).then(bm=>{ctx.drawImage(bm,x,y);bm.close();
        setTimeout(()=>{if(ws.readyState===1)ws.send('{"op":"ack"}');},1000);}).catch(()=>{});}};
  // Refused (in use) or taken over by a control view: still on this page → "in use" and retry.
  ws.onclose=()=>{rmWall=rmWall.filter(x=>x!==ws);if(gen===rmWallGen)wallBusy(host,cv,note,gen);};
  ws.onerror=()=>{};
}
// Hidden tab: close the wall's streams; shown again: reopen the current page.
document.addEventListener('visibilitychange',()=>{
  if(curPage!=='remote'||document.getElementById('rm_wall_box')?.classList.contains('d-none'))return;
  if(document.hidden)closeWall();else showWall();
});
// Machines page or a wall tile: open the Remote page controlling this host.
function remoteTo(host){history.pushState(null,'','/remote?host='+encodeURIComponent(host||''));showPage('remote');}
function openOne(host){
  closeWall();
  document.getElementById('rm_wall_box').classList.add('d-none');
  document.getElementById('rm_one').classList.remove('d-none');
  document.getElementById('rm_host').value=host;
  rmConnect();
}
function rmBack(){history.pushState(null,'','/remote');loadRemote();}
// Wall: open a machine by its hostname (typed or picked from the list).
function rmGo(){const h=v('rm_go');if(h)remoteTo(h);}
function rmSay(m){const e=document.getElementById('rm_msg');if(e)say(e,m);}
function rmClose(silent){if(rmWs){rmWs.onclose=null;rmWs.close();rmWs=null;}rmCtx=null;rmCloseDec();
  const c=document.getElementById('rm_canvas');if(c)c.classList.add('d-none');if(!silent)rmSay(' disconnected');}
let rmDec=null;   // WebCodecs VideoDecoder while the agent streams H.264
function rmCloseDec(){if(rmDec){try{rmDec.close();}catch(e){}rmDec=null;}}
function rmConnect(){
  rmClose(true);
  const host=document.getElementById('rm_host').value.trim();if(!host){rmSay(' ✗ enter a hostname');return;}
  const q=+document.getElementById('rm_q').value;
  // Ask for H.264 when the browser can decode it (Chrome/Edge): smooth, catches full-screen games well. The agent
  // falls back to JPEG (and says so with a codec message) if it cannot encode.
  const h264='VideoDecoder'in window;
  const ws=new WebSocket(`${rmProto()}//${location.host}/api/vnc/view?host=${encodeURIComponent(host)}&q=${q}${h264?'&codec=h264':''}`);
  ws.binaryType='arraybuffer';rmWs=ws;rmSay(' connecting…');
  const canvas=document.getElementById('rm_canvas');canvas.style.cursor='';
  const ack=()=>{if(rmWs===ws&&ws.readyState===1)ws.send('{"op":"ack"}');};
  ws.onopen=()=>{rmSay(' connected');canvas.classList.remove('d-none');canvas.focus();};
  ws.onclose=()=>{if(rmWs===ws){rmWs=null;rmCloseDec();rmSay(' ✗ connection closed (agent gone or another viewer took over)');canvas.classList.add('d-none');}};
  ws.onerror=()=>rmSay(' ✗ could not connect (no agent for that host?)');
  ws.onmessage=ev=>{
    const b=new Uint8Array(ev.data);
    if(b[0]===2){rmW=b[1]|b[2]<<8;rmH=b[3]|b[4]<<8;canvas.width=rmW;canvas.height=rmH;rmCtx=canvas.getContext('2d');return;}
    if(b[0]===5){ // the machine's cursor shape: drawn by the browser, so it follows the mouse at once (no second,
      // lagging cursor in the picture). [5] alone = hidden (a game hides it).
      if(b.length<6){canvas.style.cursor='none';return;}
      const hx=b[1]|b[2]<<8,hy=b[3]|b[4]<<8;let s='';for(const c of b.subarray(5))s+=String.fromCharCode(c);
      canvas.style.cursor=`url(data:image/png;base64,${btoa(s)}) ${hx} ${hy}, default`;return;}
    if(b[0]===4){ // codec decision: 0 JPEG, 1 H.264
      rmCloseDec();
      if(b[1]===1){rmDec=new VideoDecoder({
        output:f=>{if(rmCtx)rmCtx.drawImage(f,0,0);f.close();ack();},
        error:e=>{rmSay(' ✗ decode error: '+e.message);rmCloseDec();}});
        rmDec.configure({codec:'avc1.42E01E',optimizeForLatency:true});}
      return;}
    if(b[0]===3&&rmDec){ // H.264 access unit, b[1] bit0 = keyframe
      try{rmDec.decode(new EncodedVideoChunk({type:(b[1]&1)?'key':'delta',timestamp:performance.now()*1000,data:b.subarray(2)}));}
      catch(e){ack();}
      return;}
    if(b[0]===1&&rmCtx){
      const x=b[1]|b[2]<<8,y=b[3]|b[4]<<8;
      createImageBitmap(new Blob([b.subarray(9)],{type:'image/jpeg'})).then(bm=>{
        if(rmCtx)rmCtx.drawImage(bm,x,y);bm.close();ack();
      }).catch(ack);
    }
  };
  // Mouse: canvas pixels -> screen pixels (canvas is scaled by CSS). b = button bitmask.
  const send=o=>{if(rmWs===ws&&ws.readyState===1)ws.send(JSON.stringify(o));};
  const pos=e=>{const r=canvas.getBoundingClientRect();
    return[Math.round((e.clientX-r.left)/r.width*rmW),Math.round((e.clientY-r.top)/r.height*rmH)];};
  const btn=e=>(e.buttons&1)|(e.buttons&2)|(e.buttons&4); // same bit layout as Windows
  canvas.onmousemove=e=>{const[x,y]=pos(e);send({op:'mouse',x,y,b:btn(e)});};
  canvas.onmousedown=e=>{e.preventDefault();canvas.focus();const[x,y]=pos(e);send({op:'mouse',x,y,b:btn(e)});};
  canvas.onmouseup=e=>{const[x,y]=pos(e);send({op:'mouse',x,y,b:btn(e)});};
  canvas.oncontextmenu=e=>e.preventDefault();
  canvas.onwheel=e=>{e.preventDefault();send({op:'wheel',d:e.deltaY<0?1:-1});};
  // Keys held now: the page losing focus (Win / Alt+Tab on this PC, another tab) never sees their keyup → released
  // here, or the machine keeps e.g. the Windows key pressed.
  const held=new Set();
  canvas.onkeydown=e=>{e.preventDefault();held.add(e.code);send({op:'key',code:e.code,down:true});};
  canvas.onkeyup=e=>{e.preventDefault();held.delete(e.code);send({op:'key',code:e.code,down:false});};
  canvas.onblur=()=>{for(const c of held)send({op:'key',code:c,down:false});held.clear();};
}
function rmSend(o){if(rmWs&&rmWs.readyState===1)rmWs.send(JSON.stringify(o));}
function rmQuality(){rmSend({op:'start',q:+document.getElementById('rm_q').value});}
// Send a chord: press the codes in order, release in reverse. The buttons work even when the browser won't let the
// page capture these keys from the physical keyboard (only full screen does).
function rmChord(codes){for(const c of codes)rmSend({op:'key',code:c,down:true});
  for(let i=codes.length-1;i>=0;i--)rmSend({op:'key',code:codes[i],down:false});}
function rmSas(){rmSend({op:'sas'});}
function rmWin(){rmChord(['MetaLeft']);}
function rmAltTab(){rmChord(['AltLeft','Tab']);}
async function rmPaste(){
  let text='';
  try{text=await navigator.clipboard.readText();}       // needs a secure context; LAN http usually lacks it
  catch(e){text=prompt('Clipboard not available in the browser here. Paste the text to send:')||'';}
  if(!text)return;
  rmSend({op:'clip',text});                               // set the machine's clipboard, then Ctrl+V on it
  setTimeout(()=>rmChord(['ControlLeft','KeyV']),150);
  rmSay(' pasted '+text.length+' chars');
}
function rmFull(){const c=document.getElementById('rm_canvas');if(!c)return;
  if(c.requestFullscreen)c.requestFullscreen().then(()=>{if(navigator.keyboard&&navigator.keyboard.lock)navigator.keyboard.lock();}).catch(()=>{});}
// Leaving the Remote page closes the socket (showPage calls this via the leave hook below).

