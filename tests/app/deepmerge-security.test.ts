import { createRequire } from "node:module";
import { expect, it } from "vitest";
const require = createRequire(import.meta.url);
// Resolve exactly the transitive dependency that Payload loads.
const merge = createRequire(require.resolve("payload"))("deepmerge");
it("does not inherit source flags through null or null-prototype targets", () => {
  for (const target of [null, undefined, Object.create(null), {}]) {
    const value = merge(
      { session: target },
      JSON.parse('{"session":{"__proto__":{"admin":true},"name":"Staff"}}'),
    );
    expect(value.session.admin).toBeUndefined();
    expect(Object.getPrototypeOf(value.session)).toBe(Object.prototype);
    expect(value.session.name).toBe("Staff");
  }
});
it("does not copy prototype setters from a target, including nested array objects", () => {
  const target = JSON.parse(
    '{"__proto__":{"admin":true},"items":[{"__proto__":{"admin":true},"name":"Book"}]}',
  );
  const result = merge(target, { items: [{ name: "Second" }] });
  expect(result.admin).toBeUndefined();
  expect(result.items[0].admin).toBeUndefined();
  expect(result.items.map((i: { name: string }) => i.name)).toEqual([
    "Book",
    "Second",
  ]);
});
