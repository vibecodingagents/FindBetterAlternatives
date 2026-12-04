// Loaded only when ads are enabled and the visitor may see them (see GoogleScripts.astro).
// data-consent="google": Google's certified consent message (IAB TCF) decides whether ads are personalized.
// Otherwise the visitor accepted the site's own banner, which offers non-personalized ads only.
(function () {
  var s = document.currentScript;
  var q = (window.adsbygoogle = window.adsbygoogle || []);
  if (!s || s.getAttribute("data-consent") !== "google") q.requestNonPersonalizedAds = 1;
  var units = document.querySelectorAll("ins.adsbygoogle[data-fba-slot]");
  for (var i = 0; i < units.length; i++) q.push({});
})();
