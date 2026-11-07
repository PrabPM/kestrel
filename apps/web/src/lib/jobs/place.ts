/**
 * Which country a posting is in, read from its location line (and, for German-language postings, its title).
 * Deliberately conservative: it answers only when the text says so plainly, and returns null otherwise, so an
 * unclear location never costs a posting anything. Fit scoring uses it to tell a candidate that a role sits in
 * a country they are not set up to work in.
 */

const US_STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE",
  florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY",
  louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO",
  montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
  "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI",
  "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA",
  "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "district of columbia": "DC", "washington dc": "DC", "washington d.c.": "DC",
};
// DE is left out on purpose: as a trailing code it is far more often Germany than Delaware.
const US_CODES = new Set(Object.values(US_STATES).filter((c) => c !== "DE"));

/** Country names as postings write them (English and local spellings), mapped to one display name. */
const COUNTRIES: Array<[RegExp, string]> = [
  [/\b(united kingdom|great britain|england|scotland|wales|northern ireland)\b|\buk\b/, "United Kingdom"],
  [/\b(germany|deutschland)\b/, "Germany"],
  [/\b(netherlands|nederland|the netherlands|holland)\b/, "Netherlands"],
  [/\b(france)\b/, "France"],
  [/\b(spain|españa|espana)\b/, "Spain"],
  [/\b(portugal)\b/, "Portugal"],
  [/\b(italy|italia)\b/, "Italy"],
  [/\b(ireland)\b/, "Ireland"],
  [/\b(poland|polska)\b/, "Poland"],
  [/\b(austria|österreich|osterreich)\b/, "Austria"],
  [/\b(switzerland|schweiz|suisse|svizzera)\b/, "Switzerland"],
  [/\b(belgium|belgique|belgië|belgie)\b/, "Belgium"],
  [/\b(luxembourg)\b/, "Luxembourg"],
  [/\b(sweden|sverige)\b/, "Sweden"],
  [/\b(denmark|danmark)\b/, "Denmark"],
  [/\b(norway|norge)\b/, "Norway"],
  [/\b(finland|suomi)\b/, "Finland"],
  [/\b(czech republic|czechia|česko)\b/, "Czechia"],
  [/\b(romania|românia)\b/, "Romania"],
  [/\b(hungary)\b/, "Hungary"],
  [/\b(greece)\b/, "Greece"],
  [/\b(ukraine)\b/, "Ukraine"],
  [/\b(estonia|latvia|lithuania|bulgaria|serbia|croatia|slovakia|slovenia)\b/, "Europe"],
  [/\b(turkey|türkiye|turkiye)\b/, "Turkey"],
  [/\b(israel)\b/, "Israel"],
  [/\b(united arab emirates|uae)\b/, "United Arab Emirates"],
  [/\b(saudi arabia)\b/, "Saudi Arabia"],
  [/\b(egypt)\b/, "Egypt"],
  [/\b(south africa)\b/, "South Africa"],
  [/\b(nigeria)\b/, "Nigeria"],
  [/\b(kenya)\b/, "Kenya"],
  [/\b(india)\b/, "India"],
  [/\b(pakistan)\b/, "Pakistan"],
  [/\b(bangladesh)\b/, "Bangladesh"],
  [/\b(sri lanka)\b/, "Sri Lanka"],
  [/\b(singapore)\b/, "Singapore"],
  [/\b(malaysia)\b/, "Malaysia"],
  [/\b(indonesia)\b/, "Indonesia"],
  [/\b(philippines)\b/, "Philippines"],
  [/\b(vietnam|viet nam)\b/, "Vietnam"],
  [/\b(thailand)\b/, "Thailand"],
  [/\b(japan)\b/, "Japan"],
  [/\b(south korea|korea)\b/, "South Korea"],
  [/\b(china)\b/, "China"],
  [/\b(taiwan)\b/, "Taiwan"],
  [/\b(hong kong)\b/, "Hong Kong"],
  [/\b(australia)\b/, "Australia"],
  [/\b(new zealand)\b/, "New Zealand"],
  [/\b(canada)\b/, "Canada"],
  [/\b(mexico|méxico)\b/, "Mexico"],
  [/\b(brazil|brasil)\b/, "Brazil"],
  [/\b(argentina)\b/, "Argentina"],
  [/\b(colombia)\b/, "Colombia"],
  [/\b(chile)\b/, "Chile"],
  [/\b(peru|perú)\b/, "Peru"],
  [/\b(uruguay)\b/, "Uruguay"],
  [/\b(costa rica)\b/, "Costa Rica"],
  // Seen ranking as strong fits for a U.S. candidate (UAT 2026-10-30, Ishwarya): none of these were known.
  [/\b(panama|panamá)\b/, "Panama"],
  [/\b(nicaragua)\b/, "Nicaragua"],
  [/\b(guatemala|honduras|el salvador|dominican republic|ecuador|bolivia|venezuela|paraguay|jamaica)\b/, "Latin America"],
  [/\b(latam|latin america|south america|central america)\b/, "Latin America"],
  [/\b(mauritius)\b/, "Mauritius"],
  [/\b(algeria|algiers)\b/, "Algeria"],
  [/\b(morocco|tunisia|ghana|ethiopia|uganda|rwanda|tanzania|senegal)\b/, "Africa"],
  [/\b(qatar|bahrain|kuwait|oman|jordan|lebanon)\b/, "Middle East"],
  [/\b(cyprus|malta|iceland|armenia|kazakhstan)\b/, "Europe"],
  [/\b(nepal|cambodia|myanmar)\b/, "Asia"],
  [/\b(emea|apac|asia pacific)\b/, "Outside the US"],
];

