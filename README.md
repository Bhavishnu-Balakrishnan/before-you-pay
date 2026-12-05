# Before You Pay

A prototype for PromptWars Bengaluru. Check the moment a WhatsApp trading group asks you to install an app, send money, or share private information.

Add one cropped or redacted PNG or JPEG, review and edit the English text extracted by Tesseract.js, then check the offer. You can also paste a message or use either of the original samples. The same rules use exact quotes and put the relevant SEBI check first. [SEBI payment check](https://siportal.sebi.gov.in/intermediary/sebi-check) · [SEBI Investor Support](https://investor.sebi.gov.in/Investor-support.html)

## Run the browser version locally

```powershell
python -m http.server 8000
```

Open [localhost:8000](http://localhost:8000). This runs the same Stlite app as GitHub Pages. It needs internet access to load Stlite and the OCR engine. Images and submitted text stay in the browser. The app ships English OCR and rule-based analysis.

## Publish

GitHub Pages serves **main** from **/ (root)**. Test the feature branch in a signed-out browser before fast-forwarding main.
