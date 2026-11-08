/**
 * A person's excluded employers: places they have already applied, are not interested in, or know do
 * not work. Checked where roles are listed, where a run is handed to the extension, and once more by
 * the extension itself against the name on the page it has opened.
 */
const baseKey = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, " ").replace(/[.,&]/g, " ").replace(/\b(inc|llc|ltd|corp|corporation|co|company|technologies|technology|labs|holdings|group)\b/g, " ").replace(/\band\s*$/, " ").replace(/[^a-z0-9]+/g, "");
/**
 * Short forms an employer's own careers site goes by, to the name people list. JPMorgan Chase's Oracle site
 * calls itself "JPMC", so "JPMorgan Chase" on the list did not stop it (8 Nov 2026). Only unambiguous ones.
 */
const ALIASES: Record<string, string> = {
  jpmc: "jpmorganchase", jpmorgan: "jpmorganchase", jpmorganchaseand: "jpmorganchase", bofa: "bankofamerica",
  // Ford's Oracle site is "Ford Global Career Site" ("Ford" in the queue) and HPE's Workday tenant is "hpe": the owner's list
  // has "Ford Motor Company" and "Hewlett Packard Enterprise", and both were run on 8 Nov 2026.
  ford: "fordmotor", hpe: "hewlettpackardenterprise",
};
const companyKey = (s: string) => { const k = baseKey(s); return ALIASES[k] ?? k; };

/** A lookup for a person's excluded employers. "Gusto, Inc." and "gusto" are the same company. */
export function companyExcluder(list: string[]): (company: string) => boolean {
  const keys = new Set(list.map(companyKey).filter(Boolean));
  return (company) => keys.size > 0 && keys.has(companyKey(company));
}
