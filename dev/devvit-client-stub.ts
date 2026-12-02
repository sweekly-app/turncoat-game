// Local preview only: stands in for @devvit/web/client outside Reddit.
export function showToast(t: string | { text: string }) {
  const text = typeof t === "string" ? t : t.text;
  let el = document.getElementById("dev-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "dev-toast";
    el.style.cssText = "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);background:#1c1d1f;color:#fff;padding:9px 14px;border-radius:10px;font:600 14px system-ui;z-index:9;transition:opacity .3s";
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.style.opacity = "1";
  clearTimeout((el as unknown as { t?: number }).t);
  (el as unknown as { t?: number }).t = window.setTimeout(() => (el!.style.opacity = "0"), 1800);
}
export function showLoginPrompt() {}
export async function showShareSheet(o: { text?: string }) { showToast(o.text ?? ""); }

// The post's own data, as Devvit gives it to the client (postData {n, date}); the preview derives it from ?day=.
import { previewDate, resolveDay } from "./preview-day.ts";
import { GEN_CURRENT } from "../src/core/tuning.ts";
const day = resolveDay(new URLSearchParams(location.search).get("day"));
export const context = { postData: { n: day, date: previewDate(day), gen: GEN_CURRENT } };
/** Outside Reddit there is nothing to open: a no-op (the client also skips it in the preview). */
export function navigateTo(_url: string | { url: string }) {}
