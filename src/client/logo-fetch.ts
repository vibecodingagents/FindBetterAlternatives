/**
 * Progressive enhancement for "Fetch logos": posts one small batch at a time to the JSON endpoint and lists each
 * result. Without JavaScript the form posts normally and processes one batch per click.
 */
const form = document.querySelector<HTMLFormElement>("#logo-form");
const progress = document.querySelector<HTMLElement>("#logo-progress");
const list = document.querySelector<HTMLUListElement>("#logo-results");
const token = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content ?? "";

interface LogoResult {
  id: number;
  name: string;
  ok: boolean;
  message: string;
}
interface Batch {
  results?: LogoResult[];
  lastId?: number;
  done?: boolean;
  error?: string;
}

function addResult(r: LogoResult): void {
  if (!list) return;
  const li = document.createElement("li");
  li.className = r.ok ? "text-green-800" : "text-amber-800";
  const a = document.createElement("a");
  a.href = `/admin/software/${r.id}/`;
  a.className = "underline";
  a.textContent = r.name;
  li.append(a, `: ${r.message}`);
  list.append(li);
}

if (form && progress) {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const button = form.querySelector("button");
    if (button) button.disabled = true;
    document.querySelector("#logo-empty")?.remove();
    const drafts = (form.elements.namedItem("drafts") as HTMLSelectElement | null)?.value ?? "1";
    let after = Number((form.elements.namedItem("after") as HTMLInputElement | null)?.value ?? 0);
    void (async () => {
      let ok = 0;
      let failed = 0;
      for (let i = 0; i < 1000; i++) {
        const res = await fetch(`/admin/import/logos/batch/?after=${after}&drafts=${drafts}`, {
          method: "POST",
          headers: { "X-CSRF-Token": token },
          credentials: "same-origin",
        }).catch(() => null);
        const body = res
          ? ((await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as Batch)
          : { error: "network error" };
        if (!res?.ok || body.error) {
          progress.textContent = `Stopped: ${body.error ?? "request failed"}. Press the button again to continue from here; logos already attached are kept.`;
          const input = form.elements.namedItem("after") as HTMLInputElement | null;
          if (input) input.value = String(after);
          if (button) button.disabled = false;
          return;
        }
        for (const r of body.results ?? []) {
          addResult(r);
          if (r.ok) ok++;
          else failed++;
        }
        after = body.lastId ?? after;
        progress.textContent = `${ok} logos attached, ${failed} skipped${body.done ? ". Finished." : "… working"}`;
        if (body.done) break;
      }
      if (button) button.disabled = false;
    })();
  });
}

export {};
