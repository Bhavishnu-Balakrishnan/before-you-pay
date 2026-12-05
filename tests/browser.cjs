const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, devices } = require("playwright-core");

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
  const editor = page.getByRole("textbox", { name: "Trading message" });
  const submit = page.getByRole("button", { name: "Check this offer" });
  const result = page.locator(".result-card");
  const firstLink = page.locator(".first-check");
  try {
    await page.getByRole("heading", { name: "Check a WhatsApp trading offer" }).waitFor({ timeout: 100_000 });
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
  await page.getByText("Add a screenshot, paste a message, or choose a sample.").waitFor();
  assert.equal(await result.isVisible(), false);
  await editor.fill(" ");
  await submit.click();
  assert.equal(await result.isVisible(), false);
  await page.getByRole("button", { name: "Routine broker message" }).click();
  assert.equal(await editor.inputValue(), routine);
  assert.deepEqual(await checkDraft("Verify independently", appURL), []);
  for (const label of ["Claimed broker", "App or install request", "Payment recipient"]) {
    assert.equal(await field(page, label).textContent(), "Not shown");
  }
  await page.getByRole("button", { name: "Suspicious offer" }).click();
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
    assert.match(await page.locator(".guidance").textContent(), /official app or a contact you already trust/);
    assert.equal(await page.locator(".official-checks").getAttribute("data-secondary"), "true");
  }
  assert.deepEqual(
    await check("Upload a copy of your Aadhaar card 0000 0000 0000.", "Use the official service", appURL),
    ["Upload a copy of your Aadhaar card"],
  );
  assert.ok(!(await result.textContent()).includes("0000"));
  assert.match(await page.locator(".guidance").textContent(), /verification from the official service/);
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
  await page.getByRole("button", { name: "Routine broker message" }).click();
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
    const { default: render } = await import("/offer.js");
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
  const editor = page.getByRole("textbox", { name: "Trading message" });
  const button = page.getByRole("button", { name: "Check this offer" });
  const result = page.locator(".result-card");
  for (const edit of [
    () => editor.fill("A new draft"),
    () => page.getByRole("button", { name: "Routine broker message" }).click(),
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

async function main() {
  const server = http.createServer(async (request, response) => {
    const asset = new URL(request.url, "http://localhost").pathname.slice(1) || "index.html";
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
    await browserRegressions(await browser.newContext(settings), process.argv[2] || localURL);
    await staleAnalysisRegressions(await browser.newContext(settings), localURL);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
