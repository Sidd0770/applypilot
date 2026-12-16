// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { embeddedFrames, extractFields, FIELD_ATTR, isCaptchaUrl } from "./extract";

function setup(html: string) {
  document.body.innerHTML = html;
  return extractFields(document);
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("extractFields: labels", () => {
  it("resolves label[for], wrapping label, aria-labelledby, aria-label, placeholder, nearby text", () => {
    const fields = setup(`
      <label for="a">First Name *</label><input id="a">
      <label><span>Email</span><input name="e"></label>
      <span id="l3">Phone number</span><input aria-labelledby="l3">
      <input aria-label="Preferred name">
      <div><input placeholder="City"></div>
      <div class="q"><div class="lbl">Notice period?</div><div class="f"><input name="np"></div></div>
    `);
    expect(fields.map((f) => f.label)).toEqual(["First Name", "Email", "Phone number", "Preferred name", "City", "Notice period?"]);
    expect(fields[0]!.required).toBe(true);
  });

  it("does not take a neighbouring field's text or a section heading as a label", () => {
    const fields = setup(`
      <h2>Personal information</h2>
      <div><label for="x">Last name</label><input id="x"></div>
      <div><input type="email" placeholder="Email address"></div>
    `);
    expect(fields[1]!.label).toBe("Email address");
    expect(fields[1]!.section).toBe("Personal information");
  });

  it("excludes the option texts of a select wrapped in its label", () => {
    const [f] = setup(`<label>Country <select><option>Canada</option><option>Mexico</option></select></label>`);
    expect(f!.label).toBe("Country");
    expect(f!.options.map((o) => o.label)).toEqual(["Canada", "Mexico"]);
  });
});

describe("extractFields: widgets", () => {
  it("groups radios and checkboxes by name, labels them with the legend", () => {
    const fields = setup(`
      <fieldset><legend>Willing to relocate?</legend>
        <label><input type="radio" name="r" value="y"> Yes</label>
        <label><input type="radio" name="r" value="n"> No</label>
      </fieldset>
      <fieldset><legend>Languages</legend>
        <label><input type="checkbox" name="l" value="en"> English</label>
        <label><input type="checkbox" name="l" value="es"> Spanish</label>
      </fieldset>
      <label><input type="checkbox" id="c"> I agree to the terms</label>
    `);
    expect(fields.map((f) => [f.widget, f.label])).toEqual([
      ["radio-group", "Willing to relocate?"],
      ["checkbox-group", "Languages"],
      ["checkbox", "I agree to the terms"],
    ]);
    expect(fields[0]!.options).toEqual([
      { value: "y", label: "Yes" },
      { value: "n", label: "No" },
    ]);
    // every radio in the group carries the same id so the filler can find them
    const ids = Array.from(document.querySelectorAll("input[name=r]")).map((e) => e.getAttribute(FIELD_ATTR));
    expect(new Set(ids).size).toBe(1);
  });

  it("detects comboboxes, files, passwords, textareas and input types", () => {
    const fields = setup(`
      <label id="lc">Country</label><input role="combobox" aria-labelledby="lc">
      <label for="f">Resume</label><input type="file" id="f">
      <label for="p">Password</label><input type="password" id="p">
      <label for="t">Why us?</label><textarea id="t" maxlength="500"></textarea>
      <label for="d">Start</label><input type="date" id="d">
    `);
    expect(fields.map((f) => f.widget)).toEqual(["combobox", "file", "password", "textarea", "text"]);
    expect(fields[3]!.maxLength).toBe(500);
    expect(fields[4]!.inputType).toBe("date");
  });
});

describe("extractFields: exclusions", () => {
  it("skips hidden inputs, buttons, hidden containers and CAPTCHA widgets", () => {
    const fields = setup(`
      <input type="hidden" name="token" value="x">
      <input type="submit"><button>Go</button>
      <div hidden><label for="h">Hidden</label><input id="h"></div>
      <div style="display: none"><input name="h2"></div>
      <div class="g-recaptcha"><textarea name="g-recaptcha-response"></textarea></div>
      <input name="cf-turnstile-response" type="text">
      <label for="ok">Visible</label><input id="ok">
    `);
    expect(fields.map((f) => f.label)).toEqual(["Visible"]);
  });

  it("keeps self-hidden file inputs and radios (styled behind buttons/labels) unless their container is hidden", () => {
    const fields = setup(`
      <label for="cv">Resume/CV</label><button type="button">Attach</button><input type="file" id="cv" style="display:none">
      <fieldset><legend>Relocate?</legend><label><input type="radio" name="r" value="y" style="opacity:0;position:absolute"> Yes</label></fieldset>
      <div style="display:none"><label for="cv2">Old upload</label><input type="file" id="cv2"></div>
    `);
    expect(fields.map((f) => `${f.widget}:${f.label}`)).toEqual(["file:Resume/CV", "radio-group:Relocate?"]);
  });
});

describe("extractFields: shadow DOM, iframes, ids", () => {
  it("walks open shadow roots", () => {
    document.body.innerHTML = `<div id="host"></div>`;
    const sr = document.getElementById("host")!.attachShadow({ mode: "open" });
    sr.innerHTML = `<label for="s">LinkedIn</label><input id="s">`;
    const fields = extractFields(document);
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({ label: "LinkedIn", inShadowDom: true });
  });

  it("keeps ids stable across re-extraction and records the section", () => {
    setup(`<h3>Work Experience 2</h3><label for="c">Company</label><input id="c">`);
    const again = extractFields(document);
    expect(again[0]!.id).toBe("f1");
    expect(again[0]!.section).toBe("Work Experience 2");
  });
});

describe("extractFields: id prefix (fields from several frames)", () => {
  it("uses the prefix and keeps ids stable on re-extraction", () => {
    document.body.innerHTML = `<label for="a">Email</label><input id="a"><label for="b">Phone</label><input id="b">`;
    const first = extractFields(document, { idPrefix: "f7-" });
    expect(first.map((f) => f.id)).toEqual(["f7-1", "f7-2"]);
    document.body.insertAdjacentHTML("beforeend", `<label for="c">City</label><input id="c">`);
    expect(extractFields(document, { idPrefix: "f7-" }).map((f) => f.id)).toEqual(["f7-1", "f7-2", "f7-3"]);
  });
});

describe("embeddedFrames", () => {
  it("lists cross-origin http(s) iframes once, skipping CAPTCHA, same-origin and non-http frames", () => {
    document.body.innerHTML = `
      <iframe src="https://boards.greenhouse.io/embed/job_app?token=1"></iframe>
      <iframe src="https://boards.greenhouse.io/embed/job_app?token=1"></iframe>
      <iframe src="https://www.google.com/recaptcha/api2/anchor?k=x"></iframe>
      <div class="h-captcha"><iframe src="https://newassets.hcaptcha.com/x"></iframe></div>
      <iframe src="/same-origin.html"></iframe>
      <iframe src="about:blank"></iframe>
      <iframe srcdoc="<p>x</p>"></iframe>
      <iframe src="https://jobs.lever.co/acme/123/apply"></iframe>`;
    const frames = embeddedFrames(document);
    expect(frames.map((f) => f.origin)).toEqual(["https://boards.greenhouse.io", "https://jobs.lever.co"]);
    expect(frames[0]!.url).toBe("https://boards.greenhouse.io/embed/job_app?token=1");
  });

  it("recognises CAPTCHA frame URLs", () => {
    expect(isCaptchaUrl("https://www.google.com/recaptcha/api2/anchor")).toBe(true);
    expect(isCaptchaUrl("https://challenges.cloudflare.com/cdn-cgi/challenge-platform/turnstile")).toBe(true);
    expect(isCaptchaUrl("https://boards.greenhouse.io/embed/job_app")).toBe(false);
    expect(isCaptchaUrl("https://careers.acme.example/apply?ref=recaptcha-test")).toBe(false); // query strings do not count
  });
});

describe("extractFields: Workday-style widgets", () => {
  it("treats split month / year boxes as one date field labelled by the group", () => {
    const fields = setup(`
      <h4>Work Experience 1</h4>
      <label id="from-l">From<abbr>*</abbr></label>
      <div role="group" aria-labelledby="from-l" data-automation-id="dateInputWrapper">
        <input data-automation-id="dateSectionMonth-input" aria-label="Month" role="spinbutton">
        <input data-automation-id="dateSectionYear-input" aria-label="Year" role="spinbutton">
      </div>
      <label for="to-m">To</label>
      <div><input id="to-m" placeholder="MM"><input placeholder="YYYY"></div>
      <label for="solo">Year you graduated</label><input id="solo" placeholder="YYYY">`);
    expect(fields.map((f) => [f.label, f.dateParts, f.section])).toEqual([
      ["From", ["month", "year"], "Work Experience 1"],
      ["To", ["month", "year"], "Work Experience 1"],
      ["Year you graduated", ["year"], "Work Experience 1"], // a lone year box is a one-part date
    ]);
    expect(fields[0]!.required).toBe(true);
    // both boxes carry the same id, so the filler can find all parts
    const parts = document.querySelectorAll(`[${FIELD_ATTR}="${fields[0]!.id}"]`);
    expect(parts).toHaveLength(2);
  });

  it("extracts listbox buttons and search prompts as dropdowns, never submit buttons", () => {
    const fields = setup(`
      <label id="c-l">Country</label>
      <button type="button" aria-haspopup="listbox" aria-labelledby="c-l">Select One</button>
      <label id="d-l">Phone Device Type</label>
      <button type="button" aria-haspopup="listbox" aria-labelledby="d-l">Mobile</button>
      <label for="hear">How Did You Hear About Us?</label>
      <div data-automation-id="multiSelectContainer"><input id="hear" data-automation-id="searchBox" placeholder="Search"></div>
      <button type="submit" aria-haspopup="listbox">Submit</button>
      <button type="button">Save and Continue</button>`);
    expect(fields.map((f) => [f.label, f.widget, f.currentValue])).toEqual([
      ["Country", "combobox", undefined], // "Select One" is a placeholder, not a value
      ["Phone Device Type", "combobox", "Mobile"],
      ["How Did You Hear About Us?", "combobox", undefined],
    ]);
  });
});
