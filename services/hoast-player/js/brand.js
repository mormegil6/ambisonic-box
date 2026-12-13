// Optional per-deployment branding, kept out of this committed page so it
// stays the single source and cannot drift. A deployment mounts /brand.json
// (see docker-compose.override.yml.example); without it the page is generic.
// Keys: lead (About paragraph HTML), reference (Reference section body),
// copyright (a footer row HTML), vodDownloads (a VOD-page HTML block of
// clip download links; it overrides VOD_DL_DEFAULT, the pinned-release
// links this generic image already ships), privacy (controller,
// recipients, authority: plain-text paragraphs, each {en, pl}, added to
// the built-in PRIVACY_DEFAULT notice). The file is fetched once, in
// shared.js (BRAND_JSON), and the VOD page reads the same answer.
BRAND_JSON
  .then(function (b) {
    if (!b) return;
    // Stash FIRST. This callback can run while the parser is still
    // blocked downloading the hoast360 bundle, i.e. BEFORE the later
    // script files have run: any unguarded call into them here throws
    // and would abort the whole apply (which is exactly how the guest
    // notice silently broke: showVodDownloads was not defined yet and
    // the old catch ate the ReferenceError).
    BRAND_DATA = b;
    window.__GUEST_BRAND__ = { d: b.guestDisclaimer, a: b.affiliationNotice };
    window.__PRIVACY_BRAND__ = b.privacy || null;
    if (typeof renderGuestNotice === 'function') renderGuestNotice(window.__LAST_EP__);
    if (typeof renderPrivacy === 'function') renderPrivacy();
    if (typeof showVodDownloads === 'function') showVodDownloads();
    // (the VOD page re-calls showVodDownloads itself, so nothing is
    // lost when the guard skips it here)
    var lead = document.getElementById('aboutLead');
    // MODE comes from shared.js, which runs before this file. It used to
    // be declared in a later block, and referencing it here threw a
    // ReferenceError and aborted the whole brand.json apply at this line,
    // taking the reference, the copyright line and the favicon override
    // with it, silently, on every page load.
    var isVodPage = MODE === 'vod';
    if (b.lead && lead && !isVodPage) lead.innerHTML = b.lead;
    var ref = document.getElementById('brandRef');
    if (b.reference && ref) { ref.innerHTML = b.reference; ref.hidden = false; addBibCopy(ref); }
    var cp = document.getElementById('brandCopyright');
    if (b.copyright && cp) { cp.innerHTML = b.copyright; cp.hidden = false; }
    if (b.favicon) {
      // Replace the <link rel="icon"> element rather than mutating its
      // href: browsers frequently ignore an in-place favicon href change
      // and keep the icon they loaded from the initial markup, so the
      // generic fallback would reappear intermittently.
      var oldIc = document.querySelector('link[rel="icon"]');
      if (oldIc && oldIc.parentNode) oldIc.parentNode.removeChild(oldIc);
      var ic = document.createElement('link');
      ic.rel = 'icon'; ic.href = b.favicon;
      document.head.appendChild(ic);
    }
  })
  .catch(function (e) { if (window.console) console.warn('brand.json apply failed:', e); });

// Add a Copy button to each BibTeX block. navigator.clipboard needs a
// secure context, so fall back to execCommand for plain-http (Tailscale).
var ICON_COPY = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';
var ICON_DONE = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
function addBibCopy(root) {
  (root || document).querySelectorAll('pre.bib').forEach(function (pre) {
    if (pre.dataset.copyReady) return;
    pre.dataset.copyReady = '1';
    var wrap = document.createElement('div');
    wrap.className = 'bibwrap';
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(pre);
    var btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'bibcopy';
    btn.title = 'Copy BibTeX'; btn.setAttribute('aria-label', 'Copy BibTeX');
    btn.innerHTML = ICON_COPY;
    btn.addEventListener('click', function () {
      var text = pre.textContent, mark = function () {
        btn.innerHTML = ICON_DONE; setTimeout(function () { btn.innerHTML = ICON_COPY; }, 1500);
      };
      if (navigator.clipboard && navigator.clipboard.writeText)
        navigator.clipboard.writeText(text).then(mark, function () { bibFallback(text); mark(); });
      else { bibFallback(text); mark(); }
    });
    wrap.appendChild(btn);
  });
}
function bibFallback(text) {
  try {
    var ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); document.execCommand('copy');
    document.body.removeChild(ta);
  } catch (e) {}
}
