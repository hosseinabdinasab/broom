// ---- server liveness (SSE /api/events) ----
// Any event counts: "ping" comes on connect and only after 5 s without other events (axum's keep-alive restarts
// its timer on every event, and "res" arrives every 2 s). Red on connection error or nothing for 12 s (e.g. server
// powered off, half-open link). EventSource reconnects by itself → green again on the next event.
let lastPing=0;
const alive=()=>{lastPing=Date.now();setServer(true);};
function setServer(up){const d=document.getElementById('srvdot');
  d.classList.toggle('up',up);d.classList.toggle('down',!up);d.title=up?_t('server_online','server online'):_t('server_offline','server offline');}

