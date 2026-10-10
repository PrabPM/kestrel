// Entry point for e2e/probe.ts only; not part of the shipped extension.
export { discoverFields } from "./discover";
export { readValue, writeChoice, writeText } from "./drivers";
export * as dom from "./dom";
export { extractJobMeta } from "./jobmeta";
export { detectAts } from "./ats";
export { detectGate } from "./gate";
export { runAutofill } from "./index";
export { profile, answers } from "../../test/profile";
