/* The moving logo, the menu on phones, and the copy button on the contact page. */
import { Iris } from "./iris.js";

const mark = document.getElementById("logo"), REST = 44;
const logo = new Iris(mark, REST, { gap: 9 }, (hole) => { mark.style.transform = `rotate(${((hole - REST) * 1.3).toFixed(2)}deg)`; });
let later = 0;
/** The logo closes and opens again, like a lens taking a picture. */
function click() {
  clearTimeout(later);
  logo.to(8, 380);
  later = setTimeout(() => { logo.to(REST, 720); later = setTimeout(click, 6000); }, 400);
}
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  later = setTimeout(click, 600);
  if (matchMedia("(hover: hover)").matches) mark.closest("a").addEventListener("pointerenter", click);
  document.addEventListener("visibilitychange", () => { clearTimeout(later); if (!document.hidden) later = setTimeout(click, 1500); });
}

const menu = document.getElementById("menu"), links = document.getElementById("links");
const set = (open) => {
  menu.setAttribute("aria-expanded", open);
  menu.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  links.classList.toggle("open", open);
};
menu.onclick = () => set(menu.getAttribute("aria-expanded") !== "true");
addEventListener("keydown", (e) => { if (e.key === "Escape" && links.classList.contains("open")) { set(false); menu.focus(); } });
document.addEventListener("click", (e) => { if (links.classList.contains("open") && !e.target.closest("header")) set(false); });

const copy = document.getElementById("copy");
if (copy && navigator.clipboard) {
  const text = document.getElementById("copyText");
  copy.hidden = false;
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(copy.dataset.copy); text.textContent = "Copied"; } catch { text.textContent = "Not copied"; }
    setTimeout(() => (text.textContent = "Copy"), 2500);
  };
}
