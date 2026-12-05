const tesseractBase = "https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/";
const fileLimit = 10 * 1024 * 1024;
const sessions = new WeakMap();

async function isSupportedImage(file) {
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  return png.every((byte, index) => bytes[index] === byte)
    || (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255);
}

async function readScreenshot(file, onProgress) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const drawing = canvas.getContext("2d");
    drawing.fillStyle = "#ffffff";
    drawing.fillRect(0, 0, canvas.width, canvas.height);
    drawing.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }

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
  const form = root.querySelector("form");
  const image = root.querySelector("#screenshot");
  const message = root.querySelector("#message");
  const status = root.querySelector("#image-status");
  const feedback = root.querySelector(".form-feedback");
  const submit = root.querySelector(".primary");
  const resultCard = root.querySelector(".result-card");
  const heading = root.querySelector("#result-heading");
  let currentImage = 0;
  let pendingCheck = null;
  let renderedCheck = null;
  let lastRequest = 0;
  let sendCheck = submitCheck;

  message.maxLength = config.maxChars;

  function setNotice(text, attention = false) {
    status.textContent = text;
    status.dataset.tone = attention ? "attention" : "";
  }

  function clearResult() {
    resultCard.hidden = true;
    feedback.textContent = "";
    pendingCheck = null;
    message.removeAttribute("aria-invalid");
  }

  function replaceDraft(text) {
    message.value = text.slice(0, config.maxChars);
    clearResult();
  }

  image.addEventListener("change", async () => {
    const file = image.files[0];
    if (!file) return;
    image.value = "";
    const job = ++currentImage;
    clearResult();
    submit.disabled = true;
    setNotice("Reading the screenshot in your browser…");
    try {
      if (file.size > fileLimit || !(await isSupportedImage(file))) {
        if (job === currentImage) {
          setNotice("Choose a PNG or JPEG up to 10 MB, or paste the message text below.", true);
        }
        return;
      }
      const data = await readScreenshot(file, (progress) => {
        if (job === currentImage) setNotice("Reading text… " + progress + "%");
      });
      if (job !== currentImage) return;
      const text = data.text.trim();
      if (text) replaceDraft(text);
      const words = text.match(/[a-z]{2,}/gi) || [];
      if (words.length < 3 || !Number.isFinite(data.confidence) || data.confidence < 70) {
        setNotice(
          text
            ? "Some text may be unclear. Correct it below, crop the screenshot, or paste the message."
            : "No readable text found. Crop to the message or paste the text below.",
          true,
        );
      } else if (text.length > config.maxChars) {
        setNotice("Only the first 2,000 characters fit. Crop to the request or edit the text below.", true);
      } else {
        setNotice("Screenshot text is ready. Check and edit it before you continue.");
      }
    } catch {
      if (job === currentImage) setNotice("Couldn’t read this image. Try a clearer crop or paste the message text.", true);
    } finally {
      if (job === currentImage) submit.disabled = false;
    }
  });

  message.addEventListener("input", () => {
    clearResult();
    if (submit.disabled) {
      currentImage++;
      submit.disabled = false;
      setNotice("");
    }
  });

  for (const button of root.querySelectorAll(".sample")) {
    button.addEventListener("click", () => {
      currentImage++;
      submit.disabled = false;
      setNotice("");
      replaceDraft(config.samples[button.dataset.sample]);
      message.focus();
    });
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const text = message.value.trim();
    if (!text) {
      feedback.textContent = "Add a screenshot, paste a message, or choose a sample.";
      message.setAttribute("aria-invalid", "true");
      message.focus();
      return;
    }
    clearResult();
    lastRequest = Math.max(Date.now(), lastRequest + 1);
    pendingCheck = lastRequest;
    feedback.textContent = "Checking the message…";
    sendCheck("check", { id: lastRequest, text });
  });

  function showResult(result) {
    resultCard.dataset.pause = String(result.pause);
    heading.textContent = result.pause ? "Pause before paying" : "Verify independently";
    root.querySelector(".guidance").textContent = result.pause
      ? "Hold off on sending money, installing an app, or sharing information. Check the request through SEBI."
      : "Use SEBI to check the broker and any instructions before you act. A name in a message is only a claim.";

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
    root.querySelector(".quotes").replaceChildren(...items);
    root.querySelector(".evidence").hidden = items.length === 0;

    const fields = Object.entries(result.fields).map(([name, value]) => {
      const row = document.createElement("div");
      const term = document.createElement("dt");
      const detail = document.createElement("dd");
      term.textContent = name;
      detail.textContent = value || "Not shown";
      row.append(term, detail);
      return row;
    });
    root.querySelector(".extracted").replaceChildren(...fields);
    resultCard.hidden = false;
  }

  // Restore the submitted draft if Streamlit remounts the component during a rerun.
  if (config.result) {
    replaceDraft(config.result.text);
    lastRequest = config.result.id;
    renderedCheck = config.result.id;
    showResult(config.result);
  }
  return (data, setTriggerValue) => {
    sendCheck = setTriggerValue;
    const { result } = data;
    if (result && pendingCheck === result.id && result.id !== renderedCheck) {
      renderedCheck = result.id;
      pendingCheck = null;
      feedback.textContent = "";
      showResult(result);
      heading.focus();
    }
  };
}

export default ({ parentElement, data, setTriggerValue }) => {
  const root = parentElement.querySelector(".offer-app");
  if (!sessions.has(root)) sessions.set(root, initOffer(root, data, setTriggerValue));
  sessions.get(root)(data, setTriggerValue);
};
