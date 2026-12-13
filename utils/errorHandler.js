/* =========================
   Resilience (v3 - Production)
========================= */

async _executeWithResilience(entry, error, context = {}) {
    const name = error?.type || error?.constructor?.name || "Error";
    const now = Date.now();

    const breakerLimit = Math.max(1, entry.breaker ?? 5);
    const cooldown = Math.max(0, entry.cooldown ?? 30000);

    let state = this.circuitState.get(name) || {
        failures: 0,
        successes: 0,
        circuitOpenUntil: 0,
        halfOpen: false,
        status: "CLOSED",
        lastFailure: null,
        lastSuccess: null
    };

    // OPEN circuit
    if (state.status === "OPEN") {
        if (now < state.circuitOpenUntil) {
            return null;
        }

        state.status = "HALF_OPEN";
        state.halfOpen = true;
    }

    // Only one request can test a HALF_OPEN circuit.
    if (state.status === "HALF_OPEN" && state.halfOpen !== true) {
        return null;
    }

    if (state.status === "HALF_OPEN" && state._testing) {
        return null;
    }

    if (state.status === "HALF_OPEN") {
        state._testing = true;
    }

    this.circuitState.set(name, state);

    try {
        const result = await this.retry(
            () => this._withTimeout(
                () => {
                    if (context.signal?.aborted) {
                        throw context.signal.reason ||
                            new Error("Operation aborted");
                    }

                    return entry.handler(error, context);
                },
                entry.timeout,
                { signal: context.signal }
            ),
            entry.retries ?? 0,
            entry.retryDelay ?? 300,
            {
                maxDelay: entry.maxRetryDelay ?? 30000,
                jitter: entry.jitter !== false,
                signal: context.signal
            }
        );

        state.failures = 0;
        state.successes++;
        state.circuitOpenUntil = 0;
        state.halfOpen = false;
        state._testing = false;
        state.status = "CLOSED";
        state.lastSuccess = Date.now();

        this.circuitState.set(name, state);

        return result;

    } catch (err) {
        state.failures++;
        state.halfOpen = false;
        state._testing = false;
        state.lastFailure = Date.now();

        if (state.failures >= breakerLimit) {
            state.status = "OPEN";
            state.circuitOpenUntil = Date.now() + cooldown;
        }

        this.circuitState.set(name, state);

        throw err;
    }
}

async _withTimeout(fn, timeout = 0, { signal } = {}) {
    if (signal?.aborted) {
        throw signal.reason || new Error("Operation aborted");
    }

    let timer;
    let abortHandler;

    const execution = Promise.resolve().then(fn);

    if (!timeout && !signal) {
        return execution;
    }

    const guards = [];

    if (timeout > 0) {
        guards.push(new Promise((_, reject) => {
            timer = setTimeout(() => {
                reject(new Error(
                    `Handler timed out after ${timeout}ms`
                ));
            }, timeout);
        }));
    }

    if (signal) {
        guards.push(new Promise((_, reject) => {
            abortHandler = () => {
                reject(signal.reason || new Error("Operation aborted"));
            };

            signal.addEventListener("abort", abortHandler, {
                once: true
            });
        }));
    }

    try {
        return await Promise.race([execution, ...guards]);
    } finally {
        clearTimeout(timer);

        if (abortHandler) {
            signal.removeEventListener("abort", abortHandler);
        }
    }
}

async retry(
    fn,
    retries = 0,
    delay = 300,
    {
        maxDelay = 30000,
        jitter = true,
        signal = null,
        retryOn = null
    } = {}
) {
    const attempts = Math.max(
        0,
        Math.floor(Number(retries) || 0)
    );

    let lastError;

    for (let attempt = 0; attempt <= attempts; attempt++) {
        if (signal?.aborted) {
            throw signal.reason || new Error("Operation aborted");
        }

        try {
            return await fn();

        } catch (error) {
            lastError = error;

            if (signal?.aborted || attempt === attempts) {
                break;
            }

            if (
                typeof retryOn === "function" &&
                !retryOn(error)
            ) {
                throw error;
            }

            let backoff = Math.min(
                delay * (2 ** attempt),
                maxDelay
            );

            if (jitter) {
                backoff *= 0.5 + Math.random();
            }

            await new Promise((resolve, reject) => {
                let timer;

                const cleanup = () => {
                    clearTimeout(timer);
                    signal?.removeEventListener("abort", onAbort);
                };

                const onAbort = () => {
                    cleanup();
                    reject(
                        signal.reason || new Error("Operation aborted")
                    );
                };

                timer = setTimeout(() => {
                    cleanup();
                    resolve();
                }, backoff);

                signal?.addEventListener("abort", onAbort, {
                    once: true
                });
            });
        }
    }

    throw lastError;
}

/* =========================
   Rate Limiting
========================= */

_allowLog() {
    const now = Date.now();
    const rl = this.rateLimit;

    if (now - rl.lastRefill >= rl.refillMs) {
        const intervals = Math.floor(
            (now - rl.lastRefill) / rl.refillMs
        );

        rl.tokens = Math.min(
            rl.capacity,
            rl.tokens + intervals * rl.capacity
        );

        rl.lastRefill += intervals * rl.refillMs;
    }

    if (rl.tokens <= 0) return false;

    rl.tokens--;
    return true;
}

/* =========================
   Error Creation
========================= */

createError(message, {
    type = "GeneralError",
    severity = "error",
    domain = "app",
    tags = {},
    cause = null,
    context = {}
} = {}) {
    const err = new Error(String(message), { cause });

    err.type = type;
    err.severity = severity;
    err.domain = domain;
    err.tags = { ...tags };
    err.context = { ...context };
    err.timestamp = new Date().toISOString();

    err.traceId =
        globalThis.crypto?.randomUUID?.() ??
        `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

    return err;
}

/* =========================
   Payload & Utilities
========================= */

_buildPayload(error, context = {}) {
    const err = error instanceof Error
        ? error
        : new Error(String(error ?? "Unknown error"));

    const traceId =
        err.traceId ??
        globalThis.crypto?.randomUUID?.() ??
        `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

    return {
        name: err.name,
        type: err.type || err.constructor.name,
        message: err.message,
        severity: err.severity || "error",
        domain: err.domain || "app",
        tags: { ...(err.tags || {}) },
        stack: err.stack,
        cause: err.cause
            ? {
                name: err.cause.name,
                message: err.cause.message
            }
            : null,
        traceId,
        context: {
            ...(err.context || {}),
            ...context
        },
        timestamp: err.timestamp || new Date().toISOString()
    };
}
