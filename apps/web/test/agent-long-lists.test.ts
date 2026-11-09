import { describe, expect, it } from "vitest";
import type { AgentField } from "@kestrel/shared";
import { open, ownerProfile } from "./agent-helpers";

const { vet, describe: describePage, shownRows } = await import("@/lib/agent/harness");

/**
 * Lists longer than the model is shown (a country list, NCR's currencies): it sees the rows that matter for this record
 * first, and a row it could not see is still taken when the list holds it, or searched for when Kestrel could not read it whole.
 */
const profile = ownerProfile();
const countries = Array.from({ length: 250 }, (_, i) => `Country ${String(i).padStart(3, "0")}`);
countries[230] = "United States";
countries[100] = "India";
const COUNTRY = open("country", "Country", "select", { options: countries });
const currencies = Array.from({ length: 160 }, (_, i) => `Currency ${i}`);
currencies[150] = "US Dollar (US$)";
const CURRENCY = open("cur", "Salary Currency", "listbox_button", { options: currencies });
const line = (text: string, uid: string) => text.split("\n").find((l) => l.includes(`"uid":"${uid}"`)) ?? "";

describe("a long list", () => {
  it("shows the record's own rows among the 60 sent, and says how many there are", () => {
    const text = describePage({ url: "https://x.example/apply", fields: [COUNTRY, CURRENCY] }, { allowConsent: true, profile });
    expect(line(text, "country")).toContain('"United States"');
    expect(line(text, "country")).toContain('"optionsShown":"60 of 250"');
    expect(line(text, "cur")).toContain('"US Dollar (US$)"');
    expect(shownRows(countries, profile)).toHaveLength(60);
  });

  it("takes a row the model was not shown, when the list holds it", () => {
    const s = { fields: new Map([["country", COUNTRY], ["cur", CURRENCY]]), allowConsent: true };
    expect(vet({ id: "1", name: "fill", args: { uid: "country", value: "India" } }, s, { profile })).toMatchObject({ tool: "fill", value: "India" });
    expect(vet({ id: "2", name: "fill", args: { uid: "cur", value: "US Dollar (US$)" } }, s, { profile })).toMatchObject({ tool: "fill", value: "US Dollar (US$)" });
    expect(vet({ id: "3", name: "fill", args: { uid: "country", value: "Atlantis" } }, s, { profile })).toMatch(/not one of the options/);
  });

  it("hands a value to the extension to search for, where the list was not read whole", () => {
    const partial: AgentField = { ...COUNTRY, options: countries.slice(0, 60), optionsPartial: true, optionCount: 60 };
    const s = { fields: new Map([["country", partial]]), allowConsent: true };
    expect(vet({ id: "1", name: "fill", args: { uid: "country", value: "United States" } }, s, { profile })).toMatchObject({ tool: "fill", value: "United States" });
  });
});
