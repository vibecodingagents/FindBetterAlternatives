import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { actors, publishThrough, publishedCategory, readySoftware } from "../helpers/fixtures";
import { createRecord } from "~/lib/content/store";
import { ForbiddenError } from "~/lib/auth/permissions";
import { ValidationError, WorkflowError } from "~/lib/errors";
import {
  createAffiliateLink,
  getAffiliateLink,
  setAffiliateActive,
  updateAffiliateLink,
  type AffiliateInput,
} from "~/lib/monetization/affiliates";
import { clickStatement, resolvePromotionOutbound, resolveSoftwareOutbound } from "~/lib/monetization/outbound";
import {
  createCampaign,
  getCampaign,
  livePromotions,
  recordImpressions,
  saveAdvertiser,
  setCampaignStatus,
  updateCampaign,
  type CampaignInput,
} from "~/lib/monetization/promotions";
import { adsForRequest, adsTxt, getAdsense, pageAllowsAds, saveAdSlot, saveAdsense } from "~/lib/monetization/ads";
import { isBot, utcInput } from "~/lib/monetization/common";
import { clickSummary } from "~/lib/monetization/metrics";

let t: TestDb;
let a: Awaited<ReturnType<typeof actors>>;
let catId: number;
let pubId: number;
let draftId: number;
let advertiserId: number;

const hoursFromNow = (h: number) => new Date(Date.now() + h * 3600_000).toISOString().slice(0, 16);
const campaign = (over: Partial<CampaignInput> = {}): CampaignInput => ({
  advertiserId,
  softwareId: null,
  placement: "home_feature",
  targetCategoryId: null,
  targetSoftwareId: null,
  headline: "Try Acme",
  body: "",
  creativeMediaId: null,
  destinationUrl: "https://acme.example.com/?ref=fba",
  disclosureLabel: "Sponsored",
  startAt: hoursFromNow(-1),
  endAt: hoursFromNow(24),
  priority: 0,
  paidStatus: "paid",
  paymentReference: "INV-1",
  ...over,
});
const affiliate = (softwareId: number, over: Partial<AffiliateInput> = {}): AffiliateInput => ({
  softwareId,
  partner: "Example network",
  approvedUrl: "https://partner.example.com/track?id=1",
  buttonLabel: "",
  disclosure: "We may earn a commission.",
  partnershipVerifiedAt: "",
  lastReviewedAt: "",
  ...over,
});
const version = async (id: number) => (await getCampaign(t.db, id))?.version ?? -1;

beforeAll(async () => {
  t = await createTestDb();
  a = await actors(t.db);
  catId = await publishedCategory(t.db, a);
  const p = readySoftware("published-app", catId);
  pubId = await createRecord(t.db, "software", p.values, a.editor, p.rel);
  await publishThrough(t.db, "software", pubId, a);
  const d = readySoftware("draft-app", catId);
  draftId = await createRecord(t.db, "software", d.values, a.editor, d.rel);
  advertiserId = await saveAdvertiser(
    t.db,
    null,
    { name: "Acme Ltd", email: "ads@acme.example", notes: "" },
    a.monetization,
  );
});
afterAll(async () => {
  await t.dispose();
});

