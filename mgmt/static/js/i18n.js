// The web UI in the reader's language. The pages carry the English text and a key: data-i18n (the element's text),
// data-i18n-title / -placeholder / -aria-label (that attribute). A translation is one file, i18n/<lang>.json, with
// the keys of i18n/en.json; a key it lacks stays English. Scripts use _t(key, english).
// Right-to-left languages (fa, …) set dir=rtl on <html>; app.css keeps MACs, IPs and commands left-to-right.
// Filled from the server's list of the files in i18n/ (code → the language's own name).
let LANGS={en:'English'};
let i18nDict={};
function uiLang(){let l;try{l=localStorage.getItem('lang');}catch(e){}
  l=l||(navigator.language||'en').slice(0,2);return LANGS[l]?l:'en';}
// {0}, {1}… of the text = args.
const _t=(key,english,args)=>{const s=i18nDict[key]??english;
  return args?s.replace(/\{(\d+)\}/g,(m,i)=>i in args?args[i]:m):s;};
function applyI18n(root){
  for(const attr of ['','-title','-placeholder','-aria-label']){
    for(const e of root.querySelectorAll('[data-i18n'+attr+']')){
      const v=i18nDict[e.getAttribute('data-i18n'+attr)];if(v==null)continue;
      if(attr)e.setAttribute(attr.slice(1),v);else e.textContent=v;}}}
function setLang(l){try{localStorage.setItem('lang',l);}catch(e){}location.reload();}
// A <select data-lang> lists the languages.
function fillLang(root){for(const s of root.querySelectorAll('select[data-lang]')){
  s.innerHTML=Object.entries(LANGS).map(([k,n])=>`<option value="${k}">${n}</option>`).join('');
  s.value=uiLang();s.onchange=()=>setLang(s.value);}}
const NEXT=document.currentScript&&document.currentScript.dataset.then;
// Languages written right to left. dir on <html> flips the page; CSS in app.css keeps technical values LTR.
const RTL=new Set(['fa','ar','he','ur']);
const i18nReady=(async()=>{
  try{const r=await fetch('/i18n/index.json');if(r.ok)LANGS=await r.json();}catch(e){}
  const l=uiLang();document.documentElement.lang=l;
  document.documentElement.dir=RTL.has(l)?'rtl':'ltr';
  if(l!=='en'){try{const r=await fetch('/i18n/'+l+'.json');if(r.ok)i18nDict=await r.json();}catch(e){}}
  applyI18n(document);fillLang(document);
  if(NEXT){const s=document.createElement('script');s.src=NEXT;document.documentElement.append(s);}})();
