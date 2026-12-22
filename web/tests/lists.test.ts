import { expect, it } from "vitest";
import { listOf, listParts } from "../src/lists";

it("listOf writes none, one, two, and more items the way English does", () => {
  expect(listOf([])).toBe("");
  expect(listOf(["a knight"])).toBe("a knight");
  expect(listOf(["a knight", "a scout"])).toBe("a knight and a scout");
  expect(listOf(["a knight", "a scout", "a cleric"])).toBe("a knight, a scout, and a cleric");
});

it("listOf writes what Intl.ListFormat writes in English", () => {
  const format = new Intl.ListFormat("en", { type: "conjunction" });
  for (const items of [[], ["2.5"], ["2.5", "5.7"], ["2.5", "5.7", "9.1"], ["1", "2", "3", "4"]]) {
    expect(listOf(items)).toBe(format.format(items));
  }
});

it("listParts keeps the items themselves, so they can be links", () => {
  const items = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const parts = listParts(items);
  expect(parts).toEqual([items[0], ", ", items[1], ", and ", items[2]]);
  for (const [index, item] of items.entries()) expect(parts[index * 2]).toBe(item);
});
