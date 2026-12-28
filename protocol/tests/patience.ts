// Setup for the web and the server tests. Vitest's waitFor gives up after one second, which a busy
// CI runner can pass, so a wait that sets no limit of its own gets ten.
import { vi } from "vitest";

const { waitFor } = vi;
vi.waitFor = (callback, options) =>
  waitFor(callback, typeof options === "number" ? options : { timeout: 10_000, ...options });
