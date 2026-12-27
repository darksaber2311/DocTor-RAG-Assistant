import {
  DB_NAME,
  DB_SCHEMA_VERSION,
  INDEX_NAMES,
  STORE_NAMES,
  StorageError,
} from '../../types/storage';

let cachedDbPromise: Promise<IDBDatabase> | null = null;
let cachedFactory: IDBFactory | null = null;

function getIndexedDbFactory(): IDBFactory {
  const factory =
    typeof globalThis !== 'undefined' ? globalThis.indexedDB : undefined;
  if (!factory) {
    throw new StorageError(
      'unavailable',
      'Browser storage (IndexedDB) is not available in this browser or context.',
    );
  }
  return factory;
}

export function classifyDomStorageError(error: unknown, fallbackMessage: string): StorageError {
  if (error instanceof StorageError) {
    return error;
  }
  const name =
    error && typeof error === 'object' && 'name' in error
      ? String((error as { name?: unknown }).name)
      : '';
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message)
      : '';

  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED') {
    return new StorageError(
      'quota',
      'Browser storage quota exceeded. Delete unused documents to free space and try again.',
      error,
    );
  }
  if (name === 'SecurityError' || name === 'InvalidStateError') {
    return new StorageError(
      'unavailable',
      'Browser storage (IndexedDB) is blocked or unavailable in this session.',
      error,
    );
  }
  if (name === 'VersionError' || name === 'DataError' || name === 'DataCloneError') {
    return new StorageError(
      'corrupted',
      message || 'Stored workspace data appears incompatible or corrupted.',
      error,
    );
  }

  return new StorageError('transaction', message || fallbackMessage, error);
}

function applySchemaMigrations(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains(STORE_NAMES.documents)) {
    const docStore = db.createObjectStore(STORE_NAMES.documents, {
      keyPath: 'documentId',
    });
    docStore.createIndex(INDEX_NAMES.documentsByUploadedAt, 'uploadedAt', {
      unique: false,
    });
    docStore.createIndex(INDEX_NAMES.documentsByFilename, 'filename', {
      unique: false,
    });
    docStore.createIndex(INDEX_NAMES.documentsByFileType, 'fileType', {
      unique: false,
    });
  }

  if (!db.objectStoreNames.contains(STORE_NAMES.chunks)) {
    const chunkStore = db.createObjectStore(STORE_NAMES.chunks, {
      keyPath: 'id',
    });
    chunkStore.createIndex(INDEX_NAMES.chunksByDocumentId, 'documentId', {
      unique: false,
    });
    chunkStore.createIndex(
      INDEX_NAMES.chunksByDocumentChunkIndex,
      ['documentId', 'chunkIndex'],
      { unique: false },
    );
  }

  if (!db.objectStoreNames.contains(STORE_NAMES.workspace)) {
    db.createObjectStore(STORE_NAMES.workspace, {
      keyPath: 'key',
    });
  }

  // Schema v2: add separate stores for conversation history without touching v1 workspace data.
  if (!db.objectStoreNames.contains(STORE_NAMES.conversations)) {
    const convStore = db.createObjectStore(STORE_NAMES.conversations, {
      keyPath: 'id',
    });
    convStore.createIndex(INDEX_NAMES.conversationsByUpdatedAt, 'updatedAt', {
      unique: false,
    });
  }

  if (!db.objectStoreNames.contains(STORE_NAMES.messages)) {
    const msgStore = db.createObjectStore(STORE_NAMES.messages, {
      keyPath: 'id',
    });
    msgStore.createIndex(INDEX_NAMES.messagesByConversationId, 'conversationId', {
      unique: false,
    });
    msgStore.createIndex(
      INDEX_NAMES.messagesByConversationOrder,
      ['conversationId', 'order'],
      { unique: false },
    );
  }
}

/**
 * Open (or reuse) the centralized DocTor IndexedDB connection.
 * Automatically handles schema upgrades and resets the cached handle if closed
 * or if the underlying IDBFactory changed (e.g. across test environments).
 */
export function openWorkspaceDb(): Promise<IDBDatabase> {
  let factory: IDBFactory;
  try {
    factory = getIndexedDbFactory();
  } catch (err) {
    return Promise.reject(err);
  }

  if (cachedDbPromise && cachedFactory === factory) {
    return cachedDbPromise;
  }

  cachedFactory = factory;
  const openPromise = new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DB_NAME, DB_SCHEMA_VERSION);
    } catch (err) {
      cachedDbPromise = null;
      reject(
        classifyDomStorageError(
          err,
          'Unable to open browser storage (IndexedDB).',
        ),
      );
      return;
    }

    request.onupgradeneeded = () => {
      try {
        applySchemaMigrations(request.result);
      } catch (err) {
        reject(
          classifyDomStorageError(
            err,
            'Failed to initialize browser storage schema.',
          ),
        );
      }
    };

    request.onblocked = () => {
      cachedDbPromise = null;
      reject(
        new StorageError(
          'unavailable',
          'Browser storage upgrade is blocked by another open DocTor tab. Please close other tabs and retry.',
        ),
      );
    };

    request.onerror = () => {
      cachedDbPromise = null;
      reject(
        classifyDomStorageError(
          request.error,
          'Failed to open browser storage (IndexedDB).',
        ),
      );
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        if (cachedDbPromise === openPromise) {
          cachedDbPromise = null;
        }
      };
      db.onclose = () => {
        if (cachedDbPromise === openPromise) {
          cachedDbPromise = null;
        }
      };
      resolve(db);
    };
  });

  cachedDbPromise = openPromise;
  return openPromise;
}

/**
 * Close and clear the cached database handle (used to simulate app restarts in tests).
 */
export async function resetDbConnection(): Promise<void> {
  const current = cachedDbPromise;
  cachedDbPromise = null;
  cachedFactory = null;
  if (!current) {
    return;
  }
  try {
    const db = await current;
    db.close();
  } catch {
    // Ignore errors when closing a failed open attempt.
  }
}

/** Convert an IDBRequest into a typed Promise. */
export function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(
        classifyDomStorageError(
          request.error,
          'IndexedDB request failed.',
        ),
      );
  });
}

/** Wait for an IDBTransaction to fully commit or reject on error/abort. */
export function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    tx.oncomplete = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    tx.onabort = () => {
      if (!settled) {
        settled = true;
        reject(
          classifyDomStorageError(
            tx.error,
            'Browser storage transaction was aborted; no changes were saved.',
          ),
        );
      }
    };
    tx.onerror = () => {
      if (!settled) {
        settled = true;
        reject(
          classifyDomStorageError(
            tx.error,
            'Browser storage transaction failed; no changes were saved.',
          ),
        );
      }
    };
  });
}
