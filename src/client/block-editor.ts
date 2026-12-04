/** Visual block editor (progressive enhancement over the JSON textarea in BlockEditor.astro). */
type Block = Record<string, unknown> & { type: string };
type FieldDef = { key: string; label: string; kind: "text" | "textarea" | "select"; options?: string[]; help?: string };

const FIELDS: Record<string, FieldDef[]> = {
  heading: [
    { key: "level", label: "Level", kind: "select", options: ["2", "3"] },
    { key: "text", label: "Heading text", kind: "text" },
  ],
  rich_text: [
    { key: "markdown", label: "Text", kind: "textarea", help: "**bold**, *italic*, [link](/path/), - list items" },
  ],
  software_cards: [
    { key: "title", label: "Title (optional)", kind: "text" },
    {
      key: "slugs",
      label: "Software slugs",
      kind: "text",
      help: "Comma-separated, e.g. notion, obsidian. Only published profiles appear.",
    },
    {
      key: "more_href",
      label: "See more link (optional)",
      kind: "text",
      help: "Homepage only, e.g. /categories/ai-assistants/. Leave empty to link to the category most of these products are in.",
    },
  ],
  comparison_table: [
    { key: "caption", label: "Caption (optional)", kind: "text" },
    { key: "columns", label: "Columns", kind: "text", help: "Separated by |, e.g. Feature | Notion | Obsidian" },
    { key: "rows", label: "Rows", kind: "textarea", help: "One row per line: Label | cell | cell" },
  ],
  faq: [{ key: "items", label: "Questions", kind: "textarea", help: "One per line: Question? | Answer" }],
  cta: [
    { key: "label", label: "Button label", kind: "text" },
    { key: "href", label: "Link", kind: "text", help: "/internal/path/ or https://…" },
    { key: "style", label: "Style", kind: "select", options: ["primary", "secondary"] },
  ],
  callout: [
    { key: "tone", label: "Tone", kind: "select", options: ["info", "warning"] },
    { key: "markdown", label: "Text", kind: "textarea" },
  ],
  image: [
    { key: "media_id", label: "Image number", kind: "text", help: "The # number shown in Admin → Media library." },
    { key: "alt", label: "Alt text override (optional)", kind: "text" },
    { key: "caption", label: "Caption (optional)", kind: "text" },
  ],
  inquiry_form: [
    {
      key: "kind",
      label: "Form type",
      kind: "select",
      options: ["contact", "submission", "correction", "advertising"],
    },
    { key: "title", label: "Heading (optional)", kind: "text" },
  ],
};

const split = (s: string): string[] => s.split("|").map((x) => x.trim());

/** Block → editable string values. */
function toForm(b: Block): Record<string, string> {
  const f: Record<string, string> = {};
  for (const d of FIELDS[b.type] ?? []) {
    const v = b[d.key];
    if (d.key === "slugs" && Array.isArray(v)) f[d.key] = v.join(", ");
    else if (d.key === "columns" && Array.isArray(v)) f[d.key] = v.join(" | ");
    else if (d.key === "rows" && Array.isArray(v))
      f[d.key] = (v as { label: string; cells: string[] }[]).map((r) => [r.label, ...r.cells].join(" | ")).join("\n");
    else if (d.key === "items" && Array.isArray(v))
      f[d.key] = (v as { q: string; a: string }[]).map((i) => `${i.q} | ${i.a}`).join("\n");
    else f[d.key] = v === undefined || v === null ? "" : String(v);
  }
  return f;
}

