import { expect, it, vi } from "vitest";
import { lazily } from "../src/lazily";

it("lazily makes nothing until it is called, then makes one value and keeps it", () => {
  const make = vi.fn(() => ({}));
  const value = lazily(make);
  expect(make).not.toHaveBeenCalled();
  const first = value();
  expect(value()).toBe(first);
  expect(make).toHaveBeenCalledTimes(1);
});

it("lazily keeps a value that is undefined", () => {
  const make = vi.fn(() => undefined);
  const value = lazily(make);
  value();
  value();
  expect(make).toHaveBeenCalledTimes(1);
});
