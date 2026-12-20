// ---- logs (logbuf.rs): the server's newest log lines; Follow asks for the new ones every 3 s ----
let lgLast=0,lgTimer=null,lgSearch=null;
async function loadLogs(){logsReload();logsFollow();}
function logsReload(){lgLast=0;const o=document.getElementById('lg_out');if(o)o.textContent='';logsFetch(true);}
function logsSearch(){clearTimeout(lgSearch);lgSearch=setTimeout(logsReload,300);}
async function logsFetch(first){const o=document.getElementById('lg_out');if(!o)return;
  const p=new URLSearchParams({after:lgLast,level:document.getElementById('lg_level').value,q:document.getElementById('lg_q').value.trim()});
  let r;try{r=await j('/api/logs?'+p);}catch(e){return;}
  const atEnd=o.scrollTop+o.clientHeight>=o.scrollHeight-20;
  for(const l of r.lines){const s=document.createElement('span');s.textContent=l.text+'\n';
    const head=l.text.slice(0,48);if(head.includes(' ERROR '))s.className='text-danger';else if(head.includes(' WARN '))s.className='text-warning';
    o.appendChild(s);}
  while(o.childNodes.length>2000)o.removeChild(o.firstChild);   // the page holds no more than the server keeps
  lgLast=r.last;
  document.getElementById('lg_n').textContent=o.childNodes.length+' lines';
  if(first||atEnd)o.scrollTop=o.scrollHeight;}   // stay at the bottom unless the reader scrolled up
function logsFollow(){clearInterval(lgTimer);lgTimer=null;
  if(!document.getElementById('lg_follow')?.checked)return;
  lgTimer=setInterval(()=>{if(curPage!=='logs'){clearInterval(lgTimer);lgTimer=null;return;}if(!document.hidden)logsFetch(false);},3000);}

