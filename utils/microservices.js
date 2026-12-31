// advanced-service-registry.js
const EventEmitter = require("events");
const crypto = require("crypto");

class ServiceRegistry extends EventEmitter {
    constructor(options = {}) {
        super();

        this.services = new Map();
        this.healthChecks = new Map();
        this.roundRobinIndex = new Map();
        this.metrics = new Map();

        // Configuration
        this.healthCheckInterval = options.healthCheckInterval ?? 5000;
        this.maxRetries = options.maxRetries ?? 3;
        this.requestTimeout = options.requestTimeout ?? 3000;

        this.maxServices = options.maxServices ?? 1000;
        this.circuitBreakerThreshold = options.circuitBreakerThreshold ?? 5;
        this.circuitBreakerResetTime = options.circuitBreakerResetTime ?? 30000;

        this.enableHealthChecks = options.enableHealthChecks !== false;
        this.enableMetrics = options.enableMetrics !== false;
        this.autoRecover = options.autoRecover !== false;

        // Lifecycle
        this.startedAt = Date.now();
        this.destroyed = false;
        this.healthInterval = null;

        // Request tracking
        this.activeRequests = new Map();

        // Registry statistics
        this.stats = {
            registered: 0,
            unregistered: 0,
            requests: 0,
            successes: 0,
            failures: 0,
            retries: 0,
            healthChecks: 0,
            healthy: 0,
            unhealthy: 0
        };

        // Health monitoring
        if (this.enableHealthChecks && this.healthCheckInterval > 0) {
            this.healthInterval = setInterval(() => {
                if (!this.destroyed) {
                    this.checkAllHealth().catch(error => {
                        this.emit("healthCheckError", error);
                    });
                }
            }, this.healthCheckInterval);

            this.healthInterval.unref?.();
        }

        // Initial configuration validation
        if (
            !Number.isInteger(this.maxRetries) ||
            this.maxRetries < 0
        ) {
            throw new RangeError("maxRetries must be a non-negative integer");
        }

        if (
            !Number.isFinite(this.requestTimeout) ||
            this.requestTimeout < 0
        ) {
            throw new RangeError("requestTimeout must be non-negative");
        }

        if (
            !Number.isInteger(this.maxServices) ||
            this.maxServices < 1
        ) {
            throw new RangeError("maxServices must be a positive integer");
        }
    }
}

    /**
     * Generate unique instance ID
     */
    generateId() {
        return crypto.randomUUID();
    }

    /**
     * Register service instance
     */
    register(serviceName, url, metadata = {}) {
        const instanceId = metadata.instanceId || this.generateId();

        if (!this.services.has(serviceName)) {
            this.services.set(serviceName, []);
        }

        const service = {
            instanceId,
            url,
            metadata: {
                version: metadata.version || "1.0.0",
                tags: metadata.tags || [],
                weight: metadata.weight || 1,
                region: metadata.region || "global",
                createdAt: new Date(),
                ...metadata
            },
            retries: 0,
            healthy: true,
            lastHealthCheck: Date.now()
        };

        this.services.get(serviceName).push(service);

        this.metrics.set(instanceId, {
            requests: 0,
            failures: 0,
            avgResponseTime: 0
        });

        this.emit("register", {
            serviceName,
            instanceId,
            url
        });

        return () => this.unregister(serviceName, instanceId);
    }

/**
 * Remove service instance
 */
