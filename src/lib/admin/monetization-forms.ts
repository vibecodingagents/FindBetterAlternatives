import { int, str } from "../forms";
import type { AffiliateInput } from "../monetization/affiliates";
import type { CampaignInput } from "../monetization/promotions";

export const affiliateInput = (form: FormData): AffiliateInput => ({
  softwareId: int(form, "software_id") ?? 0,
  partner: str(form, "partner"),
  approvedUrl: str(form, "approved_url"),
  buttonLabel: str(form, "button_label"),
  disclosure: str(form, "disclosure"),
  partnershipVerifiedAt: str(form, "partnership_verified_at"),
  lastReviewedAt: str(form, "last_reviewed_at"),
});

export const campaignInput = (form: FormData): CampaignInput => ({
  advertiserId: int(form, "advertiser_id"),
  softwareId: int(form, "software_id"),
  placement: str(form, "placement"),
  targetCategoryId: int(form, "target_category_id"),
  targetSoftwareId: int(form, "target_software_id"),
  headline: str(form, "headline"),
  body: str(form, "body"),
  creativeMediaId: int(form, "creative_media_id"),
  destinationUrl: str(form, "destination_url"),
  disclosureLabel: str(form, "disclosure_label") || "Sponsored",
  startAt: str(form, "start_at"),
  endAt: str(form, "end_at"),
  priority: int(form, "priority"),
  paidStatus: str(form, "paid_status") || "unpaid",
  paymentReference: str(form, "payment_reference"),
});

/** Echo of submitted values (snake_case, as stored) so a failed form keeps the editor's input. */
export const formEcho = (form: FormData): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string" && k !== "_csrf") out[k] = v;
  return out;
};
