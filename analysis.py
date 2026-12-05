import re


SEBI_LINKS = {
    "payment": {
        "label": "Check payment details with SEBI",
        "url": "https://siportal.sebi.gov.in/intermediary/sebi-check",
    },
    "app": {
        "label": "Find authorised trading apps on SEBI",
        "url": "https://investor.sebi.gov.in/Investor-support.html",
    },
}

SAMPLES = {
    "suspicious": (
        "The group promises guaranteed returns. They ask me to install an app "
        "outside the app store and transfer money to a personal account."
    ),
    "routine": (
        "You can review your statement in the broker app you already use. "
        "Contact support through the app if you have questions."
    ),
}

UPI_ID = r"[\w.+-]{2,}@[a-z][a-z0-9.-]{1,}"
PAYMENT_ACTION = r"\b(?:pay(?:\s+in)?|transfer|send|deposit|remit)\b"
PAYMENT_REQUEST = (
    rf"{PAYMENT_ACTION}\s+(?:(?:the|your|an?|us|me)\s+)?"
    r"(?:money\b|funds\b|(?:fees?|payments?|deposits?)\b|(?:₹|Rs\.?\s*|INR\s*)\s*\d|"
    r"(?:\d[\d,]*\s+)?(?:rupees|to)\b|into\b|via\b)"
)
INSTALL_REQUEST = (
    r"\b(?:install|download|sideload)\s+(?:the\s+|this\s+|our\s+|an?\s+)?"
    r"(?:[\w-]+\s+){0,4}?(?:app\b|apk\b|[-\w]+\.apk\b)"
    r"(?:\s+(?:outside (?:the )?app store|from (?:this|the|our) (?:link|chat|website)))?"
)
PAYMENT_LABEL = (
    r"(?:payment recipient|payee(?: name)?|beneficiary(?: name)?|"
    r"account holder(?: name)?|account name|upi(?: id)?)"
)
LABEL_DELIMITER = r"\s*[:=–—-]\s*"

# Higher-priority evidence comes first. A pattern captures the user's wording.
RULES = (
    (
        rf"{PAYMENT_ACTION}[^.!?;\n]{{0,65}}?\b(?:personal (?:bank )?account|personal upi|"
        r"third[- ]party (?:bank )?account|someone else[’']s account)\b",
        "They ask you to pay a personal or third-party account. Check who owns the account independently.",
        "payment",
    ),
    (
        rf"{PAYMENT_ACTION}[^.!?;\n]{{0,60}}?\b(?:to (?:unlock|release|unfreeze)|before (?:you can )?withdraw)"
        r"(?:\s+(?:your\s+)?(?:withdrawals?|funds|money|profits?))?\b",
        "They make you pay before you can take your money out.",
        "payment",
    ),
    (
        rf"{PAYMENT_ACTION}[^\n;!?]{{0,75}}?\b(?:to|via|using)\s+{UPI_ID}",
        "They give you a payment ID in the chat. Check who it belongs to with SEBI first.",
        "payment",
    ),
    (
        r"\b(?:install|download|sideload)\b[^.!?;\n]{0,65}?"
        r"(?:outside (?:the )?app store|from (?:this|the|our) (?:link|chat)|"
        r"\b(?:[\w-]+\.apk|apk)\b)|"
        r"\b(?:enable|allow)\s+(?:installs? from )?unknown sources\b|"
        r"\b(?:outside (?:the )?app store|sideload(?:ing)?)\b",
        "They point you to an app outside the usual store or official listing. Find the broker’s app through SEBI.",
        "app",
    ),
    (
        r"\b(?:share|send|provide|forward|give(?:\s+us)?)\s+(?:(?:me|us|your|the|an)\s+){0,2}"
        r"(?:otp|one[- ]time (?:password|code)|(?:upi\s+)?pin|password|"
        r"aadhaar(?:\s+(?:number|card))?|pan(?:\s+(?:number|card))?)\b",
        "They ask for private information in the chat. Use a verified channel before sharing anything.",
        "private",
    ),
    (
        r"\b(?:guarantee(?:d)? (?:profits?|returns?)|risk[- ]free returns?|assured returns?)\b",
        "Trading can lose money. A promise of certain returns is a warning sign.",
        "returns",
    ),
)

