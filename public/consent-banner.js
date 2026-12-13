// Cookie banner helper. The banner works without this file (its buttons post to /consent/); this only fixes what a
// visitor sees on pages that are out of date:
//   - after Accept or Decline, the banner hides at once, so a slow connection doesn't look like a dead button;
//   - a page opened before the choice (another tab or window, or one restored with the Back button) hides its banner
//     as soon as it is shown or focused again, once every purpose the banner asked about has been decided.
(function () {
  var banner = document.querySelector("[data-consent-banner]");
  if (!banner) return;
  var names = (banner.getAttribute("data-cookies") || "").split(" ").filter(Boolean);
  function decided() {
    var jar = "; " + document.cookie + ";";
    return (
      names.length > 0 &&
      names.every(function (n) {
        return jar.indexOf("; " + n + "=granted;") !== -1 || jar.indexOf("; " + n + "=denied;") !== -1;
      })
    );
  }
  function sync() {
    banner.style.display = decided() ? "none" : "";
  }
  sync();
  window.addEventListener("pageshow", sync);
  window.addEventListener("focus", sync);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") sync();
  });
  var form = banner.querySelector("form");
  if (form)
    form.addEventListener("submit", function () {
      // After the browser has read the clicked button, so the choice is still sent.
      setTimeout(function () {
        banner.style.display = "none";
      }, 0);
    });
})();
