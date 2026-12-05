let classifierLoad;

function modelFeatures(text, settings) {
  const words = (text.normalize(settings.normalization).toLowerCase()
    .match(new RegExp(settings.tokenPattern, "g")) || [])
    .map((word) => /^\d+$/.test(word) ? settings.numberToken : word);
  const features = new Set();
  for (const size of settings.wordNgrams) {
    for (let index = 0; index + size <= words.length; index++) {
      features.add("w" + size + ":" + words.slice(index, index + size).join(" "));
    }
  }
  for (const word of words) {
    const padded = settings.wordBoundary + word + settings.wordBoundary;
    for (const size of settings.charNgrams) {
      for (let index = 0; index + size <= padded.length; index++) {
        features.add("c" + size + ":" + padded.slice(index, index + size));
      }
    }
  }
  return features;
}

export function classifySentence(text, model) {
  const indices = [...modelFeatures(text, model.settings)]
    .filter((feature) => Object.hasOwn(model.vocabulary, feature))
    .map((feature) => model.vocabulary[feature]);
  const scores = model.weights.map((weights, label) =>
    indices.reduce((score, index) => score + weights[index], model.intercepts[label]));
  const peak = Math.max(...scores);
  const exponentials = scores.map((score) => Math.exp(score - peak));
  const total = exponentials.reduce((sum, score) => sum + score, 0);
  const probabilities = exponentials.map((score) => score / total);
  const label = model.classes[scores.indexOf(peak)];
  return { label, probabilities };
}

export function loadClassifier() {
  if (!classifierLoad) {
    classifierLoad = (async () => {
      const url = new URL("classifier.json", document.baseURI);
      const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error("Sentence model unavailable");
      const model = await response.json();
      if (model.version !== 1 || model.classes.join(",") !== "code,install,pay,routine") {
        throw new Error("Unsupported sentence model");
      }
      return model;
    })().catch((error) => {
      classifierLoad = null;
      throw error;
    });
  }
  return classifierLoad;
}

async function reviewSentence(candidates) {
  if (!candidates?.length) return null;
  const model = await loadClassifier();
  let strongest = null;
  for (const { sentence, rules } of candidates) {
    const { label, probabilities } = classifySentence(sentence, model);
    const [best, second] = probabilities.toSorted((first, next) => next - first);
    if (label !== "routine" && !rules.includes(label)
        && best >= model.settings.minimumProbability && best - second >= model.settings.minimumMargin
        && (!strongest || best > strongest.score)) {
      strongest = { sentence, label, score: best };
    }
  }
  return strongest;
}
