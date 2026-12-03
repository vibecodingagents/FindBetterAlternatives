export const PRICE_LABELS: Record<string, string> = {
  unknown: "Pricing not stated",
  free: "Free",
  freemium: "Free plan available",
  paid: "Paid",
  subscription: "Subscription",
  one_time: "One-time purchase",
  open_source: "Open source",
  contact_sales: "Contact sales",
};

export const PLATFORM_LABELS: Record<string, string> = {
  web: "Web",
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
  ios: "iOS",
  android: "Android",
  browser_extension: "Browser extension",
  api: "API",
  self_hosted: "Self-hosted",
};

export const longDate = (iso: string | null | undefined): string =>
  iso
    ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    : "";
