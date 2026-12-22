
/**
 * Enterprise CSV Parser v3
 * - RFC 4180 compliant parsing
 * - Multi-character delimiters
 * - Multiline quoted fields
 * - Chunk-aware async streaming
 * - Header normalization
 * - Safe type casting
 * - Formula injection protection
 * - Row and field size limits
 * - Detailed error reporting
 * - Browser and Node.js compatible
 */

export class CSVParser {

    static parse(csvText = "", options = {}) {
        const {
            delimiter = ",",
            hasHeaders = true,
            trim = true,
            ignoreEmpty = true,
            cast = false,
            castMap = {},
            comment = null,
            strict = false,
            uniqueHeaders = true,
            skipEmptyLines = true,
            normalizeHeaders = false,
            maxRows = Infinity,
            maxFieldLength = Infinity,
            onRow = null,
            onError = null
        } = options;

        if (typeof csvText !== "string") {
            throw new TypeError("CSV input must be a string");
        }

        if (!delimiter || typeof delimiter !== "string") {
            throw new TypeError("Invalid CSV delimiter");
        }

        if (delimiter.includes('"') || /[\r\n]/.test(delimiter)) {
            throw new Error("Delimiter cannot contain quotes or newlines");
        }

        if (!csvText.length) {
            return { headers: [], data: [], rows: 0 };
        }

        const parsedRows = this._parseRows(csvText, {
            delimiter,
            strict,
            maxFieldLength
        });

        const filtered = parsedRows.filter(row => {
            if (skipEmptyLines || ignoreEmpty) {
                if (row.every(v => String(v ?? "").trim() === "")) {
                    return false;
                }
            }

            if (comment) {
                if (String(row[0] ?? "").trimStart().startsWith(comment)) {
                    return false;
                }
            }

            return true;
        });

        if (!filtered.length) {
            return { headers: [], data: [], rows: 0 };
        }

        let headers;

        if (hasHeaders) {
            headers = filtered.shift().map(value =>
                trim ? value.trim() : value
            );
        } else {
            headers = filtered[0].map(
                (_, index) => `Column${index + 1}`
            );
        }

        if (normalizeHeaders) {
            headers = headers.map(header =>
                String(header)
                    .trim()
                    .toLowerCase()
                    .replace(/[^\w]+/g, "_")
                    .replace(/^_+|_+$/g, "")
            );
        }

        if (uniqueHeaders) {
            headers = this._makeHeadersUnique(headers);
        } else if (strict && new Set(headers).size !== headers.length) {
            throw new Error("Duplicate CSV headers detected");
        }

        const data = [];

        for (let i = 0; i < filtered.length; i++) {
            if (data.length >= maxRows) break;

            const row = filtered[i];
            const lineNumber = i + (hasHeaders ? 2 : 1);

            try {
                if (strict && row.length !== headers.length) {
                    throw new Error(
                        `Expected ${headers.length} columns, found ${row.length}`
                    );
                }

                const obj = Object.create(null);

                headers.forEach((header, index) => {
                    let value = row[index] ?? "";

                    if (trim && typeof value === "string") {
                        value = value.trim();
                    }

                    if (typeof castMap[header] === "function") {
                        value = castMap[header](value, {
                            rowIndex: i,
                            columnIndex: index,
                            header
                        });
                    } else if (cast) {
                        value = this.castValue(value);
                    }

                    obj[header] = value;
                });

                if (typeof onRow === "function") {
                    const result = onRow(obj, i);

                    if (result === false) {
                        throw new Error("Row rejected by onRow");
                    }
                }

                data.push(obj);

            } catch (error) {
                if (typeof onError === "function") {
                    onError(error, { row: lineNumber, data: row });
                }

                if (strict) {
                    throw new Error(
                        `CSV row ${lineNumber}: ${error.message}`,
                        { cause: error }
                    );
                }
            }
        }

        return {
            headers,
            data,
            rows: data.length
        };
    }

/* ==========================
   CORE CSV STATE MACHINE
========================== */

static _parseRows(text, {
    delimiter = ",",
    strict = false,
    maxFieldLength = Infinity,
    maxRows = Infinity,
    maxColumns = Infinity,
    skipEmptyLines = false,
    trimFields = false
} = {}) {

    if (typeof text !== "string") {
        throw new TypeError("CSV input must be a string");
    }

    if (typeof delimiter !== "string" || !delimiter.length) {
        throw new TypeError("Delimiter must be a non-empty string");
    }

    if (delimiter.includes('"') || /[\r\n]/.test(delimiter)) {
        throw new Error("Invalid CSV delimiter");
    }

    if (maxFieldLength < 0 || maxRows < 0 || maxColumns < 0) {
        throw new RangeError("CSV limits cannot be negative");
    }

    // Remove UTF-8 BOM
    if (text.charCodeAt(0) === 0xFEFF) {
        text = text.slice(1);
    }

    const rows = [];

    let row = [];
    let field = "";

    let inQuotes = false;
    let afterQuote = false;

    let line = 1;
    let column = 1;
    let rowStartLine = 1;

    const fail = message => {
        throw new Error(
            `CSV parsing error at line ${line}, column ${column}: ${message}`
        );
    };

    const pushField = () => {
        if (field.length > maxFieldLength) {
            fail("Maximum field length exceeded");
        }

        row.push(trimFields ? field.trim() : field);

        if (row.length > maxColumns) {
            fail("Maximum column count exceeded");
        }

        field = "";
        afterQuote = false;
    };

    const pushRow = () => {
        pushField();

        const empty = row.every(value => value === "");

        if (!skipEmptyLines || !empty) {
            if (rows.length >= maxRows) {
                fail("Maximum row count exceeded");
            }

            rows.push(row);
        }

        row = [];
        rowStartLine = line + 1;
    };

    const append = char => {
        field += char;

        if (field.length > maxFieldLength) {
            fail("Maximum field length exceeded");
        }
    };

    for (let i = 0; i < text.length; i++) {
        const char = text[i];

        if (inQuotes) {
            if (char === '"') {
                if (text[i + 1] === '"') {
                    append('"');
                    i++;
                    column += 2;
                    continue;
                }

                inQuotes = false;
                afterQuote = true;
                column++;
                continue;
            }

            append(char);

            if (char === "\n") {
                line++;
                column = 1;
            } else {
                column++;
            }

            continue;
        }

        if (afterQuote) {
            if (text.startsWith(delimiter, i)) {
                pushField();
                i += delimiter.length - 1;
                column += delimiter.length;
                continue;
            }

            if (char === "\r" || char === "\n") {
                pushRow();

                if (char === "\r" && text[i + 1] === "\n") {
                    i++;
                }

                line++;
                column = 1;
                continue;
            }

            if (!strict && /\s/.test(char)) {
                column++;
                continue;
            }

            if (strict) {
                fail("Unexpected character after closing quote");
            }

            afterQuote = false;
            append(char);
            column++;
            continue;
        }

        if (char === '"') {
            if (field.length > 0) {
                if (strict) {
                    fail("Unexpected quote inside unquoted field");
                }

                append(char);
                column++;
                continue;
            }

            inQuotes = true;
            column++;
            continue;
        }

        if (text.startsWith(delimiter, i)) {
            pushField();
            i += delimiter.length - 1;
            column += delimiter.length;
            continue;
        }

        if (char === "\r" || char === "\n") {
            pushRow();

            if (char === "\r" && text[i + 1] === "\n") {
                i++;
            }

            line++;
            column = 1;
            continue;
        }

        append(char);
        column++;
    }

    if (inQuotes && strict) {
        fail("Unclosed quoted CSV field");
    }

    if (field.length || row.length || afterQuote || inQuotes) {
        pushRow();
    }

    return rows;
}