/** Editable string values → block (server re-validates everything). */
function fromForm(type: string, f: Record<string, string>): Block {
  const b: Block = { type };
  for (const d of FIELDS[type] ?? []) {
    const v = (f[d.key] ?? "").trim();
    if (d.key === "level") b[d.key] = Number(v) || 2;
    else if (d.key === "media_id") b[d.key] = Number(v.replace(/^#/, "")) || 0;
    else if (d.key === "slugs")
      b[d.key] = v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    else if (d.key === "columns") b[d.key] = split(v).filter(Boolean);
    else if (d.key === "rows")
      b[d.key] = v
        .split("\n")
        .filter((l) => l.trim())
        .map((l) => {
          const [label = "", ...cells] = split(l);
          return { label, cells };
        });
    else if (d.key === "items")
      b[d.key] = v
        .split("\n")
        .filter((l) => l.trim())
        .map((l) => {
          const [q = "", ...rest] = split(l);
          return { q, a: rest.join(" | ") };
        });
    else if (
      v ||
      d.kind === "select" ||
      d.key === "markdown" ||
      d.key === "text" ||
      d.key === "label" ||
      d.key === "href"
    )
      b[d.key] = v;
  }
  return b;
}

const NEW: Record<string, Block> = {
  heading: { type: "heading", level: 2, text: "" },
  rich_text: { type: "rich_text", markdown: "" },
  software_cards: { type: "software_cards", slugs: [] },
  comparison_table: { type: "comparison_table", columns: ["Feature", "", ""], rows: [] },
  faq: { type: "faq", items: [] },
  cta: { type: "cta", label: "", href: "", style: "primary" },
  callout: { type: "callout", tone: "info", markdown: "" },
  image: { type: "image", media_id: 0 },
  inquiry_form: { type: "inquiry_form", kind: "contact" },
};

function init(root: HTMLElement) {
  const textarea = root.querySelector("textarea") as HTMLTextAreaElement;
  const list = root.querySelector("[data-blocks]") as HTMLElement;
  const toolbar = root.querySelector("[data-toolbar]") as HTMLElement;
  let blocks: Block[];
  try {
    const parsed: unknown = JSON.parse(textarea.value || "[]");
    blocks = Array.isArray(parsed) ? (parsed as Block[]) : [];
  } catch {
    return; // leave the raw JSON editor in place so nothing is lost
  }
  toolbar.hidden = false;
  const sync = () => (textarea.value = JSON.stringify(blocks, null, 2));

  function render() {
    list.replaceChildren();
    blocks.forEach((b, i) => {
      const card = document.createElement("fieldset");
      card.className = "rounded border border-slate-300 bg-slate-50 p-3";
      const legend = document.createElement("legend");
      legend.className = "px-1 text-xs font-semibold uppercase text-slate-600";
      legend.textContent = `${i + 1}. ${b.type.replace("_", " ")}`;
      card.append(legend);
      const values = toForm(b);
      for (const d of FIELDS[b.type] ?? []) {
        const wrap = document.createElement("label");
        wrap.className = "mb-2 block text-sm";
        wrap.append(d.label);
        let input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
        if (d.kind === "textarea") {
          input = document.createElement("textarea");
          input.rows = 4;
        } else if (d.kind === "select") {
          input = document.createElement("select");
          for (const o of d.options ?? []) input.append(new Option(o, o));
        } else input = document.createElement("input");
        input.className = "mt-1 block w-full rounded border border-slate-300 bg-white px-2 py-1 text-sm";
        input.value = values[d.key] ?? "";
        input.addEventListener("input", () => {
          values[d.key] = input.value;
          blocks[i] = fromForm(b.type, values);
          sync();
        });
        wrap.append(input);
        if (d.help) {
          const h = document.createElement("span");
          h.className = "mt-0.5 block text-xs text-slate-500";
          h.textContent = d.help;
          wrap.append(h);
        }
        card.append(wrap);
      }
      const controls = document.createElement("div");
      controls.className = "flex gap-2 text-xs";
      const btn = (text: string, fn: () => void, disabled = false) => {
        const x = document.createElement("button");
        x.type = "button";
        x.textContent = text;
        x.disabled = disabled;
        x.className = "rounded border border-slate-300 bg-white px-2 py-0.5 disabled:opacity-40";
        x.addEventListener("click", () => {
          fn();
          sync();
          render();
        });
        controls.append(x);
      };
      btn("Move up", () => blocks.splice(i - 1, 0, ...blocks.splice(i, 1)), i === 0);
      btn("Move down", () => blocks.splice(i + 1, 0, ...blocks.splice(i, 1)), i === blocks.length - 1);
      btn("Remove", () => blocks.splice(i, 1));
      card.append(controls);
      list.append(card);
    });
    if (!blocks.length) {
      const p = document.createElement("p");
      p.className = "text-sm text-slate-500";
      p.textContent = "No blocks yet.";
      list.append(p);
    }
  }

  root.querySelector("[data-add]")?.addEventListener("click", () => {
    const type = (root.querySelector("[data-add-type]") as HTMLSelectElement).value;
    blocks.push(structuredClone(NEW[type] ?? { type }));
    sync();
    render();
  });
  // Editing the JSON directly re-renders the visual editor when it parses.
  textarea.addEventListener("change", () => {
    try {
      const parsed: unknown = JSON.parse(textarea.value);
      if (Array.isArray(parsed)) {
        blocks = parsed as Block[];
        render();
      }
    } catch {
      /* keep the user's text; the server will report the error */
    }
  });
  render();
}

document.querySelectorAll<HTMLElement>("[data-block-editor]").forEach(init);

export {};
