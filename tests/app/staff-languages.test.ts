import { describe, expect, it } from "vitest";
import { resolveStaffLocale, staffMessage } from "@/staff-languages";
import { staffOrderStatus } from "@/staff-languages/order-status";
import { taskLabels } from "@/domain/staff-dashboard";

describe("staff language packs", () => {
  it("uses English for missing or unsupported preferences", () => {
    for (const preference of [undefined, "", "fr", "constructor", "__proto__"]) {
      expect(resolveStaffLocale(preference)).toBe("en");
    }
    expect(staffMessage("en", "Staff sign in")).toBe("Staff sign in");
    expect(staffMessage("es", "Untranslated copy")).toBe("Untranslated copy");
  });

  it("translates sign-in and the display label of a stable workflow key", () => {
    expect(resolveStaffLocale("es")).toBe("es");
    expect(staffMessage("es", "Staff sign in")).toBe("Acceso del personal");
    expect(staffMessage("es", taskLabels.ship)).toBe("Preparar pedidos para envío");
    expect(taskLabels.ship).toBe("Prepare orders to ship");
  });

  it("interpolates values verbatim", () => {
    expect(staffMessage("es", "{count} waiting", { count: "1.234" })).toBe("1.234 pendientes");
  });

  it("localizes statuses without changing the underlying order", () => {
    const order = { state: "placed", exception: null, payment: "confirmed", fulfillment: "ready" } as const;
    expect(staffOrderStatus(order, staffMessage.bind(null, "en"))).toBe("Paid · Ready for pickup");
    expect(staffOrderStatus(order, staffMessage.bind(null, "es"))).toBe("Pagado · Listo para recoger");
    expect(order).toEqual({ state: "placed", exception: null, payment: "confirmed", fulfillment: "ready" });
  });
});
