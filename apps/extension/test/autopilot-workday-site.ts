import { boxed } from "./autopilot-harness";

/**
 * A two-step Workday application for the Autopilot runs in autopilot-workday-*.test.ts: My Information (three text
 * boxes, "Save and Continue"), then Review ("Submit"). What Submit leads to is the test's: Workday itself goes to the
 * careers site's home page and shows its "Congratulations!" dialog there (read from its script, 8 Nov 2026).
 */
export const URL = "https://tempus.wd5.myworkdayjobs.com/en-US/Tempus_Careers/job/Chicago-IL/Senior-Product-Manager--Lens_JR1/apply/applyManually";

const header = `<header data-automation-id="header"><button data-automation-id="utilityButtonSignIn">Sign In</button>
  <nav><button data-automation-id="navigationItem-Home">Home</button><button data-automation-id="navigationItem-Search for Jobs">Search for Jobs</button></nav></header>`;
const bar = (active: 1 | 2) => `<ol data-automation-id="progressBar">
  <li data-automation-id="${active === 1 ? "progressBarActiveStep" : "progressBarCompletedStep"}"><label>${active === 1 ? "current " : ""}step 1 of 2</label><label>My Information</label></li>
  <li data-automation-id="${active === 2 ? "progressBarActiveStep" : "progressBarInactiveStep"}"><label>${active === 2 ? "current " : ""}step 2 of 2</label><label>Review</label></li></ol>`;
const field = (id: string, label: string) => `<div data-automation-id="formField-${id}"><label for="${id}">${label}<abbr>*</abbr></label>
  <input type="text" id="${id}" data-automation-id="${id}" aria-required="true"></div>`;

export const MY_INFORMATION = `<head><title>Senior Product Manager, Lens</title></head><body>${header}
  <div id="mainContent" data-mfe-id="applyFlow"><main><div data-automation-id="applyFlowPage">
  <h2 data-automation-id="jobTitleHeading">Senior Product Manager, Lens</h2>${bar(1)}
  <div data-automation-id="applyFlowMyInfoPage">${field("legalName--firstName", "First Name")}${field("legalName--lastName", "Last Name")}${field("email", "Email Address")}</div>
  <div data-automation-id="pageFooter"><button data-automation-id="pageFooterBackButton">Back</button><button data-automation-id="pageFooterNextButton">Save and Continue</button></div>
  </div></main></div></body>`;

const REVIEW = `${header}<div id="mainContent" data-mfe-id="applyFlow"><main><div data-automation-id="applyFlowPage">
  <h2 data-automation-id="jobTitleHeading">Senior Product Manager, Lens</h2>${bar(2)}
  <div data-automation-id="applyFlowReviewPage"><h3>My Information</h3><p>Maya Raman</p></div>
  <div data-automation-id="pageFooter"><button data-automation-id="pageFooterBackButton">Back</button><button data-automation-id="pageFooterNextButton">Submit</button></div>
  </div></main></div>`;

/** The careers site's home page, as Tempus's run left it: "Search for Jobs page is loaded", "Introduce Yourself", "Read More". */
export const HOME = `${header}<div role="alert">Search for Jobs page is loaded</div><main><h2>Introduce Yourself</h2><button>Read More</button><button>Read More</button></main>`;

/** Workday's own ending, with the employer's own message in it. */
export const CONGRATULATIONS = `<div role="dialog" aria-modal="true"><button aria-label="Close">Close</button><div data-automation-id="signInContent">
  <div data-automation-id="auth_form_img_container"><svg></svg></div><div><div>Congratulations!</div>
  <div><p>We look forward to learning more about you. A recruiter will reach out if there is a fit.</p></div></div></div></div>`;

/** Plays Workday's part: Save and Continue draws Review; Submit leads to `after` (the body), titled `title`. Counts Submit presses. */
export function workday(after: string, title: string) {
  const pressed = { submit: 0 };
  return {
    pressed,
    site: (doc: Document) => doc.addEventListener("click", (ev) => {
      const b = (ev.target as Element).closest?.("[data-automation-id='pageFooterNextButton']");
      if (!b) return;
      if (/save and continue/i.test(b.textContent ?? "")) { setTimeout(() => { doc.body.innerHTML = REVIEW; }, 30); return; }
      pressed.submit++;
      setTimeout(() => {
        doc.body.innerHTML = after;
        doc.title = title;
        // (Laid out, as a browser would: the page's announcements are on screen.)
        for (const a of Array.from(doc.querySelectorAll("[role='alert'], button"))) boxed(a, 200, 20);
      }, 60);
    }),
  };
}
