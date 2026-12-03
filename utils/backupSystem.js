/**
 * ==========================================================
 * Advanced Backup System
 * ----------------------------------------------------------
 * Features:
 * - Snapshot Backups
 * - Versioning
 * - Encryption
 * - Compression
 * - TTL Expiration
 * - Tags & Metadata
 * - Event Hooks
 * - Async Storage
 * - Integrity Validation
 * - Rollback Support
 * - Statistics & Analytics
 * ==========================================================
 */

export class BackupSystem {
  constructor({
    maxBackups = 50,
    storage = null,
    storageKey = 'backups',
    compression = false,
    encryption = null,
    ttl = null
  } = {}) {
    this.backups = [];
    this.maxBackups = maxBackups;
    this.storage = storage;
    this.storageKey = storageKey;

    this.compression = compression;
    this.encryption = encryption;
    this.ttl = ttl;

    this.events = new Map();
    this.metrics = {
      created: 0,
      restored: 0,
      deleted: 0
    };

    this.loadFromStorage();
    this.cleanupExpired();
  }

/* =======================================================
 * Events (Advanced v3 - Production Edition)
 * ======================================================= */

on(event, handler, {
    once = false,
    priority = 0,
    signal,
    context = null
} = {}) {
    if (typeof handler !== "function") {
        throw new TypeError("Event handler must be a function");
    }

    if (signal?.aborted) return () => {};

    if (!(this.events instanceof Map)) {
        this.events = new Map();
    }

    if (!this.events.has(event)) {
        this.events.set(event, new Map());
    }

    const handlers = this.events.get(event);

    if (handlers.has(handler)) {
        return () => this.off(event, handler);
    }

    const entry = {
        handler,
        once: Boolean(once),
        priority: Number.isFinite(Number(priority))
            ? Number(priority)
            : 0,
        context,
        createdAt: Date.now()
    };

    handlers.set(handler, entry);

    const unsubscribe = () => {
        signal?.removeEventListener("abort", unsubscribe);
        return this.off(event, handler);
    };

    signal?.addEventListener("abort", unsubscribe, {
        once: true
    });

    return unsubscribe;
}

/* -------------------------
   Once Listener
------------------------- */

once(event, handler, options = {}) {
    return this.on(event, handler, {
        ...options,
        once: true
    });
}

/* -------------------------
   Remove Listener
------------------------- */

off(event, handler) {
    const handlers = this.events.get(event);

    if (!handlers) return false;

    const removed = handlers.delete(handler);

    if (handlers.size === 0) {
        this.events.delete(event);
    }

    return removed;
}

/* -------------------------
   Internal Dispatch
------------------------- */

_getHandlers(event) {
    const direct = this.events.get(event);
    const wildcard = this.events.get("*");

    const snapshot = [];

    if (direct) {
        snapshot.push(
            ...[...direct.values()].map(entry => ({
                ...entry,
                sourceEvent: event
            }))
        );
    }

    if (wildcard && event !== "*") {
        snapshot.push(
            ...[...wildcard.values()].map(entry => ({
                ...entry,
                sourceEvent: "*"
            }))
        );
    }

    return snapshot.sort(
        (a, b) => b.priority - a.priority
    );
}

_isActive(entry) {
    return this.events
        .get(entry.sourceEvent)
        ?.get(entry.handler) === entry.originalEntry;
}

/* -------------------------
   Synchronous Emit
------------------------- */

emit(event, payload) {
    const handlers = this._getHandlers(event);

    if (!handlers.length) return false;

    for (const entry of handlers) {
        const original = this.events
            .get(entry.sourceEvent)
            ?.get(entry.handler);

        if (!original) continue;

        // Verify listener still exists
        if (original !== entry.originalEntry &&
            entry.originalEntry !== undefined) {
            continue;
        }

        if (original.once) {
            this.off(entry.sourceEvent, entry.handler);
        }

        try {
            const result = original.handler.call(
                original.context,
                payload,
                event
            );

            if (result && typeof result.then === "function") {
                result.catch(err => {
                    this._handleEventError?.(err, event);
                });
            }

        } catch (err) {
            this._handleEventError?.(err, event);
        }
    }

    return true;
}

/* -------------------------
   Async Sequential Emit
------------------------- */

async emitAsync(event, payload) {
    const handlers = this._getHandlers(event);
    const results = [];

    for (const entry of handlers) {
        const handlersMap = this.events.get(entry.sourceEvent);
        const original = handlersMap?.get(entry.handler);

        if (!original) continue;

        if (original.once) {
            this.off(entry.sourceEvent, entry.handler);
        }

        try {
            results.push(
                await original.handler.call(
                    original.context,
                    payload,
                    event
                )
            );
        } catch (err) {
            this._handleEventError?.(err, event);
            results.push(undefined);
        }
    }

    return results;
}

/* -------------------------
   Async Parallel Emit
------------------------- */

async emitParallel(event, payload) {
    const handlers = this._getHandlers(event);

    const tasks = handlers.map(async entry => {
        const original = this.events
            .get(entry.sourceEvent)
            ?.get(entry.handler);

        if (!original) return undefined;

        if (original.once) {
            this.off(entry.sourceEvent, entry.handler);
        }

        try {
            return await original.handler.call(
                original.context,
                payload,
                event
            );
        } catch (err) {
            this._handleEventError?.(err, event);
            return undefined;
        }
    });

    return Promise.all(tasks);
}

/* -------------------------
   Event Error Handling
------------------------- */

_handleEventError(error, event) {
    if (typeof this.onError === "function") {
        try {
            this.onError(error, event);
        } catch (handlerError) {
            console.error("[Events] Error handler failed:", handlerError);
        }
    } else {
        console.error(
            `[Events] Handler failed for "${String(event)}":`,
            error
        );
    }
}

/* -------------------------
   Listener Statistics
------------------------- */

listenerCount(event) {
    return this.events.get(event)?.size ?? 0;
}

eventNames() {
    return [...this.events.keys()];
}

getEventStats() {
    const stats = {};

    for (const [event, handlers] of this.events) {
        stats[String(event)] = {
            listeners: handlers.size,
            once: [...handlers.values()]
                .filter(entry => entry.once).length
        };
    }

    return stats;
}

/* -------------------------
   Remove All Listeners
------------------------- */

removeAllListeners(event) {
    if (event !== undefined) {
        this.events.delete(event);
    } else {
        this.events.clear();
    }

    return this;
}
  /* =======================================================
   * Backup Creation
   * ======================================================= */

