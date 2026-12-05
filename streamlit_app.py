from pathlib import Path

import streamlit as st

from analysis import SAMPLES, SEBI_LINKS, analyze_offer, review_candidates


MAX_CHARS = 2000
ASSETS = Path(__file__).parent

st.set_page_config(page_title="Before You Pay", layout="centered")


def check_offer():
    submission = st.session_state.offer_form.check
    if not isinstance(submission, dict):
        return
    text = submission.get("text")
    request_id = submission.get("id")
    if not isinstance(text, str) or not isinstance(request_id, str) or len(request_id) != 36:
        return
    text = text[:MAX_CHARS].strip()
    if text:
        st.session_state.checked_offer = {
            "id": request_id,
            **analyze_offer(text),
            "reviewCandidates": list(review_candidates(text)) if submission.get("review") is True else None,
        }


offer_form = st.components.v2.component(
    "before_you_pay",
    html=(ASSETS / "offer.html").read_text(encoding="utf-8"),
    css=(ASSETS / "offer.css").read_text(encoding="utf-8"),
    js="\n".join((ASSETS / asset).read_text(encoding="utf-8") for asset in ("qr.js", "classifier.js", "offer.js")),
)
offer_form(
    key="offer_form",
    data={
        "samples": SAMPLES,
        "links": SEBI_LINKS,
        "maxChars": MAX_CHARS,
        "result": st.session_state.get("checked_offer"),
    },
    on_check_change=check_offer,
)
