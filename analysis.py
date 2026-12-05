import re
from dataclasses import dataclass
from itertools import combinations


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

UPI_ID = r"[\w.+-]+@[a-z][a-z0-9.-]*[a-z0-9]"
PAYMENT_ACTION = r"\b(?:pay(?:\s+in)?|transfer|send|deposit|remit)\b"
PAYMENT_OBJECT = (
    r"(?:(?:the|your|an?|us|me)\s+)?(?:money\b|funds\b|(?:fees?|payments?|deposits?)\b|"
    r"(?:(?:₹|Rs\.?|INR)\s*)?\d[\d,]*(?:\.\d+)?(?:\s+rupees)?\b)"
)
PAYMENT_REQUEST = rf"{PAYMENT_ACTION}\s+(?:{PAYMENT_OBJECT}|(?:to|into|via)\b)"
TRANSFER_TARGET = (
    rf"(?:{PAYMENT_ACTION}\s+(?:{PAYMENT_OBJECT}\s+)?(?:directly\s+)?(?:to|into|via|using)\s+|"
    r"\bpay\s+(?!(?:in|the|an?|your|our|now|today|fees?|money|us|me)\b))"
)
INSTALL_REQUEST = (
    r"\b(?:install|download|sideload)\s+(?:the\s+|this\s+|our\s+|an?\s+)?"
    r"(?:[\w-]+\s+){0,4}?(?:app\b|apk\b|[-\w]+\.apk\b)"
    r"(?:\s+(?:outside (?:the )?app store|from (?:this|the|our) (?:link|chat|website)))?"
)
PAYMENT_LABEL = (
    r"(?:payment recipient|payee(?: name)?|beneficiary(?: name)?|"
    r"account holder(?: name)?|account name|upi(?: id)?|(?:bank )?account (?:number|no\.?))"
)
LABEL_DELIMITER = r"\s*[:=–—-]\s*"
SENTENCE_END = r"(?<!\bRs\.)(?<!\bPvt\.)(?<=\.)[ \t]+|(?<=[!?])\s+"
CLAUSE_BREAK = re.compile(
    rf"{SENTENCE_END}|[;]|\n\s*\n|(?:,|\s)\s*(?:but|however|instead)\b\s*|"
    r"\n(?=[ \t]*[\w ]{1,24}[ \t]*:)",
    re.IGNORECASE,
)
CAUTION_PREFIX = re.compile(
    r"\b(?:never|do not|don[’']t|should not|shouldn[’']t|cannot|can[’']t|won[’']t|"
    r"must not|not|no|avoid|beware of|watch out for|report)\b"
    r"(?:\s+(?!miss\b|forget\b|only\b|just\b)[\w’'-]+){0,7}[\s\"“'‘:,-]*$",
    re.IGNORECASE,
)

ENTITY_END = re.compile(
    rf"{SENTENCE_END}|[,;:!?\n]|\s+\b(?:today|now|immediately|by|before|then|"
    r"for|via|using|please|and\s+(?:then|we|you|please|pay|install|download|send|"
    r"transfer|use|deposit|verify)|to\s+(?:pay|install|download|send|transfer|trade))\b",
    re.IGNORECASE,
)
NAME = re.compile(
    r"[^\W\d_][\w.'’–-]*(?:[ \t]+(?:&|[^\W\d_][\w.'’–-]*)){0,7}"
)
UNNAMED = re.compile(
    r"(?:(?:a|an|the|my|our|your|their|some)\s+)?"
    r"(?:broker(?:age)?|account|(?:personal|bank|third[- ]party|official)\s+(?:bank\s+)?account|upi)|"
    r"(?:[a-z]\s+)?(?:n/?a|none|unknown|not shown|redacted|me|us)",
    re.IGNORECASE,
)