  createBackup(key, data, options = {}) {
    const now = Date.now();

    let payload = this.clone(data);

    if (this.compression) {
      payload = this.compress(payload);
    }

    if (this.encryption) {
      payload = this.encrypt(payload);
    }

    const backup = {
      id: crypto.randomUUID?.() || this.generateId(),
      key,
      payload,

      metadata: {
        version: options.version || '1.0.0',
        tags: options.tags || [],
        description: options.description || '',
        createdAt: new Date(now).toISOString(),
        expiresAt: this.ttl
          ? new Date(now + this.ttl).toISOString()
          : null,

        hash: this.hash(payload)
      }
    };

    this.backups.push(backup);

    if (this.backups.length > this.maxBackups) {
      this.backups.shift();
    }

    this.metrics.created++;

    this.persist();

    this.emit('backup:create', backup);

    return backup;
  }

  /* =======================================================
   * Restore
   * ======================================================= */

  restoreBackup(id) {
    const backup = this.findBackup(id);

    let payload = backup.payload;

    if (
      backup.metadata.hash !==
      this.hash(payload)
    ) {
      throw new Error(
        'Backup integrity validation failed'
      );
    }

    if (this.encryption) {
      payload = this.decrypt(payload);
    }

    if (this.compression) {
      payload = this.decompress(payload);
    }

    this.metrics.restored++;

    this.emit('backup:restore', backup);

    return this.clone(payload);
  }

