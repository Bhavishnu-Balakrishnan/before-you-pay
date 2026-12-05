"""Train the optional sentence classifier and export browser parity examples."""

import json
import re
import sys
import unicodedata
from pathlib import Path

from sklearn.feature_extraction import DictVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import precision_recall_fscore_support

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from analysis import review_candidates, rule_request_types


SETTINGS = {
    "normalization": "NFKC",
    "tokenPattern": "[a-z0-9]+",
    "numberToken": "number",
    "wordNgrams": [1, 2],
    "charNgrams": [3, 4],
    "wordBoundary": "_",
    "minimumProbability": 0.60,
    "minimumMargin": 0.18,
}
CATEGORIES = {"code", "install", "pay", "routine"}


def features(text):
    words = re.findall(SETTINGS["tokenPattern"], unicodedata.normalize("NFKC", text).lower())
    words = [SETTINGS["numberToken"] if word.isascii() and word.isdigit() else word for word in words]
    result = {}
    for size in SETTINGS["wordNgrams"]:
        for index in range(len(words) - size + 1):
            result[f"w{size}:" + " ".join(words[index:index + size])] = 1
    for word in words:
        padded = SETTINGS["wordBoundary"] + word + SETTINGS["wordBoundary"]
        for size in SETTINGS["charNgrams"]:
            for index in range(len(padded) - size + 1):
                result[f"c{size}:" + padded[index:index + size]] = 1
    return result


def corpus():
    rows = {"train": [], "test": []}
    scenarios = {}
    texts = set()
    for raw in (ROOT / "ml/scenarios.txt").read_text(encoding="utf-8").splitlines():
        if not raw.strip() or raw.startswith("#"):
            continue
        split, label, scenario, text = (part.strip() for part in raw.split("|", 3))
        if label not in CATEGORIES or split not in rows:
            raise ValueError(f"Unknown label or split for {scenario}")
        assignment = (split, label)
        if scenarios.setdefault(scenario, assignment) != assignment:
            raise ValueError(f"Scenario {scenario} crosses labels or splits")
        canonical = " ".join(text.lower().split())
        if canonical in texts:
            raise ValueError(f"Duplicate text in {scenario}")
        texts.add(canonical)
        rows[split].append((label, text))
    return rows, scenarios


def write_json(path, data):
    path.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=True) + "\n", encoding="utf-8")


def main():
    data, scenarios = corpus()
    train, test = data["train"], data["test"]
    vectorizer = DictVectorizer()
    train_matrix = vectorizer.fit_transform([features(text) for _, text in train])
    model = LogisticRegression(C=1.5, solver="lbfgs", max_iter=500, random_state=42)
    model.fit(train_matrix, [label for label, _ in train])
    classes = model.classes_.tolist()
    test_matrix = vectorizer.transform([features(text) for _, text in test])
    probabilities = model.predict_proba(test_matrix)
    predictions = model.predict(test_matrix)
    actual = [label for label, _ in test]
    precision, recall, _, support = precision_recall_fscore_support(actual, predictions, labels=classes, zero_division=0)
    coverage = {"request_sentences": 0, "found_by_rules": 0, "additional_correct": 0, "incorrect_extra_hints": 0}
    for (label, text), prediction, scores in zip(test, predictions, probabilities):
        rules = rule_request_types(text)
        if label != "routine":
            coverage["request_sentences"] += 1
            coverage["found_by_rules"] += int(label in rules)
        best, second = sorted(scores, reverse=True)[:2]
        hint = (
            prediction != "routine" and prediction not in rules
            and best >= SETTINGS["minimumProbability"] and best - second >= SETTINGS["minimumMargin"]
            and any(candidate["sentence"] == text for candidate in review_candidates(text))
        )
        if hint:
            coverage["additional_correct" if prediction == label else "incorrect_extra_hints"] += 1
    write_json(ROOT / "classifier.json", {
        "version": 1,
        "settings": SETTINGS,
        "classes": classes,
        "vocabulary": vectorizer.vocabulary_,
        "weights": model.coef_.round(10).tolist(),
        "intercepts": model.intercept_.round(10).tolist(),
    })
    parity_text = [text for _, text in test[::3]] + [
        "Ｐａｙ INR ４５６ for the form.",
        "Never share your OTP or PIN.",
        "Unclear message fragment…",
        "…",
    ]
    parity_matrix = vectorizer.transform([features(text) for text in parity_text])
    parity = [
        {"text": text, "label": label, "probabilities": scores.round(10).tolist()}
        for text, label, scores in zip(parity_text, model.predict(parity_matrix), model.predict_proba(parity_matrix))
    ]
    write_json(ROOT / "tests/classifier-parity.json", parity)
    report = {
        "training_sentences": len(train),
        "training_scenarios": sum(split == "train" for split, _ in scenarios.values()),
        "test_sentences": len(test),
        "test_scenarios": sum(split == "test" for split, _ in scenarios.values()),
        "categories": {
            label: {"precision": round(p, 3), "recall": round(r, 3), "examples": int(n)}
            for label, p, r, n in zip(classes, precision, recall, support)
        },
        "coverage": coverage,
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
