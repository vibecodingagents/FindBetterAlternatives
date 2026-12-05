// Google Analytics 4 / Tag Manager bootstrap with Google Consent Mode v2. Served as a file (the CSP forbids inline
// scripts) and included only on public pages for visitors who have not declined analytics. IDs and the visitor's
// choice come from the script tag's data attributes:
//   data-consent="denied"  - no choice yet: GA4 runs with analytics storage off (no cookies; cookieless pings only)
//   data-consent="granted" - accepted: full GA4, and Tag Manager if configured
// Advertising signals always stay off (ads on this site are non-personalized).
(function () {
  var s = document.currentScript;
  var ga4 = s && s.getAttribute("data-ga4");
  var gtm = s && s.getAttribute("data-gtm");
  var granted = s && s.getAttribute("data-consent") === "granted";
  var w = window;
  w.dataLayer = w.dataLayer || [];
  function gtag() {
    w.dataLayer.push(arguments);
  }
  w.gtag = gtag;
  gtag("consent", "default", {
    analytics_storage: granted ? "granted" : "denied",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });
  gtag("set", "ads_data_redaction", true);
  if (ga4) {
    gtag("js", new Date());
    gtag("config", ga4);
  }
  if (gtm && granted) {
    w.dataLayer.push({ "gtm.start": new Date().getTime(), event: "gtm.js" });
    var el = document.createElement("script");
    el.async = true;
    el.src = "https://www.googletagmanager.com/gtm.js?id=" + encodeURIComponent(gtm);
    document.head.appendChild(el);
  }
})();
