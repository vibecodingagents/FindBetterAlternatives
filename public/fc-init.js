// Google "Privacy & messaging" helper, kept in a file because the CSP blocks inline scripts.
// Loaded with Google's consent message for visitors in the EEA, UK and Switzerland (see GoogleScripts.astro).
(function () {
  // Google's documented "googlefcPresent" signal: an invisible named frame.
  function signal() {
    if (window.frames["googlefcPresent"]) return;
    if (!document.body) return setTimeout(signal, 0);
    var f = document.createElement("iframe");
    f.style.cssText = "width:0;height:0;border:none;z-index:-1000;left:-1000px;top:-1000px;display:none";
    f.name = "googlefcPresent";
    document.body.appendChild(f);
  }
  signal();
  // "Change ad choices" on the Cookie settings page reopens Google's message.
  var btn = document.getElementById("fc-revoke");
  if (btn) {
    btn.hidden = false;
    btn.addEventListener("click", function () {
      var fc = (window.googlefc = window.googlefc || {});
      fc.callbackQueue = fc.callbackQueue || [];
      fc.callbackQueue.push(function () {
        window.googlefc.showRevocationMessage();
      });
    });
  }
})();
