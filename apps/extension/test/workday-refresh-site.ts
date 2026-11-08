/**
 * Workday's apply flow with its own error where the step should be (Synechron, 8 Nov 2026): the step bar, and under it
 * "Something went wrong. Please refresh the page and then try again. Error Code: VPS|…", with no field and no footer.
 */
export const URL = "https://synechron.wd1.myworkdayjobs.com/en-US/SynechronCareers/job/Alpharetta-GA/Product-Managers_JR1045737/apply/applyManually";

export const ASKS_REFRESH = `<head><title>Create Account</title></head><body>
  <header data-automation-id="header"><button data-automation-id="utilityButtonAccountTasksMenu">maya@example.com</button>
  <a data-automation-id="navigationItem-Candidate Home" href="#">Candidate Home</a></header>
  <div id="mainContent" data-mfe-id="applyFlow"><main><div data-automation-id="applyFlowPage">
  <button data-automation-id="backToJobPosting">Back to Job Posting</button>
  <h2 data-automation-id="jobTitleHeading">Product Managers with Debit Payments/Open Banking domain</h2>
  <ol data-automation-id="progressBar">
    <li data-automation-id="progressBarActiveStep"><label>current step 1 of 2</label><label>My Information</label></li>
    <li data-automation-id="progressBarInactiveStep"><label>step 2 of 2</label><label>Review</label></li></ol>
  <div><h3>Something went wrong</h3><p>Please refresh the page and then try again.</p><p>Error Code: VPS|4825de7a-a999-4ed1-8a93-ffa7b93f6e21</p></div>
  </div></main></div></body>`;
