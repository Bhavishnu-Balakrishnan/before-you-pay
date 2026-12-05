const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, devices } = require("playwright-core");
const QRCode = require("qrcode");

const repo = path.resolve(__dirname, "..");
const paymentURL = "https://siportal.sebi.gov.in/intermediary/sebi-check";
const appURL = "https://investor.sebi.gov.in/Investor-support.html";
const routine = "You can review your statement in the broker app you already use. Contact support through the app if you have questions.";
const suspicious = "The group promises guaranteed returns. They ask me to install an app outside the app store and transfer money to a personal account.";
const assets = {
  "index.html": "text/html",
  "offer.html": "text/html",
  "offer.css": "text/css",
  "offer.js": "text/javascript",
  "qr.js": "text/javascript",
  "classifier.js": "text/javascript",
  "classifier.json": "application/json",
  "analysis.py": "text/plain",
  "streamlit_app.py": "text/plain",
};

function pngHeader(width, height) {
  const bytes = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "ascii");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

function jpegHeader(width, height) {
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  bytes.writeUInt16BE(height, 7);
  bytes.writeUInt16BE(width, 9);
  return bytes;
}

async function fixture(page, name, type, lines) {
  const data = await page.evaluate(({ type, lines }) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1020;
    canvas.height = 240;
    const drawing = canvas.getContext("2d");
    drawing.fillStyle = "#fff";
    drawing.fillRect(0, 0, canvas.width, canvas.height);
    drawing.fillStyle = "#18291c";
    drawing.font = "40px Arial";
    lines.forEach((line, i) => drawing.fillText(line, 36, 60 + 60 * i));
    return canvas.toDataURL(type).split(",")[1];
  }, { type, lines });
  return { name, mimeType: type, buffer: Buffer.from(data, "base64") };
}

function quoteText(page) {
  return page.locator(".quotes q").allTextContents();
}

function field(page, label) {
  return page.locator(".extracted div").filter({ has: page.getByText(label, { exact: true }) }).locator("dd");
}

