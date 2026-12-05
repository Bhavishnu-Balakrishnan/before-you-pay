const tesseractBase = "https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/";
const fileLimit = 10 * 1024 * 1024;
const pixelLimit = 16_000_000;
const sessions = new WeakMap();

function jpegDimensions(bytes, data) {
  let offset = 2;
  while (bytes[offset] === 0xff) {
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (!marker || marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) break;
    if (marker === 0x01) continue;
    const length = data.getUint16(offset);
    if (length < 2 || offset + length > bytes.length) break;
    const frame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (frame) {
      if (length < 8 || !bytes[offset + 7] || length !== 8 + 3 * bytes[offset + 7]) break;
      return { width: data.getUint16(offset + 5), height: data.getUint16(offset + 3) };
    }
    offset += length;
  }
  throw new Error("Invalid JPEG header");
}

async function screenshotProblem(file, paste = "the message") {
  if (file.size > fileLimit) return "The file is larger than 10 MB. Crop it or paste " + paste + ".";
  const data = new DataView(await file.arrayBuffer());
  const bytes = new Uint8Array(data.buffer);
  const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  let dimensions;
  if (pngSignature.every((byte, index) => bytes[index] === byte)) {
    if (bytes.length < 33 || data.getUint32(8) !== 13 || data.getUint32(12) !== 0x49484452) {
      throw new Error("Invalid PNG header");
    }
    dimensions = { width: data.getUint32(16), height: data.getUint32(20) };
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    dimensions = jpegDimensions(bytes, data);
  } else {
    return "Choose a PNG or JPEG. Crop a supported image or paste " + paste + ".";
  }
  const { width, height } = dimensions;
  if (!width || !height) throw new Error("Invalid image dimensions");
  if (width > pixelLimit / height) return "The image is larger than 16 megapixels. Crop it or paste " + paste + ".";
  return "";
}

async function imageCanvas(file, maxSide) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const drawing = canvas.getContext("2d");
    drawing.fillStyle = "#ffffff";
    drawing.fillRect(0, 0, canvas.width, canvas.height);
    drawing.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  return canvas;
}

async function readScreenshot(file, onProgress) {
  const canvas = await imageCanvas(file, 2400);
  let worker;
  let timer;
  let finished = false;
  let fail;
  const failed = new Promise((_, reject) => {
    fail = reject;
    timer = setTimeout(() => reject(new Error("Screenshot reading timed out")), 60000);
  });
  const run = async () => {
    const { default: tesseract } = await import(tesseractBase + "tesseract.esm.min.js");
    if (finished) return null;
    worker = await tesseract.createWorker("eng", 1, {
      workerPath: tesseractBase + "worker.min.js",
      logger: ({ status, progress }) => {
        if (!finished && status === "recognizing text") onProgress(Math.round(progress * 100));
      },
      errorHandler: fail,
    });
    if (finished) {
      await worker.terminate();
      return null;
    }
    const { data } = await worker.recognize(canvas);
    return data;
  };
  try {
    return await Promise.race([run(), failed]);
  } finally {
    finished = true;
    clearTimeout(timer);
    if (worker) await worker.terminate();
    canvas.width = 0;
    canvas.height = 0;
  }
}

