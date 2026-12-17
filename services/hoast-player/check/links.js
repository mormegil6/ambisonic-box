// Both check pages: a link to another site opens in a new tab, a link on this
// site stays in this one. In a file of its own because the pages' Content
// Security Policy refuses inline scripts.
document.addEventListener('click', function (e) {
  var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
  if (a && a.origin && a.origin !== location.origin && !a.target) {
    a.target = '_blank'; a.rel = 'noopener';
  }
}, true);
