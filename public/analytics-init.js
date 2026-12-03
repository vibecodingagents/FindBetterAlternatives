// Google Analytics 4 / Tag Manager bootstrap. Served as a file (the CSP forbids inline scripts) and included only on
// public pages for visitors who accepted analytics cookies. IDs come from the script tag's data attributes.
(function () {
  var s = document.currentScript;
  var ga4 = s && s.getAttribute("data-ga4");
  var gtm = s && s.getAttribute("data-gtm");
  var w = window;
  w.dataLayer = w.dataLayer || [];
  function gtag() {
    w.dataLayer.push(arguments);
  }
  w.gtag = gtag;
  // Consent Mode v2: analytics was accepted; advertising signals stay off (ads on this site are non-personalized).
  gtag("consent", "default", {
    analytics_storage: "granted",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });
  if (ga4) {
    gtag("js", new Date());
    gtag("config", ga4);
  }
  if (gtm) {
    w.dataLayer.push({ "gtm.start": new Date().getTime(), event: "gtm.js" });
    var el = document.createElement("script");
    el.async = true;
    el.src = "https://www.googletagmanager.com/gtm.js?id=" + encodeURIComponent(gtm);
    document.head.appendChild(el);
  }
})();
