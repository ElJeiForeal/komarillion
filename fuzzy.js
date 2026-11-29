/**
 * fuzzy.js  (v2)
 * Fuzzy answer matching for Komarillion.
 *
 * Same public API as before:
 *     window.findClosestAnswer(userInput, allAnswers)
 *       -> { match:false }
 *       -> { match:true, answer, similarity, exact, ... }
 *
 * What's better than plain Levenshtein + one global threshold:
 *   1. Normalisation: case, accents, punctuation and extra spaces are ignored,
 *      so "Tbilisi!" and "  tbilisi " count as exact.
 *   2. Damerau (OSA) distance: swapping two neighbouring letters is ONE typo,
 *      not two.
 *   3. Word-aware scoring: word order doesn't matter, spaces don't matter
 *      ("ნიუ იორკი" = "ნიუიორკი"), and every word has to be covered.
 *   4. Prefix completion: a long-enough start of an answer ("გიორგ")
 *      suggests the full answer.
 *   5. Length-aware threshold: short answers need to be almost perfect,
 *      long answers may have more typos. Fixes 3-4 letter false positives.
 *   6. Wrong-keyboard rescue: Georgian typed on an English layout
 *      ("gamarjoba" -> "გამარჯობა") is converted and matched.
 *   7. Deterministic tie-breaking, plus an `alternatives` list for callers
 *      that want to show "did you mean...".
 *
 * Anything above "exact" is returned with exact:false so the game can show
 * its autocorrect popup before accepting.
 */

(function (root) {
    'use strict';

    // ---------------------------------------------------------------
    // Normalisation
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

    // ---------------------------------------------------------------
    // Georgian keyboard layout typed on a Latin keyboard
    // (lowercase = plain key, uppercase = Shift variants where they exist)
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
    // Optimal String Alignment distance (Levenshtein + adjacent swaps)
    // with an early-exit cap. Returns cap+1 when the distance exceeds cap.
    // ---------------------------------------------------------------
    function osa(a, b, cap) {
        const la = a.length, lb = b.length;
        if (a === b) return 0;
        if (Math.abs(la - lb) > cap) return cap + 1;
        if (!la) return lb;
        if (!lb) return la;

        let prev2 = new Array(lb + 1).fill(0);
        let prev = new Array(lb + 1);
        let cur = new Array(lb + 1);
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
                    v = Math.min(v, prev2[j - 2] + 1); // transposition
                }
                cur[j] = v;
                if (v < rowMin) rowMin = v;
            }
            if (rowMin > cap) return cap + 1;
            const t = prev2; prev2 = prev; prev = cur; cur = t;
        }
        return prev[lb];
    }

    function charSim(a, b) {
        const maxLen = Math.max(a.length, b.length);
        if (maxLen === 0) return 1;
        const cap = Math.ceil(maxLen * 0.5);
        const d = osa(a, b, cap);
        if (d > cap) return 0;
        return 1 - d / maxLen;
    }

    // ---------------------------------------------------------------
    // Scoring one normalised input against one normalised answer (0..1)
    // ---------------------------------------------------------------
    function coverage(from, to) {
        let num = 0, den = 0;
        for (const x of from) {
            let best = 0;
            for (const y of to) {
                const s = charSim(x, y);
                if (s > best) best = s;
                if (best === 1) break;
            }
            num += best * x.length;
            den += x.length;
        }
        return den ? num / den : 0;
    }

    function pairScore(inp, ans) {
        if (inp === ans) return 1;

        // plain character similarity
        let best = charSim(inp, ans);

        // ignoring spaces entirely
        const ic = inp.replace(/ /g, ''), ac = ans.replace(/ /g, '');
        if (ic !== inp || ac !== ans) {
            if (ic === ac) best = Math.max(best, 0.97);
            else best = Math.max(best, charSim(ic, ac) * 0.98);
        }

        // word-aware: any word order, every word must be covered both ways
        const it = inp.split(' '), at = ans.split(' ');
        if (it.length > 1 || at.length > 1) {
            const tok = Math.min(coverage(it, at), coverage(at, it));
            best = Math.max(best, tok * 0.97);
        }

        // prefix completion (input is a long-enough start of the answer)
        if (inp.length >= 4 && ans.length > inp.length && ans.startsWith(inp)) {
            const ratio = inp.length / ans.length;
            if (ratio >= 0.5) best = Math.max(best, 0.70 + 0.20 * ratio);
        }

        return best;
    }

    // Short answers must be near-perfect; long answers tolerate more typos.
    function thresholdFor(ans) {
        const len = ans.replace(/ /g, '').length;
        if (len <= 3) return 1.01;   // exact only
        if (len <= 5) return 0.74;   // 1 typo
        if (len <= 8) return 0.68;   // 2 typos
        return 0.62;                 // longer answers
    }

    // ---------------------------------------------------------------
    // Public API
    // ---------------------------------------------------------------
    function findClosestAnswer(userInput, allAnswers) {
        if (!userInput || !allAnswers || allAnswers.length === 0) return { match: false };

        const raw = String(userInput).trim();
        const normInput = normalize(raw);
        if (!normInput) return { match: false };

        // normalise every answer once; keep first occurrence of each text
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

        // 1) exact (after normalisation)
        for (const e of entries) {
            if (e.norm === normInput) {
                return { match: true, answer: e.original, similarity: 1.0, exact: true };
            }
        }

        // 2) variants of the input to try
        const variants = [{ text: normInput, converted: false }];
        if (anyGeorgian && HAS_LATIN.test(raw)) {
            const conv = normalize(latinToGeorgian(raw));
            if (conv && conv !== normInput) variants.push({ text: conv, converted: true });
        }

        // 3) score everything
        const scored = [];
        for (const e of entries) {
            let bestScore = 0, usedConverted = false;
            for (const v of variants) {
                let s = pairScore(v.text, e.norm);
                // converted input that matches perfectly still goes through the
                // confirmation popup, so cap just below "exact"
                if (v.converted && s >= 1) s = 0.99;
                if (s > bestScore) { bestScore = s; usedConverted = v.converted; }
            }
            if (bestScore >= thresholdFor(e.norm)) {
                scored.push({
                    answer: e.original,
                    score: bestScore,
                    lenGap: Math.abs(e.norm.length - normInput.length),
                    index: e.index,
                    converted: usedConverted
                });
            }
        }

        if (!scored.length) return { match: false };

        // best score first; ties -> closer length -> earlier in the list
        scored.sort((x, y) =>
            (y.score - x.score) || (x.lenGap - y.lenGap) || (x.index - y.index));

        const top = scored[0];
        return {
            match: true,
            answer: top.answer,
            similarity: top.score,
            exact: false,
            converted: top.converted,
            alternatives: scored.slice(1, 4)
                .filter(s => top.score - s.score <= 0.08)
                .map(s => ({ answer: s.answer, similarity: s.score }))
        };
    }

    root.findClosestAnswer = findClosestAnswer;
    if (typeof module !== 'undefined' && module.exports) module.exports = { findClosestAnswer, normalize };
})(typeof window !== 'undefined' ? window : globalThis);