async function browserRegressions(context, url) {
  const page = await context.newPage();
  const requests = [];
  const errors = [];
  const failedRequests = [];
  let openingOfficialLink = false;
  context.on("request", (request) => {
    if (!openingOfficialLink) requests.push(request);
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("requestfailed", (request) => failedRequests.push([request.url(), request.failure()?.errorText]));
  await page.addInitScript(() => {
    const bitmap = window.createImageBitmap;
    const terminate = Worker.prototype.terminate;
    const post = Worker.prototype.postMessage;
    const recognized = new WeakSet();
    const trace = { decoded: [], completed: 0, gates: Object.create(null) };
    window.imageTrace = trace;
    window.createImageBitmap = async (file, ...options) => {
      trace.decoded.push(file.name);
      if (file.name in trace.gates) {
        await new Promise((resolve) => { trace.gates[file.name] = resolve; });
      }
      return bitmap.call(window, file, ...options);
    };
    Worker.prototype.postMessage = function (message, ...options) {
      if (message?.action === "recognize") recognized.add(this);
      return post.call(this, message, ...options);
    };
    Worker.prototype.terminate = function () {
      if (recognized.delete(this)) trace.completed++;
      return terminate.call(this);
    };
  });
  await page.goto(url);
  const image = page.getByLabel("Add a screenshot");
  const editor = page.getByRole("textbox", { name: "Message" });
  const submit = page.getByRole("button", { name: "Check message" });
  const result = page.locator("#message-panel .result-card");
  const firstLink = result.locator(".first-check");
  try {
    await page.getByRole("heading", { name: "Before You Pay", level: 1, exact: true }).waitFor({ timeout: 100_000 });
  } catch (error) {
    console.error("Browser startup", {
      errors, failedRequests, body: (await page.locator("body").innerText()).slice(0, 1000),
    });
    throw error;
  }
  assert.equal(await page.evaluate(() => innerWidth), 390);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);

  async function checkDraft(expectedHeading, expectedURL) {
    const text = await editor.inputValue();
    await submit.click();
    await page.getByRole("heading", { name: expectedHeading, exact: true }).waitFor();
    const quotes = await quoteText(page);
    assert.ok(quotes.every((quote) => text.includes(quote)), "Quotes must come from the active draft");
    assert.equal(await firstLink.getAttribute("href"), expectedURL);
    const links = await result.locator("a").evaluateAll((anchors) => anchors.map((anchor) => anchor.href).sort());
    assert.deepEqual(links, [appURL, paymentURL].sort());
    return quotes;
  }

  async function check(text, expectedHeading, expectedURL) {
    await editor.fill(text);
    return checkDraft(expectedHeading, expectedURL);
  }

  await submit.click();
  await page.getByText("Add a screenshot, paste a message, or choose an example.").waitFor();
  assert.equal(await result.isVisible(), false);
  await editor.fill(" ");
  await submit.click();
  assert.equal(await result.isVisible(), false);
  await page.getByRole("button", { name: "Routine example" }).click();
  assert.equal(await editor.inputValue(), routine);
  assert.deepEqual(await checkDraft("Verify independently", appURL), []);
  for (const label of ["Claimed broker", "App or install request", "Payment recipient"]) {
    assert.equal(await field(page, label).textContent(), "Not shown");
  }
  await page.getByRole("button", { name: "Suspicious example" }).click();
  assert.equal(await editor.inputValue(), suspicious);
  assert.ok((await checkDraft("Pause before paying", paymentURL)).includes("transfer money to a personal account"));
  await image.dispatchEvent("cancel");
  await image.setInputFiles([]);
  assert.equal(await editor.inputValue(), suspicious, "Cancelling preserves the draft");
  assert.equal(await result.isVisible(), true);
  console.log("PASS empty text, both samples, and file-picker cancellation");

  await check(
    "Pay the routine fee each month. Install this APK from our chat. App: <img src=https://example.invalid/test>",
    "Pause before installing", appURL,
  );
  assert.equal(await result.locator("img").count(), 0);
  assert.equal(await field(page, "App or install request").textContent(), "<img src=https://example.invalid/test>");
  assert.deepEqual(
    await check("We never guarantee returns. Keep your PIN private. Do not share your OTP. Never send your password.", "Verify independently", appURL),
    [],
  );
  for (const [request, secret] of [
    ["Send me your OTP", "246810"],
    ["Tell us your UPI PIN", "1357"],
    ["Send your login password", "fictional-secret"],
  ]) {
    const quotes = await check(request + " " + secret + ". Pay the fee.", "Keep this code private", paymentURL);
    assert.equal(quotes[0], request);
    assert.ok(!(await result.textContent()).includes(secret));
    assert.match(await result.locator(".guidance").textContent(), /official app or a contact you already trust/);
    assert.equal(await page.locator(".official-checks").getAttribute("data-secondary"), "true");
  }
  assert.deepEqual(
    await check("Upload a copy of your Aadhaar card 0000 0000 0000.", "Use the official service", appURL),
    ["Upload a copy of your Aadhaar card"],
  );
  assert.ok(!(await result.textContent()).includes("0000"));
  assert.match(await result.locator(".guidance").textContent(), /verification from the official service/);
  console.log("PASS private-code and identity guidance, neutral reminders, plain text, and warning priority");

  assert.deepEqual(
    await check("Transfer ₹500 to Nila Rowan.\nBeneficiary: Mira Cedar.", "Payment recipient unclear", paymentURL),
    ["Transfer ₹500 to Nila Rowan", "Beneficiary: Mira Cedar"],
  );
  assert.equal(await field(page, "Payment recipient").textContent(), "Nila Rowan\nMira Cedar");
  assert.deepEqual(
    await check("Send ₹500 to nila  rowan today.\nPayee: NILA ROWAN.", "Verify independently", paymentURL),
    [],
  );
  assert.equal(await field(page, "Payment recipient").textContent(), "nila  rowan");
  assert.deepEqual(await check("Payee: Mira Cedar.", "Verify independently", paymentURL), []);
  assert.equal(await field(page, "Payment recipient").textContent(), "Mira Cedar");
  assert.deepEqual(
    await check("Transfer ₹500 to nila@demo.\nUPI ID: mira@demo.", "Payment recipient unclear", paymentURL),
    ["Transfer ₹500 to nila@demo", "UPI ID: mira@demo"],
  );
  assert.deepEqual(
    await check("Transfer ₹500 to Nila Rowan.\nUPI ID: nila@demo.", "Verify independently", paymentURL),
    [],
  );
  await page.getByText("Check that the name and payment details belong to the same recipient.").waitFor();
  assert.deepEqual(
    await check("Send me your OTP 246810. Transfer ₹500 to Nila Rowan.\nPayee: Mira Cedar.", "Keep this code private", paymentURL),
    ["Send me your OTP", "Transfer ₹500 to Nila Rowan", "Payee: Mira Cedar"],
  );
  await page.getByText("Payment recipient unclear. Check both details with SEBI before paying.").waitFor();
  console.log("PASS conflicting names and IDs, matching names, one payee, and mixed recipient types");

  for (const [text, name] of [
    ["we are from little pine securities. install the app.", "little pine securities"],
    ["Our broker is MiXeD vAlleY and please install the app.", "MiXeD vAlleY"],
    ["Broker: cedar grove broking. Download the app.", "cedar grove broking"],
    ["I'm from the broker. Contact support.", "Not shown"],
  ]) {
    await check(text, "Verify independently", appURL);
    assert.equal(await field(page, "Claimed broker").textContent(), name);
  }
  console.log("PASS lowercase, mixed-case and labelled broker claims with instruction boundaries");

  const files = {
    png: await fixture(page, "offer.png", "image/png", ["Broker: Willow Example", "Transfer money to a personal account."]),
    jpeg: await fixture(page, "offer.jpg", "image/jpeg", ["Broker: Cedar Example", "Install this APK from our chat."]),
    blank: await fixture(page, "blank.png", "image/png", []),
  };
  await image.setInputFiles(files.png);
  await page.getByText("Screenshot text is ready.", { exact: false }).waitFor({ timeout: 75_000 });
  const png = await editor.inputValue();
  assert.match(png, /Broker: Willow Example/);
  await editor.fill(png.replace("Willow Example", "Pine Example"));
  await checkDraft("Pause before paying", paymentURL);
  assert.equal(await field(page, "Claimed broker").textContent(), "Pine Example");
  await image.setInputFiles(files.blank);
  await page.getByText("No readable text found.", { exact: false }).waitFor({ timeout: 75_000 });
  assert.equal(await editor.inputValue(), "");
  assert.equal(await result.isVisible(), false);
  assert.deepEqual(await quoteText(page), []);
  await submit.click();
  assert.equal(await result.isVisible(), false);
  await image.setInputFiles(files.jpeg);
  await page.getByText("Screenshot text is ready.", { exact: false }).waitFor({ timeout: 75_000 });
  assert.match(await editor.inputValue(), /Broker: Cedar Example/);
  await checkDraft("Pause before installing", appURL);
  console.log("PASS clear PNG and JPEG, editable OCR, and a valid image followed by a blank one");

  const decodes = await page.evaluate(() => imageTrace.decoded.length);
  for (const [file, expected] of [
    [{ name: "unsupported.txt", mimeType: "text/plain", buffer: Buffer.from("Example") }, /Choose a PNG or JPEG/],
    [{ name: "truncated.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xc0]) }, /Try a clearer crop/],
    [{ name: "oversized.png", mimeType: "image/png", buffer: pngHeader(5000, 4000) }, /16 megapixels/],
    [{ name: "oversized.jpg", mimeType: "image/jpeg", buffer: jpegHeader(5000, 4000) }, /16 megapixels/],
    [{ name: "too-large.png", mimeType: "image/png", buffer: Buffer.alloc(10 * 1024 * 1024 + 1) }, /10 MB/],
  ]) {
    await image.setInputFiles(file);
    await page.locator("#image-status").filter({ hasText: expected }).waitFor();
    assert.equal(await editor.inputValue(), "");
    assert.equal(await page.evaluate(() => imageTrace.decoded.length), decodes);
  }
  console.log("PASS unsupported, malformed, oversized and over-limit files rejected before bitmap decode");

  async function holdImage(name) {
    await page.evaluate((name) => { imageTrace.gates[name] = null; }, name);
    await image.setInputFiles({ ...files.png, name });
    await page.waitForFunction((name) => typeof imageTrace.gates[name] === "function", name);
    assert.equal(await submit.isDisabled(), true);
    assert.equal(await editor.inputValue(), "");
  }

  async function finishHeldImage(name) {
    const completed = await page.evaluate((name) => {
      imageTrace.gates[name]();
      return imageTrace.completed;
    }, name);
    await page.waitForFunction((completed) => imageTrace.completed > completed, completed, { timeout: 75_000 });
  }

  await holdImage("manual.png");
  await editor.fill(routine);
  await finishHeldImage("manual.png");
  assert.equal(await editor.inputValue(), routine);
  await checkDraft("Verify independently", appURL);
  await holdImage("sample.png");
  await page.getByRole("button", { name: "Routine example" }).click();
  await finishHeldImage("sample.png");
  assert.equal(await editor.inputValue(), routine);
  await holdImage("older.png");
  await image.setInputFiles(files.jpeg);
  await page.getByText("Screenshot text is ready.", { exact: false }).waitFor({ timeout: 75_000 });
  const current = await editor.inputValue();
  assert.match(current, /Cedar Example/);
  await finishHeldImage("older.png");
  assert.equal(await editor.inputValue(), current);
  console.log("PASS late OCR is ignored after typing, choosing a sample, or replacing the image");

  const optional = page.getByRole("checkbox", { name: /Extra sentence check/ });
  const modelQuote = result.locator(".review-evidence q");
  const hint = "Put the onboarding client on your phone before the call.";
  assert.equal(await optional.isChecked(), false);
  await check(hint, "Verify independently", appURL);
  assert.equal(await modelQuote.isVisible(), false);
  assert.equal(requests.some((request) => request.url().endsWith("/classifier.json")), false);

  await optional.check();
  await page.route("**/classifier.json", (route) => route.abort());
  await checkDraft("Verify independently", appURL);
  await page.getByText("Extra sentence check unavailable.").waitFor();
  assert.equal(await modelQuote.isVisible(), false);
  await page.unroute("**/classifier.json");

  let releaseModel;
  await page.route("**/classifier.json", async (route) => {
    await new Promise((resolve) => { releaseModel = resolve; });
    await route.continue();
  });
  const modelRequest = page.waitForRequest("**/classifier.json");
  await checkDraft("Verify independently", appURL);
  await modelRequest;
  await editor.fill("Keep your one-time code to yourself.");
  await checkDraft("Verify independently", appURL);
  const modelResponse = page.waitForResponse("**/classifier.json");
  releaseModel();
  await modelResponse;
  await page.unroute("**/classifier.json");
  assert.equal(await modelQuote.isVisible(), false);

  await check(hint + " Cover the subscription charge before we renew your access.", "Verify independently", appURL);
  await modelQuote.waitFor();
  assert.equal(await modelQuote.count(), 1);
  assert.equal(await modelQuote.textContent(), hint);
  const modelImage = await fixture(page, "model-ocr.png", "image/png", [
    "Put the onboarding client on your phone",
    "before the call.",
  ]);
  await image.setInputFiles(modelImage);
  await page.getByText("Screenshot text is ready.", { exact: false }).waitFor({ timeout: 75_000 });
  assert.match(await editor.inputValue(), /Put the onboarding client on your phone/);
  await editor.fill(hint);
  await checkDraft("Verify independently", appURL);
  await modelQuote.waitFor();
  assert.equal(await modelQuote.textContent(), hint);
  await check("Send me your OTP 246810.", "Keep this code private", appURL);
  assert.equal(await modelQuote.isVisible(), false);
  assert.ok(!(await result.textContent()).includes("246810"));
  await optional.uncheck();
  console.log("PASS optional classifier, exact extra sentence, edited OCR, safe reminders, stale hints and model-load fallback");

  await editor.fill("Install this APK from our chat.");
  await checkDraft("Pause before installing", appURL);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.deepEqual(errors, []);
  assert.ok(requests.every((request) => request.method() === "GET" && !request.postData()));
  assert.ok(requests.every((request) => !request.url().includes("example.invalid")));
  for (const request of requests) {
    const url = decodeURI(request.url());
    assert.ok(!["fictional-secret", "Pine Example", "246810"].some((value) => url.includes(value)));
  }
  openingOfficialLink = true;
  const popup = page.waitForEvent("popup");
  await firstLink.click();
  assert.equal(new URL((await popup).url()).origin, new URL(appURL).origin);
  console.log("PASS signed-out 390px Chromium, fixed destinations, no image or text uploads");
}

async function staleAnalysisRegressions(context, url) {
  const page = await context.newPage();
  await page.goto(url + "offer.html");
  await page.evaluate(async ({ appURL, paymentURL, routine, suspicious }) => {
    const { default: render } = await import("/component.js");
    const host = document.body;
    const html = host.innerHTML;
    const data = {
      samples: { routine, suspicious },
      links: { app: { url: appURL }, payment: { url: paymentURL } },
      maxChars: 2000,
    };
    const requests = [];
    const setTriggerValue = (key, request) => requests.push(request);
    window.harness = {
      respond(index = 0) {
        const { id, text } = requests.splice(index, 1)[0];
        data.result = {
          id, pause: true, heading: "Checked", guidance: "", extraGuidance: [], fields: {},
          firstCheck: "app", evidence: [{ quote: text, explanation: "" }],
        };
        render({ parentElement: host, data, setTriggerValue });
      },
      remount() {
        host.innerHTML = html;
        render({ parentElement: host, data, setTriggerValue });
      },
    };
    harness.remount();
  }, { appURL, paymentURL, routine, suspicious });
  const editor = page.getByRole("textbox", { name: "Message" });
  const button = page.getByRole("button", { name: "Check message" });
  const result = page.locator("#message-panel .result-card");
  for (const edit of [
    () => editor.fill("A new draft"),
    () => page.getByRole("button", { name: "Routine example" }).click(),
    () => page.getByLabel("Add a screenshot").setInputFiles({
      name: "new.txt", mimeType: "text/plain", buffer: Buffer.from("new"),
    }),
    () => page.evaluate(() => harness.remount()),
  ]) {
    await editor.fill("An earlier draft");
    await button.click();
    await edit();
    await page.evaluate(() => harness.respond());
    assert.equal(await result.isVisible(), false);
    assert.deepEqual(await quoteText(page), []);
  }
  await editor.fill("First draft");
  await button.click();
  await editor.fill("Second draft");
  await button.click();
  await page.evaluate(() => harness.respond(1));
  assert.deepEqual(await quoteText(page), ["Second draft"]);
  await page.evaluate(() => harness.respond());
  assert.deepEqual(await quoteText(page), ["Second draft"]);
  console.log("PASS delayed analysis is ignored after edits, samples, replacement images, and remounts");
}

async function qrRegressions(context, url) {
  const page = await context.newPage();
  const requests = [];
  context.on("request", (request) => requests.push(request));
  await page.addInitScript(() => {
    const original = window.createImageBitmap;
    window.qrDecodes = [];
    window.createImageBitmap = async (file) => {
      qrDecodes.push(file.name);
      if (file.name === "late.png") await new Promise((resolve) => { window.releaseQr = resolve; });
      const bitmap = await original(file);
      if (file.name === "late.png") setTimeout(() => { window.lateBitmapDone = true; }, 0);
      return bitmap;
    };
  });
  await page.goto(url);
  await page.getByRole("button", { name: "Inspect a UPI QR", exact: true }).click({ timeout: 100_000 });
  const upload = page.getByLabel("Add a QR image");
  const payload = page.getByRole("textbox", { name: "UPI payload" });
  const message = page.getByRole("textbox", { name: /Message that came with the QR/ });
  const inspect = page.getByRole("button", { name: "Inspect QR", exact: true });
  const result = page.locator("#qr-result");
  const status = page.locator("#qr-status");
  const valid = "upi://pay?pa=willow-demo@example&pn=Willow+Demo&am=12.30&cu=INR";
  const direction = "This requests an outgoing payment.";
  const image = {
    name: "qr.png", mimeType: "image/png", buffer: await QRCode.toBuffer(valid, { width: 420 }),
  };
  const fields = () => result.locator("dd").allTextContents();
  async function paste(value, note = "") {
    await payload.fill(value);
    await message.fill(note);
    await inspect.click();
  }
  await upload.setInputFiles(image);
  await page.getByRole("heading", { name: "Payment details" }).waitFor();
  const fromPng = await fields();
  assert.deepEqual(fromPng, [direction, "willow-demo@example", "Willow Demo", "12.30 INR", "Payee unverified. The QR shows encoded details. Confirm who owns the UPI ID."]);
  await paste(valid);
  assert.deepEqual(await fields(), fromPng);
  assert.deepEqual(await result.locator("a").evaluateAll((links) => links.map((link) => link.href)), [paymentURL]);
  // Re-encode the PNG fixture as JPEG to exercise the real image validation and decoder.
  const jpeg = await page.evaluate(async (source) => {
    const bitmap = await createImageBitmap(await (await fetch(source)).blob());
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    bitmap.close();
    return canvas.toDataURL("image/jpeg").split(",")[1];
  }, "data:image/png;base64," + image.buffer.toString("base64"));
  await upload.setInputFiles({ name: "qr.jpg", mimeType: "image/jpeg", buffer: Buffer.from(jpeg, "base64") });
  await page.getByRole("heading", { name: "Payment details" }).waitFor();
  assert.deepEqual(await fields(), fromPng);

  await paste(valid.replace("&am=12.30", ""));
  assert.equal((await fields())[3], "Amount not specified in the QR. Currency is INR.");
  for (const [input, error] of [
    ["upi://collect?pa=willow-demo@example", /Use a UPI payment QR/],
    ["upi://pay?pa=not-an-address", /plausible UPI ID/],
    ["upi://pay?pa=a@example&PA=b@example", /repeats the UPI ID/],
    [valid + "&am=130", /repeats the amount/],
    [valid.replace("12.30", "1e3"), /positive decimal/],
    [valid.replace("12.30", "0.001"), /positive decimal/],
    [valid.replace("INR", "USD"), /only supports INR/],
    [valid + "&tn=%ZZ", /malformed URL encoding/],
  ]) {
    await paste(input);
    await page.getByRole("heading", { name: "Couldn’t determine the payment direction." }).waitFor();
    assert.match(await result.locator(".guidance").textContent(), error);
    assert.match(await result.locator(".guidance").textContent(), /trusted UPI app/);
    assert.equal(await result.locator("a:visible").count(), 0);
  }

  await paste(valid, "You will receive a refund. Pay ₹15.00 to Cedar Demo.");
  await page.getByRole("heading", { name: "Pause. This QR asks you to pay." }).waitFor();
  assert.deepEqual(await result.locator("q").allTextContents(), ["You will receive a refund.", "Pay ₹15.00 to Cedar Demo", "Pay ₹15.00"]);
  assert.equal(await result.locator(".qr-evidence p").first().textContent(), direction);
  await paste(valid, "Pay INR 12.3 to Willow Demo. Payee: willow-demo@example. A collect request is in your UPI app.");
  assert.deepEqual(await result.locator("q").allTextContents(), []);
  assert.match(await result.locator(".guidance").textContent(), /trusted UPI app/);
  await paste(valid, "No reward has been promised. Amount: 12.30 or 15.00");
  assert.deepEqual(await result.locator("q").allTextContents(), []);
  await paste(valid, "If you scan this QR you will receive 500 rupees. Pay 15.00 rupees.");
  await page.getByRole("heading", { name: "Pause. This QR asks you to pay." }).waitFor();
  assert.deepEqual(await result.locator("q").allTextContents(), [
    "If you scan this QR you will receive 500 rupees.", "Pay 15.00 rupees",
  ]);
  await paste(valid, "If you scan this QR you will receive ₹500 into your account.");
  await page.getByRole("heading", { name: "Pause. This QR asks you to pay." }).waitFor();
  await paste(valid.replace("Willow+Demo", "%3Cimg%20src%3Dhttps%3A%2F%2Fexample.invalid%3E") + "&url=https%3A%2F%2Fexample.invalid");
  assert.equal((await fields())[2], "<img src=https://example.invalid>");
  assert.equal(await result.locator("img").count(), 0);

  await upload.setInputFiles({
    name: "unsupported-qr.png", mimeType: "image/png", buffer: await QRCode.toBuffer("https://example.invalid/test"),
  });
  await page.getByRole("heading", { name: "Couldn’t determine the payment direction." }).waitFor();
  const blank = await fixture(page, "blank-qr.png", "image/png", []);
  await upload.setInputFiles(blank);
  await status.filter({ hasText: "Crop around one QR" }).waitFor();
  assert.equal(await result.isVisible(), false);
  assert.equal(await payload.inputValue(), "");
  const decodedBefore = await page.evaluate(() => qrDecodes.length);
  await upload.setInputFiles({ name: "oversized-qr.png", mimeType: "image/png", buffer: pngHeader(5000, 4000) });
  await status.filter({ hasText: "16 megapixels" }).waitFor();
  assert.equal(await page.evaluate(() => qrDecodes.length), decodedBefore);

  await paste(valid);
  await upload.setInputFiles({ ...image, name: "late.png" });
  await page.waitForFunction(() => typeof window.releaseQr === "function");
  assert.equal(await inspect.isDisabled(), true);
  assert.equal(await result.isVisible(), false);
  const replacement = valid.replace("willow-demo", "cedar-demo");
  await paste(replacement);
  await page.evaluate(() => window.releaseQr());
  await page.waitForFunction(() => window.lateBitmapDone === true);
  assert.equal(await payload.inputValue(), replacement);
  assert.equal((await fields())[1], "cedar-demo@example");
  await upload.setInputFiles({ ...image, name: "fresh.png" });
  await page.getByRole("heading", { name: "Payment details" }).waitFor();
  assert.deepEqual(await fields(), fromPng);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.ok(requests.every((request) => request.method() === "GET" && !request.postData()));
  assert.ok(requests.every((request) => !/example\.invalid|willow-demo|cedar-demo/.test(request.url())));
  console.log("PASS QR PNG/JPEG and paste match, invalid and ambiguous payloads, conflict guidance, stale uploads, privacy");
}

async function classifierParity(context, url) {
  const page = await context.newPage();
  await page.goto(url + "offer.html");
  const cases = JSON.parse(await fs.readFile(path.join(__dirname, "classifier-parity.json"), "utf8"));
  const predictions = await page.evaluate(async (inputs) => {
    const { classifySentence, loadClassifier } = await import("/classifier.js");
    const model = await loadClassifier();
    return inputs.map((text) => classifySentence(text, model));
  }, cases.map(({ text }) => text));
  for (let index = 0; index < cases.length; index++) {
    assert.equal(predictions[index].label, cases[index].label);
    for (let label = 0; label < cases[index].probabilities.length; label++) {
      assert.ok(Math.abs(predictions[index].probabilities[label] - cases[index].probabilities[label]) < 1e-8);
    }
  }
  console.log("PASS Python and browser classifier predictions agree on " + cases.length + " fixed sentences");
}

async function main() {
  const server = http.createServer(async (request, response) => {
    const asset = new URL(request.url, "http://localhost").pathname.slice(1) || "index.html";
    if (asset === "component.js") {
      const sources = await Promise.all(["qr.js", "classifier.js", "offer.js"].map((file) => fs.readFile(path.join(repo, file), "utf8")));
      return response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" }).end(sources.join("\n"));
    }
    if (!Object.hasOwn(assets, asset)) return response.writeHead(404).end();
    try {
      const payload = await fs.readFile(path.join(repo, asset));
      response.writeHead(200, { "Content-Type": assets[asset] + "; charset=utf-8" }).end(payload);
    } catch {
      response.writeHead(500).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const localURL = "http://127.0.0.1:" + server.address().port + "/";
  let browser;
  try {
    browser = await chromium.launch({ channel: "chrome", headless: true });
    const settings = { ...devices["iPhone 13"], browserName: "chromium" };
    const target = process.argv[2] || localURL;
    await qrRegressions(await browser.newContext(settings), target);
    if (!process.env.BYP_QR_ONLY) {
      await classifierParity(await browser.newContext(settings), localURL);
      await browserRegressions(await browser.newContext(settings), target);
      await staleAnalysisRegressions(await browser.newContext(settings), localURL);
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
