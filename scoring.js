(function (global) {
  "use strict";

  const STOP_WORDS = new Set(`
    a about above after again against all am an and any are aren't as at be because been before being below between both but by can't cannot could couldn't did didn't do does doesn't doing don't down during each few for from further had hadn't has hasn't have haven't having he he'd he'll he's her here here's hers herself him himself his how how's i i'd i'll i'm i've if in into is isn't it it's its itself let's me more most mustn't my myself no nor not of off on once only or other ought our ours ourselves out over own same shan't she she'd she'll she's should shouldn't so some such than that that's the their theirs them themselves then there there's these they they'd they'll they're they've this those through to too under until up very was wasn't we we'd we'll we're we've were weren't what what's when when's where where's which while who who's whom why why's with won't would wouldn't you you'd you'll you're you've your yours yourself yourselves
    also really actually just quite thing things got get goes going know think believe feel says said people person someone somebody everybody everyone
  `.trim().split(/\s+/));

  const ALIAS_GROUPS = {
    ai: ["ai", "artificial", "intelligence", "algorithm", "algorithms", "automation", "automated", "robot", "robots", "machine", "machines", "chatgpt", "model", "models"],
    regulation: ["regulation", "regulate", "regulated", "regulatory", "rule", "rules", "law", "laws", "policy", "policies", "oversight", "governance", "govern", "governed", "control", "controls", "standard", "standards"],
    economy: ["economy", "economic", "economically", "growth", "business", "businesses", "finance", "financial", "market", "markets", "profit", "profits", "trade", "tax", "taxes", "investment", "invest"],
    education: ["education", "educational", "school", "schools", "university", "universities", "college", "colleges", "study", "studying", "learn", "learning", "student", "students", "teacher", "teachers", "teach", "teaching", "classroom", "classrooms", "curriculum"],
    social: ["social", "media", "online", "internet", "platform", "platforms", "digital", "network", "networks", "website", "websites"],
    environment: ["environment", "environmental", "climate", "nature", "natural", "earth", "planet", "ecosystem", "ecosystems", "pollution", "pollute", "sustainable", "sustainability", "green", "carbon", "emissions", "renewable", "energy"],
    health: ["health", "healthy", "medical", "medicine", "illness", "disease", "diseases", "mental", "wellbeing", "hospital", "doctor", "doctors", "treatment", "therapy"],
    government: ["government", "governments", "state", "states", "public", "authorities", "officials", "official", "country", "countries", "nation", "nations", "national", "international", "society", "community", "communities"],
    fairness: ["fair", "fairness", "equal", "equality", "inequality", "justice", "unjust", "opportunity", "opportunities", "rights", "discrimination", "advantage", "disadvantage"],
    freedom: ["freedom", "free", "liberty", "autonomy", "choice", "choices", "control", "privacy", "private"],
    culture: ["culture", "cultural", "tradition", "traditional", "heritage", "history", "historical", "identity", "language", "literature", "art", "arts", "music", "values", "religion", "religious"],
    risk: ["safety", "safe", "risk", "risks", "danger", "dangerous", "harm", "harmful", "damage", "protection", "protect", "threat", "threats"],
    work: ["work", "working", "job", "jobs", "employment", "employ", "career", "careers", "occupation", "professional", "labour", "labor", "worker", "workers", "company", "companies"],
    money: ["money", "income", "wage", "wages", "salary", "tax", "taxes", "finance", "cost", "costs", "price", "prices", "pay", "wealth", "poor", "poverty"],
    data: ["data", "information", "privacy", "private", "surveillance", "security", "secure", "confidential", "personal"],
    media: ["media", "news", "press", "journalism", "journalist", "content", "information", "platform", "platforms", "internet"],
    reason: ["because", "reason", "reasons", "therefore", "so", "since", "why", "cause", "causes", "result", "consequence", "consequences"],
    example: ["example", "examples", "instance", "case", "illustration", "such"],
    balanced: ["balanced", "balance", "compromise", "middle", "both", "neither", "however", "although", "admittedly", "whereas"],
    future: ["future", "will", "tomorrow", "next", "years", "long", "short", "eventually", "ultimately"]
  };

  const ALIAS_LOOKUP = {};
  Object.entries(ALIAS_GROUPS).forEach(([canonical, words]) => {
    words.forEach((word) => {
      word.toLowerCase().split(/\s+/).forEach((part) => { ALIAS_LOOKUP[part] = canonical; });
    });
  });

  const HESITATION_PATTERNS = [
    { label: "um", re: /\b(?:um+|uhm+|mm+|hmm+)\b/gi },
    { label: "uh", re: /\b(?:uh+|ah+|er+|erm+)\b/gi },
    { label: "you know", re: /\byou know\b/gi },
    { label: "I mean", re: /\bi mean\b/gi },
    { label: "sort of", re: /\bsort of\b/gi },
    { label: "kind of", re: /\bkind of\b/gi }
  ];

  const GRAMMAR_PATTERNS = [
    { category: "subject–verb agreement", re: /\b(?:he|she|it)\s+(?:don't|do not|are)\b/gi },
    { category: "subject–verb agreement", re: /\b(?:I|we|you|they)\s+is\b/gi },
    { category: "subject–verb agreement", re: /\b(?:people|students|children|teachers|parents|workers)\s+is\b/gi },
    { category: "subject–verb agreement", re: /\b(?:I|he|she|it)\s+(?:have|has)\s+(?:went|did|saw|ate|took|wrote|spoke)\b/gi },
    { category: "subject–verb agreement", re: /\bthere\s+(?:is|was)\s+(?:many|several|two|three|four|five|some|a lot of)\b/gi },
    { category: "article", re: /\ba\s+(?:apple|hour|honest|umbrella|idea|example|interesting|important|environmental|economic|easy|English|open|old)\b/gi },
    { category: "article", re: /\ban\s+(?:book|car|house|student|teacher|problem|reason|country|city|job|person)\b/gi },
    { category: "plural form", re: /\b(?:informations|advices|equipments|furnitures|knowledges|peoples)\b/gi },
    { category: "plural form", re: /\bone\s+of\s+the\s+(?:student|teacher|reason|problem|factor|country|city|job|thing|person)\b/gi },
    { category: "comparative", re: /\b(?:more|most)\s+(?:better|worse|easier|faster|bigger|smaller|more)\b/gi },
    { category: "verb form", re: /\b(?:can|could|should|would|will)\s+able\s+to\b/gi },
    { category: "verb form", re: /\b(?:didn't|did not)\s+(?:went|came|saw|ate|took|wrote)\b/gi },
    { category: "verb form", re: /\bI\s+am\s+agree\b/gi },
    { category: "verb form", re: /\bI\s+very\s+like\b/gi },
    { category: "preposition", re: /\b(?:discuss|explain|describe)\s+about\b/gi },
    { category: "preposition", re: /\bin\s+nowadays\b/gi },
    { category: "word choice", re: /\bmost\s+of\s+people\b/gi }
  ];

  const ADVANCED_WORDS = new Set(`
    significant substantial crucial beneficial detrimental moreover however therefore consequently furthermore inevitably fundamentally sustainable efficient effective ethical economic social political cultural individual community opportunity challenge perspective approach strategy consequence advantage disadvantage evidence argument reasonable balanced practical responsible essential widespread regulate regulation support protect improve reduce increase maintain develop provide require
  `.trim().split(/\s+/));

  function clamp(value, min, max) { return Math.max(min, Math.min(max, Number(value) || 0)); }
  function tokenize(text) { return (String(text || "").toLowerCase().replace(/[’‘]/g, "'").match(/[a-z]+(?:'[a-z]+)?/g) || []); }
  function isContentWord(word) { return word.length > 2 && !STOP_WORDS.has(word) && !/^\d+$/.test(word); }
  function keyFor(word) { return word.replace(/'s$/, "").replace(/'/, "").slice(0, 5); }
  function keysForText(text) {
    const result = new Set();
    tokenize(text).filter(isContentWord).forEach((word) => {
      result.add(keyFor(word));
      const alias = ALIAS_LOOKUP[word];
      if (alias) result.add("alias:" + alias);
    });
    return result;
  }
  function coverageOfPoint(point, transcriptKeys) {
    const pointTokens = tokenize(point).filter(isContentWord);
    if (!pointTokens.length) return 0;
    const keys = new Set();
    pointTokens.forEach((word) => { keys.add(keyFor(word)); const alias = ALIAS_LOOKUP[word]; if (alias) keys.add("alias:" + alias); });
    if (!keys.size) return 0;
    let hits = 0;
    keys.forEach((key) => { if (transcriptKeys.has(key)) hits += 1; });
    return clamp(hits / keys.size, 0, 1);
  }
  function countMatches(text, regex) {
    const source = String(regex).slice(1, String(regex).lastIndexOf("/"));
    const flags = String(regex).slice(String(regex).lastIndexOf("/") + 1).replace("g", "");
    return (String(text || "").match(new RegExp(source, flags + "g")) || []).length;
  }
  function countHesitations(text) {
    const details = {};
    let total = 0;
    HESITATION_PATTERNS.forEach((item) => {
      const n = countMatches(text, item.re);
      if (n) { details[item.label] = n; total += n; }
    });
    return { total, details };
  }
  function splitSentences(text) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) return [];
    let sentences = clean.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
    if (sentences.length <= 1) {
      sentences = clean.split(/\s+(?=(?:and then|but|so|because|although|though|however|which|while|when)\b)/i).map((s) => s.trim()).filter((s) => s.split(/\s+/).length > 3);
    }
    return sentences.length ? sentences : [clean];
  }
  function standardDeviation(values) {
    if (!values.length) return 0;
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    return Math.sqrt(values.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / values.length);
  }
  function percent(part, whole) { return whole ? (part / whole) * 100 : 0; }

  function topicCoverage(question, transcript) {
    const textKeys = keysForText(transcript);
    const points = Array.isArray(question.points) ? question.points : [];
    const position = points.find((p) => /^Position/i.test(p)) || "";
    const reasons = points.filter((p) => /^Reason/i.test(p));
    const pos = position ? coverageOfPoint(position, textKeys) : 0;
    const reasonValues = reasons.map((reason) => coverageOfPoint(reason, textKeys));
    const reasonAverage = reasonValues.length ? reasonValues.reduce((a, b) => a + b, 0) / reasonValues.length : 0;
    return { coverage: reasons.length ? 0.2 * pos + 0.8 * reasonAverage : pos, position: pos, reasons: reasonValues };
  }

  function analyseGrammar(text, words) {
    const lower = String(text || "").toLowerCase();
    const sentences = splitSentences(text);
    const lengths = sentences.map((s) => tokenize(s).length).filter((n) => n > 0);
    const sentenceCount = Math.max(1, lengths.length);
    const averageLength = lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : 0;
    const clauses = lower.match(/\b(?:because|although|though|while|whereas|if|unless|when|whenever|which|who|whose|since|so that|even though|not only|in order to|as long as)\b/g) || [];
    const transitions = lower.match(/\b(?:however|therefore|moreover|in addition|on the other hand|for example|for instance|overall|to sum up|firstly|secondly|finally)\b/g) || [];
    const errorGroups = [];
    let errorCount = 0;
    GRAMMAR_PATTERNS.forEach((pattern) => {
      const n = countMatches(lower, pattern.re);
      if (n) { errorGroups.push({ category: pattern.category, count: n }); errorCount += n; }
    });
    const categories = [...new Set(errorGroups.map((g) => g.category))];
    const content = tokenize(text).filter(isContentWord);
    const lexicalDiversity = content.length ? new Set(content.map(keyFor)).size / content.length : 0;
    const clauseScore = clamp(clauses.length / Math.max(1, words.length / 28), 0, 1);
    const transitionScore = clamp(transitions.length / Math.max(1, words.length / 50), 0, 1);
    const variety = averageLength > 0 ? standardDeviation(lengths) / averageLength : 0;
    const varietyScore = clamp(variety / 0.55, 0, 1);
    const errorRate = words.length ? (errorCount / words.length) * 100 : 0;
    const errorPenalty = Math.min(3.2, errorRate * 0.9);
    const lexicalScore = clamp((lexicalDiversity - 0.3) / 0.3, 0, 1);
    return { sentenceCount, averageLength, clauseCount: clauses.length, transitionCount: transitions.length, clauseScore, transitionScore, varietyScore, lexicalDiversity, errorCount, errorRate, errorGroups, categories, errorPenalty, lexicalScore };
  }

  function scoreFluency(question, transcript, words, meta) {
    const duration = clamp(meta.durationSeconds || 120, 1, 600);
    const wpm = (words.length / duration) * 60;
    const hesitations = countHesitations(transcript);
    const hesitationRate = percent(hesitations.total, words.length);
    const speechRatio = meta.speechRatio == null ? clamp(wpm / 150, 0.3, 1) : clamp(meta.speechRatio, 0, 1);
    const longPauses = Math.max(0, Number(meta.longPauses) || 0);
    const topic = topicCoverage(question, transcript);
    const lower = String(transcript || "").toLowerCase();
    const markers = (lower.match(/\b(?:first|firstly|second|secondly|because|so|however|but|although|for example|for instance|in addition|on the other hand|overall|to sum up|in conclusion|therefore|as a result|which means|in other words)\b/g) || []).length;
    const markerRate = words.length ? (markers / words.length) * 100 : 0;
    const coherenceScore = clamp(0.6 * clamp(markerRate / 4, 0, 1) + 0.4 * topic.coverage, 0, 1);
    let rateScore;
    if (wpm < 60) rateScore = 0.25;
    else if (wpm < 80) rateScore = 0.45;
    else if (wpm < 95) rateScore = 0.65;
    else if (wpm < 110) rateScore = 0.8;
    else if (wpm <= 170) rateScore = 1;
    else if (wpm <= 190) rateScore = 0.75;
    else rateScore = 0.5;
    const pauseScore = clamp(1 - Math.max(0, longPauses - 1) * 0.15, 0.2, 1);
    const hesitationScore = clamp(1 - Math.max(0, hesitationRate - 1) / 6, 0.15, 1);
    const lengthScore = clamp((words.length - 80) / 100, 0, 1);
    let score = 2.4 + 2.2 * rateScore + 1.6 * speechRatio + 1.0 * pauseScore + 1.0 * hesitationScore + 1.1 * coherenceScore + 0.7 * lengthScore;
    if (words.length < 60) score = Math.min(score, 4.0);
    else if (words.length < 100) score = Math.min(score, 5.5);
    else if (wpm < 80) score = Math.min(score, 6.0);
    else if (wpm < 95) score = Math.min(score, 6.5);
    else if (wpm < 110) score = Math.min(score, 7.0);
    else if (wpm > 190) score = Math.min(score, 6.5);
    if (speechRatio < 0.45 && wpm < 95) score = Math.min(score, 5.5);
    if (longPauses > 6) score = Math.min(score, 5.5);
    if (hesitationRate > 8) score = Math.min(score, 6.0);
    if (words.length === 0) score = 0;
    return {
      score: clamp(score, 0, 9),
      wpm,
      speechRatio,
      longPauses,
      hesitations,
      hesitationRate,
      rateScore,
      pauseScore,
      hesitationScore,
      coherenceScore,
      markerRate,
      topicCoverage: topic.coverage
    };
  }

  function scoreLexical(question, transcript, words) {
    const content = tokenize(transcript).filter(isContentWord);
    const unique = new Set(content.map(keyFor));
    const ttr = content.length ? unique.size / content.length : 0;
    const rangeScore = clamp((ttr - 0.38) / 0.32, 0, 1);
    const longWords = words.filter((w) => w.length >= 8).length;
    const longRatio = words.length ? longWords / words.length : 0;
    const longScore = clamp((longRatio - 0.08) / 0.17, 0, 1);
    const topic = topicCoverage(question, transcript);
    const advanced = tokenize(transcript).filter((w) => ADVANCED_WORDS.has(w)).length;
    const advancedDensity = words.length ? (advanced / words.length) * 100 : 0;
    const advancedScore = clamp(advancedDensity / 4, 0, 1);
    const frequencies = {};
    content.forEach((w) => { const k = keyFor(w); frequencies[k] = (frequencies[k] || 0) + 1; });
    const topShare = content.length ? Math.max(...Object.values(frequencies)) / content.length : 0;
    const repetitionScore = clamp(1 - Math.max(0, topShare - 0.06) / 0.14, 0, 1);
    let score = 2.6 + 1.6 * rangeScore + 1.2 * longScore + 1.2 * topic.coverage + 0.8 * advancedScore + 0.5 * repetitionScore;
    if (words.length < 60) score = Math.min(score, 4.5);
    else if (words.length < 100) score = Math.min(score, 5.5);
    else if (unique.size < 80) score = Math.min(score, 6.0);
    else if (unique.size < 120) score = Math.min(score, 6.5);
    if (words.length === 0) score = 0;
    return { score: clamp(score, 0, 9), ttr, rangeScore, longRatio, longScore, topicCoverage: topic.coverage, advancedDensity, advancedScore, uniqueContent: unique.size, repetitionScore };
  }

  function scoreGrammar(text, words) {
    if (!words.length) return { score: 0, detail: { errorCount: 0, categories: [], clauseScore: 0, varietyScore: 0, transitionScore: 0, lexicalScore: 0, errorRate: 0 } };
    const detail = analyseGrammar(text, words);
    let score = 4.6 + 1.4 * detail.clauseScore + 0.8 * detail.varietyScore + 0.7 * detail.transitionScore + 0.6 * detail.lexicalScore - detail.errorPenalty;
    if (words.length < 60) score = Math.min(score, 4.5);
    else if (words.length < 100) score = Math.min(score, 5.5);
    return { score: clamp(score, 0, 9), detail };
  }

  function scorePronunciation(transcript, words, meta) {
    if (!words.length) return { score: 0, detail: { confidence: meta.confidence, clarity: meta.clarity, rateClarity: 0, speechRatio: 0 } };
    const confidence = meta.confidence == null ? null : clamp(meta.confidence, 0, 1);
    const confidenceValue = confidence == null ? 0.65 : confidence;
    const snr = meta.snrDb == null ? 18 : clamp(meta.snrDb, 0, 45);
    let clarity = clamp((snr - 4) / 24, 0, 1);
    if (meta.clarity != null) clarity = clamp(meta.clarity, 0, 1);
    const speechRatio = meta.speechRatio == null ? 0.7 : clamp(meta.speechRatio, 0, 1);
    const wpm = (words.length / clamp(meta.durationSeconds || 120, 1, 600)) * 60;
    let rateClarity = 1;
    if (wpm < 70) rateClarity = clamp(wpm / 70, 0.2, 1);
    else if (wpm > 185) rateClarity = clamp(1 - (wpm - 185) / 80, 0.3, 1);
    const score = 2.0 + 3.8 * confidenceValue + 2.0 * clarity + 0.8 * rateClarity + 0.4 * speechRatio;
    return { score: clamp(score, 0, 9), detail: { confidence, confidenceValue, clarity, rateClarity, speechRatio, snrDb: snr } };
  }

  function roundHalf(value) { return Math.round(clamp(value, 0, 9) * 2) / 2; }
  function bandLabel(value) {
    if (value >= 8.5) return "Very good";
    if (value >= 7.5) return "Good";
    if (value >= 6.5) return "Competent";
    if (value >= 5.5) return "Modest";
    if (value >= 4.5) return "Limited";
    if (value >= 3.5) return "Extremely limited";
    return value > 0 ? "Insufficient" : "No response";
  }
  function pluralise(count, singular, plural) { return count + ' ' + (count === 1 ? singular : (plural || singular + 's')); }

  function score(question, transcript, meta) {
    meta = meta || {};
    const text = String(transcript || "").trim();
    const words = tokenize(text);
    const fluency = scoreFluency(question, text, words, meta);
    const lexical = scoreLexical(question, text, words);
    const grammar = scoreGrammar(text, words);
    const pronunciation = scorePronunciation(text, words, meta);

    const raw = { fluency: fluency.score, lexical: lexical.score, grammar: grammar.score, pronunciation: pronunciation.score };
    const bands = {
      fluency: roundHalf(raw.fluency),
      lexical: roundHalf(raw.lexical),
      grammar: roundHalf(raw.grammar),
      pronunciation: roundHalf(raw.pronunciation)
    };
    let overall = words.length ? roundHalf((bands.fluency + bands.lexical + bands.grammar + bands.pronunciation) / 4) : 0;
    if (words.length > 0 && words.length < 15) overall = Math.min(overall, 3.0);
    const order = ["fluency", "lexical", "grammar", "pronunciation"];
    const names = {
      fluency: "Fluency & Coherence",
      lexical: "Lexical Resource",
      grammar: "Grammatical Range & Accuracy",
      pronunciation: "Pronunciation"
    };
    const sorted = order.slice().sort((a, b) => bands[b] - bands[a]);
    const strongest = sorted[0];
    const weakest = sorted[sorted.length - 1];
    const summary = words.length < 15
      ? "Not enough speech was captured to estimate an IELTS band reliably."
      : "This estimate is strongest in " + names[strongest].toLowerCase() + ". The next improvement priority is " + names[weakest].toLowerCase() + ".";

    const comments = {
      fluency: words.length < 18
        ? "There was not enough speech to assess fluency."
        : "You spoke at about " + Math.round(fluency.wpm) + " words per minute, with " + pluralise(fluency.hesitations.total, "hesitation marker") + " and " + pluralise(fluency.longPauses, "long pause") + ". " + (fluency.hesitations.total === 0 ? "No notable hesitation markers were detected." : (fluency.hesitationRate > 6 ? "Reduce “um”, “ah” and “you know” to sound more fluent." : "A few hesitation markers appeared; keep them under control.")),
      lexical: words.length < 18
        ? "There was not enough speech to assess vocabulary."
        : "You used " + lexical.uniqueContent + " different content words. " + (lexical.ttr < 0.45 ? "Try to vary your vocabulary instead of repeating the same words." : "Your vocabulary range was adequate; use more precise topic words where possible."),
      grammar: words.length < 18
        ? "There was not enough speech to assess grammar."
        : (grammar.detail.errorCount === 0 ? "No clear grammar error pattern was detected in the transcript. " : "Possible " + grammar.detail.categories.slice(0, 3).join(", ") + " errors were detected. ") + (grammar.detail.clauseScore < 0.42 ? "Add more complex sentences with “although”, “because”, “which” or “if”." : "You used a reasonable range of complex structures."),
      pronunciation: words.length < 18
        ? "There was not enough speech to assess pronunciation."
        : (pronunciation.detail.confidence == null ? "The browser did not return word-confidence data, so this estimate relies on audio clarity and recognisability. " : "Word recognition confidence was " + Math.round(pronunciation.detail.confidence * 100) + "%. ") + (pronunciation.detail.clarity < 0.55 ? "Audio clarity reduced the estimate; check microphone distance and background noise. " : "Speech was generally clear. ") + "Accent is not graded; intelligibility is."
    };

    return {
      overall,
      overallRaw: (raw.fluency + raw.lexical + raw.grammar + raw.pronunciation) / 4,
      bands,
      raw,
      dimensions: {
        fluency: { raw: raw.fluency, band: bands.fluency, label: names.fluency, comment: comments.fluency, detail: fluency },
        lexical: { raw: raw.lexical, band: bands.lexical, label: names.lexical, comment: comments.lexical, detail: lexical },
        grammar: { raw: raw.grammar, band: bands.grammar, label: names.grammar, comment: comments.grammar, detail: grammar.detail },
        pronunciation: { raw: raw.pronunciation, band: bands.pronunciation, label: names.pronunciation, comment: comments.pronunciation, detail: pronunciation.detail }
      },
      summary,
      strongest,
      weakest,
      metrics: {
        words: words.length,
        characters: text.length,
        wpm: fluency.wpm,
        speechRatio: fluency.speechRatio,
        hesitations: fluency.hesitations.total,
        hesitationRate: fluency.hesitationRate,
        longPauses: fluency.longPauses,
        topicCoverage: lexical.topicCoverage,
        confidence: pronunciation.detail.confidence,
        clarity: pronunciation.detail.clarity,
        snrDb: pronunciation.detail.snrDb,
        errorCount: grammar.detail.errorCount,
        uniqueContent: lexical.uniqueContent
      },
      bandLabel: bandLabel(overall),
      words,
      meta
    };
  }

  const api = { score, tokenize, roundHalf, bandLabel, countHesitations };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.ScoreEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