    /* ==========================
       HEADER UTILITIES
    ========================== */

    static _makeHeadersUnique(headers = []) {
        const counts = new Map();
        const used = new Set();

        return headers.map((header, index) => {
            const base =
                String(header ?? "").trim() || `Column${index + 1}`;

            let count = counts.get(base) || 0;
            let candidate = base;

            while (used.has(candidate)) {
                count++;
                candidate = `${base}_${count}`;
            }

            counts.set(base, count);
            used.add(candidate);

            return candidate;
        });
    }

    /* ==========================
       TYPE CASTING
    ========================== */

    static castValue(value) {
        if (typeof value !== "string" || value === "") {
            return value;
        }

        if (/^null$/i.test(value)) return null;
        if (/^true$/i.test(value)) return true;
        if (/^false$/i.test(value)) return false;

        if (/^-?\d+n$/.test(value)) {
            try {
                return BigInt(value.slice(0, -1));
            } catch {
                return value;
            }
        }

        if (/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) {
            const number = Number(value);

            if (Number.isFinite(number)) {
                return number;
            }
        }

        if (/^\d{4}-\d{2}-\d{2}T/.test(value)) {
            const date = new Date(value);

            if (!Number.isNaN(date.getTime())) {
                return date;
            }
        }

        return value;
    }

    /* ==========================
       CSV EXPORT
    ========================== */

