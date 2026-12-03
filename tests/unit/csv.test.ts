import { describe, expect, it } from "vitest";
import { CsvError, decodeUtf8, parseCsv, toCsv } from "~/lib/import/csv";
import { checkHeader, normalizeRow } from "~/lib/import/schema";

describe("CSV parsing", () => {
  it("handles quotes, escaped quotes, embedded newlines, CRLF and blank lines with original line numbers", () => {
    const text = 'name,summary\r\n"Acme, Inc","Says ""hi""\nover two lines"\r\n\r\nBeta,plain\n';
    const rows = parseCsv(text);
    expect(rows).toEqual([
      { line: 1, cells: ["name", "summary"] },
      { line: 2, cells: ["Acme, Inc", 'Says "hi"\nover two lines'] },
      { line: 5, cells: ["Beta", "plain"] },
    ]);
  });

  it("rejects unterminated quotes and stray quotes", () => {
    expect(() => parseCsv('name\n"open')).toThrow(CsvError);
    expect(() => parseCsv('name\nab"c')).toThrow(CsvError);
  });

  it("strips a UTF-8 BOM and rejects invalid UTF-8", () => {
    expect(decodeUtf8(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe("a");
    expect(() => decodeUtf8(new Uint8Array([0x61, 0xff, 0x62]))).toThrow(/UTF-8/);
  });

  it("neutralizes spreadsheet formulas when writing CSV", () => {
    expect(toCsv([["=HYPERLINK(1)", "a,b", "+1"]])).toBe(`'=HYPERLINK(1),"a,b",'+1\r\n`);
  });
});

describe("row normalization", () => {
  const header = ["name", "official_url", "platforms", "publish", "affiliate_url", "price", "mystery"];
  const h = checkHeader(header);

  it("requires the name column", () => {
    expect(() => checkHeader(["slug"])).toThrow(/name/);
    expect(h.warnings).toEqual(["Unknown column “mystery” is ignored."]);
  });

  it("rejects non-http URLs and unknown platforms; ignores publish, price and affiliate data with warnings", () => {
    const bad = normalizeRow(["X", "javascript:alert(1)", "web|toaster", "", "", "", ""], h, header.length);
    expect(bad.row).toBeNull();
    expect(bad.messages.map((m) => m.field)).toEqual(["official_url", "platforms"]);
    const ok = normalizeRow(
      ["My App", "https://www.My-App.com/x", "Web; macOS", "True", "https://aff.example", "$9", ""],
      h,
      header.length,
    );
    expect(ok.row).toMatchObject({
      name: "My App",
      slug: "my-app",
      domain_normalized: "my-app.com",
      platforms: ["web", "macos"],
      price_model: "unknown",
    });
    expect(ok.messages.map((m) => m.field)).toEqual(["publish", "price", "affiliate_url"]);
    expect(ok.messages.every((m) => m.level === "warning")).toBe(true);
  });
});
