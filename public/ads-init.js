// Loaded only when ads are enabled and the visitor accepted advertising cookies (see AdSlot.astro).
// V1 requests non-personalized ads until a Google-certified CMP is integrated.
(function () {
  var q = (window.adsbygoogle = window.adsbygoogle || []);
  q.requestNonPersonalizedAds = 1;
  var units = document.querySelectorAll("ins.adsbygoogle[data-fba-slot]");
  for (var i = 0; i < units.length; i++) q.push({});
})();