CLAUSE_BREAK = re.compile(
    r"(?<=[.!?])\s+|[;]|\n\s*\n|(?:,|\s)\s*(?:but|however|instead)\b\s*|"
    r"\n(?=\s*[\w ]{1,22}\s*:)",
    re.IGNORECASE,
)
CAUTION_PREFIX = re.compile(
    r"\b(?:never|do not|don[’']t|should not|shouldn[’']t|cannot|can[’']t|won[’']t|"
    r"must not|not|no|avoid|beware of|watch out for|report)\b"
    r"(?:\s+(?!miss\b|forget\b|only\b|just\b)[\w’'-]+){0,6}[\s\"“'‘:,-]*$",
    re.IGNORECASE,
)


def first_active_match(pattern, clauses):
    for clause in clauses:
        for match in re.finditer(pattern, clause, re.IGNORECASE):
            if not CAUTION_PREFIX.search(clause[:match.start()]):
                return match
    return None


def labelled_value(label, message):
    match = re.search(
        rf"(?:^|[\n;.!?])\s*(?:{label}){LABEL_DELIMITER}([^\n;!?]{{1,100}})",
        message,
        re.IGNORECASE,
    )
    if not match:
        return None
    return re.split(r"(?<=\.)\s+", match[1], maxsplit=1)[0].strip(" .,\"“”")


def claimed_broker(message):
    labelled = labelled_value(r"(?:claimed\s+)?broker(?:age)?(?: name)?", message)
    if labelled:
        return labelled
    match = re.search(
        r"\b(?i:we represent|we(?: are|[’']re) (?:from|with)|"
        r"i(?: am|[’']m) from|our broker is)\s+"
        r"([A-Z][\w&.-]*(?:\s+[A-Z][\w&.-]*){0,5})",
        message,
    )
    return match[1].rstrip(".") if match else None


def payment_recipient(message, clauses):
    labelled = labelled_value(PAYMENT_LABEL, message)
    if labelled:
        return labelled
    target = (
        rf"(?i:{PAYMENT_ACTION})\b[^\n;!?]{{0,70}}?\b(?i:to|into|via)\s+"
        rf"({UPI_ID}|(?i:(?:(?:a|the|your|our) )?"
        r"(?:personal (?:bank )?account|personal upi|third[- ]party (?:bank )?account))|"
        r"[A-Z][\w'’.-]*(?:[ \t]+[A-Z][\w&'’.-]*){0,5})"
    )
    # Keep the case requirement for names while allowing any case in a labelled field.
    for clause in clauses:
        match = re.search(target, clause)
        if match and not CAUTION_PREFIX.search(clause[:match.start()]):
            return match[1].rstrip(".")
    return None


def analyze_offer(message):
    clauses = CLAUSE_BREAK.split(message)
    evidence = []
    for pattern, explanation, kind in RULES:
        match = first_active_match(pattern, clauses)
        if match and not any(item["kind"] == kind for item in evidence):
            evidence.append({"quote": match[0], "explanation": explanation, "kind": kind})

    payment = (
        first_active_match(PAYMENT_REQUEST, clauses)
        or labelled_value(PAYMENT_LABEL, message)
        or any(item["kind"] == "payment" for item in evidence)
    )
    install = first_active_match(INSTALL_REQUEST, clauses)
    app_evidence = next((item["quote"] for item in evidence if item["kind"] == "app"), None)
    return {
        "pause": bool(evidence),
        "evidence": evidence[:3],
        "firstCheck": "payment" if payment else "app",
        "fields": {
            "Claimed broker": claimed_broker(message),
            "App or install request": labelled_value(r"(?:trading )?app(?: name)?", message)
            or (install[0] if install else app_evidence),
            "Payment recipient": payment_recipient(message, clauses),
        },
    }