REQUEST = (
    r"\b(?:share|send|provide|forward|give|tell|upload|submit|post|dm|message|text|reply with|"
    r"(?:we|i)\s+(?:need|require|ask for)|what(?:['’]s| is))\s+"
    r"(?:(?:me|us|with|your|the|an?|new|current)\s+){0,4}"
)
CODE = (
    r"(?:(?:(?:\d{1,2}|four|six|eight)[- ]digit|[a-z]+ verification)\s+)?"
    r"(?:otps?|(?:one[- ]time|login|account|temporary)\s+(?:password|code)|"
    r"(?:verification|security|sms|2fa)\s+code|(?:upi\s+|atm\s+)?pin|password|passcode)\b"
)
IDENTITY = (
    r"(?:(?:photo|copy|scan|image|picture)\s+of\s+(?:your\s+|the\s+)?)?"
    r"(?:aadhaar|aadhar|pan|passport|driver[’']?s?\s+licen[cs]e|"
    r"(?:government\s+|national\s+|photo\s+)?(?:id|identity document)|kyc documents?)"
    r"(?:\s+(?:number|card))?\b"
)
PERSONAL_ACCOUNT = (
    r"(?:personal (?:bank )?account|personal upi|third[- ]party (?:bank )?account|"
    r"someone else[’']s account)\b"
)
PAYMENT_RULES = (
    (
        rf"{PAYMENT_ACTION}\s+(?:{PAYMENT_OBJECT}\s+)?(?:to\s+|into\s+|via\s+|using\s+)?"
        rf"(?:(?:a|the|my|our|your)\s+)?{PERSONAL_ACCOUNT}",
        "They ask you to pay a personal or third-party account. Check who owns it independently.",
    ),
    (
        rf"{PAYMENT_ACTION}(?:\s+{PAYMENT_OBJECT})?\s+"
        r"(?:to (?:unlock|release|unfreeze)|before (?:you can )?withdraw)"
        r"(?:\s+(?:your\s+)?(?:withdrawals?|funds|money|profits?))?\b",
        "They make you pay before you can take your money out.",
    ),
)
OFF_STORE = (
    r"\b(?:install|download|sideload)\b[^.!?;\n]{0,65}?"
    r"(?:outside (?:the )?app store|from (?:this|the|our) (?:link|chat)|"
    r"\b(?:[\w-]+\.apk|apk)\b)|"
    r"\b(?:enable|allow)\s+(?:installs? from )?unknown sources\b|"
    r"\b(?:outside (?:the )?app store|sideload(?:ing)?)\b"
)
RETURNS = r"\b(?:guarantee(?:d)? (?:profits?|returns?)|risk[- ]free returns?|assured returns?)\b"
CODE_ADVICE = "Contact your bank or broker through their official app or a contact you already trust."
IDENTITY_ADVICE = "Start any required identity verification from the official service."


def active_matches(pattern, clauses):
    for clause in clauses:
        for match in re.finditer(pattern, clause, re.IGNORECASE):
            if not CAUTION_PREFIX.search(clause[:match.start()]):
                yield match


def first_active_match(pattern, clauses):
    return next(active_matches(pattern, clauses), None)


def labelled_matches(label, message):
    yield from re.finditer(
        rf"(?:^|(?<=[\n;.!?]))[ \t]*(?P<label>{label}){LABEL_DELIMITER}"
        r"(?P<value>(?:(?!(?<!\bPvt)\.[ \t])[^\n;!?]){1,120})",
        message,
        re.IGNORECASE,
    )


def first_labelled_value(label, message):
    for match in labelled_matches(label, message):
        if value := match["value"].strip(" .,\"“”"):
            return value
    return None


def entity_name(value):
    value = ENTITY_END.split(value, maxsplit=1)[0].strip(" .,\"“”")
    if NAME.fullmatch(value) and not UNNAMED.fullmatch(value):
        return value
    return None


def claimed_broker(message, clauses):
    for match in labelled_matches(r"(?:claimed\s+)?broker(?:age)?(?: name)?", message):
        if name := entity_name(match["value"]):
            return name

    for match in active_matches(
        r"\b(?:we represent|we(?: are|[’']re) (?:from|with)|"
        r"i(?: am|[’']m) from|(?:our|your|the) broker is)\s+(?P<value>[^\n!?;]{1,120})",
        clauses,
    ):
        if name := entity_name(match["value"]):
            return name
    return None


