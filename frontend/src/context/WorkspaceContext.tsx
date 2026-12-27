import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import type { IngestResponse } from '../types/api';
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

export type WorkspaceStatus = 'loading' | 'ready' | 'error';

export interface WorkspaceContextValue {
  status: WorkspaceStatus;
  errorMessage: string | null;
  metadata: WorkspaceMetadata | null;
  documents: StoredDocument[];
  /** Reload workspace metadata and document list from IndexedDB. */
  refresh: () => Promise<void>;
  /** Persist a completed /api/ingest result and update workspace state only after commit. */
  saveDocument: (
    response: IngestResponse,
    originalFile: Blob | null,
  ) => Promise<StoredDocument>;
  /** Delete a document and all its associated chunks atomically. */
  deleteDocument: (documentId: string) => Promise<void>;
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

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<WorkspaceStatus>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<WorkspaceMetadata | null>(null);
  const [documents, setDocuments] = useState<StoredDocument[]>([]);

  const loadWorkspace = useCallback(async () => {
    setStatus('loading');
    setErrorMessage(null);
    try {
      const snapshot = await initializeWorkspace();
      setMetadata(snapshot.metadata);
      setDocuments(snapshot.documents);
      setStatus('ready');
    } catch (error) {
      setMetadata(null);
      setDocuments([]);
      setErrorMessage(
        toSafeStorageMessage(
          error,
          'Unable to restore saved documents from browser storage (IndexedDB).',
        ),
      );
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const saveDocument = useCallback(
    async (response: IngestResponse, originalFile: Blob | null) => {
      const saved = await saveIngestedDocument(response, originalFile);
      setMetadata(saved.metadata);
      setDocuments(saved.documents);
      setStatus('ready');
      setErrorMessage(null);
      return saved.document;
    },
    [],
  );

  const deleteDocument = useCallback(async (documentId: string) => {
    const updated = await deleteDocumentFromDb(documentId);
    setMetadata(updated.metadata);
    setDocuments(updated.documents);
    setStatus('ready');
    setErrorMessage(null);
  }, []);

  return (
    <WorkspaceContext.Provider
      value={{
        status,
        errorMessage,
        metadata,
        documents,
        refresh: loadWorkspace,
        saveDocument,
        deleteDocument,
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
