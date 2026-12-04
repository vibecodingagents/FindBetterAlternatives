import { describe, expect, it, vi } from "vitest";
import { inquiryEmail, sendInquiryEmail } from "~/lib/notify";

const q = {
  id: 42,
  kind: "correction" as const,
  name: "Ada\r\nBcc: evil@example.test",
  email: "ada@example.test",
  subjectUrl: "https://findbetteralternatives.com/software/notion/",
  message: "The pricing line is out of date.\n<b>not html</b>",
};
const origin = "https://staging.example.test";

describe("inquiry email notifications", () => {
  it("is off without a Resend key and sends nothing", async () => {
    const f = vi.fn();
    expect(await sendInquiryEmail({}, q, origin, f)).toBe("off");
    expect(f).not.toHaveBeenCalled();
  });

  it("sends a plain-text email to the inbox with the visitor in Reply-To", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await sendInquiryEmail({ RESEND_API_KEY: "re_test", APP_ENV: "production" }, q, origin, f)).toBe("sent");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBe("inquiry-42");
    const body = JSON.parse(String(init.body));
    expect(body.to).toEqual(["hello@findbetteralternatives.com"]);
    expect(body.reply_to).toBe("ada@example.test");
    expect(body.from).toContain("@findbetteralternatives.com");
    expect(body.subject).toBe("[Correction] Ada Bcc: evil@example.test"); // no header injection: one line only
    expect(body.text).toContain(`${origin}/admin/inquiries/42/`);
    expect(body.text).toContain("<b>not html</b>");
    expect(body).not.toHaveProperty("html");
  });

  it("tags non-production emails and honours configured addresses", () => {
    const m = inquiryEmail({ APP_ENV: "staging", NOTIFY_EMAIL_TO: "team@example.test" }, q, origin);
    expect(m.subject.startsWith("[staging · Correction]")).toBe(true);
    expect(m.to).toEqual(["team@example.test"]);
  });

  it("reports a failure without throwing (the inquiry is already saved)", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const f = vi.fn(async () => new Response("bad", { status: 422 }));
    expect(await sendInquiryEmail({ RESEND_API_KEY: "re_test" }, q, origin, f)).toBe("failed");
    expect(String(err.mock.calls[0]?.[0])).not.toContain("ada@example.test");
    err.mockRestore();
  });
});
