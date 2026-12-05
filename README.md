# Before You Pay

A Streamlit prototype that helps users spot warning signs in WhatsApp trading offers and find official SEBI checks before sending money. The first demo uses rules and includes two sample messages. Use redacted text when trying your own message.

## Run locally

```powershell
python -m pip install -r requirements.txt
python -m streamlit run streamlit_app.py
```

## Publish the first demo

Enable GitHub Pages on the public repository. Choose **Deploy from a branch**, select `main` and `/ (root)`, then save. `index.html` uses Stlite to run the same Streamlit app in the browser. Message text stays in the browser in this version.
