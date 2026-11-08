import { classifyTitle, seniority } from "./roles";

/**
 * Job discovery from employers' own applicant-tracking systems, through the
 * public, unauthenticated job-board APIs those vendors document. No scraping
 * of LinkedIn / Indeed, and every listing links straight to the employer's form.
 */

export type Source =
  // the ten largest applicant systems, by how many employers run on them (see docs/ATS-SUPPORT.md)
  | "workday" | "successfactors" | "oracle" | "icims" | "greenhouse" | "lever" | "ashby" | "smartrecruiters" | "adp" | "ukg"
  // smaller systems
  | "jobvite" | "workable" | "bamboohr" | "rippling" | "recruitee" | "breezy" | "personio" | "jazzhr" | "teamtailor";

/**
 * What a candidate meets when Kestrel opens a posting from each system.
 *   open   the application form is shown to any visitor: Autopilot can fill it unattended
 *   gated  the form only exists behind a sign-in or a bot check: Autopilot opens the posting and waits for the candidate
 */
export const SOURCES: Record<Source, { name: string; form: "open" | "gated"; top: boolean }> = {
  workday: { name: "Workday", form: "gated", top: true },
  successfactors: { name: "SAP SuccessFactors", form: "gated", top: true },
  oracle: { name: "Oracle Recruiting", form: "gated", top: true },
  icims: { name: "iCIMS", form: "gated", top: true },
  greenhouse: { name: "Greenhouse", form: "open", top: true },
  lever: { name: "Lever", form: "open", top: true },
  ashby: { name: "Ashby", form: "open", top: true },
  smartrecruiters: { name: "SmartRecruiters", form: "gated", top: true },
  adp: { name: "ADP", form: "gated", top: true },
  ukg: { name: "UKG Pro", form: "gated", top: true },
  jobvite: { name: "Jobvite", form: "open", top: false },
  workable: { name: "Workable", form: "open", top: false },
  bamboohr: { name: "BambooHR", form: "open", top: false },
  rippling: { name: "Rippling", form: "open", top: false },
  recruitee: { name: "Recruitee", form: "open", top: false },
  breezy: { name: "Breezy HR", form: "open", top: false },
  personio: { name: "Personio", form: "open", top: false },
  jazzhr: { name: "JazzHR", form: "open", top: false },
  teamtailor: { name: "Teamtailor", form: "open", top: false },
};

export interface RawJob {
  id: string;
  source: Source | "practice";
  board: string;
  company: string;
  title: string;
  family: string;
  level: number;
  location: string;
  remote: boolean;
  department: string;
  url: string;
  applyUrl: string;
  description: string;
  compensation: string;
  postedAt: Date | null;
}

/**
 * The starting list: boards verified to respond on 2026-10-09. It is only where discovery starts:
 * every board found on these platforms afterwards (discovery.ts) is read too.
 */
