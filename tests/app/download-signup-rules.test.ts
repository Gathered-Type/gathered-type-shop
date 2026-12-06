import { it, expect } from "vitest";
import {
  DOWNLOAD_ACCESS_DAYS,
  downloadAccessValid,
  signupContact,
  signupGated,
  signupPhone,
} from "../../src/domain/download-signups";

it("normalizes international phones and configurable domestic dialing", () => {
  const fictionalCallingCode = "999";
  for (const [input, stored] of [
    ["071 222 011", "+99971222011"],
    ["០៧១ ២២២ ០១១", "+99971222011"],
    ["099-222-0111", "+999992220111"],
    ["999 71 222 011", "+99971222011"],
    ["+1 (202) 555.0100", "+12025550100"],
  ])
    expect(signupPhone(input, fictionalCallingCode)).toBe(stored);
  expect(signupPhone("+1 202 555 0100", "")).toBe("+12025550100");
  expect(signupPhone("071 222 011", "")).toBeNull();
  for (const input of [
    "12345678",
    "4155550100",
    "0123",
    "+0123456789",
    "071222011x",
    "phone",
    "+1234567890123456",
  ])
    expect(signupPhone(input, fictionalCallingCode)).toBeNull();
});

it("requires a name and a phone, an email or both", () => {
  expect(signupContact({ name: " ", phone: "+12025550100" })).toEqual({
    problem: "name",
  });
  expect(signupContact({ name: "Sample Reader B", phone: " ", email: "" })).toEqual({
    problem: "contact",
  });
  expect(signupContact({ name: "Sample Reader B", phone: "12345" })).toEqual({
    problem: "phone",
  });
  expect(signupContact({ name: "Sample Reader B", email: "reader-b@" })).toEqual({
    problem: "email",
  });
  // A bad phone is reported even when a valid email is also given.
  expect(
    signupContact({ name: "Sample Reader B", phone: "123", email: "d@example.com" }),
  ).toEqual({ problem: "phone" });
  expect(
    signupContact({ name: "  Sample   Reader ", phone: "+1 202 555 0100" }),
  ).toEqual({ contact: { name: "Sample Reader", phone: "+12025550100", email: "" } });
  expect(
    signupContact({ name: "Sample Reader B", email: " Reader-B@Example.COM " }),
  ).toEqual({ contact: { name: "Sample Reader B", phone: "", email: "reader-b@example.com" } });
  expect(signupContact({ name: "x".repeat(192), phone: "+12025550100" })).toEqual(
    { problem: "name" },
  );
  expect(
    signupContact({ name: "Sample Reader B", email: "a".repeat(180) + "@example.com" }),
  ).toEqual({ problem: "email" });
  expect(signupContact({ name: 7, phone: ["+12025550100"] })).toEqual({
    problem: "name",
  });
});

it("asks before full books, audio and unconfirmed downloads, never samples", () => {
  expect(signupGated({ kind: "full" })).toBe(true);
  expect(signupGated({ kind: "download" })).toBe(true);
  expect(signupGated({ kind: "supplement" })).toBe(true);
  expect(signupGated({ kind: "sample" })).toBe(false);
});

it("remembers a device's signup for a year and rejects damaged storage", () => {
  const now = Date.UTC(2026, 9, 30);
  const day = 86_400_000;
  expect(downloadAccessValid(JSON.stringify({ at: now - day }), now)).toBe(
    true,
  );
  expect(
    downloadAccessValid(
      JSON.stringify({ at: now - DOWNLOAD_ACCESS_DAYS * day }),
      now,
    ),
  ).toBe(false);
  expect(downloadAccessValid(JSON.stringify({ at: now + day }), now)).toBe(
    false,
  );
  for (const stored of [null, "", "{", "true", '{"at":"soon"}', "[]"])
    expect(downloadAccessValid(stored, now)).toBe(false);
});