/** Trailing ISO codes some boards append ("Bengaluru, KA, IN"), for when the code is plainly a country's. */
const ISO: Record<string, string> = {
  GB: "United Kingdom", UK: "United Kingdom", DE: "Germany", NL: "Netherlands", FR: "France", ES: "Spain", PT: "Portugal", IT: "Italy",
  IE: "Ireland", PL: "Poland", AT: "Austria", CH: "Switzerland", BE: "Belgium", SE: "Sweden", DK: "Denmark", NO: "Norway", FI: "Finland",
  CZ: "Czechia", RO: "Romania", IL: "Israel", AE: "United Arab Emirates", IN: "India", SG: "Singapore", JP: "Japan", CN: "China",
  AU: "Australia", NZ: "New Zealand", CA: "Canada", MX: "Mexico", BR: "Brazil", AR: "Argentina", CO: "Colombia", PH: "Philippines",
};

/** Cities that, written alone, name a place outside the US. Checked after US state codes, so "Athens, GA" stays American. */
const CITIES: Array<[RegExp, string]> = [
  [/\b(london|manchester|edinburgh|glasgow|bristol|leeds)\b/, "United Kingdom"],
  [/\b(berlin|munich|münchen|munchen|hamburg|cologne|köln|koln|frankfurt|düsseldorf|dusseldorf|stuttgart|leipzig|dresden|hannover|nürnberg|nuremberg)\b/, "Germany"],
  [/\b(amsterdam|rotterdam|utrecht|eindhoven|the hague|den haag)\b/, "Netherlands"],
  [/\b(paris|lyon|marseille|toulouse)\b/, "France"],
  [/\b(madrid|barcelona|valencia)\b/, "Spain"],
  [/\b(lisbon|lisboa|porto)\b/, "Portugal"],
  [/\b(milan|milano|rome|roma|turin|torino)\b/, "Italy"],
  [/\b(dublin|cork|galway)\b/, "Ireland"],
  [/\b(warsaw|warszawa|kraków|krakow|wrocław|wroclaw|gdańsk|gdansk|poznań|poznan)\b/, "Poland"],
  [/\b(vienna|wien)\b/, "Austria"],
  [/\b(zurich|zürich|geneva|genève|basel|lausanne)\b/, "Switzerland"],
  [/\b(brussels|bruxelles|antwerp)\b/, "Belgium"],
  [/\b(stockholm|gothenburg|göteborg)\b/, "Sweden"],
  [/\b(copenhagen|københavn)\b/, "Denmark"],
  [/\b(oslo)\b/, "Norway"],
  [/\b(helsinki)\b/, "Finland"],
  [/\b(prague|praha|brno)\b/, "Czechia"],
  [/\b(bucharest|cluj)\b/, "Romania"],
  [/\b(budapest)\b/, "Hungary"],
  [/\b(tel aviv|jerusalem|haifa)\b/, "Israel"],
  [/\b(dubai|abu dhabi)\b/, "United Arab Emirates"],
  [/\b(bangalore|bengaluru|hyderabad|pune|mumbai|delhi|new delhi|gurgaon|gurugram|noida|chennai|kolkata|ahmedabad)\b/, "India"],
  [/\b(toronto|montreal|montréal|ottawa|calgary|waterloo)\b/, "Canada"],
  [/\b(tokyo|osaka)\b/, "Japan"],
  [/\b(sydney|melbourne|brisbane)\b/, "Australia"],
  [/\b(são paulo|sao paulo|rio de janeiro)\b/, "Brazil"],
  [/\b(ciudad de méxico|ciudad de mexico|guadalajara|monterrey)\b/, "Mexico"],
  [/\b(bogotá|bogota|medellín|medellin)\b/, "Colombia"],
  [/\b(buenos aires)\b/, "Argentina"],
  [/\b(manila)\b/, "Philippines"],
  // Provinces and cities checked here, after U.S. state codes, so "Ontario, CA" and "Perth Amboy, NJ" stay American.
  [/\b(ontario|quebec|british columbia|alberta|manitoba|saskatchewan|nova scotia|new brunswick|vancouver|edmonton|winnipeg|halifax|mississauga)\b/, "Canada"],
  [/\b(perth|adelaide|canberra)\b/, "Australia"],
  [/\b(belo horizonte|curitiba|porto alegre|recife|florianopolis|campinas)\b/, "Brazil"],
  [/\b(mexico city|cdmx)\b/, "Mexico"],
  [/\b(cairo)\b/, "Egypt"],
  [/\b(lagos|abuja)\b/, "Nigeria"],
  [/\b(nairobi)\b/, "Kenya"],
  [/\b(cape town|johannesburg)\b/, "South Africa"],
  [/\b(casablanca)\b/, "Africa"],
];

