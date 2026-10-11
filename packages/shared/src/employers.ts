/**
 * A person's excluded employers: places they have already applied, are not interested in, or know do
 * not work. Checked where roles are listed, where a run is handed to the extension, and once more by
 * the extension itself against the name on the page it has opened.
 */
const companyKey = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, " ").replace(/[.,]/g, " ").replace(/\b(inc|llc|ltd|corp|corporation|co|company|technologies|technology|labs|holdings|group)\b/g, " ").replace(/[^a-z0-9]+/g, "");

/** A lookup for a person's excluded employers. "Gusto, Inc." and "gusto" are the same company. */
export function companyExcluder(list: string[]): (company: string) => boolean {
  const keys = new Set(list.map(companyKey).filter(Boolean));
  return (company) => keys.size > 0 && keys.has(companyKey(company));
}
