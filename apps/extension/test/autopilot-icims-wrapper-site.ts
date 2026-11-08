/**
 * CAPTRUST's iCIMS posting page (8 Nov 2026), as served at careers-captrust.icims.com/jobs/2450/…/job: the employer's own
 * site around iCIMS's content frame, with Gravity Forms contact forms ("Send Message") of its own, and a slide-in form
 * with "Close form". The posting and its Apply are in the frame (#icims_content_iframe, `?in_iframe=1`).
 */
export const URL = "https://careers-captrust.icims.com/jobs/2450/senior-d365-finance-%26-operations-product-manager%c2%a0/job";

export const WRAPPER = `<head><title>Senior D365 Finance &amp; Operations Product Manager in Raleigh, NC | Careers at CAPTRUST</title></head>
<body><a href="#main">Skip to Content</a>
  <form role="search" class="header-search-bar" action="https://www.captrust.com" method="GET"><button type="button" aria-label="Open search field">Open search field</button><input type="search" name="s"><button type="submit">Go</button></form>
  <main id="main"><iframe src="${URL}?in_iframe=1" id="icims_content_iframe" name="icims_content_iframe" title="iCIMS Content iFrame" style="width:100%" height="900"></iframe></main>
  <section class="slide-in-form"><div class="js-close-slide-in-form" role="button" aria-label="Close form" tabindex="0">×</div>
    <form method="post" enctype="multipart/form-data" id="gform_3" action="/careers/#gf_3" novalidate>
      <label for="input_3_1">Name</label><input type="text" id="input_3_1" name="input_1">
      <label for="input_3_2">Email</label><input type="email" id="input_3_2" name="input_2">
      <label for="input_3_3">Phone</label><input type="tel" id="input_3_3" name="input_3">
      <label for="input_3_4">Message</label><textarea id="input_3_4" name="input_4"></textarea>
      <button type="submit" id="gform_submit_button_3" class="gform_button button">Send Message</button>
    </form></section></body>`;

/** The contact form's boxes: none may hold anything of the candidate's. */
export const contactValues = (doc: Document) =>
  Array.from(doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("#gform_3 input, #gform_3 textarea")).map((c) => c.value).filter(Boolean);
