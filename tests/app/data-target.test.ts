import { describe, expect, it } from "vitest";
import { dataTarget } from "../../tools/data-target";

const local = "postgres://shop:x@127.0.0.1:55432/shop";
const tunnel = "postgres://shop:x@127.0.0.1:55499/shop";
describe("data tool target", () => {
  it("runs against the local beta database", () => {
    expect(dataTarget({ APP_ENV: "local", DATABASE_URL: local }, []).kind).toBe(
      "local",
    );
  });
  it("refuses a tunnel or hosted database without an explicit cutover", () => {
    expect(() =>
      dataTarget({ APP_ENV: "local", DATABASE_URL: tunnel }, []),
    ).toThrow("local beta");
    expect(() =>
      dataTarget(
        {
          APP_ENV: "local",
          DATABASE_URL: "postgres://u:p@db.example.com/shop",
        },
        [],
      ),
    ).toThrow("local beta");
  });
  it("needs the cutover target named exactly", () => {
    expect(() => dataTarget({ DATABASE_URL: tunnel }, ["--cutover"])).toThrow(
      "CUTOVER_TARGET=127.0.0.1:55499/shop",
    );
    expect(() =>
      dataTarget(
        { DATABASE_URL: tunnel, CUTOVER_TARGET: "127.0.0.1:55499/other" },
        ["--cutover"],
      ),
    ).toThrow();
    expect(
      dataTarget(
        { DATABASE_URL: tunnel, CUTOVER_TARGET: "127.0.0.1:55499/shop" },
        ["--cutover"],
      ),
    ).toEqual({ kind: "cutover", target: "127.0.0.1:55499/shop" });
  });
});
