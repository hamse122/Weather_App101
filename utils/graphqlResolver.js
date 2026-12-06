// Advanced GraphQL Resolver Utility
class GraphQLResolver {
    constructor(options = {}) {
        this.resolvers = new Map();          // type -> field -> config
        this.directives = new Map();         // name -> fn
        this.globalMiddleware = [];

        this.enableCache = options.cache ?? false;
        this.cache = new Map();
        this.onError = options.onError || null;
    }

    // -------------------------
    // RESOLVERS
    // -------------------------
    addResolver(type, field, resolver, options = {}) {
        if (!this.resolvers.has(type)) {
            this.resolvers.set(type, new Map());
        }

        this.resolvers.get(type).set(field, {
            resolver,
            middleware: options.middleware || [],
            cache: options.cache ?? false
        });

        return this;
    }

    getResolver(type, field) {
        return this.resolvers.get(type)?.get(field);
    }

    // -------------------------
    // MIDDLEWARE
    // -------------------------
    use(middleware) {
        this.globalMiddleware.push(middleware);
        return this;
    }

    // -------------------------
    // DIRECTIVES
    // -------------------------
    addDirective(name, directiveFn) {
        this.directives.set(name, directiveFn);
        return this;
    }

    async applyDirectives(resolverFn, parent, args, ctx, info) {
        const fieldDirectives = info?.fieldNodes?.[0]?.directives || [];

        let fn = resolverFn;

        for (const dir of fieldDirectives) {
            const directive = this.directives.get(dir.name.value);
            if (directive) {
                fn = directive(fn, dir, ctx);
            }
        }

        return fn(parent, args, ctx, info);
    }

// -------------------------
// EXECUTION PIPELINE (v3)
// -------------------------

async executeMiddleware(stack, parent, args, ctx, info, resolverFn) {
    let index = -1;

    const dispatch = async (position) => {
        if (position <= index) {
            throw new Error("next() called multiple times");
        }

        index = position;

        if (position >= stack.length) {
            return resolverFn(parent, args, ctx, info);
        }

        const middleware = stack[position];

        if (typeof middleware !== "function") {
            throw new TypeError(`Invalid middleware at index ${position}`);
        }

        return middleware(
            parent,
            args,
            ctx,
            info,
            () => dispatch(position + 1)
        );
    };

    return dispatch(0);
}

async resolve(parent, args, context, info) {
    const { parentType, fieldName } = info;

    const config = this.getResolver(parentType.name, fieldName);

    if (!config) {
        return parent?.[fieldName];
    }

    let serializedArgs;

    try {
        serializedArgs = JSON.stringify(args ?? {});
    } catch {
        throw new Error("Unable to serialize resolver arguments");
    }

    const cacheKey = `${parentType.name}.${fieldName}:${serializedArgs}`;

    const cacheEnabled =
        this.enableCache &&
        config.cache &&
        !context?.bypassCache;

    // -------------------------
    // CACHE LOOKUP
    // -------------------------

    if (cacheEnabled) {
        const cached = this.cache.get(cacheKey);

        if (cached !== undefined) {
            if (
                cached &&
                typeof cached === "object" &&
                Object.hasOwn(cached, "expiresAt")
            ) {
                if (
                    cached.expiresAt === null ||
                    cached.expiresAt > Date.now()
                ) {
                    return cached.value;
                }

                this.cache.delete(cacheKey);
            } else {
                // Backward compatibility with existing cache entries
                return cached;
            }
        }
    }

    try {
        // -------------------------
        // RESOLVER
        // -------------------------

        const resolverFn = async (p, a, c, i) => {
            if (typeof config.resolver !== "function") {
                throw new TypeError(
                    `Resolver ${parentType.name}.${fieldName} is not a function`
                );
            }

            return this.applyDirectives(
                config.resolver,
                p,
                a,
                c,
                i
            );
        };

        // -------------------------
        // MIDDLEWARE
        // -------------------------

        const middlewareStack = [
            ...(this.globalMiddleware || []),
            ...(config.middleware || [])
        ];

        const result = await this.executeMiddleware(
            middlewareStack,
            parent,
            args,
            context,
            info,
            resolverFn
        );

        // -------------------------
        // CACHE STORAGE
        // -------------------------

        if (cacheEnabled) {
            const ttl = config.cacheTTL ?? 0;

            this.cache.set(cacheKey, {
                value: result,
                expiresAt: ttl > 0
                    ? Date.now() + ttl
                    : null
            });
        }

        return result;

    } catch (error) {

        // -------------------------
        // ERROR HANDLING
        // -------------------------

        if (typeof this.onError === "function") {
            try {
                await this.onError(error, {
                    parent,
                    args,
                    context,
                    info,
                    resolver: `${parentType.name}.${fieldName}`
                });
            } catch (handlerError) {
                error.handlerError = handlerError;
            }
        }

        throw error;
    }
}

    // -------------------------
    // BUILD GRAPHQL RESOLVERS
    // -------------------------
    buildResolvers() {
        const resolvers = {};

        for (const [typeName, fields] of this.resolvers) {
            resolvers[typeName] = {};
            for (const fieldName of fields.keys()) {
                resolvers[typeName][fieldName] = (parent, args, ctx, info) =>
                    this.resolve(parent, args, ctx, info);
            }
        }

        return resolvers;
    }

    
    // -------------------------
    // UTILITIES
    // -------------------------
    clearCache() {
        this.cache.clear();
    }
}

module.exports = GraphQLResolver;
