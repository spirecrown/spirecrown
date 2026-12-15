// The units page's module, which start.ts loads once the rules' WebAssembly has arrived.
import { showUnitGuide } from "./unit-guide";

await showUnitGuide(document.querySelector("#units") as HTMLElement);
