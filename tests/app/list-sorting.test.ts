import { expect, it } from "vitest";
import {
  listOrderBy,
  listSortSchema,
  orderSortFields,
  sortDate,
  sortList,
} from "../../src/domain/list-sorting";

it("sorts numbers numerically, keeps equal values stable and never mutates input", () => {
  const rows = [
    { id: "a", n: 10 },
    { id: "b", n: 2 },
    { id: "c", n: 2 },
  ];
  expect(sortList(rows, "n:asc", { n: (r) => r.n }).map((r) => r.id)).toEqual([
    "b",
    "c",
    "a",
  ]);
  expect(sortList(rows, "n:desc", { n: (r) => r.n }).map((r) => r.id)).toEqual([
    "a",
    "b",
    "c",
  ]);
  expect(rows.map((r) => r.id)).toEqual(["a", "b", "c"]);
});
it("collates titles naturally and retains Khmer text", () => {
  const rows = ["Book 10", "សៀវភៅ", "book 2", "Alpha"];
  expect(sortList(rows, "title:asc", { title: (r) => r })).toEqual([
    "Alpha",
    "book 2",
    "Book 10",
    "សៀវភៅ",
  ]);
  expect(sortList(rows, "title:desc", { title: (r) => r })).toEqual([
    "សៀវភៅ",
    "Book 10",
    "book 2",
    "Alpha",
  ]);
});
it("places missing and invalid dates last in both directions", () => {
  const rows = ["", "2020-01-01", "invalid", "2026-01-01"];
  for (const direction of ["asc", "desc"]) {
    const sorted = sortList(rows, `date:${direction}`, { date: sortDate });
    expect(sorted.slice(-2)).toEqual(["", "invalid"]);
    expect(sorted[0]).toBe(direction === "asc" ? "2020-01-01" : "2026-01-01");
  }
});
it("accepts only named server sort fields and SQL directions", () => {
  const schema = listSortSchema(orderSortFields, "date:desc");
  expect(schema.parse(undefined)).toBe("date:desc");
  expect(schema.safeParse("date:desc;DROP TABLE shop.orders").success).toBe(
    false,
  );
  expect(() =>
    listOrderBy("__proto__:asc", { date: "created_at" }, "id"),
  ).toThrow();
  expect(() =>
    listOrderBy("date:invalid", { date: "created_at" }, "id"),
  ).toThrow();
  expect(listOrderBy("date:asc", { date: "created_at" }, "id")).toBe(
    "created_at ASC NULLS LAST,id",
  );
});