    static escapeValue(value, delimiter = ",", options = {}) {
        const { protectFormulas = true } = options;

        if (value == null) return "";

        let str;

        if (value instanceof Date) {
            str = value.toISOString();
        } else if (typeof value === "object") {
            str = JSON.stringify(value);
        } else {
            str = String(value);
        }

        if (
            protectFormulas &&
            /^[\s]*[=+\-@]/.test(str)
        ) {
            str = "'" + str;
        }

        const needsQuotes =
            str.includes(delimiter) ||
            str.includes('"') ||
            /[\r\n]/.test(str) ||
            /^\s|\s$/.test(str);

        return needsQuotes
            ? `"${str.replace(/"/g, '""')}"`
            : str;
    }

    static generate(data = [], options = {}) {
        const {
            headers = null,
            delimiter = ",",
            eol = "\r\n",
            bom = false,
            includeHeaders = true,
            protectFormulas = true
        } = options;

        if (!Array.isArray(data)) {
            throw new TypeError("CSV data must be an array");
        }

        if (!delimiter || typeof delimiter !== "string") {
            throw new TypeError("Invalid delimiter");
        }

        const columns = headers
            ? [...headers]
            : Array.from(data.reduce((keys, item) => {
                if (item && typeof item === "object") {
                    Object.keys(item).forEach(key => keys.add(key));
                }
                return keys;
            }, new Set()));

        const lines = [];

        const escape = value =>
            this.escapeValue(value, delimiter, { protectFormulas });

        if (includeHeaders) {
            lines.push(columns.map(escape).join(delimiter));
        }

        for (const item of data) {
            const values = Array.isArray(item)
                ? item
                : columns.map(key => item?.[key]);

            lines.push(values.map(escape).join(delimiter));
        }

        return (bom ? "\uFEFF" : "") + lines.join(eol);
    }

    /* ==========================
       ASYNC STREAMING
    ========================== */

    static async *streamRows(source, options = {}) {
        const {
            hasHeaders = true,
            delimiter = ",",
            trim = true,
            cast = false,
            castMap = {},
            strict = false,
            uniqueHeaders = true,
            signal
        } = options;

        let headers = null;
        let buffer = "";
        let rowIndex = 0;

        const processRow = row => {
            if (signal?.aborted) {
                throw signal.reason ||
                    new Error("CSV streaming aborted");
            }

            if (hasHeaders && !headers) {
                headers = row.map(v => trim ? v.trim() : v);

                if (uniqueHeaders) {
                    headers = this._makeHeadersUnique(headers);
                }

                return null;
            }

            if (!headers) {
                headers = row.map((_, i) => `Column${i + 1}`);
            }

            const result = Object.create(null);

            headers.forEach((header, index) => {
                let value = row[index] ?? "";

                if (trim) value = value.trim();

                if (typeof castMap[header] === "function") {
                    value = castMap[header](value, {
                        rowIndex,
                        columnIndex: index,
                        header
                    });
                } else if (cast) {
                    value = this.castValue(value);
                }

                result[header] = value;
            });

            rowIndex++;
            return result;
        };

        const chunks = typeof source === "string"
            ? [source]
            : source;

        if (!chunks?.[Symbol.asyncIterator] &&
            !chunks?.[Symbol.iterator]) {
            throw new TypeError("Source must be a string or iterable");
        }

        for await (const chunk of chunks) {
            if (signal?.aborted) {
                throw signal.reason || new Error("Aborted");
            }

            if (typeof chunk !== "string") {
                throw new TypeError("CSV chunks must be strings");
            }

            buffer += chunk;

            let start = 0;
            let inQuotes = false;

            for (let i = 0; i < buffer.length; i++) {
                if (buffer[i] === '"') {
                    if (inQuotes && buffer[i + 1] === '"') {
                        i++;
                    } else {
                        inQuotes = !inQuotes;
                    }
                }

                if (!inQuotes && (buffer[i] === "\n" || buffer[i] === "\r")) {
                    const line = buffer.slice(start, i);

                    if (line.trim()) {
                        const rows = this._parseRows(line, {
                            delimiter,
                            strict
                        });

                        for (const row of rows) {
                            const result = processRow(row);
                            if (result) yield result;
                        }
                    }

                    if (buffer[i] === "\r" && buffer[i + 1] === "\n") {
                        i++;
                    }

                    start = i + 1;
                }
            }

            buffer = buffer.slice(start);
        }

        if (buffer.trim()) {
            const rows = this._parseRows(buffer, {
                delimiter,
                strict
            });

            for (const row of rows) {
                const result = processRow(row);
                if (result) yield result;
            }
        }

        if (strict && hasHeaders && !headers) {
            throw new Error("CSV header row is missing");
        }
    }
}
