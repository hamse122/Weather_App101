// formatter.js (Upgraded v2)

class Formatter {
    /* -------------------- Internal Cache -------------------- */
    static #cache = new Map();

    static #getFormatter(key, factory) {
        if (!this.#cache.has(key)) {
            this.#cache.set(key, factory());
        }
        return this.#cache.get(key);
    }

/* -------------------- Currency -------------------- */
static formatCurrency(amount, options = {}) {
    const {
        currency = "USD",
        locale = "en-US",
        minimumFractionDigits,
        maximumFractionDigits,
        currencyDisplay = "symbol",      // symbol | code | name | narrowSymbol
        currencySign = "standard",       // standard | accounting
        notation = "standard",           // standard | compact
        signDisplay = "auto",
        roundingPriority = "auto",
        useGrouping = true,
        fallback = ""
    } = options;

    if (typeof amount === "bigint") {
        amount = Number(amount);
    }

    if (!Number.isFinite(amount)) {
        return fallback;
    }

    try {
        const key = JSON.stringify({
            type: "currency",
            locale,
            currency,
            minimumFractionDigits,
            maximumFractionDigits,
            currencyDisplay,
            currencySign,
            notation,
            signDisplay,
            roundingPriority,
            useGrouping
        });

        const formatter = this.#getFormatter(key, () =>
            new Intl.NumberFormat(locale, {
                style: "currency",
                currency,
                currencyDisplay,
                currencySign,
                notation,
                signDisplay,
                roundingPriority,
                useGrouping,
                ...(minimumFractionDigits !== undefined && {
                    minimumFractionDigits
                }),
                ...(maximumFractionDigits !== undefined && {
                    maximumFractionDigits
                })
            })
        );

        return formatter.format(amount);
    } catch {
        return fallback || `${currency} ${amount}`;
    }
}

    /* -------------------- Dates -------------------- */
    static formatDate(date, options = {}) {
        const {
            format = 'medium',
            locale = 'en-US',
            timeZone = 'UTC'
        } = options;

        const dateObj = new Date(date);
        if (isNaN(dateObj)) return '';

        const formats = {
            short: { year: 'numeric', month: 'numeric', day: 'numeric' },
            medium: { year: 'numeric', month: 'short', day: 'numeric' },
            long: { year: 'numeric', month: 'long', day: 'numeric' },
            full: {
                weekday: 'long',
                year: 'numeric',
                month: 'long',
                day: 'numeric'
            }
        };

        const key = `date-${locale}-${format}-${timeZone}`;

        const formatter = this.#getFormatter(key, () =>
            new Intl.DateTimeFormat(locale, {
                ...(formats[format] || formats.medium),
                timeZone
            })
        );

        return formatter.format(dateObj);
    }

/* -------------------- Relative Time (Advanced) -------------------- */

static formatRelativeTime(
    date,
    locale = "en-US",
    options = {}
) {
    const {
        numeric = "auto",
        style = "long",
        now = Date.now(),
        smallestUnit = "second"
    } = options;

    const timestamp = date instanceof Date
        ? date.getTime()
        : typeof date === "number"
            ? date
            : Date.parse(date);

    if (!Number.isFinite(timestamp)) {
        throw new TypeError("Invalid date provided");
    }

    const diff = (timestamp - now) / 1000;

    const units = [
        { unit: "year", seconds: 31536000 },
        { unit: "month", seconds: 2592000 },
        { unit: "week", seconds: 604800 },
        { unit: "day", seconds: 86400 },
        { unit: "hour", seconds: 3600 },
        { unit: "minute", seconds: 60 },
        { unit: "second", seconds: 1 }
    ];

    const formatter = new Intl.RelativeTimeFormat(locale, {
        numeric,
        style
    });

    const minIndex = units.findIndex(
        item => item.unit === smallestUnit
    );

    if (minIndex === -1) {
        throw new RangeError("Invalid smallestUnit");
    }

    for (let i = 0; i <= minIndex; i++) {
        const { unit, seconds } = units[i];

        if (Math.abs(diff) >= seconds || i === minIndex) {
            return formatter.format(
                Math.round(diff / seconds),
                unit
            );
        }
    }

    return formatter.format(0, "second");
}

    /* -------------------- Numbers -------------------- */
    static formatNumber(value, options = {}) {
        const {
            locale = 'en-US',
            minimumFractionDigits = 0,
            maximumFractionDigits = 2
        } = options;

        if (!Number.isFinite(value)) return '';

        const key = `number-${locale}-${minimumFractionDigits}-${maximumFractionDigits}`;

        const formatter = this.#getFormatter(key, () =>
            new Intl.NumberFormat(locale, {
                minimumFractionDigits,
                maximumFractionDigits
            })
        );

        return formatter.format(value);
    }

    static formatCompactNumber(value, locale = 'en-US') {
        if (!Number.isFinite(value)) return '';

        return new Intl.NumberFormat(locale, {
            notation: 'compact',
            maximumFractionDigits: 1
        }).format(value);
    }

    static formatPercent(value, locale = 'en-US') {
        if (!Number.isFinite(value)) return '';

        return new Intl.NumberFormat(locale, {
            style: 'percent',
            maximumFractionDigits: 2
        }).format(value);
    }

    /* -------------------- Phone Numbers -------------------- */
    static formatPhoneNumber(phoneNumber, { countryCode = 'US', international = true } = {}) {
        if (!phoneNumber) return '';

        const digits = phoneNumber.replace(/\D/g, '');

        // Basic US format
        if (countryCode === 'US' && digits.length === 10) {
            return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
        }

        // International fallback
        return international ? `+${digits}` : digits;
    }

    /* -------------------- Text Utilities -------------------- */
    static truncateText(text, maxLength, options = {}) {
        const { suffix = '...', wordSafe = true } = options;

        if (!text || text.length <= maxLength) return text;

        const cut = maxLength - suffix.length;
        let truncated = text.slice(0, cut);

        if (wordSafe) {
            truncated = truncated.replace(/\s+\S*$/, '');
        }

        return truncated + suffix;
    }

    static slugify(text) {
        if (!text) return '';

        return text
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim()
            .replace(/[^a-z0-9\s-]/g, '')
            .replace(/\s+/g, '-')
            .replace(/-+/g, '-');
    }

    static capitalizeWords(text) {
        if (!text) return '';
        return text.replace(/\b\p{L}/gu, c => c.toUpperCase());
    }

    static getInitials(text, max = 2) {
        if (!text) return '';

        return text
            .trim()
            .split(/\s+/)
            .slice(0, max)
            .map(w => w[0]?.toUpperCase() || '')
            .join('');
    }

    /* -------------------- File Size -------------------- */
    static formatFileSize(bytes, decimals = 2) {
        if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';

        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.floor(Math.log(bytes) / Math.log(1024));

        return `${(bytes / Math.pow(1024, i)).toFixed(decimals)} ${units[i]}`;
    }
}

/* CommonJS + ES Module */
module.exports = Formatter;
module.exports.default = Formatter;
