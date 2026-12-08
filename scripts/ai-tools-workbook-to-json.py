"""Converts AI-Tool-Categories.xlsx (and the short category slugs from the AI-Tool-Categories.zip mock-up) into
src/lib/ai-tools/workbook.json, the structured file the site imports from. Visitors never need the workbook.

Usage: python3 -I scripts/ai-tools-workbook-to-json.py AI-Tool-Categories.xlsx AI-Tool-Categories.zip out.json

- "Category Index" gives category numbers, exact names and display order.
- "Tool Websites" gives the category-to-tool listings, tool names and official URLs (joined by category number).
- Tools already on the site keep their existing profile: EXISTING maps workbook names to existing slugs.
"""
import json, re, sys, unicodedata, zipfile
import openpyxl

# Workbook name -> existing /software/{slug}/ profile (checked against the production catalogue on 2026-12-08).
EXISTING = {
    "ActiveCampaign": "activecampaign", "Adobe Firefly": "adobe-firefly", "Ahrefs": "ahrefs", "Apollo": "apollo-io",
    "Asana": "asana", "Bolt": "bolt-new", "Brevo": "brevo", "Buffer": "buffer", "Canva": "canva", "ChatGPT": "chatgpt",
    "Claude": "claude", "ClickUp": "clickup", "Cursor": "cursor", "Descript": "descript", "ElevenLabs": "elevenlabs",
    "Fireflies": "fireflies-ai", "Gemini": "google-gemini", "GitHub Copilot": "github-copilot", "Gong": "gong",
    "Grammarly": "grammarly", "HeyGen": "heygen", "Hootsuite": "hootsuite", "HubSpot": "hubspot",
    "Hugging Face": "hugging-face", "Intercom": "intercom", "Jasper": "jasper", "Jotform": "jotform",
    "Klaviyo": "klaviyo", "Lovable": "lovable", "Mailchimp": "mailchimp", "Midjourney": "midjourney",
    "Motion": "motion", "Notion": "notion", "Otter": "otter-ai", "Perplexity": "perplexity", "Reclaim": "reclaim-ai",
    "Runway": "runway", "Semrush": "semrush", "Shopify": "shopify", "Sprout Social": "sprout-social", "Suno": "suno",
    "Superhuman": "superhuman", "Surfer": "surfer", "SurveyMonkey": "surveymonkey", "Synthesia": "synthesia",
    "Tableau": "tableau", "Typeform": "typeform", "Wordtune": "wordtune", "Zapier": "zapier", "Zendesk": "zendesk",
    "monday.com": "monday-com", "n8n": "n8n", "v0": "v0",
}


# Slugs of the site's existing (non-AI) categories. A mock-up slug that clashes gets an "ai-" prefix instead.
EXISTING_CATEGORY_SLUGS = {
    "ai-assistants", "automation", "cloud-storage", "communication-and-meetings", "customer-support",
    "databases-and-backend", "design-and-creative", "developer-tools", "docs-notes-and-whiteboards", "email-marketing",
    "hosting-and-deployment", "marketing-and-business", "project-and-task-management", "sales-and-crm", "security",
    "website-builders-and-cms", "ai-tools", "tool",
}


def slugify(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def rows(ws):
    return [r for r in ws.iter_rows(values_only=True) if any(c is not None for c in r)][1:]


def main(xlsx, zpath, out):
    wb = openpyxl.load_workbook(xlsx, read_only=True, data_only=True)
    index = rows(wb["Category Index"])
    listings = rows(wb["Tool Websites"])
    # Short slugs from the mock-up: each ai-tools/{slug}/index.html has the category name as its <h1>.
    short = {}
    with zipfile.ZipFile(zpath) as z:
        for n in z.namelist():
            m = re.fullmatch(r"ai-tools/([a-z0-9-]+)/index\.html", n)
            if not m:
                continue
            h1 = re.search(r"<h1>(.*?)</h1>", z.read(n).decode("utf8"), re.S)
            name = h1.group(1).replace("&amp;", "&").strip()
            short[name] = m.group(1)
    cats, tools = [], {}
    for no, name, *_ in index:
        no = int(no)
        name = str(name).strip()
        if name not in short:
            sys.exit(f"No mock-up slug for category {no} {name!r}")
        mock = short[name]
        slug = f"ai-{mock}" if mock in EXISTING_CATEGORY_SLUGS else mock
        cats.append({"no": no, "name": name, "slug": slug, "mock_slug": mock, "tools": []})
    by_no = {c["no"]: c for c in cats}
    for no, cname, tname, url in listings:
        no, tname, url = int(no), str(tname).strip(), str(url).strip()
        cat = by_no[no]
        if cat["name"] != str(cname).strip():
            sys.exit(f"Category name mismatch for {no}: {cname!r}")
        t = tools.setdefault(tname, {"name": tname, "url": url, "existing": tname in EXISTING,
                                    "slug": EXISTING.get(tname) or slugify(tname), "categories": []})
        if t["url"] != url:
            sys.exit(f"{tname} has two different URLs")
        t["categories"].append(no)
        cat["tools"].append(t["slug"])
    missing = set(EXISTING) - set(tools)
    if missing:
        sys.exit(f"EXISTING names not in the workbook: {sorted(missing)}")
    data = {
        "source": "AI-Tool-Categories.xlsx (sheets: Category Index, Tool Websites)",
        "categories": cats,
        "tools": sorted(tools.values(), key=lambda t: t["slug"]),
    }
    with open(out, "w") as f:
        json.dump(data, f, indent=1, ensure_ascii=False)
        f.write("\n")
    n_new = sum(not t["existing"] for t in tools.values())
    print(f"{len(cats)} categories, {len(listings)} listings, {len(tools)} unique tools "
          f"({len(tools) - n_new} existing, {n_new} new)")


if __name__ == "__main__":
    main(*sys.argv[1:4])
