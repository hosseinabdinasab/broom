// The new address was reached: tell the server to keep it.
(async () => {
  const msg = document.getElementById('msg');
  const token = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  try {
    const r = await fetch('/api/hostnet/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    if (!r.ok) throw new Error(await r.text());
    const b = await r.json();
    msg.textContent = 'Address confirmed.' + (b.warning ? ' ' + b.warning : '');
    document.getElementById('go').hidden = false;
  } catch (e) {
    msg.textContent = e.message;
  }
})();
