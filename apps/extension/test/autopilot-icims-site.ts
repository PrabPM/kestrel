import { boxed } from "./autopilot-harness";

/**
 * iCIMS's candidate profile, as ICE's two runs ended on it (8 Nov 2026): the profile's fields, rows of "Add More"
 * buttons, "Submit Profile", and an hCaptcha with iCIMS's own attribution notice ("Close hCaptcha attribution notice").
 * Inside iCIMS's content frame (`in_iframe=1`), which is the run's page.
 */
export const URL = "https://careers-ice.icims.com/jobs/13641/senior-manager%2c-product-management/candidate?from=login&in_iframe=1";

const HCAPTCHA = "https://newassets.hcaptcha.com/captcha/v1/e97a50d7ec/static/hcaptcha.html";
/** The tick box hCaptcha draws when the site asks for one (303 × 78), or the invisible kind iCIMS's email page uses. */
export const CHECKBOX = `<iframe src="${HCAPTCHA}#frame=checkbox&id=0q1x&host=careers-ice.icims.com" title="Widget containing checkbox for hCaptcha security challenge" style="width: 303px; height: 78px;" data-hcaptcha-response=""></iframe>`;
export const INVISIBLE = `<iframe aria-hidden="true" data-hcaptcha-response="" src="${HCAPTCHA}#frame=checkbox-invisible"></iframe>`;

const field = (id: string, label: string, type = "text") => `<div class="iCIMS_TableRow"><label for="${id}">${label}</label><input type="${type}" id="${id}" name="${id}"></div>`;

export const profilePage = (captcha: string) => `<head><title>Candidate Profile | Intercontinental Exchange, Inc</title></head>
<body class="iCIMS_chrome has-hcaptcha"><form id="cp" class="iCIMS_Forms" method="post" action="${URL}">
  <h2>Candidate Profile</h2>
  ${field("PersonProfileFields.FirstName", "First Name")}${field("PersonProfileFields.LastName", "Last Name")}${field("PersonProfileFields.Email", "Email", "email")}
  <button type="button">Add More (Addresses)</button><button type="button">Add More (Phones)</button>
  <button type="button">Delete Education (4)</button><button type="button">Add More (Education)</button>
  <button type="button">Add More (Certification or License)</button><button type="button">Add More (Language)</button>
  <input type="submit" value="Submit Profile" class="iCIMS_PrimaryButton" id="cpSubmit">
  <div id="h-captcha" class="h-captcha">${captcha}<textarea id="h-captcha-response-0q1x" name="h-captcha-response" style="display: none;"></textarea></div>
  <div class="iCIMS_hCaptchaNotice">This site is protected by hCaptcha and its Privacy Policy and Terms of Service apply.
    <button type="button" aria-label="Close hCaptcha attribution notice">×</button></div>
</form></body>`;

/** Plays iCIMS's part: the form never posts in the test; Submit Profile can raise hCaptcha's puzzle. Counts the presses. */
export function icims(raisePuzzle: boolean) {
  const pressed = { submit: 0 };
  return {
    pressed,
    site: (doc: Document) => {
      doc.addEventListener("submit", (e) => e.preventDefault(), true);
      doc.addEventListener("click", (ev) => {
        if ((ev.target as Element).id !== "cpSubmit") return;
        pressed.submit++;
        if (!raisePuzzle) return;
        setTimeout(() => {
          const div = doc.createElement("div");
          div.innerHTML = `<iframe src="${HCAPTCHA}#frame=challenge&id=0q1x&host=careers-ice.icims.com" title="Main content of the hCaptcha challenge"></iframe>`;
          doc.body.append(div);
          boxed(div.querySelector("iframe")!, 400, 600);
        }, 40);
      });
    },
  };
}
