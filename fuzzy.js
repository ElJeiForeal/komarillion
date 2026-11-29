/**
 * fuzzy.js  (v3 – Krillion‑style lenient matching)
 *
 * Public API (unchanged):
 *   window.findClosestAnswer(userInput, allAnswers)
 *     -> { match:false }
 *     -> { match:true, answer, similarity, exact, close?, alternatives }
 *
 * Improvements over v2:
 *   1. Jaro‑Winkler score for short strings (≤5 chars) — the metric
 *      recommended for names/short answers on the web[reference:3].
 *   2. Length‑aware typo allowance directly modelled on Krillion:
 *        ≤4 chars  -> 0 typos (must be exact after normalisation)
 *        5–8 chars -> 1 typo
 *        ≥9 chars  -> 2 typos
 *      This replaces the old percentage‑only threshold.
 *   3. Leading "The" and trailing "s" are stripped before comparison
 *      (Krillion does the same)[reference:4].
 *   4. Word‑order‑independent token score, plus a dedicated
 *      prefix‑completion path for long answers.
 *   5. A `close` flag is set when the best score is ≥0.45 but below
 *      the accept threshold, so the UI can show “Did you mean…?”.
 *   6. Thresholds are now based on *edit distance* rather than a fixed
 *      similarity percentage, which maps more naturally to the
 *      “N typos allowed” rule.
 *
 * The algorithm still normalises accents, punctuation and case, and
 * still rescues Georgian typed on a Latin keyboard.
 */