export const BOARDS: Record<Source, string[]> = {
  greenhouse: [
    "stripe", "airbnb", "figma", "anthropic", "discord", "databricks", "coinbase", "robinhood", "instacart", "lyft", "pinterest", "reddit", "twitch",
    "dropbox", "cloudflare", "datadog", "gitlab", "mongodb", "okta", "asana", "brex", "chime", "duolingo", "gusto", "affirm", "airtable", "scaleai",
    "samsara", "flexport", "vercel", "webflow", "twilio", "elastic", "waymo", "roblox", "block", "sofi", "toast", "intercom", "mercury", "faire",
    "calendly", "arco", "alphasense", "apexcompanies", "arcodb", "boxinc", "addepar1", "axsometherapeutics", "bondvet", "billiontoone", "alpaca",
    "blinkhealth", "carta", "captivation", "burgessniple", "abinbev", "1800gotjunk", "beyondtrust", "apolloio", "amca", "arcboatcompany", "applovin",
    "antora", "assetliving", "accreditedlabs", "armada", "beaconbiosignals", "baidu", "bpcs", "3mgroofing", "attentive", "bevicareers", "auctane",
    "azuritypharmaceuticals", "altanaai", "arborenergy", "cargomatic", "amplemarket", "attotude", "calyxo", "bauerhockeycascademaveriklacrosse",
    "8451", "aspectbiosystems", "boingo", "carbon", "biohub", "aipn", "arenaclub", "canopytax", "avela", "alabamatitleloansinc", "airship",
    "canopyconnect", "airia", "adapter", "capintel", "ably30", "arspharmaceuticalsoperationsinc", "affirmedrxpbc", "andurilindustries", "capco",
    "axon", "braze", "canonical", "adyen", "altentechnologyusa", "atwellgroup", "astranis", "appian", "archer56", "bethesdahealthgroup", "artefact",
    "anaplan", "betatechnologiesinc", "2k", "betsson", "advancedtechnologyservices", "alarmcom", "appdirect", "bloomreach", "aircallioinc",
    "acommerce", "cabify", "aevexaerospace", "berkshiregroupllc", "bitgo", "ambiqmicroinc", "Babylist", "algolia", "axicorpfinancialservicesptyltd",
    "adamsclinical", "awin", "assetwatch", "bgbx", "behavox", "alayacare", "careem", "bouldercare", "atek", "avantium", "acryldata",
  ],
  lever: [
    "palantir", "spotify", "zoox", "veeva", "outreach", "shieldai", "matchgroup", "gopuff", "anchorage", "boxlunch", "sunsrce", "waabi",
    "pointclickcare", "allegiantair", "Flex", "venusaero", "princeton10", "pendulum", "blueland", "zippi", "paytm", "csit", "despegar", "moonpay",
    "finn", "alice-bob", "novaspace", "c12qe",
  ],
  ashby: [
    "openai", "notion", "linear", "cursor", "perplexity", "replit", "posthog", "supabase", "modal", "elevenlabs", "harvey", "sierra", "cohere",
    "decagon", "cognition", "vanta", "benchling", "ramp", "mercor", "lovable", "browserbase", "kalshi", "zip", "quora", "ashby", "bjakcareer",
    "airwallex", "Crusoe", "halter", "fluidstack", "formenergy", "iceye", "maintainx", "hims-and-hers", "lightspeedhq", "alan", "hirehangar",
    "baseten", "1x", "42dot", "lambda", "Deepgram", "handshake", "headway", "kong", "kraken.com", "arrive", "heidihealth.com.au", "NorthwoodSpace",
    "dandy", "1password", "lendable", "docker", "leovegasgroup", "directive", "nooks", "omnea", "chainalysis-careers", "ClickUp", "instructure",
    "camunda", "focused", "n8n", "eightsleep", "allen-control-systems", "KAYAK", "mapbox", "iambic-therapeutics", "GigaML", "bridgepoint-consulting",
    "anyscale", "confluent", "gainsight", "Injective", "heliux", "infisical", "delos-data", "fullstory", "intro", "frontcareers",
    "futrue-neuroscience", "govsignals", "goaly", "gridcare", "graphitehq", "groundnews", "answersnow", "buildout", "applied", "Clera", "legora",
    "checkout.com", "lumilens", "enpal", "apex-technology-inc", "EliseAI", "etched", "illumio", "exa", "almedia", "almetra", "arena", "greptile",
    "clark", "mexdigital", "charge-robotics", "deliveroo", "fabrion", "halluminate", "extend", "flux", "freda", "doji", "gigi", "letta",
  ],
  workable: ["huggingface"],
  rippling: ["theguarantors-open-positions"],
  bamboohr: ["neighbor"],
  recruitee: ["timedoctor"],
  breezy: ["sourcefit"],
  personio: ["clark"],
  jazzhr: ["activeminds"],
  teamtailor: ["career"],
  jobvite: ["planetfitness"],
  smartrecruiters: [
    "ServiceNow", "Xplor", "AristaNetworks", "LinkedIn3", "Canva", "Freshworks", "InformaGroupPlc", "NationalVision1", "Talan", "MonroInc",
    "AllianceAnimalHealth", "AbbVie", "NielsenIQ", "CityOfNewYork", "KPFFConsultingEngineers", "SOSi1", "redcare-pharmacy", "AECOM2", "Dominos",
    "dominos", "UniversityHealthNetwork", "LLNL", "CityAndCountyOfSanFrancisco1", "SikaAG", "JACOBSDOUWEEGBERTS", "Ubisoft2", "SonicAutomotive",
    "mirantis", "CoffmanEngineersInc", "Quadient1", "CapTechConsulting", "santen", "VillageGreen1", "HelloKindred", "TurnitinLLC",
    "TheAdaptavistGroup", "IntegriChain1", "Hiflylabs", "ecovadis", "LivCorLLC1", "Trustonic", "DeutscheTelekomITSolutionsSlovakia", "Sia", "IFS1",
    "Version1", "Endava", "DeliveryHero", "Sutherland", "NBCUniversal3", "Deloitte6", "Playtech", "Experian", "ASSYSTEM", "GhobashGroup", "Inetum2",
    "ArchirodonGroup", "SopraSteria1", "Wavestone1", "JuniorAdventuresGroup", "Continental", "Sportradar", "DeloitteNZ", "VusionGroupSA", "CERN",
    "VariosystemsAG", "GriffithUniversity",
  ],
  workday: [
    "nvidia.wd5/NVIDIAExternalCareerSite", "2020companies.wd1/External_Careers", "capitalone.wd12/Capital_One", "servicetitan.wd1/ServiceTitan",
    "bah.wd1/BAH_Jobs", "jll.wd1/jllcareers", "mtb.wd5/wtexternal", "msiexpress.wd5/MSI_Express_External_Careers", "poet.wd1/POET",
    "mydpr.wd5/11212017", "sanofi.wd3/SanofiCareers", "onelineage.wd1/External", "northeastern.wd1/careers", "asmglobal.wd1/careers",
    "essentiahealth.wd1/Essentia_Health", "meijer.wd5/meijer", "alcoa.wd5/Careers", "cbcrc.wd3/cbc_radio-canada_jobs", "abercrombie.wd108/anf",
    "rockwellautomation.wd1/External_Rockwell_Automation", "medtronic.wd1/MedtronicCareers", "ntu.wd3/Careers", "amgen.wd1/Careers",
    "altera.wd1/Altera", "fhi.wd1/FHI_360_External_Career_Portal", "att.wd1/ATTGeneral", "fedex.wd1/FXE-MEISA-External",
    "pwc.wd3/US_Experienced_Careers", "fhi.wd1/fhi_360_external_career_portal", "abbott.wd5/abbottcareers", "salesforce.wd12/External_Career_Site",
    "alcon.wd5/careers_alcon", "autodesk.wd1/Ext", "lseg.wd3/Careers", "manulife.wd3/MFCJH_Jobs", "bestbuycanada.wd3/BestBuyCA_Career",
    "bullish.wd3/Bullish", "cardinalhealth.wd1/EXT", "adobe.wd5/external_experienced", "brownhealth.wd12/External_Careers",
    "cvshealth.wd1/CVS_Health_Careers", "invesco.wd1/IVZ", "carmax.wd1/External", "astrazeneca.wd3/Careers", "absa.wd3/ABSAcareersite",
    "novartis.wd3/Novartis_Careers", "williammary.wd12/WM", "nycsca.wd1/External_Career_Site", "slihrms.wd3/Careers", "agropur.wd3/Agropur_Careers",
    "vanderlande.wd3/careers", "blackstone.wd1/Blackstone_Careers", "huntsman.wd1/huntsman", "mcgill.wd3/mcgill_careers", "3m.wd1/Search",
    "amcor.wd5/Amcor_External_Career_Site", "msd.wd5/SearchJobs", "unhcr.wd3/External", "miele.wd3/miele-jobs", "cw.wd1/External",
    "dickssportinggoods.wd1/DSG", "trafigura.wd3/TrafiguraCareerSite", "roche.wd3/rog_conf", "cox.wd1/Cox_External_Career_Site_1",
    "hitachi.wd1/hitachi", "bilh.wd1/External", "oldmutual.wd3/Old_Mutual_Careers", "mymvw.wd5/MVW", "osu.wd1/OSUCareers",
    "boydgroup.wd1/boydcareers", "td.wd3/TD_Bank_Careers", "uq.wd3/uqcareers", "amarillo.wd5/amarillo_external_career_site",
    "highmarkhealth.wd1/highmark", "alliance.wd3/nissanjobs", "ghr.wd1/Lateral-US", "pfizer.wd1/PfizerCareers", "saabgroup.wd116/Saab_careers",
    "ag.wd3/Airbus", "uottawa.wd3/uOttawa_External_Career_Site", "psu.wd1/PSU_Academic", "acciona.wd3/ACCIONA_Employment_Channel",
    "swisslife.wd3/Swiss_Life_Asset_Managers_Career_Site", "unhcr.wd3/formerstaff", "essity.wd3/HMS_Job_Opportunities", "firstrand.wd3/FRB",
    "awg.wd3/Spa", "zentiva.wd3/zentiva", "theapexgroup.wd3/apexgroupcareers", "mimecast.wd5/Mimecast-Careers", "relx.wd3/ReedTech",
    "parsons.wd5/Search",
  ],
  successfactors: [
    "career5.successfactors.eu/Atos", "career2.successfactors.eu/cargill", "career5.successfactors.eu/Bunge",
    "career5.successfactors.eu/festoagcokP", "career5.successfactors.eu/ferreroint", "career4.successfactors.com/HALprod",
    "career5.successfactors.eu/grundfosP1", "career4.successfactors.com/colgate", "career2.successfactors.eu/C0000161074P",
    "career4.successfactors.com/eastmanprd", "career5.successfactors.eu/wackerchem", "career5.successfactors.eu/C0003153479P",
    "career5.successfactors.eu/BoehringerPRD", "career2.successfactors.eu/yaraintern", "career2.successfactors.eu/danfossas",
    "career5.successfactors.eu/norskhydro", "career17.sapsf.com/nutrien", "career5.successfactors.eu/zffriedric", "career55.sapsf.eu/engieinforP3",
    "career4.successfactors.com/KLGProduction", "career5.successfactors.eu/VOITH", "career5.successfactors.eu/schaeffler",
    "career5.successfactors.eu/bbraunprd", "career55.sapsf.eu/volvoinfor", "career5.successfactors.eu/Pirelli",
    "career5.successfactors.eu/C0000870892P", "career55.sapsf.eu/fortumoyj", "career5.successfactors.eu/C0008491343P",
    "career5.successfactors.eu/C0001098597P",
  ],
  oracle: [
    "jpmc.fa.oraclecloud.com/CX_1001", "fa-extu-saasfaprod1.fa.ocs.oraclecloud.com/CX_1", "hccz.fa.em3.oraclecloud.com/CX_2",
    "hccz.fa.em3.oraclecloud.com/CX_1", "hcut.fa.ap2.oraclecloud.com/CX_1", "emit.fa.ca3.oraclecloud.com/CX_2001",
    "efds.fa.em5.oraclecloud.com/CX_1", "fa-exuf-saasfaprod1.fa.ocs.oraclecloud.com/Stanford",
    "fa-exhh-saasfaprod1.fa.ocs.oraclecloud.com/StaplesCanada", "fa-exhh-saasfaprod1.fa.ocs.oraclecloud.com/Staples",
    "fa-eyem-saasfaprod1.fa.ocs.oraclecloud.com/nabors-careers", "ekxm.fa.ap1.oraclecloud.com/CX", "ehkn.fa.ca2.oraclecloud.com/CX_1001",
    "eedu.fa.em3.oraclecloud.com/CX_1003", "hcog.fa.em2.oraclecloud.com/CX_2001", "hcpd.fa.ca2.oraclecloud.com/Careers",
    "fa-exew-saasfaprod1.fa.ocs.oraclecloud.com/CX_1", "emqk.fa.ca3.oraclecloud.com/CX", "fa-eyip-saasfaprod1.fa.ocs.oraclecloud.com/CX_4001",
    "hdjm.fa.ca2.oraclecloud.com/Alta", "fa-eyau-saasfaprod1.fa.ocs.oraclecloud.com/CX_1", "iaejup.fa.ocs.oraclecloud.com/UOA-Careers",
    "elgl.fa.ap1.oraclecloud.com/CX", "iaaviz.fa.ocs.oraclecloud.com/Jobs-at-Icertis", "hcog.fa.em2.oraclecloud.com/CX_2",
    "emit.fa.ca3.oraclecloud.com/CX_1004", "fa-exco-saasfaprod1.fa.ocs.oraclecloud.com/MinnesotaJudicialBranch",
    "iapiqy.fa.ocs.oraclecloud.com/CX_1", "eofh.fa.em2.oraclecloud.com/CX_3001", "ejgk.fa.em2.oraclecloud.com/CX_1",
    "hdhe.fa.em3.oraclecloud.com/CX", "iaamcp.fa.ocs.oraclecloud.com/CSB", "edox.fa.ap1.oraclecloud.com/CX_3001", "ejox.fa.ap1.oraclecloud.com/CX_7",
    "fa-expc-saasfaprod1.fa.ocs.oraclecloud.com/CX_1", "eibd.fa.em2.oraclecloud.com/CX_1", "ejov.fa.ca2.oraclecloud.com/CX",
    "ecyq.fa.em2.oraclecloud.com/CX_1", "hcdtgccprod-iayeqy.fa.ocs.oraclecloud.com/CX", "ehpv.fa.em2.oraclecloud.com/CX_1",
    "estm.fa.em2.oraclecloud.com/CX_1",
  ],
  icims: [
    "careers-peraton", "careers-skanska", "careers-bruker", "careers-teksystems", "careers-benjaminmoore", "careers-quest", "careers-vulcan",
    "careers-generaldynamics", "careers-waters", "careers-quanta", "careers-audacy",
  ],
  adp: [
    "89da4960-4d45-4b46-b7aa-5959c5f71827", "5eed0337-2122-494b-a487-942b1091baab", "a989af78-ff94-4d30-b057-eb0e911f76e2",
    "17f04587-8e14-4147-8cd2-da2c4f687a0d", "5c86c854-26b4-4d63-afc8-7cd746a5b057", "eb9ffb10-e272-4014-80c2-54b50ea2e439",
    "39bbfd92-899e-42e5-8850-15f5b48a152a", "275f2b3c-c1d2-4535-aedc-2637a5e2d9c6", "b3bc545f-6177-4880-8881-2ac6904aec6b",
    "7d440142-9bea-47aa-bf93-d38fcb1973bd", "cbe7daa8-84e2-4a18-b126-7b6b376c7982", "ef151114-5523-48ba-af3a-461ac40c9a09",
    "3c4ef330-a51f-45a5-992c-aba7886306d5", "73bc8bda-3fda-411d-b316-69207819d310", "c57e0dc2-e5e0-4510-9614-6e0bb2d1aced",
    "035c77cb-5b5c-4e48-b858-605ab1663076", "336f663d-4d12-4b4f-9883-371d431e3759", "3acf2f6d-63b9-49b7-b462-773fb5204bf0",
    "6ca85413-e562-40b1-821a-73ffb404b5b8", "47265edf-244d-45d7-ad34-fc81d446a318", "a2082ac8-6363-4a1c-92d0-adacd9e4f844",
    "609c6f1b-b982-45e1-a355-1016279685f0", "0d598e6b-e4d2-4d99-96a2-5a498f410865", "378c26a7-4852-4f8f-a528-0f32447ae0d8",
    "3db3d6a8-1de1-4ffc-bf60-68f204d46c0a", "8d3fdec5-eaba-4df1-8b27-8b41a1b64b2d", "d852d76d-3c0a-405c-a524-0b0b0cd9ba85",
    "c5c0e206-fe6c-4bd3-bf04-2bc56cfc5ded", "fe48f5fe-3ab2-456b-8a56-30904789c101", "02e053b3-676a-438b-b5ef-92e6cff5944e",
    "671942f6-6fc6-4bcb-921a-48c9b75f3ff8", "64b85cdf-e793-428c-847d-3c083156603d", "93d21715-feb6-42b0-bfc6-8df330c1b6b5",
    "42716ddd-c93d-463b-9eb9-f0c40e5148c5", "9acbf878-718b-4e5c-bdb5-7cbb9133c786", "2168ab3c-e6f1-454d-a91a-16a4b19a7e86",
    "c8a69c17-a9c1-45ff-8324-98137a9b6b4d", "ef27ba1a-1f20-4c12-b3da-ea92d33c8b87", "9a2f08ad-2ae0-409a-9a8c-161b870a5721",
    "d8b611e8-a0cf-4221-a0b5-44c64f3b72b4", "72e3fff3-93dd-481a-b62f-bf0ffa003846",
  ],
  ukg: [
    "HOL1002HPHM/be27b89b-3cb9-491f-a1b0-42f8b077a9dd", "OCE1003OCNS/758136e3-00bb-455c-a999-27d98172635d",
    "GAI1001GAII/9e7a337c-fc28-4f1a-baf7-5872b4fb4763", "CAR1060CRTM/2625b169-13d2-4dbc-a867-a2ef29e59ef2",
    "OLL1000OLLIE/355913c1-206d-48a4-bb34-020064efe845", "GOO1027GOONG/f1445c2c-01be-cb73-a8d4-b23ebac08fbd",
    "ROS1002RHN/389ddb2f-d29b-4181-966c-d25f81a974db", "SHE1011SPHS/62d52737-46c1-4699-83e3-3a1747e3b981",
    "COM1063CHRI/b94848f1-373d-444d-80f0-e324dae8d006", "TWI1006TRWH/b9cc79c4-75a2-4800-8508-16504f7a2d90",
    "RIV1017RHHO/2641120b-1f0c-49cb-ba1a-2754021ee23d", "EAS1015EUCP/0f0249a6-0416-453f-b54d-24dda355daf1",
    "GRA1017GRYT/ae441110-89bd-444d-8ad2-b76c7b9db7a9", "GUI1001/634382fd-6424-ec1b-8e37-2aa4ce4c10de",
    "NEW1036NAUH/9e4ff5c7-b0b3-4663-bb4d-feefeea038d6", "LKN1000LKF/17703e60-4f35-459a-a290-58545e756c72",
    "STU1002STOA/9cf6502c-0f3a-444a-92c3-5adb3c5d104f", "PUB1002/c8784846-358b-1bec-45e9-f994af5fccee",
    "TOS1002TABS/4e00f0f0-e066-43c0-9b38-8d30cafa7582", "2:ALL1037ALNC/281665a5-6db2-4e7a-8885-7900fe799f07",
    "COO5000COOP/163383cc-cbae-4201-956e-c5e437bbfeb3", "DAN1006DMT/aab9b8ae-463c-48fc-8362-a25df8be0c77",
    "UNI1017UCPGU/16bcd1b6-cb77-444f-aa82-c7eb0539a32e", "CTI1000CTIC/a3dbbc6d-3274-40c4-b0a6-1188df489f67",
    "MET1011METRF/15c3e95c-3b21-790a-16f3-df13fbde06e5", "NUC1003NUCOZ/3e9c1a5f-8442-4f1e-930d-a45e93201b9b",
    "SER1005SEIU/e131b2ae-a5ce-4fb1-a93c-84c36a485721", "CUR1002CURB/290dd618-ced1-4503-aefe-339cbddd0f16",
    "CIT1035CIFR/9230cd8b-3a93-4eec-9a9f-13cc158230a6", "AIR1013ATSG/c35dcf2b-b56c-4963-8943-e67523bda2ea",
    "TRI1013/4245b871-01e9-d361-c591-d813261dcc18", "CWR1000CWRI/ae86bbc5-9692-4ef5-9b92-0123167ebbd4",
    "ANA1003ALOG/a4de26ba-aa2d-4502-9d0f-577ea07dc7ca", "BLU1004BBBC/1dfd3da7-cc1c-4f67-a1ca-2de669150f8c",
    "HIC1002HSMC/ee60fb00-907f-4b73-99da-216918328f53", "MES1005MESR/dbd63926-d756-486f-a254-b2a6ede1d26e",
    "AME1080/6f09a190-4c6b-d891-7f4a-2fa995f11528", "NET1005/b22acd37-08dd-cbc0-295a-dc154ea3fb93",
    "LIT1004LDAC/30702fd2-636e-4886-b1ce-4fc3b07e37ec", "MUS1002MOMA/9dbfa465-a36a-46c3-b31e-4929830ab266",
    "BUR1010BUENI/303a4410-020e-4bfa-99ac-0777a9b8aaf0",
  ],
};

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " ", "&rsquo;": "’", "&lsquo;": "‘", "&ndash;": "–", "&mdash;": "—" };
export function htmlToText(html: string): string {
  const decoded = html.replace(/&(amp|lt|gt|quot|#39|nbsp|rsquo|lsquo|ndash|mdash);/g, (m) => ENTITIES[m] ?? m);
  return decoded
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|ul|ol|tr)>|<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

const isRemote = (s: string) => /\bremote\b|anywhere|distributed/i.test(s);
/** A board's slug as a name: "home-depot" → "Home Depot". A slug of three letters or fewer is an initialism ("hp" → "HP", "ncr" → "NCR"). */
const titleCase = (s: string) => /^[a-z]{2,3}$/i.test(s) ? s.toUpperCase() : s.replace(/(^|[-_ ])(\w)/g, (_, a, b) => (a ? " " : "") + b.toUpperCase());

const UA = "Mozilla/5.0 (compatible; KestrelJobs/0.1; +job discovery from public employer boards)";
async function get(url: string, accept: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, { ...init, headers: { accept, "user-agent": UA, ...(init.headers || {}) }, signal: AbortSignal.timeout(25_000), cache: "no-store" });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).hostname}`);
  return res;
}
async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  return (await (await get(url, "application/json", init)).json()) as T;
}
const getText = async (url: string, accept = "text/html,application/xhtml+xml,application/xml") => (await get(url, accept)).text();
/** The text of one XML element, CDATA and entities undone. Enough for the two feeds read here; not a parser. */
function xml(block: string, tag: string): string {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(block);
  if (!m) return "";
  return m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1").replace(/&(amp|lt|gt|quot|#39|apos);/g, (e) => ENTITIES[e] ?? (e === "&apos;" ? "'" : e)).trim();
}
/** Every posting on a board is read. KESTREL_BOARD_MAX, if set, stops early (a quick look while developing); there is no cap otherwise. */
const BOARD_MAX = Number(process.env.KESTREL_BOARD_MAX) || Infinity;

/** Every posting is kept and filed under a role family; what a person sees is decided by their own preferences. */
function keep(title: string): { family: string; level: number } | null {
  return title.trim() ? { family: classifyTitle(title), level: seniority(title) } : null;
}
const DESC_MAX = 7000;

interface GhJob { id: number; title: string; absolute_url: string; updated_at: string; first_published?: string; company_name?: string; content?: string; location?: { name: string }; departments?: Array<{ name: string }> }
async function greenhouse(board: string): Promise<RawJob[]> {
  const data = await getJson<{ jobs: GhJob[] }>(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`);
  const out: RawJob[] = [];
  for (const j of data.jobs) {
    const k = keep(j.title);
    if (!k) continue;
    const location = j.location?.name ?? "";
    out.push({
      id: `greenhouse:${board}:${j.id}`, source: "greenhouse", board, company: j.company_name || titleCase(board), title: j.title.trim(), ...k,
      location, remote: isRemote(location), department: j.departments?.[0]?.name ?? "",
      url: j.absolute_url,
      // Greenhouse's own page for a posting sends the visitor on to the employer's careers site when the
      // employer has one (Roblox, Duolingo, Waymo, Samsara…), and the extension does not run there. The
      // embeddable form is always served by Greenhouse itself, for every employer.
      applyUrl: `https://job-boards.greenhouse.io/embed/job_app?for=${board}&token=${j.id}`,
      description: htmlToText(j.content ?? "").slice(0, DESC_MAX), compensation: "",
      postedAt: j.first_published ? new Date(j.first_published) : j.updated_at ? new Date(j.updated_at) : null,
    });
  }
  return out;
}

