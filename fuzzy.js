/**
 * fuzzy.js  (v4 – Georgian‑aware, lenient)
 *
 * Public API (unchanged):
 *   window.findClosestAnswer(userInput, allAnswers)
 *     -> { match:false }
 *     -> { match:true, answer, similarity, exact, converted?, alternatives }
 *     -> { match:false, close:true, answer, similarity, alternatives }  (did you mean…?)
 *
 * What's new vs v3 (and why "თამარი" now corrects to "თამარ მეფე"):
 *   1. Georgian case‑suffix stripping (ი / ის / მა / მი / ს) is applied
 *      before comparison.  "თამარი", "თამარის", "თამარს" all stem to
 *      "თამარ".
 *   2. Georgian prefix match: if every word of the input matches the
 *      corresponding leading word of a *longer* answer (with case
 *      tolerance and per‑word typo budget), the answer is accepted at
 *      ~0.82 similarity.  This is what lets "თამარი" → "თამარ მეფე".
 *   3. Single‑word case match: "თამარის" vs "თამარ" now scores 0.90
 *      instead of 0.
 *   4. Word‑coverage scoring no longer caps OSA at maxTypos while
 *      computing similarity.  The cap made unrelated words (e.g.
 *      "მეფე" vs "თამარის") look ~70 % similar — that was suppressing
 *      backward coverage and hiding exactly this case.
 *   5. Acceptance threshold lowered: any candidate whose best score
 *      is ≥ 0.55 for answers longer than 4 chars is accepted even if
 *      the strict typo budget would reject it.  "Close" (did‑you‑mean)
 *      threshold remains 0.45.
 *   6. Jaro‑Winkler kept for short strings; OSA still used for the
 *      typo budget; Latin → Georgian keyboard rescue kept.
 *
 * If you want it even more lenient, lower ACCEPT_THRESHOLD below
 * (0.50 ≈ one extra typo per word; 0.45 ≈ “anything remotely similar”).
 */

