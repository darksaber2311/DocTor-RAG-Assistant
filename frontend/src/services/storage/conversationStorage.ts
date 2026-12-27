import type { CitationRecord } from '../../types/api';
import {
  INDEX_NAMES,
  STORE_NAMES,
  StorageError,
  type ChatMessageRole,
  type StoredConversation,
  type StoredMessage,
} from '../../types/storage';
import {
  classifyDomStorageError,
  openWorkspaceDb,
  requestToPromise,
  transactionDone,
} from './indexedDb';

const DEFAULT_TITLE = 'New conversation';
const MAX_TITLE_LENGTH = 64;

let conversationMutationQueue: Promise<void> = Promise.resolve();

function runExclusive<T>(operation: () => Promise<T>): Promise<T> {
  const result = conversationMutationQueue.then(operation, operation);
  conversationMutationQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function generateId(prefix: string): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  const bytes = new Uint8Array(6);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

function deriveConversationTitle(content: string): string {
  const normalized = content.trim().replace(/\s+/g, ' ');
  if (!normalized) {
    return DEFAULT_TITLE;
  }
  if (normalized.length <= MAX_TITLE_LENGTH) {
    return normalized;
  }
  return `${normalized.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`;
}

function sortConversationsNewestFirst(
  items: StoredConversation[],
): StoredConversation[] {
  return [...items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function deleteMessagesForConversationInTx(
  messageStore: IDBObjectStore,
  conversationId: string,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const index = messageStore.index(INDEX_NAMES.messagesByConversationId);
    const req = index.openCursor(IDBKeyRange.only(conversationId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      } else {
        resolve();
      }
    };
    req.onerror = () =>
      reject(
        classifyDomStorageError(
          req.error,
          `Failed to delete messages for conversation '${conversationId}'.`,
        ),
      );
  });
}

/** Create and persist a new empty conversation. */
export async function createConversation(
  options: { workspaceId?: string | null; title?: string } = {},
): Promise<StoredConversation> {
  return runExclusive(async () => {
    const db = await openWorkspaceDb();
    const nowIso = new Date().toISOString();
    const conversation: StoredConversation = {
      id: generateId('conv'),
      workspaceId: options.workspaceId ?? null,
      title: options.title?.trim() || DEFAULT_TITLE,
      messageCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const tx = db.transaction([STORE_NAMES.conversations], 'readwrite');
    tx.objectStore(STORE_NAMES.conversations).put(conversation);
    await transactionDone(tx);
    return conversation;
  });
}

/** List all saved conversations ordered by most recently updated. */
export async function listConversations(): Promise<StoredConversation[]> {
  const db = await openWorkspaceDb();
  const tx = db.transaction([STORE_NAMES.conversations], 'readonly');
  const items = (await requestToPromise(
    tx.objectStore(STORE_NAMES.conversations).getAll(),
  )) as StoredConversation[];
  await transactionDone(tx);
  return sortConversationsNewestFirst(items);
}

/** Fetch a single conversation record by ID. */
export async function getConversationById(
  conversationId: string,
): Promise<StoredConversation | null> {
  const db = await openWorkspaceDb();
  const tx = db.transaction([STORE_NAMES.conversations], 'readonly');
  const item = (await requestToPromise(
    tx.objectStore(STORE_NAMES.conversations).get(conversationId),
  )) as StoredConversation | undefined;
  await transactionDone(tx);
  return item ?? null;
}

/** Fetch all messages for a conversation ordered chronologically by `order`. */
export async function getMessagesByConversationId(
  conversationId: string,
): Promise<StoredMessage[]> {
  const db = await openWorkspaceDb();
  const tx = db.transaction([STORE_NAMES.messages], 'readonly');
  const index = tx
    .objectStore(STORE_NAMES.messages)
    .index(INDEX_NAMES.messagesByConversationId);
  const messages = (await requestToPromise(
    index.getAll(IDBKeyRange.only(conversationId)),
  )) as StoredMessage[];
  await transactionDone(tx);
  return messages.sort((a, b) => a.order - b.order);
}

export interface AppendMessageInput {
  conversationId: string;
  role: ChatMessageRole;
  content: string;
  citations?: CitationRecord[];
  insufficientContext?: boolean;
  modelName?: string | null;
  cacheHit?: boolean;
  recoveredFromCacheMiss?: boolean;
  totalEndpointMs?: number | null;
}

/**
 * Atomically append a message to a conversation and update conversation
 * metadata (`messageCount`, `updatedAt`, and auto-title on the first user turn).
 */
export async function appendConversationMessage(
  input: AppendMessageInput,
): Promise<{
  conversation: StoredConversation;
  message: StoredMessage;
}> {
  return runExclusive(async () => {
    const db = await openWorkspaceDb();
    const nowIso = new Date().toISOString();

    const readTx = db.transaction(
      [STORE_NAMES.conversations, STORE_NAMES.messages],
      'readonly',
    );
    const convPromise = requestToPromise(
      readTx.objectStore(STORE_NAMES.conversations).get(input.conversationId),
    ) as Promise<StoredConversation | undefined>;
    const msgsPromise = requestToPromise(
      readTx
        .objectStore(STORE_NAMES.messages)
        .index(INDEX_NAMES.messagesByConversationId)
        .getAll(IDBKeyRange.only(input.conversationId)),
    ) as Promise<StoredMessage[]>;
    const [existingConv, existingMsgs] = await Promise.all([
      convPromise,
      msgsPromise,
      transactionDone(readTx),
    ]);

    if (!existingConv) {
      throw new StorageError(
        'invalid_data',
        'Conversation no longer exists in browser storage.',
      );
    }

    const nextOrder =
      existingMsgs.length === 0
        ? 0
        : Math.max(...existingMsgs.map((m) => m.order)) + 1;

    const message: StoredMessage = {
      id: generateId('msg'),
      conversationId: input.conversationId,
      role: input.role,
      content: input.content,
      order: nextOrder,
      createdAt: nowIso,
      citations: input.citations ?? [],
      insufficientContext: Boolean(input.insufficientContext),
      modelName: input.modelName ?? null,
      cacheHit: input.cacheHit,
      recoveredFromCacheMiss: input.recoveredFromCacheMiss,
      totalEndpointMs: input.totalEndpointMs ?? null,
    };

    const nextTitle =
      existingConv.title === DEFAULT_TITLE && input.role === 'user'
        ? deriveConversationTitle(input.content)
        : existingConv.title;

    const updatedConv: StoredConversation = {
      ...existingConv,
      title: nextTitle,
      messageCount: existingMsgs.length + 1,
      updatedAt: nowIso,
    };

    const writeTx = db.transaction(
      [STORE_NAMES.conversations, STORE_NAMES.messages],
      'readwrite',
    );
    const donePromise = transactionDone(writeTx);
    try {
      writeTx.objectStore(STORE_NAMES.messages).put(message);
      writeTx.objectStore(STORE_NAMES.conversations).put(updatedConv);
    } catch (err) {
      try {
        writeTx.abort();
      } catch {
        // Ignore if already aborted.
      }
      await donePromise.catch(() => undefined);
      throw classifyDomStorageError(
        err,
        'Failed to save message to browser storage.',
      );
    }

    await donePromise;
    return { conversation: updatedConv, message };
  });
}

/**
 * Atomically delete a conversation and all its messages without affecting
 * other conversations or any workspace documents/chunks.
 */
export async function deleteConversation(
  conversationId: string,
): Promise<StoredConversation[]> {
  return runExclusive(async () => {
    const db = await openWorkspaceDb();

    const tx = db.transaction(
      [STORE_NAMES.conversations, STORE_NAMES.messages],
      'readwrite',
    );
    const donePromise = transactionDone(tx);
    try {
      tx.objectStore(STORE_NAMES.conversations).delete(conversationId);
      await deleteMessagesForConversationInTx(
        tx.objectStore(STORE_NAMES.messages),
        conversationId,
      );
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore if already aborted.
      }
      await donePromise.catch(() => undefined);
      throw classifyDomStorageError(
        err,
        'Failed to delete conversation from browser storage.',
      );
    }
    await donePromise;
    return listConversations();
  });
}
