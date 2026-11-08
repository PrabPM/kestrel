import { describe, expect, it } from "vitest";
import { classifyField } from "../src";

describe("iCIMS's new-candidate profile (IDEMIA, 8 Nov 2026)", () => {
  it("reads its “Login” as the email the email step took", () => {
    for (const label of ["Login", "Login Name", "Login ID", "Email/Login"]) expect(classifyField({ label }).key, label).toBe("email");
  });
  it("leaves questions that only mention logging in alone", () => {
    expect(classifyField({ label: "Have you used a single sign-on login before?" }).key).not.toBe("email");
    expect(classifyField({ label: "Login frequency" }).key).not.toBe("email");
  });
});