@dataclass(frozen=True)
class Recipient:
    kind: str
    value: str
    quote: str
    source: str

    @property
    def key(self):
        return self.kind, " ".join(self.value.casefold().split())


def recipient_from_match(match, source):
    value = match["value"]
    account_label = source == "label" and bool(re.search(r"\baccount (?:number|no)\b", match["label"], re.IGNORECASE))
    account_prefix = r"(?:(?:bank )?account(?:\s+(?:number|no\.?))?\s*[:#]?\s*)"
    upi_prefix = r"(?:upi(?:\s+id)?\s*[:=]?\s+)"
    upi = re.match(rf"(?:{upi_prefix})?(?P<id>{UPI_ID})\b", value, re.IGNORECASE)
    account = re.match(
        rf"{account_prefix}{'?' if account_label else ''}(?P<id>\d{{6,20}})\b",
        value,
        re.IGNORECASE,
    )
    if upi:
        kind, candidate, end = "upi", upi["id"], upi.end()
    elif account:
        kind, candidate, end = "account", account["id"], account.end()
    else:
        name = entity_name(value)
        if not name or re.search(r"\b(?:upi|account)$", name, re.IGNORECASE):
            return None
        kind, candidate, end = "name", name, value.index(name) + len(name)
    quote = match[0][:match.start("value") - match.start() + end].strip()
    return Recipient(kind, candidate, quote, source)


def payment_recipients(message, clauses):
    transfer_matches = active_matches(rf"{TRANSFER_TARGET}(?P<value>[^\n;!?]{{1,100}})", clauses)
    labelled = labelled_matches(PAYMENT_LABEL, message)
    return [
        candidate
        for source, matches in (("transfer", transfer_matches), ("label", labelled))
        for match in matches
        if (candidate := recipient_from_match(match, source)) is not None
    ]


def recipient_conflict(recipients):
    # Prefer the two pieces of evidence that disagree across the instruction and label.
    fallback = None
    for first, second in combinations(recipients, 2):
        if first.kind == second.kind and first.key != second.key:
            if first.source != second.source:
                return first, second
            if fallback is None:
                fallback = first, second
    return fallback


def evidence_item(quote, explanation):
    return {"quote": quote, "explanation": explanation}


def private_code_request(clauses):
    code = first_active_match(REQUEST + rf"(?:{IDENTITY}\s+(?:and|or)\s+(?:your\s+)?)?{CODE}", clauses)
    if code is None:
        code = first_active_match(
            rf"\b(?:enter|type)\s+(?:your\s+|the\s+)?{CODE}(?=\s+(?:here|in (?:this|the) chat)\b)",
            clauses,
        )
    return code


def rule_request_types(message):
    """Report the request types already found by the deterministic message checks."""
    clauses = CLAUSE_BREAK.split(message)
    kinds = []
    recipients = payment_recipients(message, clauses)
    if first_active_match(PAYMENT_REQUEST, clauses) or any(r.source == "transfer" for r in recipients) or any(
        first_active_match(pattern, clauses) for pattern, _ in PAYMENT_RULES
    ):
        kinds.append("pay")
    if first_active_match(INSTALL_REQUEST, clauses) or first_active_match(OFF_STORE, clauses):
        kinds.append("install")
    if private_code_request(clauses):
        kinds.append("code")
    return kinds


def review_candidates(message):
    # The optional hint quotes a whole sentence. Skip one that could expose a secret.
    for part in re.split(rf"{SENTENCE_END}|[\n;]+", message, flags=re.IGNORECASE):
        sentence = part.strip()
        if not 8 <= len(sentence) <= 250 or re.search(r"[\x00-\x1f<>@=]", sentence):
            continue
        if re.match(
            r"(?:please\s+)?(?:never|do not|don[’']t|avoid)\b|"
            r"keep\b.*\b(?:private|secret|to yourself)\b",
            sentence,
            re.IGNORECASE,
        ):
            continue
        if secret := re.search(rf"{CODE}|{IDENTITY}", sentence, re.IGNORECASE):
            if re.search(r"\d|[\"“”:=]", sentence):
                continue
            after = sentence[secret.end():].lstrip()
            if after and not re.match(
                r"[.!?,]|(?:back|aloud|to|in|into|with|over|when|so|from|here|for|before|and)\b",
                after,
                re.IGNORECASE,
            ):
                continue
        yield {"sentence": sentence, "rules": rule_request_types(sentence)}


