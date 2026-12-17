// The page around the player, the same on both pages: boot() at window
// load, the ?dbg capability probes, the theme toggle and the rule that sends
// outside links to a new tab.

// Mode tabs, then the live or the VOD page. Runs at window load, when every
// script file has run. A listener and not <body onload>: the page's Content
// Security Policy refuses inline event handlers.
function boot() {
  document.querySelectorAll('nav.modes a').forEach(function (a) {
    var isVod = /\/vod/.test(a.getAttribute('href'));
    var on = (MODE === 'vod') === isVod;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  if (MODE === 'vod') { fetchBuildVersionOnce(); return initVod(); }
  init();   // existing live boot, unchanged
}
window.addEventListener('load', boot);

// ?dbg: alongside the renderer badge from the hoast360 bundle (top-left),
// surface the codec capability probes (top-right) using the same module
// as the standalone /check/ page, so an in-player screenshot carries the
// full diagnosis. Probes are static-asset based and independent of the
// stream (see check/probes.js).
if (new URLSearchParams(location.search).has('dbg')) {
  (function () {
    var sc = document.createElement('script');
    sc.src = '/check/probes.js';
    sc.onload = function () {
      runCapabilityProbes('/check/').then(function (out) {
        var pre = document.createElement('pre');
        pre.id = 'capProbes';
        pre.style.cssText = 'position:absolute;top:8px;right:8px;z-index:9999;'
          + 'max-width:min(560px,60%);white-space:pre-wrap;word-break:break-word;'
          + 'background:rgba(0,0,0,.72);color:#0f0;font:10px ui-monospace,monospace;'
          + 'line-height:1.35;padding:4px 7px;border-radius:4px;pointer-events:none;margin:0';
        pre.textContent = out.text;
        (document.querySelector('.player') || document.body).appendChild(pre);
      });
    };
    document.head.appendChild(sc);
  })();
}

(function(){
  var root=document.documentElement, btn=document.getElementById('themeBtn');
  var SUN='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4l1.4-1.4M18 6l1.4-1.4"/></svg>';
  var MOON='<svg viewBox="0 0 24 24" fill="currentColor"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  function eff(){ var t=root.getAttribute('data-theme'); if(t) return t; return matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'; }
  function paint(){ btn.innerHTML = eff()==='dark' ? SUN : MOON; }
  var saved=null; try{ saved=localStorage.getItem('theme'); }catch(e){}
  if(saved==='dark'||saved==='light') root.setAttribute('data-theme',saved);
  paint();
  btn.addEventListener('click',function(){ var next=eff()==='dark'?'light':'dark';
    root.setAttribute('data-theme',next); try{ localStorage.setItem('theme',next); }catch(e){} paint(); });
  try{ matchMedia('(prefers-color-scheme:dark)').addEventListener('change',paint); }catch(e){}
})();

// External links open in a new tab; same-origin navigation (anchors,
// nav, tabs) stays in-window. Delegated at capture time so links
// injected later (brand.json content, download rows) are covered too.
document.addEventListener('click', function (e) {
  var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
  if (a && a.origin && a.origin !== location.origin && !a.target) {
    a.target = '_blank'; a.rel = 'noopener';
  }
}, true);
