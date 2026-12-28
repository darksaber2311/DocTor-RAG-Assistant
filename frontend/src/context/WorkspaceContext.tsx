import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ingestDocumentFile,
  validateSelectedFile,
} from '../services/ingestService';
import { ApiClientError, type IngestResponse } from '../types/api';
import {
  StorageError,
  type StoredDocument,
  type WorkspaceMetadata,
} from '../types/storage';
import {
  deleteDocument as deleteDocumentFromDb,
  initializeWorkspace,
  saveIngestedDocument,
} from '../services/storage/workspaceStorage';
import {
  enqueuePendingFiles,
  removePendingItem,
  updatePendingItem,
  type PendingUploadItem,
} from '../utils/documentQueue';

export type WorkspaceStatus = 'loading' | 'ready' | 'error';

export interface BulkProcessProgress {
  completed: number;
  total: number;
  failed: number;
}

export interface WorkspaceContextValue {
  status: WorkspaceStatus;
  errorMessage: string | null;
  metadata: WorkspaceMetadata | null;
  documents: StoredDocument[];
  /** Shared pending upload queue across Workspace and Documents pages. */
  pendingQueue: PendingUploadItem[];
  processingId: string | null;
  isBulkProcessing: boolean;
  bulkProgress: BulkProcessProgress | null;
  queueNotices: string[];
  lastSavedName: string | null;
  /** Reload workspace metadata and document list from IndexedDB. */
  refresh: () => Promise<void>;
  /** Persist a completed /api/ingest result and update workspace state only after commit. */
  saveDocument: (
    response: IngestResponse,
    originalFile: Blob | null,
  ) => Promise<StoredDocument>;
  /** Delete a document and all its associated chunks atomically. */
  deleteDocument: (documentId: string) => Promise<void>;
  /** Add selected or dropped files to the shared pending queue (validates & deduplicates). */
  addPendingFiles: (fileList: FileList | readonly File[] | null) => void;
  /** Remove a single pending or failed item from the shared queue. */
  removePendingFile: (itemId: string) => void;
  /** Process and persist a single pending or failed item sequentially. */
  processPendingFile: (itemId: string) => Promise<boolean>;
  /** Sequentially process all currently pending items in the shared queue. */
  processAllPendingFiles: () => Promise<{ succeeded: number; failed: number }>;
  dismissQueueNotices: () => void;
  dismissLastSaved: () => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function toSafeStorageMessage(error: unknown, fallback: string): string {
  if (error instanceof StorageError) {
    return error.message;
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

function toSafeIngestMessage(error: unknown): string {
  if (error instanceof StorageError) {
    return `Document was processed, but saving to browser storage failed: ${error.message}`;
  }
  if (error instanceof ApiClientError) {
    return error.message;
  }
  return 'Unable to process the document. Please try again.';
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<WorkspaceStatus>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<WorkspaceMetadata | null>(null);
  const [documents, setDocuments] = useState<StoredDocument[]>([]);

  // Shared upload queue state (in-memory; persisted documents remain strictly in IndexedDB).
  const [pendingQueue, setPendingQueue] = useState<PendingUploadItem[]>([]);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [isBulkProcessing, setIsBulkProcessing] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<BulkProcessProgress | null>(null);
  const [queueNotices, setQueueNotices] = useState<string[]>([]);
  const [lastSavedName, setLastSavedName] = useState<string | null>(null);

  // Refs prevent stale closures and concurrent ingestion during sequential bulk runs.
  const pendingQueueRef = useRef<PendingUploadItem[]>([]);
  const statusRef = useRef<WorkspaceStatus>('loading');
  const processingGuardRef = useRef(false);

  const commitQueue = useCallback((next: PendingUploadItem[]) => {
    pendingQueueRef.current = next;
    setPendingQueue(next);
  }, []);

  const updateStatus = useCallback((next: WorkspaceStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const loadWorkspace = useCallback(async () => {
    updateStatus('loading');
    setErrorMessage(null);
    try {
      const snapshot = await initializeWorkspace();
      setMetadata(snapshot.metadata);
      setDocuments(snapshot.documents);
      updateStatus('ready');
    } catch (error) {
      setMetadata(null);
      setDocuments([]);
      setErrorMessage(
        toSafeStorageMessage(
          error,
          'Unable to restore saved documents from browser storage (IndexedDB).',
        ),
      );
      updateStatus('error');
    }
  }, [updateStatus]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const saveDocument = useCallback(
    async (response: IngestResponse, originalFile: Blob | null) => {
      const saved = await saveIngestedDocument(response, originalFile);
      setMetadata(saved.metadata);
      setDocuments(saved.documents);
      updateStatus('ready');
      setErrorMessage(null);
      return saved.document;
    },
    [updateStatus],
  );

  const deleteDocument = useCallback(
    async (documentId: string) => {
      const updated = await deleteDocumentFromDb(documentId);
      setMetadata(updated.metadata);
      setDocuments(updated.documents);
      updateStatus('ready');
      setErrorMessage(null);
      setLastSavedName((prev) =>
        prev && !updated.documents.some((doc) => doc.filename === prev) ? null : prev,
      );
    },
    [updateStatus],
  );

  const addPendingFiles = useCallback(
    (fileList: FileList | readonly File[] | null) => {
      if (!fileList || fileList.length === 0) return;

      const incoming = Array.from(fileList);
      const outcome = enqueuePendingFiles(
        pendingQueueRef.current,
        incoming,
        validateSelectedFile,
      );
      const nextNotices: string[] = [...outcome.validationErrors];

      if (outcome.duplicateNames.length > 0) {
        const list = outcome.duplicateNames.join(', ');
        nextNotices.push(
          outcome.duplicateNames.length === 1
            ? `${list} is already in the pending queue.`
            : `Skipped duplicate pending files: ${list}.`,
        );
      }

      setLastSavedName(null);
      commitQueue(outcome.queue);
      setQueueNotices(nextNotices);
    },
    [commitQueue],
  );

  const removePendingFile = useCallback(
    (itemId: string) => {
      const target = pendingQueueRef.current.find((entry) => entry.id === itemId);
      if (target && (target.status === 'ingesting' || target.status === 'saving')) {
        return;
      }
      commitQueue(removePendingItem(pendingQueueRef.current, itemId));
    },
    [commitQueue],
  );

  const runSingleItem = useCallback(
    async (item: PendingUploadItem): Promise<boolean> => {
      setProcessingId(item.id);
      commitQueue(
        updatePendingItem(pendingQueueRef.current, item.id, {
          status: 'ingesting',
          errorMessage: null,
        }),
      );

      try {
        const response = await ingestDocumentFile(item.file, {
          embeddingEncoding: 'base64_f16',
        });

        commitQueue(
          updatePendingItem(pendingQueueRef.current, item.id, {
            status: 'saving',
          }),
        );
        await saveDocument(response, item.file);

        commitQueue(removePendingItem(pendingQueueRef.current, item.id));
        setLastSavedName(response.document.filename);
        return true;
      } catch (error) {
        commitQueue(
          updatePendingItem(pendingQueueRef.current, item.id, {
            status: 'error',
            errorMessage: toSafeIngestMessage(error),
          }),
        );
        return false;
      } finally {
        setProcessingId(null);
      }
    },
    [commitQueue, saveDocument],
  );

  const processPendingFile = useCallback(
    async (itemId: string): Promise<boolean> => {
      if (processingGuardRef.current || statusRef.current === 'error') {
        return false;
      }
      const item = pendingQueueRef.current.find((entry) => entry.id === itemId);
      if (!item) return false;

      processingGuardRef.current = true;
      setLastSavedName(null);
      setBulkProgress(null);
      try {
        return await runSingleItem(item);
      } finally {
        processingGuardRef.current = false;
      }
    },
    [runSingleItem],
  );

  const processAllPendingFiles = useCallback(async () => {
    if (processingGuardRef.current || statusRef.current === 'error') {
      return { succeeded: 0, failed: 0 };
    }
    const queueSnapshot = pendingQueueRef.current.filter(
      (entry) => entry.status === 'pending',
    );
    if (queueSnapshot.length === 0) {
      return { succeeded: 0, failed: 0 };
    }

    processingGuardRef.current = true;
    setIsBulkProcessing(true);
    setLastSavedName(null);
    let succeeded = 0;
    let failed = 0;
    setBulkProgress({ completed: 0, total: queueSnapshot.length, failed: 0 });

    try {
      for (const item of queueSnapshot) {
        // Re-check in case the item was removed before its turn.
        const stillQueued = pendingQueueRef.current.find(
          (entry) => entry.id === item.id,
        );
        if (!stillQueued) continue;

        const ok = await runSingleItem(stillQueued);
        if (ok) succeeded += 1;
        else failed += 1;

        setBulkProgress({
          completed: succeeded + failed,
          total: queueSnapshot.length,
          failed,
        });
      }
      return { succeeded, failed };
    } finally {
      processingGuardRef.current = false;
      setIsBulkProcessing(false);
    }
  }, [runSingleItem]);

  const dismissQueueNotices = useCallback(() => setQueueNotices([]), []);
  const dismissLastSaved = useCallback(() => setLastSavedName(null), []);

  return (
    <WorkspaceContext.Provider
      value={{
        status,
        errorMessage,
        metadata,
        documents,
        pendingQueue,
        processingId,
        isBulkProcessing,
        bulkProgress,
        queueNotices,
        lastSavedName,
        refresh: loadWorkspace,
        saveDocument,
        deleteDocument,
        addPendingFiles,
        removePendingFile,
        processPendingFile,
        processAllPendingFiles,
        dismissQueueNotices,
        dismissLastSaved,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider.');
  }
  return ctx;
}
