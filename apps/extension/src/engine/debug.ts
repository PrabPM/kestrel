// Entry point for the e2e tools (probe, gates, supervised) only; not part of the shipped extension.
export { findAdvanceButton } from "./advance";
export { currentStep } from "./sites";
export { discoverFields } from "./discover";
export { readValue, setTracer, writeChoice, writeText } from "./drivers";
export * as dom from "./dom";
export { extractJobMeta } from "./jobmeta";
export { detectAts } from "./ats";
export { detectGate } from "./gate";
export { runAutofill } from "./index";
export { profile, answers } from "../../test/profile";
