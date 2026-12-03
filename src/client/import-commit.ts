/**
 * Progressive enhancement for the import commit button: posts one batch at a time to the JSON endpoint and
 * shows progress, then reloads. Without JavaScript the form posts normally, one batch per click.
 */
const form = document.querySelector<HTMLFormElement>("#commit-form");
const progress = document.querySelector<HTMLElement>("#commit-progress");
const token = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content ?? "";

interface BatchResult {
  committed?: number;
  remaining?: number;
  status?: string;
  error?: string;
}

if (form && progress) {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const button = form.querySelector("button");
    if (button) button.disabled = true;
    void (async () => {
      let created = 0;
      for (let attempt = 0; attempt < 1000; attempt++) {
        const res = await fetch(`/admin/import/${form.dataset["job"] ?? ""}/commit/`, {
          method: "POST",
          headers: { "X-CSRF-Token": token },
          credentials: "same-origin",
        });
        const body = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as BatchResult;
        if (!res.ok || body.error) {
          progress.textContent = `Stopped: ${body.error ?? res.statusText}. Reload and retry; completed batches are kept.`;
          if (button) button.disabled = false;
          return;
        }
        created += body.committed ?? 0;
        progress.textContent = `${created} drafts created, ${body.remaining ?? 0} remaining…`;
        if (body.status === "completed") break;
      }
      window.location.reload();
    })();
  });
}