/** The German-language gender note ("m/w/d") marks a posting for Germany, Austria or Switzerland. */
const DACH = /\((?:[mwfdx]\s*\/\s*){2}[mwfdx]\)|\(all genders\)/i;

/** Lower case, accents dropped ("Köln" → "koln"), so plain word boundaries work on every spelling. */
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function countryOf(location: string, title = ""): string | null {
  const raw = (location || "").replace(/\s+/g, " ").trim();
  const l = fold(raw);
  if (l) {
    if (/\b(united states|usa)\b|\bu\.s\.(a\.?)?(?![a-z])/.test(l) || /(^|[\s,(/-])US($|[\s,)/-])/.test(raw)) return "United States";
    for (const name of Object.keys(US_STATES)) if (new RegExp(`\\b${name.replace(/\./g, "\\.")}\\b`).test(l) && !(name === "georgia" && /tbilisi/.test(l))) return "United States";
    for (const [re, country] of COUNTRIES) if (re.test(l)) return country;
    // "City, ST" (a US state), unless the line ends in a country code after a region code ("Bengaluru, KA, IN").
    const parts = raw.split(/\s*,\s*/).filter(Boolean);
    const last = parts.at(-1) ?? "";
    if (parts.length >= 3 && /^[A-Z]{2}$/.test(last) && /^[A-Z]{2,3}$/.test(parts.at(-2) ?? "") && ISO[last]) return ISO[last];
    if (parts.some((p, i) => i > 0 && US_CODES.has(p.toUpperCase()) && /^[A-Z]{2}$/.test(p))) return "United States";
    if (parts.length >= 2 && /^[A-Z]{2}$/.test(last) && ISO[last]) return ISO[last];
    for (const [re, country] of CITIES) if (re.test(l)) return country;
  }
  if (DACH.test(title)) return "Germany";
  return null;
}

/** The candidate's own country, in the same spelling countryOf uses. */
export function homeCountry(country: string | undefined | null): string | null {
  const c = (country || "").trim();
  if (!c) return null;
  if (/^(us|usa|u\.s\.a?\.?|united states( of america)?|america)$/i.test(c)) return "United States";
  return countryOf(c) ?? c;
}
