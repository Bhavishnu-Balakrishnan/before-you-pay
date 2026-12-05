# Before You Pay

Before You Pay helps you review messages, screenshots, and UPI QR codes before you send money, install an app, or share private information.

Add one cropped or redacted PNG or JPEG, review and edit the English text extracted by Tesseract.js, then check the offer. You can also paste a message or use either of the original samples. The same rules use exact quotes and put the relevant SEBI check first. [SEBI payment check](https://siportal.sebi.gov.in/intermediary/sebi-check) · [SEBI Investor Support](https://investor.sebi.gov.in/Investor-support.html)

Screenshots have a 10 MB file limit and a 16 megapixel limit. The app checks the dimensions in the PNG or JPEG header before decoding. Selecting a new screenshot clears the active draft, and typing or choosing a sample takes over from any screenshot still being read.

**Inspect a UPI QR** accepts a PNG, JPEG, or pasted `upi://pay` payload. The pinned jsQR decoder reads the image locally. The inspector shows the encoded payment direction and details, treats the payee as unverified, and can compare an accompanying message for explicit contradictions. Use a fictional address such as `willow-demo@example` in demonstrations.

## Run the browser version locally

```powershell
python -m http.server --bind 127.0.0.1 8000
```

Open [localhost:8000](http://localhost:8000). This runs the same Stlite app as GitHub Pages. It needs internet access to download the Stlite runtime and the OCR and QR libraries. Images, messages, and payloads stay in the browser.

## Experimental sentence check

Enable **Extra sentence check (experimental)** to add at most one **Worth reviewing** quote to a message result. It uses logistic regression with word and character features. Weak predictions are omitted. The regular checks are available while the model loads and if it fails.

The fictional data was split by scenario before training. The training set contained 72 sentences from 24 scenarios. The held-out set contained 48 sentences from 16 different scenarios, with 12 sentences per category. The raw classifier scored the following precision and recall.

- Private code · 85.7% precision, 100% recall
- App install · 92.3% precision, 100% recall
- Payment · 91.7% precision, 91.7% recall
- Routine or unclear · 100% precision, 75.0% recall

Of the 36 held-out requests, the existing rules recognized 10 in the right category. With the shipping score threshold, rule comparison, and quote filters applied, the classifier added 19 correct hints and 1 incorrect hint. The test set is small, fictional, and English-only. The extra check is off by default.

Reproduce the evaluation and export the browser model and parity fixtures with Python 3.12.

```powershell
python -m pip install -r ml/requirements.txt
python ml/train.py
```

## Run the browser regressions

With Node.js and Chrome installed, run the suite from the repository root. It starts a local server, creates synthetic screenshot fixtures, and uses a fresh Chromium profile at a 390px viewport.

```powershell
$testTools = Join-Path $env:TEMP 'before-you-pay-test-tools'
npm install --prefix $testTools --no-audit --no-fund playwright-core qrcode@1.5.4
$env:NODE_PATH = Join-Path $testTools 'node_modules'
node tests/browser.cjs
```

## Publish

GitHub Pages serves **main** from **/ (root)**. Test the feature branch in a signed-out browser before fast-forwarding main.
