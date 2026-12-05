const unknownDirection = "Couldn’t determine the payment direction.";
const upiAddress = /^[a-z0-9][a-z0-9._-]{0,63}@[a-z][a-z0-9.-]{1,63}$/i;
const singleFields = new Set(["pa", "pn", "am", "cu"]);
const qrLibrary = "https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js";
let qrDecoder;

// Use integer paise so comparisons never round an encoded decimal.
function decimalPaise(value) {
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return null;
  const paise = BigInt(match[1]) * 100n + BigInt((match[2] || "").padEnd(2, "0"));
  return paise > 0n ? paise : null;
}

export function parseUpiPayload(payload) {
  const input = payload.trim();
  const request = /^upi:\/\/pay(?:\?([^#]*))?$/i.exec(input);
  if (!request) return { error: "Use a UPI payment QR or paste a upi://pay payload." };
  if (input.length > 4096) return { error: "The UPI payload is too long to inspect." };
  const fields = new Map();
  for (const part of (request[1] || "").split("&").filter(Boolean)) {
    const separator = part.indexOf("=");
    try {
      const decode = (encoded) => decodeURIComponent(encoded.replace(/\+/g, " "));
      const key = decode(separator < 0 ? part : part.slice(0, separator)).toLowerCase();
      const value = decode(separator < 0 ? "" : part.slice(separator + 1));
      if (/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(key + value)) {
        return { error: "The UPI payload contains invalid text." };
      }
      if (!singleFields.has(key)) continue;
      if (fields.has(key)) {
        const label = { pa: "UPI ID", pn: "name", am: "amount", cu: "currency" }[key];
        return { error: "The payload repeats the " + label + " field." };
      }
      fields.set(key, value);
    } catch {
      return { error: "The UPI payload has malformed URL encoding." };
    }
  }
  const payee = fields.get("pa") || "";
  if (!upiAddress.test(payee) || /[.-]$/.test(payee)) {
    return { error: "The payload needs a plausible UPI ID in its payee field." };
  }
  const currency = fields.get("cu")?.toUpperCase();
  if (fields.has("cu") && currency !== "INR") {
    return { error: "This inspector only supports INR UPI payments." };
  }
  const paise = fields.has("am") ? decimalPaise(fields.get("am")) : null;
  if (fields.has("am") && paise === null) return { error: "The amount must be a positive decimal with up to two decimal places." };
  return {
    payee,
    name: fields.get("pn")?.trim() || null,
    amount: paise === null ? null : String(paise / 100n) + "." + String(paise % 100n).padStart(2, "0"),
    currency: currency || null,
  };
}

const receiveCue = /\b(?:you(?:['’]ll|\s+will|\s+can)|scan (?:the |this )?(?:qr(?: code)?|code) to|scan to)\s+(?:get|receive|claim)\s+/i;
const receipt = /^(?:(?:your|a|the|an|the promised)\s+)?(?:(?:(?:₹|INR\s+)\s*\d[\d,.]*\s+)?(?:refund|reward|cashback|incoming (?:credit|payment))\b|(?:(?:₹|INR\s+)\s*\d[\d,.]*|\d[\d,.]*\s+(?:INR|rupees))\b(?!\d|[.,]\d|\s+worth\b))/i;
const incomingPromises = [
  /\b(?:refund|reward|cashback|incoming credit)\s+will\s+(?:be\s+)?(?:credited|paid|sent|arrive)\b/i,
  /\bwe(?:['’]ll|\s+will)\s+(?:refund you|credit your account|send you (?:a|the|your) (?:refund|reward))\b/i,
  /\bclaim\s+(?:your|a|the)\s+(?:refund|reward|cashback)\b/i,
];
const cautious = /\b(?:never|no|not|don['’]t|won['’]t|cannot|can['’]t|avoid|beware|might|may)\b/i;
const explicitAmount = /\b(?:(?<label>amount)[ \t]*[:=][ \t]*|(?:pay|transfer|send)[ \t]+)(?<currency>₹[ \t]*|INR[ \t]+|Rs\.?[ \t]*)?(?<amount>\d[\d,]*(?:\.\d+)?)(?![\d.,])\b(?<unit>[ \t]+(?:INR|rupees)\b)?/i;
const statedPayee = /^(?:payee(?: name)?|payment recipient|recipient|upi id)[ \t]*[:=][ \t]*(?<payee>.+)$/i;
const namedTransfer = /\b(?:pay|send|transfer)\s+(?:(?:₹|INR|Rs\.?)\s*)?(?:\d[\d,]*(?:\.\d+)?|money|funds)\s+to\s+(?<payee>[^,;!?\n]+)$/i;

function comparablePayee(value) {
  const clean = value.trim().replace(/[.]$/, "");
  if (upiAddress.test(clean)) return { kind: "address", key: clean.toLowerCase() };
  if (/^[\p{L}][\p{L} .&'’-]{0,79}$/u.test(clean) && !/\b(?:or|today|now|please|before|and then)\b/i.test(clean)) {
    return { kind: "name", key: clean.toLowerCase().replace(/\s+/g, " ") };
  }
  return null;
}

function promisesIncomingPayment(line) {
  const cue = receiveCue.exec(line);
  return Boolean(cue && receipt.test(line.slice(cue.index + cue[0].length)))
    || incomingPromises.some((pattern) => pattern.test(line));
}

export function compareQrMessage(message, payment) {
  const lines = message.split(/(?<=[.!?])\s+|[\n;]+/).map((part) => part.trim()).filter(Boolean);
  const active = lines.filter((line) => !cautious.test(line));
  const incoming = active.find(promisesIncomingPayment);
  const collect = lines.some((line) => /\b(?:collect request|request to collect|requesting a collect)\b/i.test(line));
  const mismatches = [];
  if (!payment.error) {
    const amounts = new Map();
    const recipients = { name: new Map(), address: new Map() };
    for (const line of active) {
      const clean = line.replace(/[.!?]$/, "");
      const amount = explicitAmount.exec(clean);
      const remaining = amount && clean.slice(amount.index + amount[0].length);
      if (amount && (amount.groups.label || amount.groups.currency || amount.groups.unit)
          && !/^\s*(?:or|and|to|[-–])\s*(?:₹|INR\s+|Rs\.?\s*)?\d/i.test(remaining)) {
        const value = amount.groups.amount;
        const grouped = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$|^\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d+)?$/;
        const paise = !value.includes(",") || grouped.test(value) ? decimalPaise(value.replace(/,/g, "")) : null;
        if (paise !== null) amounts.set(paise, amount[0]);
      }
      const payee = statedPayee.exec(clean) || namedTransfer.exec(clean);
      const recipient = payee && comparablePayee(payee.groups.payee);
      if (recipient) recipients[recipient.kind].set(recipient.key, payee[0]);
    }
    for (const [kind, value] of [["address", payment.payee], ["name", payment.name]]) {
      const actual = value && comparablePayee(value);
      if (actual?.kind === kind && recipients[kind].size === 1 && !recipients[kind].has(actual.key)) {
        mismatches.push({ quote: recipients[kind].values().next().value, detail: "The message names a different payee." });
        break;
      }
    }
    if (payment.amount !== null && amounts.size === 1 && !amounts.has(decimalPaise(payment.amount))) {
      mismatches.push({ quote: amounts.values().next().value, detail: "The message states a different amount." });
    }
  }
  return { incoming, collect, mismatches };
}

function getQrDecoder() {
  if (!qrDecoder) {
    qrDecoder = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const timeout = setTimeout(() => {
        script.remove();
        reject(new Error("QR reader took too long to load"));
      }, 15000);
      script.src = qrLibrary;
      script.onload = () => {
        clearTimeout(timeout);
        if (typeof globalThis.jsQR === "function") resolve(globalThis.jsQR);
        else reject(new Error("QR reader unavailable"));
      };
      script.onerror = () => {
        clearTimeout(timeout);
        script.remove();
        reject(new Error("QR reader unavailable"));
      };
      document.head.append(script);
    }).catch((error) => {
      qrDecoder = null;
      throw error;
    });
  }
  return qrDecoder;
}

function initQr(root, paymentLink) {
  const panel = root.querySelector("#qr-panel");
  const form = panel.querySelector("form");
  const fileInput = panel.querySelector("#qr-image");
  const payload = panel.querySelector("#qr-payload");
  const message = panel.querySelector("#qr-message");
  const status = panel.querySelector("#qr-status");
  const submit = panel.querySelector("button[type=submit]");
  const result = panel.querySelector("#qr-result");
  const heading = result.querySelector("h2");
  const guidance = result.querySelector(".guidance");
  const details = result.querySelector(".qr-details");
  const evidence = result.querySelector(".qr-evidence");
  const official = result.querySelector(".first-check");
  official.href = paymentLink.url;
  let revision = 0;

  function clearResult() {
    result.hidden = true;
    evidence.replaceChildren();
    details.querySelectorAll("[data-qr-field]").forEach((field) => { field.textContent = ""; });
  }

  function inspect() {
    clearResult();
    if (!payload.value.trim()) {
      status.textContent = "Add a QR image or paste a UPI payload.";
      return;
    }
    status.textContent = "";
    const payment = parseUpiPayload(payload.value);
    const comparison = compareQrMessage(message.value, payment);
    const outgoing = !payment.error;
    const contradicted = outgoing && comparison.incoming;
    result.dataset.pause = String(Boolean(contradicted || comparison.mismatches.length));
    heading.textContent = !outgoing ? unknownDirection
      : contradicted ? "Pause. This QR asks you to pay."
      : comparison.mismatches.length ? "Pause. The details differ." : "Payment details";
    const instructions = [];
    if (payment.error) instructions.push(payment.error);
    if (payment.error || comparison.collect) instructions.push("Review the payment direction in your trusted UPI app.");
    guidance.textContent = instructions.join(" ");
    guidance.hidden = instructions.length === 0;
    details.hidden = !outgoing;
    official.hidden = !outgoing;
    if (outgoing) {
      const fields = {
        payee: payment.payee,
        name: payment.name || "Name not specified in the QR.",
        amount: payment.amount === null
          ? "Amount not specified in the QR." + (payment.currency ? " Currency is " + payment.currency + "." : "")
          : payment.amount + (payment.currency ? " " + payment.currency : " · Currency not specified"),
      };
      for (const [name, value] of Object.entries(fields)) {
        details.querySelector('[data-qr-field="' + name + '"]').textContent = value;
      }
      const items = comparison.mismatches;
      if (contradicted) items.unshift({ quote: comparison.incoming, detail: "This requests an outgoing payment." });
      for (const { quote, detail } of items) {
        const item = document.createElement("li");
        const citation = document.createElement("q");
        const note = document.createElement("p");
        citation.textContent = quote;
        note.textContent = detail;
        item.append(citation, note);
        evidence.append(item);
      }
    }
    evidence.hidden = !evidence.childElementCount;
    result.hidden = false;
    if (!panel.hidden) heading.focus();
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!submit.disabled) inspect();
  });
  payload.addEventListener("input", () => {
    revision++;
    clearResult();
    submit.disabled = false;
    status.textContent = "";
  });
  message.addEventListener("input", clearResult);
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    if (!file) return;
    fileInput.value = "";
    const reading = ++revision;
    clearResult();
    payload.value = "";
    submit.disabled = true;
    status.textContent = "Reading the QR in your browser…";
    let canvas;
    try {
      const problem = await screenshotProblem(file, "the payload");
      if (reading !== revision) return;
      if (problem) {
        status.textContent = problem;
        return;
      }
      const decode = await getQrDecoder();
      if (reading !== revision) return;
      canvas = await imageCanvas(file, 1800);
      if (reading !== revision) return;
      const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
      const decoded = decode(pixels.data, canvas.width, canvas.height);
      if (!decoded?.data) throw new Error("No QR detected");
      payload.value = decoded.data;
      inspect();
    } catch {
      if (reading === revision) status.textContent = "Couldn’t read a QR. Crop around one QR or paste its payload.";
    } finally {
      if (canvas) canvas.width = canvas.height = 0;
      if (reading === revision) submit.disabled = false;
    }
  });
}