unregister(serviceName, instanceId) {
    const instances = this.services.get(serviceName);

    if (!instances) return false;

    const index = instances.findIndex(
        svc => svc?.instanceId === instanceId
    );

    if (index === -1) return false;

    const [removed] = instances.splice(index, 1);

    if (instances.length === 0) {
        this.services.delete(serviceName);
    }

    this.metrics?.delete(instanceId);

    this.emit("unregister", {
        serviceName,
        instanceId,
        instance: removed
    });

    return true;
}

    /**
     * Get healthy services
     */
    getHealthyServices(serviceName) {
        const services = this.services.get(serviceName) || [];

        return services.filter(svc => svc.healthy);
    }

    /**
     * Round Robin Load Balancer
     */
    getServiceBalanced(serviceName) {
        const healthy = this.getHealthyServices(serviceName);

        if (!healthy.length) {
            throw new Error(
                `❌ No healthy instances available for "${serviceName}"`
            );
        }

        const currentIndex =
            this.roundRobinIndex.get(serviceName) || 0;

        const service = healthy[currentIndex];

        const nextIndex =
            (currentIndex + 1) % healthy.length;

        this.roundRobinIndex.set(serviceName, nextIndex);

        this.trackRequest(service.instanceId);

        return service;
    }

    /**
     * Weighted load balancing
     */
    getWeightedService(serviceName) {
        const healthy = this.getHealthyServices(serviceName);

        if (!healthy.length) {
            throw new Error(
                `❌ No healthy instances available`
            );
        }

        const weightedPool = [];

        for (const svc of healthy) {
            for (let i = 0; i < svc.metadata.weight; i++) {
                weightedPool.push(svc);
            }
        }

        const selected =
            weightedPool[
                Math.floor(Math.random() * weightedPool.length)
            ];

        this.trackRequest(selected.instanceId);

        return selected;
    }

    /**
     * Least connections strategy
     */
    getLeastUsedService(serviceName) {
        const healthy = this.getHealthyServices(serviceName);

        if (!healthy.length) {
            throw new Error(
                `❌ No healthy instances available`
            );
        }

        let best = healthy[0];

        for (const svc of healthy) {
            const currentMetric = this.metrics.get(svc.instanceId);
            const bestMetric = this.metrics.get(best.instanceId);

            if (currentMetric.requests < bestMetric.requests) {
                best = svc;
            }
        }

        this.trackRequest(best.instanceId);

        return best;
    }

    /**
     * Track metrics
     */
    trackRequest(instanceId, responseTime = 0, failed = false) {
        const metric = this.metrics.get(instanceId);

        if (!metric) return;

        metric.requests++;

        if (failed) {
            metric.failures++;
        }

        if (responseTime > 0) {
            metric.avgResponseTime =
                (metric.avgResponseTime + responseTime) / 2;
        }
    }

    /**
     * Attach health checker
     */
    setHealthCheck(serviceName, fn) {
        this.healthChecks.set(serviceName, fn);
    }

    /**
     * Check one service instance
     */
    async checkHealth(serviceName, service) {
        const healthCheck = this.healthChecks.get(serviceName);

        if (!healthCheck) {
            return service.healthy;
        }

        try {
            const timeoutPromise = new Promise((_, reject) =>
                setTimeout(
                    () => reject(new Error("Health check timeout")),
                    this.requestTimeout
                )
            );

            await Promise.race([
                healthCheck(service.url),
                timeoutPromise
            ]);

            service.healthy = true;
            service.retries = 0;
            service.lastHealthCheck = Date.now();

            this.emit("healthy", {
                serviceName,
                instanceId: service.instanceId
            });

            return true;
        } catch (err) {
            service.retries++;

            if (service.retries >= this.maxRetries) {
                service.healthy = false;

                this.emit("unhealthy", {
                    serviceName,
                    instanceId: service.instanceId,
                    error: err.message
                });
            }

            return false;
        }
    }

    /**
     * Check all services
     */
    async checkAllHealth() {
        const results = {};

        for (const [serviceName, services] of this.services) {
            results[serviceName] = [];

            for (const service of services) {
                const status = await this.checkHealth(
                    serviceName,
                    service
                );

                results[serviceName].push({
                    instanceId: service.instanceId,
                    healthy: status
                });
            }
        }

        return results;
    }

    /**
     * Get service metrics
     */
    getMetrics(serviceName = null) {
        const output = [];

        for (const [name, services] of this.services) {
            if (serviceName && name !== serviceName) continue;

            for (const svc of services) {
                output.push({
                    serviceName: name,
                    instanceId: svc.instanceId,
                    url: svc.url,
                    healthy: svc.healthy,
                    retries: svc.retries,
                    metrics: this.metrics.get(svc.instanceId),
                    metadata: svc.metadata
                });
            }
        }

        return output;
    }

    /**
     * List services with filters
     */
    listServices(filter = {}) {
        let result = [];

        for (const [serviceName, services] of this.services) {
            for (const svc of services) {
                result.push({
                    serviceName,
                    instanceId: svc.instanceId,
                    url: svc.url,
                    healthy: svc.healthy,
                    metadata: svc.metadata,
                    lastHealthCheck: svc.lastHealthCheck
                });
            }
        }

        if (filter.tag) {
            result = result.filter(svc =>
                svc.metadata.tags.includes(filter.tag)
            );
        }

        if (filter.version) {
            result = result.filter(
                svc => svc.metadata.version === filter.version
            );
        }

        if (filter.region) {
            result = result.filter(
                svc => svc.metadata.region === filter.region
            );
        }

        return result;
    }

    /**
     * Graceful shutdown
     */
    shutdown() {
        clearInterval(this.healthInterval);

        this.emit("shutdown");

        console.log("🛑 Service Registry shutdown complete");
    }
}

module.exports = ServiceRegistry;