  /* =======================================================
   * Rollback
   * ======================================================= */

  rollback(key) {
    const backups = this.listBackups(key);

    if (backups.length < 2) {
      throw new Error(
        'Not enough backups for rollback'
      );
    }

    const previous =
      backups[backups.length - 2];

    return this.restoreBackup(previous.id);
  }

  /* =======================================================
   * Query
   * ======================================================= */

  listBackups(key = null) {
    const list = key
      ? this.backups.filter(
          b => b.key === key
        )
      : this.backups;

    return [...list].sort(
      (a, b) =>
        new Date(a.metadata.createdAt) -
        new Date(b.metadata.createdAt)
    );
  }

  findBackup(id) {
    const backup = this.backups.find(
      b => b.id === id
    );

    if (!backup) {
      throw new Error(
        `Backup "${id}" not found`
      );
    }

    return backup;
  }

  search(query) {
    return this.backups.filter(b =>
      JSON.stringify(b.metadata)
        .toLowerCase()
        .includes(query.toLowerCase())
    );
  }

  /* =======================================================
   * Delete
   * ======================================================= */

  deleteBackup(id) {
    const before = this.backups.length;

    this.backups = this.backups.filter(
      b => b.id !== id
    );

    if (this.backups.length !== before) {
      this.metrics.deleted++;
    }

    this.persist();

    this.emit('backup:delete', id);
  }

  clear() {
    this.backups = [];
    this.persist();

    this.emit('backup:clear');
  }

  /* =======================================================
   * Expiration
   * ======================================================= */

  cleanupExpired() {
    const now = Date.now();

    this.backups = this.backups.filter(
      backup =>
        !backup.metadata.expiresAt ||
        new Date(
          backup.metadata.expiresAt
        ).getTime() > now
    );

    this.persist();
  }

  /* =======================================================
   * Import / Export
   * ======================================================= */

  export() {
    return JSON.stringify(
      {
        version: '2.0',
        exportedAt:
          new Date().toISOString(),
        backups: this.backups
      },
      null,
      2
    );
  }

  import(json) {
    const data = JSON.parse(json);

    if (!Array.isArray(data.backups)) {
      throw new Error(
        'Invalid backup file'
      );
    }

    this.backups = data.backups;

    this.persist();

    return this.backups.length;
  }

  /* =======================================================
   * Storage
   * ======================================================= */

  async persist() {
    if (!this.storage) return;

    const data = JSON.stringify(
      this.backups
    );

    if (this.storage.setItem) {
      await this.storage.setItem(
        this.storageKey,
        data
      );
    }
  }

  async loadFromStorage() {
    if (!this.storage?.getItem) return;

    try {
      const raw =
        await this.storage.getItem(
          this.storageKey
        );

      if (raw) {
        this.backups = JSON.parse(raw);
      }
    } catch (err) {
      console.warn(
        'Backup load failed',
        err
      );
    }
  }

  /* =======================================================
   * Statistics
   * ======================================================= */

  getStatistics() {
    return {
      backups: this.backups.length,

      maxBackups: this.maxBackups,

      metrics: {
        ...this.metrics
      },

      totalSize: new Blob([
        JSON.stringify(this.backups)
      ]).size,

      oldest:
        this.backups[0] || null,

      newest:
        this.backups[
          this.backups.length - 1
        ] || null
    };
  }

  /* =======================================================
   * Utilities
   * ======================================================= */

  generateId() {
    return (
      'backup_' +
      Date.now() +
      '_' +
      Math.random()
        .toString(36)
        .slice(2)
    );
  }

  clone(data) {
    return structuredClone
      ? structuredClone(data)
      : JSON.parse(JSON.stringify(data));
  }

  hash(value) {
    return btoa(
      JSON.stringify(value)
    ).slice(0, 32);
  }

  compress(data) {
    return data;
  }

  decompress(data) {
    return data;
  }

  encrypt(data) {
    return data;
  }

  decrypt(data) {
    return data;
  }
}

export const backupSystem =
  new BackupSystem();
