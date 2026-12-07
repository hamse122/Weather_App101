export class DiffChecker {
    static DEFAULT_MAX_CELLS = 4_000_000;

    // ==========================
    // MAIN COMPARISON
    // ==========================

    static compare(text1 = "", text2 = "", options = {}) {
        if (typeof text1 !== "string" || typeof text2 !== "string") {
            throw new TypeError("Both inputs must be strings");
        }

        const {
            ignoreCase = false,
            trim = false,
            detectModified = true,
            ignoreWhitespace = false,
            contextLines = 0,
            maxCells = this.DEFAULT_MAX_CELLS,
            normalizeUnicode = true
        } = options;

        if (!Number.isInteger(contextLines) || contextLines < 0) {
            throw new RangeError("contextLines must be a non-negative integer");
        }

        const normalize = line => {
            let value = line;

            if (normalizeUnicode) value = value.normalize("NFC");
            if (trim) value = value.trim();
            if (ignoreWhitespace) value = value.replace(/\s+/gu, " ");
            if (ignoreCase) value = value.toLowerCase();

            return value;
        };

        const raw1 = text1.split(/\r\n|\n|\r/);
        const raw2 = text2.split(/\r\n|\n|\r/);

        const norm1 = raw1.map(normalize);
        const norm2 = raw2.map(normalize);

        const diff = this.lineDiff(raw1, raw2, norm1, norm2, {
            maxCells
        });

        const result = detectModified
            ? this.mergeModified(diff)
            : diff;

        return contextLines > 0
            ? this.addContext(result, contextLines)
            : result;
    }

    // ==========================
    // LINE DIFF
    // ==========================

    static lineDiff(raw1, raw2, norm1, norm2, options = {}) {
        const m = norm1.length;
        const n = norm2.length;
        const maxCells = options.maxCells ?? this.DEFAULT_MAX_CELLS;

        if (m * n > maxCells) {
            throw new RangeError(
                `Diff exceeds maximum comparison size (${maxCells} cells)`
            );
        }

        const dp = Array.from(
            { length: m + 1 },
            () => new Uint32Array(n + 1)
        );

        for (let i = m - 1; i >= 0; i--) {
            for (let j = n - 1; j >= 0; j--) {
                dp[i][j] = norm1[i] === norm2[j]
                    ? dp[i + 1][j + 1] + 1
                    : Math.max(dp[i + 1][j], dp[i][j + 1]);
            }
        }

        const result = [];
        let i = 0;
        let j = 0;

        while (i < m && j < n) {
            if (norm1[i] === norm2[j]) {
                result.push({
                    type: "unchanged",
                    line: raw1[i],
                    oldLineNumber: i + 1,
                    newLineNumber: j + 1
                });
                i++;
                j++;
            } else if (dp[i + 1][j] >= dp[i][j + 1]) {
                result.push({
                    type: "removed",
                    line: raw1[i],
                    oldLineNumber: i + 1
                });
                i++;
            } else {
                result.push({
                    type: "added",
                    line: raw2[j],
                    newLineNumber: j + 1
                });
                j++;
            }
        }

        while (i < m) {
            result.push({
                type: "removed",
                line: raw1[i],
                oldLineNumber: i + 1
            });
            i++;
        }

        while (j < n) {
            result.push({
                type: "added",
                line: raw2[j],
                newLineNumber: j + 1
            });
            j++;
        }

        return result;
    }

    // ==========================
    // MODIFIED LINE DETECTION
    // ==========================

    static mergeModified(diff) {
        const result = [];

        for (let i = 0; i < diff.length; i++) {
            const current = diff[i];

            if (current.type !== "removed") {
                result.push(current);
                continue;
            }

            const removed = [];
            const added = [];

            let j = i;

            while (j < diff.length && diff[j].type === "removed") {
                removed.push(diff[j++]);
            }

            while (j < diff.length && diff[j].type === "added") {
                added.push(diff[j++]);
            }

            const pairs = Math.min(removed.length, added.length);

            for (let k = 0; k < pairs; k++) {
                result.push({
                    type: "modified",
                    oldLine: removed[k].line,
                    newLine: added[k].line,
                    oldLineNumber: removed[k].oldLineNumber,
                    newLineNumber: added[k].newLineNumber,
                    words: this.wordDiff(
                        removed[k].line,
                        added[k].line
                    )
                });
            }

            result.push(...removed.slice(pairs));
            result.push(...added.slice(pairs));

            i = j - 1;
        }

        return result;
    }

    // ==========================
    // WORD DIFF
    // ==========================

    static wordDiff(oldText = "", newText = "", options = {}) {
        if (typeof oldText !== "string" || typeof newText !== "string") {
            throw new TypeError("Word diff inputs must be strings");
        }

        const tokenize = text =>
            text.match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]|\s+/gu) || [];

        const oldWords = tokenize(oldText);
        const newWords = tokenize(newText);

        const m = oldWords.length;
        const n = newWords.length;

        const maxCells = options.maxCells ?? 250_000;

        if (m * n > maxCells) {
            throw new RangeError("Word comparison exceeds maximum size");
        }

        const dp = Array.from(
            { length: m + 1 },
            () => new Uint32Array(n + 1)
        );

        for (let i = m - 1; i >= 0; i--) {
            for (let j = n - 1; j >= 0; j--) {
                dp[i][j] = oldWords[i] === newWords[j]
                    ? dp[i + 1][j + 1] + 1
                    : Math.max(dp[i + 1][j], dp[i][j + 1]);
            }
        }

        const result = [];
        let i = 0;
        let j = 0;

        while (i < m && j < n) {
            if (oldWords[i] === newWords[j]) {
                result.push({
                    type: "unchanged",
                    value: oldWords[i]
                });
                i++;
                j++;
            } else if (dp[i + 1][j] >= dp[i][j + 1]) {
                result.push({
                    type: "removed",
                    value: oldWords[i++]
                });
            } else {
                result.push({
                    type: "added",
                    value: newWords[j++]
                });
            }
        }

        while (i < m) {
            result.push({
                type: "removed",
                value: oldWords[i++]
            });
        }

        while (j < n) {
            result.push({
                type: "added",
                value: newWords[j++]
            });
        }

        return result;
    }

    // ==========================
    // CONTEXT
    // ==========================

    static addContext(diff, contextLines = 3) {
        if (!Number.isInteger(contextLines) || contextLines < 1) {
            return diff;
        }

        const included = new Uint8Array(diff.length);

        diff.forEach((item, index) => {
            if (item.type !== "unchanged") {
                const start = Math.max(0, index - contextLines);
                const end = Math.min(
                    diff.length - 1,
                    index + contextLines
                );

                included.fill(1, start, end + 1);
            }
        });

        const result = [];
        let omitted = 0;

        for (let i = 0; i < diff.length; i++) {
            if (included[i]) {
                if (omitted > 0) {
                    result.push({
                        type: "omitted",
                        count: omitted
                    });
                    omitted = 0;
                }

                result.push(diff[i]);
            } else {
                omitted++;
            }
        }

        if (omitted > 0) {
            result.push({
                type: "omitted",
                count: omitted
            });
        }

        return result;
    }

    // ==========================
    // STATISTICS
    // ==========================

    static statistics(diff = []) {
        const stats = {
            added: 0,
            removed: 0,
            modified: 0,
            unchanged: 0,
            omitted: 0,
            total: diff.length
        };

        for (const item of diff) {
            if (Object.hasOwn(stats, item.type)) {
                if (item.type === "omitted") {
                    stats.omitted += item.count || 0;
                } else {
                    stats[item.type]++;
                }
            }
        }

        const changed = stats.added + stats.removed + stats.modified;

        stats.changed = changed;
        stats.changePercentage = stats.total
            ? Number((changed / stats.total * 100).toFixed(2))
            : 0;

        return stats;
    }

    // ==========================
    // SIMILARITY
    // ==========================

    static similarity(a = "", b = "", options = {}) {
        if (typeof a !== "string" || typeof b !== "string") {
            throw new TypeError("Both inputs must be strings");
        }

        if (a === b) return 1;
        if (!a || !b) return 0;

        const normalize = value => {
            if (options.normalizeUnicode !== false) {
                value = value.normalize("NFC");
            }

            if (options.trim) value = value.trim();
            if (options.ignoreWhitespace) {
                value = value.replace(/\s+/gu, " ");
            }
            if (options.ignoreCase) value = value.toLowerCase();

            return value;
        };

        a = normalize(a);
        b = normalize(b);

        if (a === b) return 1;
        if (!a || !b) return 0;

        const editScore = 1 -
            this.editDistance(a, b) /
            Math.max(a.length, b.length);

        const linesA = a.split(/\r\n|\n|\r/);
        const linesB = b.split(/\r\n|\n|\r/);

        const lineScore = this.lcs(linesA, linesB) /
            Math.max(linesA.length, linesB.length);

        return Number(
            Math.max(0, Math.min(1, (editScore + lineScore) / 2))
                .toFixed(3)
        );
    }

    // ==========================
    // LCS
    // ==========================

    static lcs(a = [], b = []) {
        const m = a.length;
        const n = b.length;

        let previous = new Uint32Array(n + 1);
        let current = new Uint32Array(n + 1);

        for (let i = 1; i <= m; i++) {
            current[0] = 0;

            for (let j = 1; j <= n; j++) {
                current[j] = a[i - 1] === b[j - 1]
                    ? previous[j - 1] + 1
                    : Math.max(previous[j], current[j - 1]);
            }

            [previous, current] = [current, previous];
        }

        return previous[n];
    }

    // ==========================
    // EDIT DISTANCE
    // ==========================

    static editDistance(a = "", b = "") {
        if (typeof a !== "string" || typeof b !== "string") {
            throw new TypeError("Inputs must be strings");
        }

        // Use shorter string for memory efficiency.
        const charsA = Array.from(a);
        const charsB = Array.from(b);

        if (charsA.length < charsB.length) {
            return this.editDistance(b, a);
        }

        const m = charsA.length;
        const n = charsB.length;

        let previous = new Uint32Array(n + 1);
        let current = new Uint32Array(n + 1);

        for (let j = 0; j <= n; j++) {
            previous[j] = j;
        }

        for (let i = 1; i <= m; i++) {
            current[0] = i;

            for (let j = 1; j <= n; j++) {
                current[j] = Math.min(
                    previous[j] + 1,
                    current[j - 1] + 1,
                    previous[j - 1] +
                        (charsA[i - 1] === charsB[j - 1] ? 0 : 1)
                );
            }

            [previous, current] = [current, previous];
        }

        return previous[n];
    }
}
