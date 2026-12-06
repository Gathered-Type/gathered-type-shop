import { afterEach, expect, it, vi } from "vitest";
const { query, limit } = vi.hoisted(() => ({query:vi.fn(), limit:vi.fn()}));
vi.mock("../../src/server/db", () => ({pool:{query}}));
vi.mock("../../src/server/rate-limit", () => ({rateLimit:limit}));
import { GET } from "../../src/app/marketing-api/books/route";
import { authorizeMarketingBooks, marketingBook, marketingBooks, marketingBookImage } from "../../src/server/marketing-books";
import { product } from "./fixtures";
const key = "test-only-catalog-key-32-characters-long";
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
it("fails closed when disabled and rejects missing, wrong and query-string keys before any DB read", async () => {
  vi.stubEnv("MARKETING_BOOKS_KEY", "");
  expect(() => authorizeMarketingBooks(`Bearer ${key}`)).toThrow(/not connected/);
  expect((await GET(new Request("http://shop/marketing-api/books"))).status).toBe(503);
  vi.stubEnv("MARKETING_BOOKS_KEY", key);
  for (const header of [null, "Bearer wrong", "", key]) {
    const request = new Request(`http://shop/marketing-api/books?key=${key}`, {headers:header ? {authorization:header} : {}});
    expect((await GET(request)).status).toBe(401);
  }
  expect(query).not.toHaveBeenCalled(); expect(limit).not.toHaveBeenCalled();
});
it("exposes only landing-page fields, includes inactive books, and uses canonical localized links", () => {
  vi.stubEnv("APP_ENV", "test"); vi.stubEnv("APP_URL", "http://localhost:3210");
  vi.stubEnv("SHOP_KM_URL", ""); vi.stubEnv("SHOP_EN_URL", "");
  const result = marketingBook(product({pages:480, images:["/api/media/file/front.jpg"], posPrice:123, barcodes:["private"]}));
  expect(result.pages).toBe(480); expect(result.images).toEqual([{index:0}]);
  expect(result.shop).toBe("http://localhost:3210/km/product/a-book");
  expect(result).not.toHaveProperty("posPrice"); expect(result).not.toHaveProperty("barcodes");
  expect(marketingBook(product({active:false})).shop).toBeNull();
});
it("paginates with stable ordering, escapes search operators, and parameterizes SQL", async () => {
  query.mockResolvedValue({rows:Array.from({length:21},(_,i) => ({id:String(i),sku:`B-${i}`,data:product()}))});
  const result = await marketingBooks(new URLSearchParams({q:"%_\\'",offset:"20"}));
  expect(result.books).toHaveLength(20); expect(result.more).toBe(true);
  expect(query.mock.calls[0][1]).toEqual(["\\%\\_\\\\'", "%\\%\\_\\\\'%", 20]);
  await expect(marketingBooks(new URLSearchParams({offset:"-1"}))).rejects.toThrow(/offset/);
});
it("accepts only a selected book's gallery index and refuses arbitrary image URLs", async () => {
  query.mockResolvedValue({rows:[{images:["https://evil.test/private.jpg"]}]});
  await expect(marketingBookImage(new URLSearchParams({id:"book",image:"0"}))).rejects.toThrow(/uploaded images/);
  await expect(marketingBookImage(new URLSearchParams({id:"book",image:"-1"}))).rejects.toThrow(/Choose/);
  await expect(marketingBookImage(new URLSearchParams({id:"book",image:"1"}))).rejects.toThrow(/not found/);
});
it("authorized responses are never cached and errors never disclose DB details", async () => {
  vi.stubEnv("MARKETING_BOOKS_KEY", key);
  const request = () => new Request("http://shop/marketing-api/books", {headers:{authorization:`Bearer ${key}`}});
  query.mockResolvedValue({rows:[]});
  const response = await GET(request()); expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  query.mockRejectedValue(Error("postgres://secret"));
  const error = await GET(request()); expect(error.status).toBe(503);
  expect(await error.text()).not.toContain("secret");
});