(function (root) {
    'use strict';

    // ---------------------------------------------------------------
    // 1. Normalisation (same as v2)
    // ---------------------------------------------------------------
    function normalize(s) {
        return String(s)
            .normalize('NFKD')
            .replace(/\p{M}+/gu, '')          // strip accents / combining marks
            .toLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, ' ') // punctuation -> space
            .trim()
            .replace(/\s+/g, ' ');
    }

    // Strip a leading "the " and a trailing "s" (Krillion does this)
    function trimArticlesAndPlural(norm) {
        let s = norm;
        if (s.startsWith('the ')) s = s.slice(4);
        if (s.endsWith('s') && s.length > 1) s = s.slice(0, -1);
        return s.trim();
    }

    // ---------------------------------------------------------------
    // 2. Georgian keyboard rescue (same as v2)
    // ---------------------------------------------------------------
    const LATIN_TO_GEORGIAN = {
        q: 'ქ', w: 'წ', e: 'ე', r: 'რ', t: 'ტ', y: 'ყ', u: 'უ', i: 'ი', o: 'ო', p: 'პ',
        a: 'ა', s: 'ს', d: 'დ', f: 'ფ', g: 'გ', h: 'ჰ', j: 'ჯ', k: 'კ', l: 'ლ',
        z: 'ზ', x: 'ხ', c: 'ც', v: 'ვ', b: 'ბ', n: 'ნ', m: 'მ',
        W: 'ჭ', R: 'ღ', T: 'თ', S: 'შ', J: 'ჟ', Z: 'ძ', C: 'ჩ'
    };
    const HAS_LATIN = /[A-Za-z]/;
    const HAS_GEORGIAN = /[\u10A0-\u10FF]/;

    function latinToGeorgian(raw) {
        let out = '';
        for (const ch of raw) {
            if (LATIN_TO_GEORGIAN[ch]) out += LATIN_TO_GEORGIAN[ch];
            else if (LATIN_TO_GEORGIAN[ch.toLowerCase()]) out += LATIN_TO_GEORGIAN[ch.toLowerCase()];
            else out += ch;
        }
        return out;
    }

    // ---------------------------------------------------------------
    // 3. OSA (Damerau‑Levenshtein with adjacent transpositions)
    // ---------------------------------------------------------------
    function osa(a, b, cap) {
        const la = a.length, lb = b.length;
        if (a === b) return 0;
        if (Math.abs(la - lb) > cap) return cap + 1;
        if (!la) return lb;
        if (!lb) return la;

        let prev2 = new Array(lb + 1).fill(0);
        let prev = new Array(lb + 1);
        let cur  = new Array(lb + 1);
        for (let j = 0; j <= lb; j++) prev[j] = j;

        for (let i = 1; i <= la; i++) {
            cur[0] = i;
            let rowMin = cur[0];
            for (let j = 1; j <= lb; j++) {
                const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
                let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
                if (i > 1 && j > 1 &&
                    a.charCodeAt(i - 1) === b.charCodeAt(j - 2) &&
                    a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
                    v = Math.min(v, prev2[j - 2] + 1);
                }
                cur[j] = v;
                if (v < rowMin) rowMin = v;
            }
            if (rowMin > cap) return cap + 1;
            const t = prev2; prev2 = prev; prev = cur; cur = t;
        }
        return prev[lb];
    }

    // ---------------------------------------------------------------
    // 4. Jaro‑Winkler similarity (for very short strings)
    // ---------------------------------------------------------------
    function jaroWinkler(s1, s2) {
        if (s1 === s2) return 1.0;
        const len1 = s1.length, len2 = s2.length;
        if (len1 === 0 || len2 === 0) return 0.0;

        const matchWindow = Math.floor(Math.max(len1, len2) / 2) - 1;
        const s1Matches = new Array(len1).fill(false);
        const s2Matches = new Array(len2).fill(false);
        let matches = 0;

        for (let i = 0; i < len1; i++) {
            const start = Math.max(0, i - matchWindow);
            const end   = Math.min(i + matchWindow + 1, len2);
            for (let j = start; j < end; j++) {
                if (s2Matches[j] || s1[i] !== s2[j]) continue;
                s1Matches[i] = true;
                s2Matches[j] = true;
                matches++;
                break;
            }
        }

        if (matches === 0) return 0.0;

        let transpositions = 0;
        let k = 0;
        for (let i = 0; i < len1; i++) {
            if (!s1Matches[i]) continue;
            while (!s2Matches[k]) k++;
            if (s1[i] !== s2[k]) transpositions++;
            k++;
        }

        const jaro = (matches / len1 + matches / len2 + (matches - transpositions / 2) / matches) / 3;

        // Winkler bonus for common prefix (max 4 chars)
        let prefix = 0;
        for (let i = 0; i < Math.min(4, len1, len2); i++) {
            if (s1[i] === s2[i]) prefix++;
            else break;
        }
        return jaro + prefix * 0.1 * (1 - jaro);
    }

    // ---------------------------------------------------------------
    // 5. Typo allowance table (Krillion‑style)
    // ---------------------------------------------------------------
    function maxTyposForLength(len) {
        if (len <= 4) return 0;
        if (len <= 8) return 1;
        return 2;
    }

    // ---------------------------------------------------------------
    // 6. Word‑coverage score (order‑independent)
    // ---------------------------------------------------------------
    function coverageScore(inputTokens, answerTokens) {
        let covered = 0, total = 0;
        for (const it of inputTokens) {
            total += it.length;
            let best = 0;
            for (const at of answerTokens) {
                const cap = maxTyposForLength(Math.max(it.length, at.length));
                const dist = osa(it, at, cap);
                const sim = 1 - dist / Math.max(it.length, at.length, 1);
                if (sim > best) best = sim;
                if (best === 1) break;
            }
            covered += best * it.length;
        }
        return total ? covered / total : 0;
    }

    // ---------------------------------------------------------------
    // 7. Score one normalised input against one normalised answer
    // ---------------------------------------------------------------
    function scorePair(inputNorm, answerNorm) {
        // --- exact after trimming ---
        const a = trimArticlesAndPlural(inputNorm);
        const b = trimArticlesAndPlural(answerNorm);
        if (a === b) return 1.0;

        // --- very short strings: Jaro‑Winkler is best ---
        if (Math.max(a.length, b.length) <= 5) {
            const jw = jaroWinkler(a, b);
            // accept only if within typo allowance
            const maxLen = Math.max(a.length, b.length);
            const dist = osa(a, b, maxTyposForLength(maxLen) + 1);
            if (dist <= maxTyposForLength(maxLen)) return Math.max(jw, 0.9);
            return jw;               // may be below threshold → “close”
        }

        // --- general case: OSA distance gated by typo allowance ---
        const maxTypos = maxTyposForLength(Math.max(a.length, b.length));
        const dist = osa(a, b, maxTypos + 1);
        if (dist <= maxTypos) {
            // convert distance to a similarity (so longer answers have higher scores)
            return Math.max(0.0, 1 - dist / Math.max(a.length, b.length));
        }

        // --- word‑order‑independent coverage (multi‑word answers) ---
        const it = a.split(' ');
        const at = b.split(' ');
        if (it.length > 1 || at.length > 1) {
            const forward = coverageScore(it, at);
            const backward = coverageScore(at, it);
            const tok = Math.min(forward, backward);
            if (tok > 0.45) return tok * 0.97;   // 3 % penalty for word reordering
        }

        // --- prefix completion (long answers only) ---
        if (a.length >= 4 && b.length > a.length && b.startsWith(a)) {
            const ratio = a.length / b.length;
            if (ratio >= 0.5) return 0.45 + 0.35 * ratio; // 0.45 … 0.80
        }

        return 0.0;
    }

    // ---------------------------------------------------------------
    // 8. Public API
    // ---------------------------------------------------------------
    function findClosestAnswer(userInput, allAnswers) {
        if (!userInput || !allAnswers || allAnswers.length === 0) return { match: false };

        const raw = String(userInput).trim();
        const normInput = normalize(raw);
        if (!normInput) return { match: false };

        // normalise answers once
        const entries = [];
        const seen = new Set();
        let anyGeorgian = false;

        for (let i = 0; i < allAnswers.length; i++) {
            const original = allAnswers[i];
            if (seen.has(original)) continue;
            seen.add(original);
            const n = normalize(original);
            if (!n) continue;
            if (HAS_GEORGIAN.test(n)) anyGeorgian = true;
            entries.push({ original, norm: n, index: i });
        }

        // --- 1) exact (after normalisation + trimming) ---
        for (const e of entries) {
            if (trimArticlesAndPlural(e.norm) === trimArticlesAndPlural(normInput)) {
                return { match: true, answer: e.original, similarity: 1.0, exact: true };
            }
        }

        // --- 2) variants (latin‑to‑georgian rescue) ---
        const variants = [{ text: normInput, converted: false }];
        if (anyGeorgian && HAS_LATIN.test(raw)) {
            const conv = normalize(latinToGeorgian(raw));
            if (conv && conv !== normInput) variants.push({ text: conv, converted: true });
        }

        // --- 3) score every entry ---
        const scored = [];
        for (const e of entries) {
            let bestScore = 0;
            let usedConverted = false;
            for (const v of variants) {
                let s = scorePair(v.text, e.norm);
                if (v.converted && s >= 1) s = 0.99;   // converted still needs confirmation
                if (s > bestScore) { bestScore = s; usedConverted = v.converted; }
            }

            // --- acceptance decision ---
            const trimmedAns = trimArticlesAndPlural(e.norm);
            const maxTypos = maxTyposForLength(trimmedAns.length);

            let accept = false;
            if (bestScore === 1.0) accept = true;                       // exact
            else if (trimmedAns.length <= 4) accept = false;            // short → exact only
            else {
                // allow if distance within typo budget
                const dist = osa(trimArticlesAndPlural(normInput), trimmedAns, maxTypos + 1);
                if (dist <= maxTypos) accept = true;
                // also accept strong prefix completions (long answers)
                if (!accept && trimmedAns.startsWith(trimArticlesAndPlural(normInput))) {
                    const ratio = trimArticlesAndPlural(normInput).length / trimmedAns.length;
                    if (ratio >= 0.5) accept = true;
                }
            }

            if (accept) {
                scored.push({
                    answer: e.original,
                    score: bestScore,
                    lenGap: Math.abs(e.norm.length - normInput.length),
                    index: e.index,
                    converted: usedConverted,
                    close: false,
                });
            } else if (bestScore >= 0.45) {
                // record a “close” candidate for the UI
                scored.push({
                    answer: e.original,
                    score: bestScore,
                    lenGap: Math.abs(e.norm.length - normInput.length),
                    index: e.index,
                    converted: usedConverted,
                    close: true,
                });
            }
        }

        if (!scored.length) return { match: false };

        // best score first; ties → closer length → earlier in list
        scored.sort((x, y) =>
            (y.score - x.score) || (x.lenGap - y.lenGap) || (x.index - y.index));

        const top = scored[0];

        if (top.close) {
            // no accepted answer, but a close one exists
            return {
                match: false,
                close: true,
                answer: top.answer,
                similarity: top.score,
                alternatives: scored.slice(1, 4)
                    .filter(s => top.score - s.score <= 0.1)
                    .map(s => ({ answer: s.answer, similarity: s.score, close: s.close })),
            };
        }

        return {
            match: true,
            answer: top.answer,
            similarity: top.score,
            exact: false,
            converted: top.converted,
            alternatives: scored.slice(1, 4)
                .filter(s => top.score - s.score <= 0.08)
                .map(s => ({ answer: s.answer, similarity: s.score })),
        };
    }

    root.findClosestAnswer = findClosestAnswer;
    if (typeof module !== 'undefined' && module.exports) module.exports = { findClosestAnswer, normalize };
})(typeof window !== 'undefined' ? window : globalThis);