(function (root) {
    'use strict';

    // ---------------------------------------------------------------
    // Tunables
    // ---------------------------------------------------------------
    var ACCEPT_THRESHOLD = 0.55;   // best score at which a match is accepted
    var CLOSE_THRESHOLD  = 0.45;   // best score at which "did you mean…?" fires
    var PREFIX_SCORE     = 0.82;   // score awarded for a valid prefix completion
    var CASE_STRIP_SCORE = 0.90;   // score for a single-word case-stripped match

    // ---------------------------------------------------------------
    // 1. Normalisation
    // ---------------------------------------------------------------
    function normalize(s) {
        return String(s)
            .normalize('NFKD')
            .replace(/\p{M}+/gu, '')          // strip accents / combining marks
            .toLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, ' ') // punctuation -> space (any script)
            .trim()
            .replace(/\s+/g, ' ');
    }

    // Strip a leading English "the " and a trailing Latin "s" (no-op for Georgian)
    function trimArticlesAndPlural(norm) {
        var s = norm;
        if (s.startsWith('the ')) s = s.slice(4);
        if (s.length > 1 && s.endsWith('s')) s = s.slice(0, -1);
        return s.trim();
    }

    // ---------------------------------------------------------------
    // 2. Georgian case-suffix stripping (comparison only – never displayed)
    //    Order matters: longer suffixes first so "ის" wins over "ს".
    // ---------------------------------------------------------------
    var GEORGIAN_CASE_SUFFIXES = ['ის', 'მა', 'მი', 'ს', 'ი'];

    function stripGeorgianCase(word) {
        for (var i = 0; i < GEORGIAN_CASE_SUFFIXES.length; i++) {
            var suf = GEORGIAN_CASE_SUFFIXES[i];
            // never strip a word down below 3 chars
            if (word.length > suf.length + 2 && word.endsWith(suf)) {
                return word.slice(0, -suf.length);
            }
        }
        return word;
    }

    // ---------------------------------------------------------------
    // 3. Georgian keyboard rescue
    // ---------------------------------------------------------------
    var LATIN_TO_GEORGIAN = {
        q: 'ქ', w: 'წ', e: 'ე', r: 'რ', t: 'ტ', y: 'ყ', u: 'უ', i: 'ი', o: 'ო', p: 'პ',
        a: 'ა', s: 'ს', d: 'დ', f: 'ფ', g: 'გ', h: 'ჰ', j: 'ჯ', k: 'კ', l: 'ლ',
        z: 'ზ', x: 'ხ', c: 'ც', v: 'ვ', b: 'ბ', n: 'ნ', m: 'მ',
        W: 'ჭ', R: 'ღ', T: 'თ', S: 'შ', J: 'ჟ', Z: 'ძ', C: 'ჩ'
    };
    var HAS_LATIN = /[A-Za-z]/;
    var HAS_GEORGIAN = /[\u10A0-\u10FF]/;

    function latinToGeorgian(raw) {
        var out = '';
        for (var i = 0; i < raw.length; i++) {
            var ch = raw[i];
            if (LATIN_TO_GEORGIAN[ch]) out += LATIN_TO_GEORGIAN[ch];
            else if (LATIN_TO_GEORGIAN[ch.toLowerCase()]) out += LATIN_TO_GEORGIAN[ch.toLowerCase()];
            else out += ch;
        }
        return out;
    }

    // ---------------------------------------------------------------
    // 4. OSA (Damerau-Levenshtein with adjacent swaps)
    // ---------------------------------------------------------------
    function osa(a, b, cap) {
        var la = a.length, lb = b.length;
        if (a === b) return 0;
        if (Math.abs(la - lb) > cap) return cap + 1;
        if (!la) return lb;
        if (!lb) return la;

        var prev2 = new Array(lb + 1).fill(0);
        var prev = new Array(lb + 1);
        var cur  = new Array(lb + 1);
        for (var j = 0; j <= lb; j++) prev[j] = j;

        for (var i = 1; i <= la; i++) {
            cur[0] = i;
            var rowMin = cur[0];
            for (var j2 = 1; j2 <= lb; j2++) {
                var cost = a.charCodeAt(i - 1) === b.charCodeAt(j2 - 1) ? 0 : 1;
                var v = Math.min(prev[j2] + 1, cur[j2 - 1] + 1, prev[j2 - 1] + cost);
                if (i > 1 && j2 > 1 &&
                    a.charCodeAt(i - 1) === b.charCodeAt(j2 - 2) &&
                    a.charCodeAt(i - 2) === b.charCodeAt(j2 - 1)) {
                    v = Math.min(v, prev2[j2 - 2] + 1);
                }
                cur[j2] = v;
                if (v < rowMin) rowMin = v;
            }
            if (rowMin > cap) return cap + 1;
            var t = prev2; prev2 = prev; prev = cur; cur = t;
        }
        return prev[lb];
    }

    // ---------------------------------------------------------------
    // 5. Jaro-Winkler (short strings)
    // ---------------------------------------------------------------
    function jaroWinkler(s1, s2) {
        if (s1 === s2) return 1.0;
        var len1 = s1.length, len2 = s2.length;
        if (len1 === 0 || len2 === 0) return 0.0;

        var matchWindow = Math.floor(Math.max(len1, len2) / 2) - 1;
        var s1Matches = new Array(len1).fill(false);
        var s2Matches = new Array(len2).fill(false);
        var matches = 0;

        for (var i = 0; i < len1; i++) {
            var start = Math.max(0, i - matchWindow);
            var end   = Math.min(i + matchWindow + 1, len2);
            for (var j = start; j < end; j++) {
                if (s2Matches[j] || s1[i] !== s2[j]) continue;
                s1Matches[i] = true;
                s2Matches[j] = true;
                matches++;
                break;
            }
        }
        if (matches === 0) return 0.0;

        var transpositions = 0, k = 0;
        for (var i2 = 0; i2 < len1; i2++) {
            if (!s1Matches[i2]) continue;
            while (!s2Matches[k]) k++;
            if (s1[i2] !== s2[k]) transpositions++;
            k++;
        }
        var jaro = (matches / len1 + matches / len2 + (matches - transpositions / 2) / matches) / 3;
        var prefix = 0;
        for (var p = 0; p < Math.min(4, len1, len2); p++) {
            if (s1[p] === s2[p]) prefix++;
            else break;
        }
        return jaro + prefix * 0.1 * (1 - jaro);
    }

    // ---------------------------------------------------------------
    // 6. Typo allowance (Krillion-style)
    // ---------------------------------------------------------------
    function maxTyposForLength(len) {
        if (len <= 4) return 0;
        if (len <= 8) return 1;
        return 2;
    }

    // ---------------------------------------------------------------
    // 7. Word coverage (order-independent).
    //    IMPORTANT: computes real OSA distance (no early-exit cap),
    //    otherwise unrelated words get artificially high similarity.
    // ---------------------------------------------------------------
    function coverageScore(inputTokens, answerTokens) {
        var covered = 0, total = 0;
        for (var i = 0; i < inputTokens.length; i++) {
            var it = inputTokens[i];
            total += it.length;
            var best = 0;
            for (var j = 0; j < answerTokens.length; j++) {
                var at = answerTokens[j];
                var cap = Math.max(it.length, at.length); // effectively no cap
                var dist = osa(it, at, cap);
                var sim = 1 - dist / Math.max(it.length, at.length, 1);
                if (sim > best) best = sim;
                if (best === 1) break;
            }
            covered += best * it.length;
        }
        return total ? covered / total : 0;
    }

    // ---------------------------------------------------------------
    // 8. Georgian prefix match: input words form a valid prefix of
    //    a *longer* answer, tolerating case suffixes and typos.
    //    "თამარი" / "თამარის" → ["თამარ"] vs ["თამარ","მეფე"]  → true.
    // ---------------------------------------------------------------
    function isGeorgianPrefixMatch(inputWords, answerWords) {
        if (inputWords.length === 0) return false;
        if (inputWords.length >= answerWords.length) return false;

        for (var i = 0; i < inputWords.length; i++) {
            var iw = inputWords[i];
            var aw = answerWords[i];
            if (!aw) return false;

            // exact
            if (iw === aw) continue;

            // exact after stripping case suffixes
            var iwStem = stripGeorgianCase(iw);
            var awStem = stripGeorgianCase(aw);
            if (iwStem === awStem) continue;

            // otherwise allow the per-word typo budget on the stems
            var maxTypos = maxTyposForLength(Math.max(iwStem.length, awStem.length));
            if (maxTypos === 0) return false;
            var dist = osa(iwStem, awStem, maxTypos + 1);
            if (dist > maxTypos) return false;
        }
        return true;
    }

    // ---------------------------------------------------------------
    // 9. Score one normalised input against one normalised answer
    // ---------------------------------------------------------------
    function scorePair(inputNorm, answerNorm) {
        var a = trimArticlesAndPlural(inputNorm);
        var b = trimArticlesAndPlural(answerNorm);
        if (a === b) return 1.0;

        var aWords = a.split(' ');
        var bWords = b.split(' ');

        // --- Georgian prefix completion (multi-word answers only) ---
        if (isGeorgianPrefixMatch(aWords, bWords)) {
            return PREFIX_SCORE;
        }

        // --- single-word case-stripped exact match ---
        if (aWords.length === 1 && bWords.length === 1) {
            var aStem = stripGeorgianCase(a);
            var bStem = stripGeorgianCase(b);
            if (aStem === bStem && aStem.length >= 2) {
                return CASE_STRIP_SCORE;
            }
        }

        // --- very short strings: Jaro-Winkler ---
        if (Math.max(a.length, b.length) <= 5) {
            var jw = jaroWinkler(a, b);
            var maxLen = Math.max(a.length, b.length);
            var budget = maxTyposForLength(maxLen);
            var dist0 = osa(a, b, budget + 1);
            if (dist0 <= budget) return Math.max(jw, 0.9);
            return jw;
        }

        // --- general OSA distance gated by typo budget ---
        var maxTypos = maxTyposForLength(Math.max(a.length, b.length));
        var dist = osa(a, b, maxTypos + 1);
        if (dist <= maxTypos) {
            return Math.max(0.0, 1 - dist / Math.max(a.length, b.length));
        }

        // --- word-order-independent coverage (multi-word) ---
        if (aWords.length > 1 || bWords.length > 1) {
            var forward  = coverageScore(aWords, bWords);
            var backward = coverageScore(bWords, aWords);
            var tok = Math.min(forward, backward);
            if (tok > 0.35) return tok * 0.97;
        }

        // --- ordinary prefix completion (long answers, same word) ---
        if (a.length >= 4 && b.length > a.length && b.startsWith(a)) {
            var ratio = a.length / b.length;
            if (ratio >= 0.5) return 0.45 + 0.35 * ratio;
        }

        return 0.0;
    }

    // ---------------------------------------------------------------
    // 10. Public API
    // ---------------------------------------------------------------
    function findClosestAnswer(userInput, allAnswers) {
        if (!userInput || !allAnswers || allAnswers.length === 0) return { match: false };

        var raw = String(userInput).trim();
        var normInput = normalize(raw);
        if (!normInput) return { match: false };

        // normalise answers once; keep first occurrence
        var entries = [];
        var seen = new Set();
        var anyGeorgian = false;
        for (var i = 0; i < allAnswers.length; i++) {
            var original = allAnswers[i];
            if (seen.has(original)) continue;
            seen.add(original);
            var n = normalize(original);
            if (!n) continue;
            if (HAS_GEORGIAN.test(n)) anyGeorgian = true;
            entries.push({ original: original, norm: n, index: i });
        }

        // --- 1) exact after normalisation + article/plural trimming ---
        for (var e = 0; e < entries.length; e++) {
            if (trimArticlesAndPlural(entries[e].norm) === trimArticlesAndPlural(normInput)) {
                return {
                    match: true,
                    answer: entries[e].original,
                    similarity: 1.0,
                    exact: true
                };
            }
        }

        // --- 2) variants (Latin → Georgian keyboard rescue) ---
        var variants = [{ text: normInput, converted: false }];
        if (anyGeorgian && HAS_LATIN.test(raw)) {
            var conv = normalize(latinToGeorgian(raw));
            if (conv && conv !== normInput) {
                variants.push({ text: conv, converted: true });
            }
        }

        // --- 3) score every candidate ---
        var scored = [];
        for (var k = 0; k < entries.length; k++) {
            var ent = entries[k];
            var bestScore = 0;
            var usedConverted = false;
            for (var v = 0; v < variants.length; v++) {
                var s = scorePair(variants[v].text, ent.norm);
                if (variants[v].converted && s >= 1) s = 0.99;
                if (s > bestScore) { bestScore = s; usedConverted = variants[v].converted; }
            }

            var trimmedAns = trimArticlesAndPlural(ent.norm);
            var trimmedInput = trimArticlesAndPlural(normInput);
            var maxTypos = maxTyposForLength(trimmedAns.length);

            // --- acceptance decision ---
            var accept = false;
            if (bestScore >= 1.0) {
                accept = true;
            } else if (trimmedAns.length <= 4) {
                // short answers must be exact
                accept = false;
            } else {
                // a) strict typo budget
                var dist = osa(trimmedInput, trimmedAns, maxTypos + 1);
                if (dist <= maxTypos) accept = true;

                // b) ordinary prefix completion
                if (!accept && trimmedAns.startsWith(trimmedInput)) {
                    var ratio = trimmedInput.length / trimmedAns.length;
                    if (ratio >= 0.5) accept = true;
                }

                // c) Georgian prefix completion (multi-word answer,
                //    input is a valid leading portion)
                if (!accept) {
                    var iw = trimmedInput.split(' ');
                    var aw = trimmedAns.split(' ');
                    if (isGeorgianPrefixMatch(iw, aw)) accept = true;
                }

                // d) threshold fallback (lenient)
                if (!accept && bestScore >= ACCEPT_THRESHOLD) accept = true;
            }

            if (accept) {
                scored.push({
                    answer: ent.original,
                    score: bestScore,
                    lenGap: Math.abs(ent.norm.length - normInput.length),
                    index: ent.index,
                    converted: usedConverted,
                    close: false
                });
            } else if (bestScore >= CLOSE_THRESHOLD) {
                scored.push({
                    answer: ent.original,
                    score: bestScore,
                    lenGap: Math.abs(ent.norm.length - normInput.length),
                    index: ent.index,
                    converted: usedConverted,
                    close: true
                });
            }
        }

        if (!scored.length) return { match: false };

        // best score first; ties → closer length → earlier in the list
        scored.sort(function (x, y) {
            return (y.score - x.score) ||
                   (x.lenGap - y.lenGap) ||
                   (x.index - y.index);
        });

        var top = scored[0];

        if (top.close) {
            return {
                match: false,
                close: true,
                answer: top.answer,
                similarity: top.score,
                alternatives: scored.slice(1, 4)
                    .filter(function (s) { return top.score - s.score <= 0.10; })
                    .map(function (s) { return { answer: s.answer, similarity: s.score, close: s.close }; })
            };
        }

        return {
            match: true,
            answer: top.answer,
            similarity: top.score,
            exact: false,
            converted: top.converted,
            alternatives: scored.slice(1, 4)
                .filter(function (s) { return top.score - s.score <= 0.08; })
                .map(function (s) { return { answer: s.answer, similarity: s.score }; })
        };
    }

    root.findClosestAnswer = findClosestAnswer;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { findClosestAnswer: findClosestAnswer, normalize: normalize };
    }
})(typeof window !== 'undefined' ? window : globalThis);