interface LeverJob { id: string; text: string; hostedUrl: string; applyUrl: string; createdAt: number; workplaceType?: string; descriptionPlain?: string; additionalPlain?: string; categories?: { location?: string; team?: string; department?: string }; lists?: Array<{ text: string; content: string }> }
async function lever(board: string): Promise<RawJob[]> {
  const data = await getJson<LeverJob[]>(`https://api.lever.co/v0/postings/${board}?mode=json`);
  const out: RawJob[] = [];
  for (const j of data) {
    const k = keep(j.text);
    if (!k) continue;
    const location = j.categories?.location ?? "";
    const lists = (j.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join("\n");
    out.push({
      id: `lever:${board}:${j.id}`, source: "lever", board, company: titleCase(board), title: j.text.trim(), ...k,
      location, remote: j.workplaceType === "remote" || isRemote(location), department: j.categories?.team ?? j.categories?.department ?? "",
      url: j.hostedUrl, applyUrl: j.applyUrl,
      description: [j.descriptionPlain, lists, j.additionalPlain].filter(Boolean).join("\n").slice(0, DESC_MAX), compensation: "",
      postedAt: j.createdAt ? new Date(j.createdAt) : null,
    });
  }
  return out;
}

interface AshbyJob { id: string; title: string; department?: string; team?: string; location?: string; isRemote?: boolean; isListed?: boolean; publishedAt?: string; jobUrl: string; applyUrl: string; descriptionPlain?: string; compensation?: { compensationTierSummary?: string; scrapeableCompensationSalarySummary?: string } }
async function ashby(board: string): Promise<RawJob[]> {
  const data = await getJson<{ jobs: AshbyJob[] }>(`https://api.ashbyhq.com/posting-api/job-board/${board}?includeCompensation=true`);
  const out: RawJob[] = [];
  for (const j of data.jobs) {
    const k = j.isListed === false ? null : keep(j.title);
    if (!k) continue;
    out.push({
      id: `ashby:${board}:${j.id}`, source: "ashby", board, company: titleCase(board), title: j.title.trim(), ...k,
      location: j.location ?? "", remote: !!j.isRemote || isRemote(j.location ?? ""), department: j.department ?? j.team ?? "",
      // Some employers switch off Ashby's own pages and show the form only inside their careers site
      // (Cursor, PostHog): the plain address then says "Page not found". The embedded form is served for all of them.
      url: j.jobUrl, applyUrl: `${j.applyUrl}${j.applyUrl.includes("?") ? "&" : "?"}embed=js`,
      description: (j.descriptionPlain ?? "").slice(0, DESC_MAX),
      compensation: j.compensation?.scrapeableCompensationSalarySummary ?? j.compensation?.compensationTierSummary ?? "",
      postedAt: j.publishedAt ? new Date(j.publishedAt) : null,
    });
  }
  return out;
}

const date = (s: string | number | null | undefined): Date | null => {
  if (!s) return null;
  const d = new Date(typeof s === "string" ? s.replace(/ UTC$/, "Z").replace(/^(\d{4}-\d\d-\d\d) (\d\d:)/, "$1T$2") : s);
  return Number.isNaN(d.getTime()) ? null : d;
};
const join = (...parts: Array<string | null | undefined>) => parts.map((p) => (p ?? "").trim()).filter(Boolean).join(", ");

interface WorkableJob { title: string; shortcode: string; department?: string; url: string; published_on?: string; created_at?: string; country?: string; city?: string; state?: string; telecommuting?: boolean; description?: string }
async function workable(board: string): Promise<RawJob[]> {
  const data = await getJson<{ name?: string; jobs: WorkableJob[] }>(`https://apply.workable.com/api/v1/widget/accounts/${board}?details=true`);
  const out: RawJob[] = [];
  for (const j of data.jobs ?? []) {
    const k = keep(j.title);
    if (!k) continue;
    const location = join(j.city, j.state, j.country);
    out.push({
      id: `workable:${board}:${j.shortcode}`, source: "workable", board, company: data.name || titleCase(board), title: j.title.trim(), ...k,
      location, remote: !!j.telecommuting || isRemote(location), department: j.department ?? "",
      url: `https://apply.workable.com/${board}/j/${j.shortcode}/`, applyUrl: `https://apply.workable.com/${board}/j/${j.shortcode}/apply/`,
      description: htmlToText(j.description ?? "").slice(0, DESC_MAX), compensation: "", postedAt: date(j.published_on ?? j.created_at),
    });
  }
  return out;
}

interface RipplingJob { uuid: string; name: string; url: string; department?: { label?: string }; workLocation?: { label?: string } }
async function rippling(board: string): Promise<RawJob[]> {
  const data = await getJson<RipplingJob[]>(`https://api.rippling.com/platform/api/ats/v1/board/${board}/jobs`);
  const out: RawJob[] = [];
  const seen = new Set<string>();
  // One posting is listed once per location; the application is the same form.
  for (const j of data ?? []) {
    const k = keep(j.name);
    if (!k || seen.has(j.uuid)) continue;
    seen.add(j.uuid);
    const location = j.workLocation?.label ?? "";
    const url = `https://ats.rippling.com/${board}/jobs/${j.uuid}`;
    out.push({
      id: `rippling:${board}:${j.uuid}`, source: "rippling", board, company: titleCase(board.replace(/-(open-positions|careers|jobs|job-board|inc|llc)$/i, "")), title: j.name.trim(), ...k,
      location, remote: isRemote(location), department: j.department?.label ?? "", url, applyUrl: `${url}/apply`,
      // The board lists titles only; the description is on the posting.
      description: "", compensation: "", postedAt: null,
    });
  }
  return out;
}

interface BambooJob { id: string; jobOpeningName: string; departmentLabel?: string; isRemote?: boolean | null; locationType?: string; location?: { city?: string | null; state?: string | null }; atsLocation?: { city?: string | null; state?: string | null; country?: string | null } }
async function bamboohr(board: string): Promise<RawJob[]> {
  const data = await getJson<{ result: BambooJob[] }>(`https://${board}.bamboohr.com/careers/list`);
  const out: RawJob[] = [];
  for (const j of data.result ?? []) {
    const k = keep(j.jobOpeningName);
    if (!k) continue;
    const location = join(j.location?.city ?? j.atsLocation?.city, j.location?.state ?? j.atsLocation?.state, j.atsLocation?.country);
    const url = `https://${board}.bamboohr.com/careers/${j.id}`;
    out.push({
      id: `bamboohr:${board}:${j.id}`, source: "bamboohr", board, company: titleCase(board), title: j.jobOpeningName.trim(), ...k,
      location, remote: !!j.isRemote || j.locationType === "1" || isRemote(location), department: j.departmentLabel ?? "",
      // The posting and its form are one page; the form opens from the posting's own Apply button.
      url, applyUrl: url, description: "", compensation: "", postedAt: null,
    });
  }
  return out;
}

interface RecruiteeOffer { id: number; slug: string; title: string; status?: string; company_name?: string; location?: string; city?: string; country?: string; remote?: boolean; department?: string; description?: string; requirements?: string; published_at?: string; careers_url?: string }
async function recruitee(board: string): Promise<RawJob[]> {
  const data = await getJson<{ offers: RecruiteeOffer[] }>(`https://${board}.recruitee.com/api/offers/`);
  const out: RawJob[] = [];
  for (const j of data.offers ?? []) {
    const k = j.status && j.status !== "published" ? null : keep(j.title);
    if (!k) continue;
    const location = join(j.city, j.country) || j.location || "";
    // Employers often serve the board from their own domain; the vendor's address always works and is where the extension runs.
    const url = `https://${board}.recruitee.com/o/${j.slug}`;
    out.push({
      id: `recruitee:${board}:${j.id}`, source: "recruitee", board, company: j.company_name || titleCase(board), title: j.title.trim(), ...k,
      location, remote: !!j.remote || isRemote(`${j.location ?? ""} ${location}`), department: j.department ?? "", url, applyUrl: `${url}/c/new`,
      description: htmlToText(`${j.description ?? ""}\n${j.requirements ?? ""}`).slice(0, DESC_MAX), compensation: "", postedAt: date(j.published_at),
    });
  }
  return out;
}

interface BreezyJob { id: string; friendly_id: string; name: string; url: string; published_date?: string; department?: string; salary?: string; location?: { name?: string; is_remote?: boolean }; company?: { name?: string } }
async function breezy(board: string): Promise<RawJob[]> {
  const data = await getJson<BreezyJob[]>(`https://${board}.breezy.hr/json`);
  const out: RawJob[] = [];
  for (const j of data ?? []) {
    const k = keep(j.name);
    if (!k) continue;
    const location = j.location?.name ?? "";
    const url = `https://${board}.breezy.hr/p/${j.friendly_id}`;
    out.push({
      id: `breezy:${board}:${j.id}`, source: "breezy", board, company: j.company?.name || titleCase(board), title: j.name.trim(), ...k,
      location, remote: !!j.location?.is_remote || isRemote(location), department: j.department ?? "", url, applyUrl: `${url}/apply`,
      description: "", compensation: j.salary ?? "", postedAt: date(j.published_date),
    });
  }
  return out;
}

/** `board` is the employer's Personio name; add ".com" for the few on the .com host ("acme.com"). */
async function personio(board: string): Promise<RawJob[]> {
  const [name, tld = "de"] = board.split(".");
  const host = `https://${name}.jobs.personio.${tld}`;
  const feed = await getText(`${host}/xml?language=en`);
  const out: RawJob[] = [];
  for (const [, pos] of feed.matchAll(/<position>([\s\S]*?)<\/position>/g)) {
    const title = xml(pos, "name");
    const id = xml(pos, "id");
    const k = id ? keep(title) : null;
    if (!k) continue;
    const location = xml(pos, "office");
    const description = [...pos.matchAll(/<jobDescription>([\s\S]*?)<\/jobDescription>/g)].map(([, d]) => `${xml(d, "name")}\n${htmlToText(xml(d, "value"))}`).join("\n");
    out.push({
      id: `personio:${board}:${id}`, source: "personio", board, company: xml(pos, "subcompany") || titleCase(name), title, ...k,
      location, remote: isRemote(`${location} ${title}`), department: xml(pos, "department"), url: `${host}/job/${id}?language=en`, applyUrl: `${host}/job/${id}/apply?language=en`,
      description: description.slice(0, DESC_MAX), compensation: "", postedAt: date(xml(pos, "createdAt")),
    });
  }
  return out;
}

/** JazzHR has no feed for visitors: the employer's list page is read instead. */
async function jazzhr(board: string): Promise<RawJob[]> {
  const page = await getText(`https://${board}.applytojob.com/apply`);
  const company = htmlToText(/<title>([^<]*)<\/title>/i.exec(page)?.[1] ?? "").replace(/\s*[-–|]\s*(career page|careers|jobs|current openings).*$/i, "").trim();
  const out: RawJob[] = [];
  const seen = new Set<string>();
  for (const m of page.matchAll(/<a\s+href="(https?:\/\/[^"/]+\.applytojob\.com\/apply\/([A-Za-z0-9]{6,})\/[^"]*)"[^>]*>([\s\S]*?)<\/a>([\s\S]{0,600}?)(?=<li class="list-group-item"|<\/ul>\s*<\/div>|$)/g)) {
    const [, url, id, rawTitle, after] = m;
    const title = htmlToText(rawTitle);
    const k = seen.has(id) ? null : keep(title);
    if (!k) continue;
    seen.add(id);
    const location = htmlToText(/fa-map-marker'?"?><\/i>([^<]*)</.exec(after)?.[1] ?? "");
    out.push({
      id: `jazzhr:${board}:${id}`, source: "jazzhr", board, company: company || titleCase(board), title, ...k,
      location, remote: isRemote(`${location} ${title}`), department: htmlToText(/fa-sitemap'?"?><\/i>([^<]*)</.exec(after)?.[1] ?? ""),
      // The posting page carries the form below the description.
      url: url.replace(/^http:/, "https:"), applyUrl: url.replace(/^http:/, "https:"), description: "", compensation: "", postedAt: null,
    });
  }
  return out;
}

async function teamtailor(board: string): Promise<RawJob[]> {
  const feed = await getText(`https://${board}.teamtailor.com/jobs.rss`, "application/rss+xml,application/xml");
  const company = xml(/<channel>([\s\S]*?)<item>/.exec(feed)?.[1] ?? "", "title");
  const out: RawJob[] = [];
  for (const [, item] of feed.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const title = xml(item, "title");
    const link = xml(item, "link");
    const id = /\/jobs\/(\d+)/.exec(link)?.[1];
    // Employers on their own careers domain are skipped: the extension only runs where the vendor hosts the form.
    const k = id && /^https:\/\/[^/]+\.teamtailor\.com\//.test(link) ? keep(title) : null;
    if (!k) continue;
    const location = [...item.matchAll(/<tt:location>([\s\S]*?)<\/tt:location>/g)].map(([, l]) => join(xml(l, "tt:city") || xml(l, "tt:name"), xml(l, "tt:country"))).filter(Boolean).slice(0, 3).join(" · ");
    const status = xml(item, "remoteStatus");
    out.push({
      id: `teamtailor:${board}:${id}`, source: "teamtailor", board, company: company || titleCase(board), title, ...k,
      location, remote: status === "fully" || isRemote(location), department: xml(item, "tt:department"), url: link, applyUrl: `${link.replace(/\/$/, "")}/applications/new`,
      description: htmlToText(xml(item, "description")).slice(0, DESC_MAX), compensation: "", postedAt: date(xml(item, "pubDate")),
    });
  }
  return out;
}

/** Jobvite's hosted list page; employers with their own careers site are not listed here. */
async function jobvite(board: string): Promise<RawJob[]> {
  const page = await getText(`https://jobs.jobvite.com/${board}/jobs`);
  const company = htmlToText(/<title>([^<]*)<\/title>/i.exec(page)?.[1] ?? "").replace(/\s*(careers|jobs)\s*$/i, "").replace(/\s*[-–|]\s*$/, "").trim();
  const out: RawJob[] = [];
  const seen = new Set<string>();
  const esc = board.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const m of page.matchAll(new RegExp(`<a href="/${esc}/job/([A-Za-z0-9]+)"[^>]*>([\\s\\S]*?)</a>\\s*</td>\\s*<td class="jv-job-list-location">([\\s\\S]*?)</td>`, "g"))) {
    const [, id, rawTitle, rawLocation] = m;
    const title = htmlToText(rawTitle);
    const k = seen.has(id) ? null : keep(title);
    if (!k) continue;
    seen.add(id);
    const location = htmlToText(rawLocation).replace(/\s*\n\s*/g, " ").replace(/\s+,/g, ",").trim();
    const url = `https://jobs.jobvite.com/${board}/job/${id}`;
    out.push({
      id: `jobvite:${board}:${id}`, source: "jobvite", board, company: company || titleCase(board), title, ...k,
      location, remote: isRemote(`${location} ${title}`), department: "", url, applyUrl: `${url}/apply`, description: "", compensation: "", postedAt: null,
    });
  }
  return out;
}

interface SrPosting { id: string; name: string; releasedDate?: string; company?: { name?: string }; department?: { label?: string }; location?: { fullLocation?: string; city?: string; region?: string; country?: string; remote?: boolean } }
async function smartrecruiters(board: string): Promise<RawJob[]> {
  const out: RawJob[] = [];
  for (let offset = 0; offset < BOARD_MAX; offset += 100) {
    const data = await getJson<{ totalFound: number; content: SrPosting[] }>(`https://api.smartrecruiters.com/v1/companies/${board}/postings?limit=100&offset=${offset}`);
    for (const j of data.content ?? []) {
      const k = keep(j.name);
      if (!k) continue;
      const location = j.location?.fullLocation || join(j.location?.city, j.location?.region, j.location?.country?.toUpperCase());
      const url = `https://jobs.smartrecruiters.com/${board}/${j.id}`;
      out.push({
        id: `smartrecruiters:${board}:${j.id}`, source: "smartrecruiters", board, company: j.company?.name || titleCase(board), title: j.name.trim(), ...k,
        location, remote: !!j.location?.remote || isRemote(location), department: j.department?.label ?? "", url, applyUrl: url,
        description: "", compensation: "", postedAt: date(j.releasedDate),
      });
    }
    if (offset + 100 >= (data.totalFound ?? 0)) break;
  }
  return out;
}

interface WdPosting { title: string; externalPath: string; locationsText?: string; postedOn?: string; bulletFields?: string[] }
/** "Posted Today", "Posted Yesterday", "Posted 3 Days Ago", "Posted 30+ Days Ago": all Workday says about a posting's age. */
function workdayAge(s: string | undefined, now = Date.now()): Date | null {
  if (!s) return null;
  if (/today/i.test(s)) return new Date(now);
  if (/yesterday/i.test(s)) return new Date(now - 864e5);
  const n = /(\d+)\+?\s*days?/i.exec(s);
  return n ? new Date(now - Number(n[1]) * 864e5) : null;
}
/** `board` is "<tenant>.<wdN>/<site>", as in nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite. The list is public; the form needs the candidate's account on that tenant. */
async function workday(board: string): Promise<RawJob[]> {
  const [hostPart, site] = board.split("/");
  const [tenant] = hostPart.split(".");
  const origin = `https://${hostPart}.myworkdayjobs.com`;
  const out: RawJob[] = [];
  const seen = new Set<string>();
  // Newest first, twenty at a time (the most the endpoint returns). Only the first page says how many there are.
  let total = 0;
  for (let offset = 0; offset < BOARD_MAX; offset += 20) {
    const data = await getJson<{ total: number; jobPostings: WdPosting[] }>(`${origin}/wday/cxs/${tenant}/${site}/jobs`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ appliedFacets: {}, limit: 20, offset, searchText: "" }),
    });
    for (const j of data.jobPostings ?? []) {
      const id = j.bulletFields?.[0] || j.externalPath?.split("_").pop() || j.externalPath;
      const k = id && j.externalPath && !seen.has(id) ? keep(j.title ?? "") : null;
      if (!k) continue;
      seen.add(id);
      const location = j.locationsText ?? "";
      const url = `${origin}/en-US/${site}${j.externalPath}`;
      out.push({
        id: `workday:${board}:${id}`, source: "workday", board, company: titleCase(tenant), title: j.title.trim(), ...k,
        location, remote: isRemote(location), department: "", url, applyUrl: `${url}/apply/applyManually`, description: "", compensation: "", postedAt: workdayAge(j.postedOn),
      });
    }
    total ||= data.total ?? 0;
    if (!data.jobPostings?.length || offset + 20 >= total) break;
  }
  return out;
}

