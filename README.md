# Before You Pay

A prototype for PromptWars Bengaluru. Check the moment a WhatsApp trading group asks you to install an app, send money, or share private information.

Add one cropped or redacted PNG or JPEG, review and edit the English text extracted by Tesseract.js, then check the offer. You can also paste a message or use either of the original samples. The same rules use exact quotes and put the relevant SEBI check first. [SEBI payment check](https://siportal.sebi.gov.in/intermediary/sebi-check) · [SEBI Investor Support](https://investor.sebi.gov.in/Investor-support.html)

Screenshots have a 10 MB file limit and a 16 megapixel limit. The app checks the dimensions in the PNG or JPEG header before decoding. Selecting a new screenshot clears the active draft, and typing or choosing a sample takes over from any screenshot still being read.

## Run the browser version locally

```powershell
python -m http.server 8000
```

Open [localhost:8000](http://localhost:8000). This runs the same Stlite app as GitHub Pages. It needs internet access to load Stlite and the OCR engine. Images and submitted text stay in the browser. The app ships English OCR and rule-based analysis.

## Run the browser regressions

With Node.js and Chrome installed, run the suite from the repository root. It starts a local server, creates synthetic screenshot fixtures, and uses a fresh Chromium profile at a 390px viewport.

```powershell
$testTools = Join-Path $env:TEMP 'before-you-pay-test-tools'
npm install --prefix $testTools --no-audit --no-fund playwright-core
$env:NODE_PATH = Join-Path $testTools 'node_modules'
node tests/browser.cjs
```

## Publish

GitHub Pages serves **main** from **/ (root)**. Test the feature branch in a signed-out browser before fast-forwarding main.
