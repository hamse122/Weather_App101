/**
 * DatabaseManager
 * - Driver-based connection abstraction
 * - Connection pooling
 * - Safe query builder with bindings
 */
class DatabaseManager {
    constructor(options = {}) {
        this.drivers = new Map();
        this.pools = new Map();
        this.defaultDriver = options.defaultDriver ?? null;

        this.poolConfig = {
            max: options.poolMax ?? 10,
            idleTimeout: options.idleTimeout ?? 30_000,
            acquireTimeout: options.acquireTimeout ?? 10_000
        };
    }

    /* ---------------------------------- */
    /* Driver Management                  */
    /* ---------------------------------- */

    registerDriver(name, driver) {
        if (!driver || typeof driver.createConnection !== 'function') {
            throw new Error('Driver must implement createConnection(config)');
        }
        this.drivers.set(name, driver);
        if (!this.defaultDriver) this.defaultDriver = name;
        return this;
    }

    
/* ---------------------------------- */
/* Pool Handling (Advanced v2)        */
/* ---------------------------------- */

async connect(config = {}) {
    const driverName = config.driver ?? this.defaultDriver;

    if (!driverName) {
        throw new Error("No database driver registered");
    }

    const driver = this.drivers.get(driverName);

    if (!driver) {
        throw new Error(`Driver "${driverName}" not registered`);
    }

    const key = this.getPoolKey(driverName, config);

    let pool = this.pools.get(key);

    if (!pool) {
        pool = this.createPool(driver, config);
        this.pools.set(key, pool);
    }

    return pool.acquire();
}

getPoolKey(driver, config) {
    const {
        host = "localhost",
        port = "",
        database = "",
        user = ""
    } = config;

    return JSON.stringify([driver, host, port, database, user]);
}

createPool(driver, config) {
    const connections = new Set();
    const queue = [];

    let closed = false;
    let creating = 0;

    const max = Math.max(1, this.poolConfig.max || 10);
    const acquireTimeout = this.poolConfig.acquireTimeout ?? 30000;
    const idleTimeout = this.poolConfig.idleTimeout ?? 60000;

    const createConnection = async () => {
        creating++;

        try {
            const instance = await driver.createConnection(config);

            if (!instance) {
                throw new Error("Failed to create DB connection");
            }

            const connection = {
                instance,
                busy: true,
                lastUsed: Date.now(),
                createdAt: Date.now()
            };

            connections.add(connection);

            return connection;
        } finally {
            creating--;
        }
    };

    const destroy = async connection => {
        if (!connections.has(connection)) return;

        connections.delete(connection);

        const instance = connection.instance;

        try {
            if (typeof instance.close === "function") {
                await instance.close();
            } else if (typeof instance.end === "function") {
                await instance.end();
            }
        } catch (error) {
            this.logger?.error?.("Connection destruction failed", error);
        }
    };

    const isValid = async connection => {
        try {
            if (typeof driver.validateConnection === "function") {
                return await driver.validateConnection(connection.instance);
            }

            if (typeof connection.instance.isValid === "function") {
                return await connection.instance.isValid();
            }

            return true;
        } catch {
            return false;
        }
    };

    const acquire = async () => {
        if (closed) {
            throw new Error("Pool is closed");
        }

        // Reuse an available connection.
        for (const connection of connections) {
            if (!connection.busy) {
                connection.busy = true;

                if (await isValid(connection)) {
                    return connection.instance;
                }

                await destroy(connection);
                break;
            }
        }

        // Create a new connection if capacity allows.
        if (connections.size + creating < max) {
            const connection = await createConnection();

            if (closed) {
                await destroy(connection);
                throw new Error("Pool closed during connection creation");
            }

            return connection.instance;
        }

        // Wait for an available connection.
        return new Promise((resolve, reject) => {
            let timer;

            const entry = {
                resolve,
                reject,
                active: true
            };

            const remove = () => {
                if (!entry.active) return false;

                entry.active = false;
                const index = queue.indexOf(entry);

                if (index !== -1) {
                    queue.splice(index, 1);
                }

                clearTimeout(timer);
                return true;
            };

            if (acquireTimeout > 0) {
                timer = setTimeout(() => {
                    if (remove()) {
                        reject(new Error("Database connection acquire timeout"));
                    }
                }, acquireTimeout);

                timer.unref?.();
            }

            queue.push(entry);
        });
    };

    const release = instance => {
        const connection = [...connections].find(
            c => c.instance === instance
        );

        if (!connection || !connection.busy) {
            return false;
        }

        connection.lastUsed = Date.now();
        connection.busy = false;

        while (queue.length) {
            const next = queue.shift();

            if (!next.active) continue;

            next.active = false;
            clearTimeout(next.timer);

            connection.busy = true;
            next.resolve(instance);

            return true;
        }

        return true;
    };

    const cleanup = async () => {
        if (closed) return;

        const now = Date.now();

        for (const connection of connections) {
            if (
                !connection.busy &&
                connections.size > 1 &&
                now - connection.lastUsed >= idleTimeout
            ) {
                await destroy(connection);
            }
        }
    };

    const close = async () => {
        if (closed) return;

        closed = true;
        clearInterval(interval);

        for (const entry of queue.splice(0)) {
            if (!entry.active) continue;

            entry.active = false;
            clearTimeout(entry.timer);
            entry.reject(new Error("Pool is shutting down"));
        }

        await Promise.all(
            [...connections].map(destroy)
        );
    };

    const interval = setInterval(cleanup, idleTimeout);
    interval.unref?.();

    return {
        acquire,
        release,
        cleanup,
        close,

        getStats: () => ({
            total: connections.size,
            busy: [...connections].filter(c => c.busy).length,
            idle: [...connections].filter(c => !c.busy).length,
            creating,
            waiting: queue.length,
            closed
        })
    };
}
/* ---------------------------------- */
/* Query Execution (v2)               */
/* ---------------------------------- */

async query(fn, config = {}) {
    if (typeof fn !== "function") {
        throw new TypeError("Query callback must be a function");
    }

    const {
        driver = this.defaultDriver,
        timeout = 30000,
        retries = 0,
        retryDelay = 500,
        signal,
        ...connectionConfig
    } = config;

    const key = this.getPoolKey(driver, connectionConfig);
    const pool = this.pools.get(key);

    if (!pool) {
        throw new Error(`Connection pool '${key}' not found`);
    }

    if (signal?.aborted) {
        throw signal.reason ?? new Error("Query aborted");
    }

    let conn;
    let released = false;

    const release = async () => {
        if (released || !conn) return;

        released = true;
        await pool.release(conn);
    };

    try {
        conn = await this.connect({
            ...connectionConfig,
            driver
        });

        if (!conn) {
            throw new Error("Failed to acquire database connection");
        }

        if (signal?.aborted) {
            throw signal.reason ?? new Error("Query aborted");
        }

        const builder = this.createQueryBuilder({
            ...connectionConfig,
            driver
        });

        let attempt = 0;

        while (true) {
            try {
                const execution = Promise.resolve(
                    fn(conn, builder)
                );

                if (!timeout && !signal) {
                    return await execution;
                }

                const controls = [];

                if (timeout > 0) {
                    controls.push(
                        new Promise((_, reject) => {
                            const timer = setTimeout(
                                () => reject(
                                    new Error(`Query timed out after ${timeout}ms`)
                                ),
                                timeout
                            );

                            execution.finally(() => clearTimeout(timer)).catch(() => {});
                        })
                    );
                }

                if (signal) {
                    controls.push(
                        new Promise((_, reject) => {
                            const abort = () => reject(
                                signal.reason ?? new Error("Query aborted")
                            );

                            signal.addEventListener("abort", abort, {
                                once: true
                            });

                            execution.finally(() =>
                                signal.removeEventListener("abort", abort)
                            ).catch(() => {});
                        })
                    );
                }

                return await Promise.race([
                    execution,
                    ...controls
                ]);

            } catch (error) {
                if (
                    signal?.aborted ||
                    attempt >= retries ||
                    error.retryable === false
                ) {
                    throw error;
                }

                attempt++;

                await new Promise(resolve =>
                    setTimeout(resolve, retryDelay * attempt)
                );
            }
        }

    } catch (error) {
        error.queryPool = key;
        error.queryDriver = driver;
        error.queryAttempts = retries + 1;

        throw error;

    } finally {
        await release();
    }
}
/* ---------------------------------- */
/* Query Builder (Advanced & Safe)    */
/* ---------------------------------- */

createQueryBuilder() {
    const clauses = [];
    const bindings = [];
    const identifierPattern = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)*$/;