/**
 * An Oracle site's own name, from its page title: "Ford Global Career Site" is Ford, "JPMC Candidate Experience page"
 * is JPMC, "Careers at Acme" is Acme. Empty when the title names nobody. The site code ("CX_1") is no name at all:
 * Autopilot's queue showed "CX 1", "CX 2", "CX 45001" for Ford, ADI and Oracle, so an employer's emailed code, which
 * names the employer, was never matched to its page, and excluded employers went unnoticed (8 Nov 2026).
 */
export function oracleSiteName(title: string): string {
  let t = title.replace(/&amp;/g, "&").replace(/\s+/g, " ").trim()
    .replace(/^(careers?|jobs?|opportunities)\s*(\||@|:|-|\u2013|\u2014|at\b|with\b)\s*/i, "");
  // "Linamar Career Site - New", "DTCC Candidate Experience Site", "Molina Talent Acquisition", "WTW External", "BCBSM Career Section"
  for (let i = 0; i < 3; i++) {
    t = t
      .replace(/[\s|:\u2013\u2014-]+(new|external|internal|lateral|experienced( hires?)?|campus|professionals?)$/i, "")
      .replace(/\b(global\s+)?(jobs?\s+and\s+)?(careers?|jobs?|recruiting|recruitment|talent\s+acquisition)(\s+(site|page|portal|opportunities|home|section))?$/i, "")
      .replace(/\bcandidate\s+(experience|portal|self[- ]service)(\s+(page|site))?$/i, "")
      .replace(/\b(staff\s+)?(positions|openings)$/i, "")
      .replace(/[\s|:@\u2013\u2014-]+$/, "").trim();
  }
  return t.length >= 2 && !/^(oracle cloud|oracle recruiting|home|sign in|welcome|external|internal|careers?|jobs?|page not found|not found|error|candidate experience( site| page)?|cx(_?\d+)?)$/i.test(t) ? t : "";
}
/**
 * The employer named in an Oracle site's footer ("© 2024 Goldman Sachs. All rights reserved."), for a site whose title
 * names no one ("Candidate Experience Site - Lateral" is Goldman Sachs, 8 Nov 2026). Oracle's own notice is not a name.
 */
