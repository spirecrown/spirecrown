import { copyrightYear } from "./year";

function writeYear(): void {
  for (const element of document.querySelectorAll("[data-year]")) {
    element.textContent = copyrightYear(new Date());
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", writeYear);
} else {
  writeYear();
}
