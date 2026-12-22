/* The moving logo, the menu on phones, and the copy button on the contact page. */
import { Iris, O, swing } from "./iris.js";

const calm = matchMedia("(prefers-reduced-motion: reduce)").matches, REST = 44;
/** The logo closes and opens like a camera taking a picture, and the two o's blink with it. */
for (const brand of document.querySelectorAll(".brand")) {
  const mark = brand.querySelector(".mark"), eyes = [...brand.querySelectorAll(".o")];
  const parts = [[new Iris(mark, REST, {}, (hole) => { if (!calm) mark.style.transform = `rotate(${((hole - REST) * 2.4).toFixed(2)}deg)`; }), REST], ...eyes.map((e) => [new Iris(e, O.hole, O), O.hole])];
  let timer = 0, seen = false;
  const shoot = () => {
    clearTimeout(timer);
    if (!seen || document.hidden) return;
    for (const [iris] of parts) iris.to(6, 420, swing);
    timer = setTimeout(() => { for (const [iris, rest] of parts) iris.to(rest, 800); timer = setTimeout(shoot, 3200); }, 520);
  };
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; clearTimeout(timer); if (seen) timer = setTimeout(shoot, 700); }).observe(brand);
  document.addEventListener("visibilitychange", () => { clearTimeout(timer); if (!document.hidden) timer = setTimeout(shoot, 1000); });
  if (matchMedia("(hover: hover)").matches) brand.addEventListener("pointerenter", shoot);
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