export function oracleCopyright(html: string): string {
  const flat = html.replace(/<[^>]+>/g, " ").replace(/&copy;|&#169;/gi, "©").replace(/&amp;/g, "&").replace(/\s+/g, " ");
  const m = /(?:©|\bcopyright\b)\s*(?:©\s*)?(?:\d{4}(?:\s*[-\u2013]\s*\d{4})?\s*,?\s*)?([A-Z][A-Za-z0-9&.,' -]{1,60}?)[.,]?\s+All rights reserved/i.exec(flat);
  const name = (m?.[1] ?? "").replace(/,?\s+(inc|llc|ltd|plc|corp|corporation|co)\.?$/i, "").trim();
  return name.length >= 2 && !/oracle|affiliates|^(the )?company$/i.test(name) ? name : "";
}
/** What an Oracle board was called before its site's title was read, and still is when the title names nobody. */
export const oracleFallbackName = (hostName: string, site: string) => titleCase(hostName.split(".")[0].replace(/^(e[a-z]{3}|f[a-z]{3})$/, site));
const oracleNames = new Map<string, Promise<string>>();
/** The site's name, read once per site and process (one small page). */
function oracleName(hostName: string, site: string): Promise<string> {
  const key = `${hostName}/${site}`;
  let p = oracleNames.get(key);
  if (!p) {
    p = getText(`https://${hostName}/hcmUI/CandidateExperience/en/sites/${site}/`)
      .then((html) => oracleSiteName((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").trim()) || oracleCopyright(html))
      .catch(() => "");
    oracleNames.set(key, p);
  }
  return p;
}

interface OracleReq { Id: string; Title: string; PostedDate?: string; PrimaryLocation?: string; ShortDescriptionStr?: string; JobFamily?: string; JobFunction?: string; WorkplaceType?: string }
/** `board` is "<host>/<site>", as in jpmc.fa.oraclecloud.com/CX_1001. The list is public; the form starts with an email check. */
async function oracle(board: string): Promise<RawJob[]> {
  const [hostName, site] = board.split("/");
  const out: RawJob[] = [];
  let total = Infinity;
  const company = (await oracleName(hostName, site)) || oracleFallbackName(hostName, site);
  for (let offset = 0; offset < Math.min(BOARD_MAX, total); offset += 100) {
    const data = await getJson<{ items: Array<{ TotalJobsCount?: number; requisitionList?: OracleReq[] }> }>(
      `https://${hostName}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=findReqs;siteNumber=${site},limit=100,offset=${offset},sortBy=POSTING_DATES_DESC`,
    );
    const page = data.items?.[0];
    total = page?.TotalJobsCount ?? 0;
    const list = page?.requisitionList ?? [];
    for (const j of list) {
      const k = keep(j.Title ?? "");
      if (!k) continue;
      const location = j.PrimaryLocation ?? "";
      const url = `https://${hostName}/hcmUI/CandidateExperience/en/sites/${site}/job/${j.Id}`;
      out.push({
        id: `oracle:${board}:${j.Id}`, source: "oracle", board, company, title: j.Title.trim(), ...k,
        location, remote: /remote/i.test(j.WorkplaceType ?? "") || isRemote(location), department: j.JobFamily ?? j.JobFunction ?? "", url, applyUrl: `${url}/apply/email`,
        description: (j.ShortDescriptionStr ?? "").slice(0, DESC_MAX), compensation: "", postedAt: date(j.PostedDate),
      });
    }
    if (list.length < 100) break;
  }
  return out;
}

/** `board` is the portal's name before ".icims.com" ("careers-peraton"). iCIMS has no feed for visitors: the portal's own search pages are read. */
async function icims(board: string): Promise<RawJob[]> {
  const origin = `https://${board}.icims.com`;
  const out: RawJob[] = [];
  const seen = new Set<string>();
  // Every page, until one adds nothing new (the portal repeats its last page past the end).
  for (let page = 0; page < 2000 && out.length < BOARD_MAX; page++) {
    const html = await getText(`${origin}/jobs/search?ss=1&in_iframe=1&pr=${page}`);
    const company = htmlToText(/<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? "").replace(/^(careers?|jobs?|job (search|listings?|openings?)|search our job opportunities)\s*(at|[-–|:])\s*/i, "").replace(/\s*[-–|]\s*(careers?|jobs?|job search).*$/i, "").trim();
    // Newer portals list postings as cards, older ones as table rows; both link the title the same way.
    const cards = html.split(/<li class="iCIMS_JobCardItem[^"]*">|<div class="row[^"]*iCIMS_JobsTable_Row[^"]*">/).slice(1);
    const blocks = cards.length ? cards : [...html.matchAll(/<a[^>]+class="iCIMS_Anchor"[^>]*>[\s\S]*?<\/a>/g)].map((m) => m[0]);
    let found = 0;
    for (const b of blocks) {
      const a = /<a\s+href="(https?:\/\/[^"]+\/jobs\/(\d+)\/[^"?]*\/job)[^"]*"[^>]*class="iCIMS_Anchor"(?:[^>]*title="(?:\d+\s*-\s*)?([^"]*)")?/.exec(b) ?? /<a[^>]+class="iCIMS_Anchor"[^>]*href="(https?:\/\/[^"]+\/jobs\/(\d+)\/[^"?]*\/job)[^"]*"(?:[^>]*title="(?:\d+\s*-\s*)?([^"]*)")?/.exec(b);
      if (!a) continue;
      const [, url, id, fromTitle] = a;
      const title = htmlToText(fromTitle || /<h[23][^>]*>([\s\S]*?)<\/h[23]>/.exec(b)?.[1] || "");
      const k = seen.has(id) ? null : keep(title);
      if (!k) continue;
      seen.add(id);
      found++;
      const location = htmlToText(/Job Locations?<\/span>\s*<span[^>]*>([\s\S]*?)<\/span>/.exec(b)?.[1] ?? "").replace(/^([A-Z]{2})-([A-Z]{2})-(.+)$/, "$3, $2, $1");
      out.push({
        id: `icims:${board}:${id}`, source: "icims", board, company: company || titleCase(board.replace(/^(careers?|jobs?|external|us|uscareers)-/, "").replace(/-(careers?|jobs?)$/, "")), title, ...k,
        location, remote: isRemote(`${location} ${b.slice(0, 3000)}`.replace(/no remote/gi, "")), department: "",
        // The posting, drawn without the portal's wrapper; its own Apply leads to the email check.
        url, applyUrl: `${url}?in_iframe=1`, description: htmlToText(/class="[^"]*description[^"]*">([\s\S]*?)<\/div>/.exec(b)?.[1] ?? "").slice(0, DESC_MAX), compensation: "",
        postedAt: date(/title="(\d{1,2}\/\d{1,2}\/\d{4} [^"]*)"/.exec(b)?.[1]),
      });
    }
    if (!found) break;
  }
  return out;
}

interface AdpReq { itemID: string; requisitionTitle?: string; postDate?: string; workLevelCode?: { shortName?: string }; requisitionLocations?: Array<{ nameCode?: { shortName?: string }; address?: { cityName?: string; countrySubdivisionLevel1?: { codeValue?: string }; countryCode?: string } }> }
/** `board` is the career centre's id, optionally named: "Vince=89da4960-…". ADP Workforce Now; its form starts with name, email and a bot check. */
async function adp(board: string): Promise<RawJob[]> {
  const [named, cidOnly] = board.includes("=") ? board.split("=") : ["", board];
  const cid = cidOnly;
  const out: RawJob[] = [];
  let total = Infinity;
  for (let skip = 0; skip < Math.min(BOARD_MAX, total); skip += 100) {
    const data = await getJson<{ jobRequisitions?: AdpReq[]; meta?: { totalNumber?: number } }>(
      `https://workforcenow.adp.com/mascsr/default/careercenter/public/events/staffing/v1/job-requisitions?cid=${cid}&timeStamp=${Date.now()}&lang=en_US&locale=en_US&$top=100&$skip=${skip}`,
    );
    total = data.meta?.totalNumber ?? 0;
    const list = data.jobRequisitions ?? [];
    for (const j of list) {
      const k = keep(j.requisitionTitle ?? "");
      if (!k) continue;
      const loc = j.requisitionLocations?.[0];
      const location = join(loc?.address?.cityName, loc?.address?.countrySubdivisionLevel1?.codeValue, loc?.address?.countryCode) || loc?.nameCode?.shortName || "";
      const url = `https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=${cid}&jobId=${encodeURIComponent(j.itemID)}&lang=en_US`;
      out.push({
        id: `adp:${cid}:${j.itemID}`, source: "adp", board, company: named, title: j.requisitionTitle!.trim(), ...k,
        location, remote: isRemote(`${location} ${loc?.nameCode?.shortName ?? ""}`), department: "", url, applyUrl: url, description: "", compensation: "", postedAt: date(j.postDate),
      });
    }
    if (list.length < 100) break;
  }
  return out;
}

interface UkgOpp { Id: string; Title: string; PostedDate?: string; JobCategoryName?: string; BriefDescription?: string; JobLocationType?: number; Locations?: Array<{ LocalizedDescription?: string; Address?: { City?: string; State?: { Code?: string }; Country?: { Code?: string } } }> }
/** `board` is "<tenant>/<board id>", as in recruiting.ultipro.com/HOL1002HPHM/JobBoard/be27b89b-…; "2:" in front for recruiting2. UKG Pro: the form needs the candidate's account. */
async function ukg(board: string): Promise<RawJob[]> {
  const second = board.startsWith("2:");
  const [tenant, guid] = board.replace(/^2:/, "").split("/");
  const base = `https://recruiting${second ? "2" : ""}.ultipro.com/${tenant}/JobBoard/${guid}`;
  const out: RawJob[] = [];
  let total = Infinity;
  for (let skip = 0; skip < Math.min(BOARD_MAX, total); skip += 50) {
    const data = await getJson<{ opportunities?: UkgOpp[]; totalCount?: number }>(`${base}/JobBoardView/LoadSearchResults`, {
      method: "POST", headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ opportunitySearch: { Top: 50, Skip: skip, QueryString: "", OrderBy: [{ Value: "postedDateDesc", PropertyName: "PostedDate", Ascending: false }], Filters: [] }, matchCriteria: { PreferredJobs: [], Educations: [], LicenseAndCertifications: [], Skills: [], hasNoLicenses: false, SkippedSkills: [] } }),
    });
    total = data.totalCount ?? 0;
    const list = data.opportunities ?? [];
    for (const j of list) {
      const k = keep(j.Title ?? "");
      if (!k) continue;
      const a = j.Locations?.[0]?.Address;
      const location = join(a?.City, a?.State?.Code, a?.Country?.Code) || j.Locations?.[0]?.LocalizedDescription || "";
      const url = `${base}/OpportunityDetail?opportunityId=${j.Id}`;
      out.push({
        id: `ukg:${board}:${j.Id}`, source: "ukg", board, company: "", title: j.Title.trim(), ...k,
        location, remote: j.JobLocationType === 3 || isRemote(location), department: j.JobCategoryName ?? "", url, applyUrl: url,
        description: (j.BriefDescription ?? "").slice(0, DESC_MAX), compensation: "", postedAt: date(j.PostedDate),
      });
    }
    if (list.length < 50) break;
  }
  return out;
}

/**
 * `board` is "<host>/<company id>", as in career5.successfactors.eu/career?company=Atos. Employers show
 * these postings on a careers site under their own name, where the extension does not run; the same
 * postings, and the way in to the form, are on SuccessFactors' own host, which is read here.
 */
async function successfactors(board: string): Promise<RawJob[]> {
  const [hostName, company] = board.split("/");
  const base = `https://${hostName}/career?company=${encodeURIComponent(company)}`;
  const feed = await getText(`${base}&career_ns=job_listing_summary&resultType=XML`, "application/xml,text/xml,*/*");
  const out: RawJob[] = [];
  const seen = new Set<string>();
  for (const [, job] of feed.matchAll(/<Job>([\s\S]*?)<\/Job>/g)) {
    const id = xml(job, "ReqId");
    const title = htmlToText(xml(job, "JobTitle"));
    const k = id && !seen.has(id) ? keep(title) : null;
    if (!k) continue;
    seen.add(id);
    // Employers name their own extra fields ("City", "Country (Supply)"); several places are joined with a bar.
    const extra = [...job.matchAll(/<(?:mfield|filter)\d+>\s*<label>([\s\S]*?)<\/label>\s*<value>([\s\S]*?)<\/value>/g)].map(([, label, value]) => ({ label: htmlToText(label).toLowerCase(), value: htmlToText(value).split("|")[0].trim() }));
    const pick = (re: RegExp) => extra.find((e) => re.test(e.label) && e.value)?.value ?? "";
    const location = htmlToText(xml(job, "Location")) || join(pick(/\bcity\b|location/), pick(/state|province|region/), pick(/country/).replace(/^[A-Z]{2}-/, ""));
    const url = `${base}&career_ns=job_listing&career_job_req_id=${id}`;
    const posted = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(xml(job, "Posted-Date"));
    out.push({
      id: `successfactors:${board}:${id}`, source: "successfactors", board, company: pick(/^brand$|^company$|legal entity/) || titleCase(company.replace(/(prod|P\d*|T\d*)$/, "")), title, ...k,
      location, remote: isRemote(`${location} ${title}`), department: htmlToText(xml(job, "Department")) || pick(/job (area|family|function)|department|category/),
      url, applyUrl: url, description: htmlToText(xml(job, "Job-Description")).slice(0, DESC_MAX), compensation: "",
      postedAt: posted ? new Date(`${posted[3]}-${posted[1]}-${posted[2]}T00:00:00Z`) : null,
    });
  }
  // The feed is in no order: newest first, like every other board.
  return out.sort((a, b) => (b.postedAt?.getTime() ?? 0) - (a.postedAt?.getTime() ?? 0)).slice(0, BOARD_MAX);
}

export const FETCHERS: Record<Source, (board: string) => Promise<RawJob[]>> = { workday, successfactors, oracle, icims, greenhouse, lever, ashby, smartrecruiters, adp, ukg, jobvite, workable, bamboohr, rippling, recruitee, breezy, personio, jazzhr, teamtailor };

/** A built-in employer whose application forms live in this app, so the full pipeline can be exercised safely. */
export const PRACTICE_JOBS: RawJob[] = [
  {
    id: "practice:acme:pm-ai", source: "practice", board: "acme", company: "Acme (practice employer)", title: "Senior Product Manager, AI Platform", family: "ai_product", level: 2,
    location: "San Francisco, CA", remote: true, department: "Product", url: "/practice/workday.html?job=practice:acme:pm-ai", applyUrl: "/practice/workday.html?job=practice:acme:pm-ai",
    description: "Practice posting. Own the roadmap for Acme's LLM evaluation platform. You will define product strategy, write PRDs, run A/B tests and work cross-functionally with research and engineering. 5+ years of product management experience. SQL and experimentation experience required. MBA or technical degree in computer science preferred. Multi-step enterprise application form (Workday-style).",
    compensation: "$180K – $230K", postedAt: new Date(),
  },
  {
    id: "practice:acme:tpm", source: "practice", board: "acme", company: "Acme (practice employer)", title: "Technical Program Manager, Agents", family: "tpm", level: 2,
    location: "Remote (US)", remote: true, department: "Engineering", url: "/practice/apply.html?job=practice:acme:tpm", applyUrl: "/practice/apply.html?job=practice:acme:tpm",
    description: "Practice posting. Drive cross-functional delivery of Acme's agent platform: program plans, risk management, launch readiness and stakeholder communication across four engineering teams. 6+ years of experience in program management. Experience with APIs, LLMs and cloud infrastructure. Single-page application form.",
    compensation: "$170K – $210K", postedAt: new Date(),
  },
  {
    id: "practice:acme:fde", source: "practice", board: "acme", company: "Acme (practice employer)", title: "Forward Deployed Engineer, Enterprise AI", family: "fde", level: 2,
    location: "New York, NY", remote: false, department: "Solutions", url: "/practice/apply.html?job=practice:acme:fde", applyUrl: "/practice/apply.html?job=practice:acme:fde",
    description: "Practice posting. Work directly with enterprise customers to scope, prototype and deploy LLM agents on their data. Python and SQL required; experience with RAG, evals and solution design. You will lead technical discovery and proofs of concept with executive stakeholders. Single-page application form.",
    compensation: "$160K – $220K", postedAt: new Date(),
  },
];
