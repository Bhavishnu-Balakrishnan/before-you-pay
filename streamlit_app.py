import re

import streamlit as st


SEBI_PAYMENT_CHECK = "https://siportal.sebi.gov.in/intermediary/sebi-check"
SEBI_TRADING_APPS = "https://investor.sebi.gov.in/Investor-support.html"

SAMPLES = {
    "Paste a message": "",
    "Suspicious offer": (
        "The group promises guaranteed returns. They ask me to install an app "
        "outside the app store and transfer money to a personal account."
    ),
    "Routine broker message": (
        "You can review your statement in the broker app you already use. "
        "Contact support through the app if you have questions."
    ),
}

WARNING_SIGNS = (
    (
        r"\b(?:personal (?:bank )?account|personal upi|third[- ]party account)\b",
        "Check the payment recipient before transferring money.",
    ),
    (
        r"\b(?:outside the app store|sideload|apk)\b",
        "Find the broker’s app through an official listing.",
    ),
    (
        r"\b(?:guaranteed (?:profits?|returns?)|risk[- ]free returns?|assured returns?)\b",
        "A promise of guaranteed trading returns is a warning sign.",
    ),
)

st.set_page_config(page_title="Before You Pay", page_icon="🛡️", layout="centered")
st.title("Before You Pay")
st.write("Check a WhatsApp trading offer before you install an app or send money.")

scenario = st.radio("Try the demo", list(SAMPLES), horizontal=True)
with st.form("offer"):
    message = st.text_area(
        "Trading message",
        value=SAMPLES[scenario],
        key=f"message-{scenario}",
        placeholder="Paste a short message with personal and payment details removed.",
        max_chars=2000,
        height=150,
    )
    checked = st.form_submit_button("Check this offer", type="primary")

if checked and not message.strip():
    st.info("Paste a message or choose a sample to get started.")

if checked and message.strip():
    matches = [
        (match.group(), action)
        for pattern, action in WARNING_SIGNS
        if (match := re.search(pattern, message, re.IGNORECASE))
    ]

    with st.container(border=True):
        if matches:
            st.warning("Pause before paying")
            for phrase, action in matches:
                st.text(f"“{phrase}”")
                st.write(action)
        else:
            st.info("Verify independently before paying")
            st.write("Use the official SEBI checks to confirm the app and payment recipient.")

        st.link_button("Verify payment details with SEBI", SEBI_PAYMENT_CHECK)
        st.link_button("Find the broker’s official app", SEBI_TRADING_APPS)

st.caption("First demo · Covers a few common warning signs using rules.")