def analyze_offer(message):
    clauses = CLAUSE_BREAK.split(message)
    code = private_code_request(clauses)
    identity = first_active_match(REQUEST + rf"(?:{CODE}\s+(?:and|or)\s+(?:your\s+)?)?{IDENTITY}", clauses)
    recipients = payment_recipients(message, clauses)
    conflict = recipient_conflict(recipients)
    distinct_recipients = {}
    for recipient in recipients:
        distinct_recipients.setdefault(recipient.key, recipient.value)
    payment = next(
        (
            evidence_item(match[0], explanation)
            for pattern, explanation in PAYMENT_RULES
            if (match := first_active_match(pattern, clauses)) is not None
        ),
        None,
    )
    transfer_upi = next((r for r in recipients if r.kind == "upi" and r.source == "transfer"), None)
    if payment is None and transfer_upi:
        payment = evidence_item(transfer_upi.quote, "They give you a payment ID in the chat. Check who it belongs to.")
    app = first_active_match(OFF_STORE, clauses)
    install = first_active_match(INSTALL_REQUEST, clauses)
    returns = first_active_match(RETURNS, clauses)
    payment_context = bool(recipients or first_active_match(PAYMENT_REQUEST, clauses))
    first_check = "payment" if conflict or payment or (payment_context and not app) else "app"
    pairing = {recipient.kind for recipient in recipients}
    extra_guidance = []
    evidence = []
    if code:
        evidence.append(evidence_item(code[0], "They ask you to share a private code."))
    if conflict:
        first, second = conflict
        evidence.extend([
            evidence_item(first.quote, "The message gives this as a recipient."),
            evidence_item(second.quote, "The message also gives a different recipient of the same type."),
        ])
        if code:
            extra_guidance.append("Payment recipient unclear. Check both details with SEBI before paying.")
    elif payment:
        evidence.append(payment)
    if app:
        evidence.append(evidence_item(app[0], "They point you to an app outside the usual store or official listing."))
    if identity:
        evidence.append(evidence_item(identity[0], "They ask for an identity document or number."))
        if code or conflict or payment or app:
            extra_guidance.append(IDENTITY_ADVICE)
    if returns:
        evidence.append(evidence_item(returns[0], "Trading can lose money. A promise of certain returns is a warning sign."))
    if not conflict and "name" in pairing and pairing.intersection({"upi", "account"}):
        extra_guidance.append("Check that the name and payment details belong to the same recipient.")

    if code:
        heading, guidance = "Keep this code private", CODE_ADVICE
    elif conflict:
        heading = "Payment recipient unclear"
        guidance = "Pause the transfer and verify the recipient with SEBI."
    elif payment:
        heading, guidance = "Pause before paying", "Check the recipient with SEBI before you send money."
    elif app:
        heading, guidance = "Pause before installing", "Find the broker’s app through SEBI before you install anything."
    elif identity:
        heading, guidance = "Use the official service", IDENTITY_ADVICE
    elif returns:
        heading, guidance = "Pause before paying", "Check the offer through SEBI before you act on it."
    else:
        heading = "Verify independently"
        guidance = "Use SEBI to check the broker and any instructions before you act. A name in a message is only a claim."

    return {
        "heading": heading,
        "guidance": guidance,
        "extraGuidance": extra_guidance,
        "pause": bool(evidence),
        "evidence": evidence[:3],
        "firstCheck": first_check,
        "linksSecondary": bool(code or (identity and not (conflict or payment or app))),
        "fields": {
            "Claimed broker": claimed_broker(message, clauses),
            "App or install request": first_labelled_value(r"(?:trading )?app(?: name)?", message)
            or (install[0] if install else app[0] if app else None),
            "Payment recipient": "\n".join(distinct_recipients.values()) or None,
        },
    }