describe("outbound /go/ resolution", () => {
  it("uses the official URL for published software and refuses drafts and unknown slugs", async () => {
    expect(await resolveSoftwareOutbound(t.db, "published-app")).toMatchObject({
      url: "https://published-app.example.com",
      type: "official",
    });
    expect(await resolveSoftwareOutbound(t.db, "draft-app")).toBeNull();
    expect(await resolveSoftwareOutbound(t.db, "nope")).toBeNull();
  });

  it("creates affiliate links inactive and only activates them once the partnership is verified", async () => {
    const id = await createAffiliateLink(t.db, affiliate(pubId), a.monetization);
    const link = await getAffiliateLink(t.db, id);
    expect(link?.active).toBe(0);
    await expect(setAffiliateActive(t.db, id, link?.version ?? 0, true, a.monetization)).rejects.toBeInstanceOf(
      WorkflowError,
    );
    expect((await resolveSoftwareOutbound(t.db, "published-app"))?.type).toBe("official");

    await updateAffiliateLink(
      t.db,
      id,
      link?.version ?? 0,
      affiliate(pubId, { partnershipVerifiedAt: "2026-12-01" }),
      a.monetization,
    );
    const v = (await getAffiliateLink(t.db, id))?.version ?? 0;
    await setAffiliateActive(t.db, id, v, true, a.monetization);
    expect(await resolveSoftwareOutbound(t.db, "published-app")).toMatchObject({
      url: "https://partner.example.com/track?id=1",
      type: "affiliate",
    });

    // Editing deactivates again, so a changed destination is never live without a fresh activation.
    const v2 = (await getAffiliateLink(t.db, id))?.version ?? 0;
    await updateAffiliateLink(
      t.db,
      id,
      v2,
      affiliate(pubId, { partnershipVerifiedAt: "2026-12-01", approvedUrl: "https://partner.example.com/new" }),
      a.monetization,
    );
    expect((await getAffiliateLink(t.db, id))?.active).toBe(0);
    expect((await resolveSoftwareOutbound(t.db, "published-app"))?.type).toBe("official");
    // Stale version is a conflict, not a silent overwrite.
    await expect(setAffiliateActive(t.db, id, v2, true, a.monetization)).rejects.toThrow();
  });

  it("rejects non-https destinations and enforces the monetization role", async () => {
    await expect(
      createAffiliateLink(t.db, affiliate(pubId, { approvedUrl: "http://x.example.com" }), a.monetization),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createAffiliateLink(t.db, affiliate(pubId, { approvedUrl: "javascript:alert(1)" }), a.monetization),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(createAffiliateLink(t.db, affiliate(pubId), a.editor)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createAffiliateLink(t.db, affiliate(pubId), a.publisher)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createCampaign(t.db, campaign(), a.editor)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(saveAdsense(t.db, { enabled: false, publisherId: "" }, null, a.editor)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    // …and the monetization role cannot edit editorial content.
    const s = readySoftware("sneaky", catId);
    await expect(createRecord(t.db, "software", s.values, a.monetization, s.rel)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe("paid promotions", () => {
  it("shows only active, paid or waived campaigns inside their window", async () => {
    const live = await createCampaign(t.db, campaign({ headline: "Live" }), a.monetization);
    const unpaid = await createCampaign(t.db, campaign({ headline: "Unpaid", paidStatus: "invoiced" }), a.monetization);
    const future = await createCampaign(
      t.db,
      campaign({ headline: "Future", startAt: hoursFromNow(48), endAt: hoursFromNow(72) }),
      a.monetization,
    );
    // Draft campaigns are never shown.
    expect(await livePromotions(t.db, "home_feature")).toEqual([]);
    for (const id of [live, unpaid, future])
      await setCampaignStatus(t.db, id, await version(id), "active", a.monetization);
    const shown = (await livePromotions(t.db, "home_feature")).map((p) => p.headline);
    expect(shown).toEqual(["Live"]);
    expect(await resolvePromotionOutbound(t.db, live)).toMatchObject({ type: "promotion" });
    expect(await resolvePromotionOutbound(t.db, unpaid)).toBeNull();
    expect(await resolvePromotionOutbound(t.db, future)).toBeNull();

    // Expiry needs no job: a later "now" hides it.
    const later = new Date(Date.now() + 25 * 3600_000).toISOString();
    expect(await livePromotions(t.db, "home_feature", {}, later)).toEqual([]);

    await setCampaignStatus(t.db, live, await version(live), "paused", a.monetization);
    expect(await livePromotions(t.db, "home_feature")).toEqual([]);
  });

  it("targets category and alternatives placements and enforces slot limits", async () => {
    const mk = (headline: string) =>
      createCampaign(
        t.db,
        campaign({ headline, placement: "sponsored_alternative", targetSoftwareId: pubId }),
        a.monetization,
      );
    await expect(
      createCampaign(t.db, campaign({ placement: "sponsored_alternative" }), a.monetization),
    ).rejects.toBeInstanceOf(ValidationError);
    const first = await mk("Alt one");
    const second = await mk("Alt two");
    await setCampaignStatus(t.db, first, await version(first), "active", a.monetization);
    // sponsored_alternative has a single slot per target page.
    await expect(
      setCampaignStatus(t.db, second, await version(second), "active", a.monetization),
    ).rejects.toBeInstanceOf(WorkflowError);
    expect((await livePromotions(t.db, "sponsored_alternative", { softwareId: pubId })).map((p) => p.headline)).toEqual(
      ["Alt one"],
    );
    expect(await livePromotions(t.db, "sponsored_alternative", { softwareId: draftId })).toEqual([]);

    const cat = await createCampaign(
      t.db,
      campaign({ headline: "Cat", placement: "category_feature", targetCategoryId: catId }),
      a.monetization,
    );
    await setCampaignStatus(t.db, cat, await version(cat), "active", a.monetization);
    expect(await livePromotions(t.db, "category_feature", { categoryId: catId })).toHaveLength(1);
    expect(await livePromotions(t.db, "category_feature", { categoryId: catId + 999 })).toHaveLength(0);
  });

  it("validates schedules, refuses activating ended campaigns and detects stale edits", async () => {
    await expect(
      createCampaign(t.db, campaign({ startAt: hoursFromNow(5), endAt: hoursFromNow(1) }), a.monetization),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createCampaign(t.db, campaign({ destinationUrl: "http://insecure.example.com" }), a.monetization),
    ).rejects.toBeInstanceOf(ValidationError);
    const old = await createCampaign(
      t.db,
      campaign({ placement: "banner", startAt: hoursFromNow(-48), endAt: hoursFromNow(-24) }),
      a.monetization,
    );
    await expect(setCampaignStatus(t.db, old, await version(old), "active", a.monetization)).rejects.toBeInstanceOf(
      WorkflowError,
    );
    const v = await version(old);
    await updateCampaign(t.db, old, v, campaign({ placement: "banner", headline: "Renewed" }), a.monetization);
    await expect(updateCampaign(t.db, old, v, campaign({ placement: "banner" }), a.monetization)).rejects.toThrow();
    expect((await getCampaign(t.db, old))?.headline).toBe("Renewed");
  });

  it("treats datetime-local input as UTC", () => {
    expect(utcInput("2026-12-03T10:30")).toBe("2026-12-03T10:30:00.000Z");
    expect(utcInput("not a date")).toBeNull();
  });
});

describe("click and impression statistics", () => {
  it("aggregates clicks per day without identifying visitors", async () => {
    const o = await resolveSoftwareOutbound(t.db, "published-app");
    if (!o) throw new Error("expected outbound");
    await clickStatement(t.db, o, "profile").run();
    await clickStatement(t.db, o, "profile").run();
    const row = await t.db
      .prepare("SELECT clicks FROM click_stats WHERE software_id = ? AND placement = 'profile'")
      .bind(pubId)
      .first<{ clicks: number }>();
    expect(row?.clicks).toBe(2);
    const live = await livePromotions(t.db, "category_feature", { categoryId: catId });
    await recordImpressions(t.db, live);
    const summary = await clickSummary(t.db, 30);
    expect(summary.byType.find((r) => r.link_type === "official")?.clicks).toBe(2);
  });

  it("recognises common bots and missing user agents", () => {
    expect(isBot("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBe(true);
    expect(isBot(null)).toBe(true);
    expect(isBot("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36")).toBe(
      false,
    );
  });
});

describe("AdSense settings", () => {
  it("validates the publisher ID and keeps ads off until fully configured", async () => {
    await expect(
      saveAdsense(t.db, { enabled: true, publisherId: "pub-123" }, null, a.monetization),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(saveAdsense(t.db, { enabled: true, publisherId: "" }, null, a.monetization)).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(adsTxt(await getAdsense(t.db))).toBe("");

    await saveAdsense(t.db, { enabled: true, publisherId: "ca-pub-1234567890123456" }, null, a.monetization);
    const s = await getAdsense(t.db);
    expect(adsTxt(s)).toBe("google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n");
    // Enabled but no slot configured → nothing renders; a slot without consent → configured but inactive.
    expect((await adsForRequest(t.db, "granted")).active).toBe(false);
    await expect(
      saveAdSlot(
        t.db,
        { placement: "software_sidebar", enabled: true, slotId: "", format: "auto", minHeight: 250 },
        a.monetization,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    await saveAdSlot(
      t.db,
      { placement: "software_sidebar", enabled: true, slotId: "1234567890", format: "auto", minHeight: 250 },
      a.monetization,
    );
    expect(await adsForRequest(t.db, undefined)).toMatchObject({ configured: true, active: false });
    expect(await adsForRequest(t.db, "denied")).toMatchObject({ configured: true, active: false });
    expect(await adsForRequest(t.db, "granted")).toMatchObject({ configured: true, active: true });
    // EEA/UK/Swiss visitors: Google's certified consent message asks instead of the site banner (on by default).
    expect(await adsForRequest(t.db, undefined, true)).toMatchObject({ configured: true, active: true, cmp: "google" });
    expect(await adsForRequest(t.db, "denied", false)).toMatchObject({ active: false, cmp: "site" });
    // A stale settings version is refused.
    await expect(
      saveAdsense(t.db, { enabled: false, publisherId: "" }, (s.version ?? 0) - 1, a.monetization),
    ).rejects.toThrow();
    // With Google's message switched off, EEA/UK/Swiss visitors fall back to the site banner.
    expect(s.googleConsent).toBe(true);
    await saveAdsense(
      t.db,
      { enabled: true, publisherId: "ca-pub-1234567890123456", googleConsent: false },
      s.version,
      a.monetization,
    );
    expect((await getAdsense(t.db)).googleConsent).toBe(false);
    expect(await adsForRequest(t.db, undefined, true)).toMatchObject({ active: false, cmp: "site" });
    expect(await adsForRequest(t.db, "granted", true)).toMatchObject({ active: true, cmp: "site" });
  });
});

describe("pages without ads", () => {
  it("keeps AdSense off the about, privacy and contact pages, the homepage and sponsored pages", () => {
    for (const slug of ["about", "privacy", "contact"]) expect(pageAllowsAds({ template: "page", slug })).toBe(false);
    expect(pageAllowsAds({ template: "home", slug: "home" })).toBe(false);
    expect(pageAllowsAds({ template: "sponsored", slug: "x" })).toBe(false);
    expect(pageAllowsAds({ template: "page", slug: "terms" })).toBe(true);
    expect(pageAllowsAds({ template: "guide", slug: "about" })).toBe(true);
  });
});