    const validateIdentifier = (value) => {
        if (typeof value !== "string" || !identifierPattern.test(value)) {
            throw new TypeError(`Invalid SQL identifier: ${value}`);
        }
        return value;
    };

    const validateDirection = (dir) => {
        const direction = String(dir).toUpperCase();

        if (!["ASC", "DESC"].includes(direction)) {
            throw new TypeError("ORDER BY direction must be ASC or DESC");
        }

        return direction;
    };

    const builder = {
        select(fields = "*") {
            const columns = Array.isArray(fields) ? fields : [fields];

            if (columns.length === 0) {
                throw new Error("SELECT requires at least one field");
            }

            const selected = columns.map(field =>
                field === "*" ? "*" : validateIdentifier(field)
            );

            clauses.push(`SELECT ${selected.join(", ")}`);
            return this;
        },

        from(table) {
            clauses.push(`FROM ${validateIdentifier(table)}`);
            return this;
        },

        where(condition, params = []) {
            if (typeof condition !== "string" || !condition.trim()) {
                throw new TypeError("Invalid WHERE condition");
            }

            if (!Array.isArray(params)) {
                throw new TypeError("WHERE parameters must be an array");
            }

            clauses.push(
                `${clauses.some(c => c.startsWith("WHERE") || c.startsWith("AND") || c.startsWith("OR")) ? "AND" : "WHERE"} (${condition})`
            );

            bindings.push(...params);
            return this;
        },

        orWhere(condition, params = []) {
            if (typeof condition !== "string" || !condition.trim()) {
                throw new TypeError("Invalid OR condition");
            }

            clauses.push(`OR (${condition})`);
            bindings.push(...params);
            return this;
        },

        join(table, condition, type = "INNER") {
            const joinType = String(type).toUpperCase();

            if (!["INNER", "LEFT", "RIGHT", "FULL"].includes(joinType)) {
                throw new Error("Invalid JOIN type");
            }

            if (typeof condition !== "string" || !condition.trim()) {
                throw new Error("Invalid JOIN condition");
            }

            clauses.push(
                `${joinType} JOIN ${validateIdentifier(table)} ON ${condition}`
            );

            return this;
        },

        orderBy(field, dir = "ASC") {
            clauses.push(
                `ORDER BY ${validateIdentifier(field)} ${validateDirection(dir)}`
            );
            return this;
        },

        groupBy(fields) {
            const columns = Array.isArray(fields) ? fields : [fields];

            clauses.push(
                `GROUP BY ${columns.map(validateIdentifier).join(", ")}`
            );

            return this;
        },

        having(condition, params = []) {
            if (typeof condition !== "string" || !condition.trim()) {
                throw new Error("Invalid HAVING condition");
            }

            clauses.push(`HAVING ${condition}`);
            bindings.push(...params);
            return this;
        },

        limit(n) {
            if (!Number.isSafeInteger(n) || n < 0) {
                throw new RangeError("LIMIT must be a non-negative integer");
            }

            clauses.push("LIMIT ?");
            bindings.push(n);
            return this;
        },

        offset(n) {
            if (!Number.isSafeInteger(n) || n < 0) {
                throw new RangeError("OFFSET must be a non-negative integer");
            }

            clauses.push("OFFSET ?");
            bindings.push(n);
            return this;
        },

        build() {
            return {
                sql: clauses.join(" "),
                params: [...bindings]
            };
        },

        reset() {
            clauses.length = 0;
            bindings.length = 0;
            return this;
        }
    };

    return builder;
}
    

    /* ---------------------------------- */
    /* Shutdown                           */
    /* ---------------------------------- */

    async close(driverName = null) {
        for (const [key, pool] of this.pools) {
            if (!driverName || key.startsWith(`${driverName}:`)) {
                await pool.close();
                this.pools.delete(key);
            }
        }
    }
}

module.exports = DatabaseManager;