function initOffer(root, config, submitCheck) {
  const panel = root.querySelector("#message-panel");
  const form = panel.querySelector("form");
  const image = root.querySelector("#screenshot");
  const message = root.querySelector("#message");
  const status = root.querySelector("#image-status");
  const feedback = root.querySelector(".form-feedback");
  const submit = panel.querySelector(".primary");
  const resultCard = panel.querySelector(".result-card");
  const heading = root.querySelector("#result-heading");
  const quotes = root.querySelector(".quotes");
  const fields = root.querySelector(".extracted");
  const reviewOption = panel.querySelector("#review-option");
  const reviewBox = resultCard.querySelector(".review-evidence");
  const reviewStatus = resultCard.querySelector(".review-status");
  let draftRevision = 0;
  let pendingCheck = null;
  let displayedCheck = null;
  let sendCheck = submitCheck;

  message.maxLength = config.maxChars;
  initQr(root, config.links.payment);
  const choices = [...root.querySelectorAll(".tool-choice button")];
  for (const choice of choices) {
    choice.addEventListener("click", () => {
      for (const option of choices) {
        option.setAttribute("aria-pressed", String(option === choice));
        root.querySelector("#" + option.getAttribute("aria-controls")).hidden = option !== choice;
      }
    });
  }

  function setNotice(text, attention = false) {
    status.textContent = text;
    status.dataset.tone = attention ? "attention" : "";
  }

  function clearResult() {
    if (!resultCard.hidden) {
      quotes.replaceChildren();
      fields.replaceChildren();
    }
    resultCard.hidden = true;
    feedback.textContent = "";
    pendingCheck = null;
    displayedCheck = null;
    reviewBox.hidden = true;
    reviewBox.querySelector("q").textContent = "";
    reviewStatus.textContent = "";
    message.removeAttribute("aria-invalid");
  }

  function startDraft() {
    draftRevision++;
    clearResult();
    submit.disabled = false;
    setNotice("");
    return draftRevision;
  }

  image.addEventListener("change", async () => {
    const file = image.files[0];
    if (!file) return;
    image.value = "";
    const revision = startDraft();
    message.value = "";
    submit.disabled = true;
    setNotice("Reading the screenshot in your browser…");
    try {
      const problem = await screenshotProblem(file);
      if (revision !== draftRevision) return;
      if (problem) {
        setNotice("No text was read. " + problem, true);
        return;
      }
      const data = await readScreenshot(file, (progress) => {
        if (revision === draftRevision) setNotice("Reading text… " + progress + "%");
      });
      if (revision !== draftRevision) return;
      const text = data.text.trim();
      const words = text.match(/[a-z]{2,}/gi) || [];
      if (!words.length) {
        setNotice("No readable text found. Crop to the message or paste the text below.", true);
        return;
      }
      message.value = text.slice(0, config.maxChars);
      if (words.length < 3 || !Number.isFinite(data.confidence) || data.confidence < 70) {
        setNotice("Some text may be unclear. Correct it below, crop the screenshot, or paste the message.", true);
      } else if (text.length > config.maxChars) {
        setNotice("Only the first 2,000 characters fit. Crop to the request or edit the text below.", true);
      } else {
        setNotice("Screenshot text is ready. Check and edit it before you continue.");
      }
    } catch {
      if (revision === draftRevision) {
        setNotice("No text was read from this image. Try a clearer crop or paste the message.", true);
      }
    } finally {
      if (revision === draftRevision) submit.disabled = false;
    }
  });

  message.addEventListener("input", startDraft);
  reviewOption.addEventListener("change", clearResult);

  for (const button of root.querySelectorAll(".sample")) {
    button.addEventListener("click", () => {
      startDraft();
      message.value = config.samples[button.dataset.sample];
      message.focus();
    });
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const text = message.value.trim();
    if (!text) {
      feedback.textContent = "Add a screenshot, paste a message, or choose an example.";
      message.setAttribute("aria-invalid", "true");
      message.focus();
      return;
    }
    clearResult();
    const id = crypto.randomUUID();
    pendingCheck = { id, revision: draftRevision, text };
    feedback.textContent = "Checking the message…";
    sendCheck("check", { id, text, review: reviewOption.checked });
  });

  function showResult(result) {
    resultCard.dataset.pause = String(result.pause);
    heading.textContent = result.heading;
    root.querySelector(".guidance").textContent = result.guidance;
    const advice = result.extraGuidance.map((text) => {
      const paragraph = document.createElement("p");
      paragraph.textContent = text;
      return paragraph;
    });
    root.querySelector(".extra-guidance").replaceChildren(...advice);
    root.querySelector(".official-checks").dataset.secondary = String(result.linksSecondary);

    const first = config.links[result.firstCheck];
    const second = config.links[result.firstCheck === "payment" ? "app" : "payment"];
    const primaryLink = root.querySelector(".first-check");
    primaryLink.href = first.url;
    primaryLink.textContent = first.label + " ↗";
    const secondaryLink = root.querySelector(".second-check");
    secondaryLink.href = second.url;
    secondaryLink.textContent = second.label + " ↗";

    const items = result.evidence.map(({ quote, explanation }) => {
      const item = document.createElement("li");
      const citation = document.createElement("q");
      const reason = document.createElement("p");
      citation.textContent = quote;
      reason.textContent = explanation;
      item.append(citation, reason);
      return item;
    });
    quotes.replaceChildren(...items);
    root.querySelector(".evidence").hidden = items.length === 0;

    const rows = Object.entries(result.fields).map(([name, value]) => {
      const row = document.createElement("div");
      const term = document.createElement("dt");
      const detail = document.createElement("dd");
      term.textContent = name;
      detail.textContent = value || "Not shown";
      row.append(term, detail);
      return row;
    });
    fields.replaceChildren(...rows);
    resultCard.hidden = false;
  }

  async function showReview(result) {
    try {
      const hint = await reviewSentence(result.reviewCandidates);
      if (!hint || result.id !== displayedCheck) return;
      const action = { code: "share a private code", install: "install an app", pay: "send money" }[hint.label];
      reviewBox.querySelector("q").textContent = hint.sentence;
      reviewBox.querySelector("p").textContent = "This sentence may ask you to " + action + ".";
      reviewBox.hidden = false;
    } catch {
      if (result.id === displayedCheck) reviewStatus.textContent = "Extra sentence check unavailable.";
    }
  }

  return (data, setTriggerValue) => {
    sendCheck = setTriggerValue;
    const { result } = data;
    if (result && pendingCheck?.id === result.id && pendingCheck.revision === draftRevision
        && pendingCheck.text === message.value.trim()) {
      pendingCheck = null;
      feedback.textContent = "";
      displayedCheck = result.id;
      showResult(result);
      if (result.reviewCandidates) showReview(result);
      if (!panel.hidden) heading.focus();
    }
  };
}

export default ({ parentElement, data, setTriggerValue }) => {
  const root = parentElement.querySelector(".offer-app");
  if (!sessions.has(root)) sessions.set(root, initOffer(root, data, setTriggerValue));
  sessions.get(root)(data, setTriggerValue);
};
