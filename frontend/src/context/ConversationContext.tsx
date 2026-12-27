import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { askWorkspaceQuestion } from '../services/chatService';
import {
  appendConversationMessage,
  createConversation,
  deleteConversation as deleteConversationFromDb,
  getMessagesByConversationId,
  listConversations,
} from '../services/storage/conversationStorage';
import { ApiClientError } from '../types/api';
import {
  StorageError,
  type StoredConversation,
  type StoredMessage,
} from '../types/storage';
import { useWorkspace } from './WorkspaceContext';

export interface ConversationContextValue {
  conversations: StoredConversation[];
  activeConversationId: string | null;
  activeMessages: StoredMessage[];
  isLoadingHistory: boolean;
  historyError: string | null;
  isGenerating: boolean;
  chatError: string | null;
  clearChatError: () => void;
  refreshHistory: () => Promise<void>;
  startNewConversation: () => void;
  openConversation: (conversationId: string) => Promise<void>;
  sendQuestion: (rawQuestion: string) => Promise<boolean>;
  removeConversation: (conversationId: string) => Promise<void>;
}

const ConversationContext = createContext<ConversationContextValue | null>(null);

function toSafeMessage(error: unknown, fallback: string): string {
  if (error instanceof StorageError || error instanceof ApiClientError) {
    return error.message;
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

export function ConversationProvider({ children }: { children: ReactNode }) {
  const { metadata } = useWorkspace();
  const [conversations, setConversations] = useState<StoredConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    null,
  );
  const [activeMessages, setActiveMessages] = useState<StoredMessage[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const refreshHistory = useCallback(async () => {
    setIsLoadingHistory(true);
    setHistoryError(null);
    try {
      const saved = await listConversations();
      setConversations(saved);
    } catch (error) {
      setHistoryError(
        toSafeMessage(
          error,
          'Unable to load conversation history from browser storage.',
        ),
      );
    } finally {
      setIsLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

  const startNewConversation = useCallback(() => {
    setActiveConversationId(null);
    setActiveMessages([]);
    setChatError(null);
  }, []);

  const openConversation = useCallback(async (conversationId: string) => {
    setChatError(null);
    setHistoryError(null);
    try {
      const messages = await getMessagesByConversationId(conversationId);
      setActiveConversationId(conversationId);
      setActiveMessages(messages);
    } catch (error) {
      setChatError(
        toSafeMessage(
          error,
          'Unable to load the selected conversation from browser storage.',
        ),
      );
    }
  }, []);

  const removeConversation = useCallback(
    async (conversationId: string) => {
      const updated = await deleteConversationFromDb(conversationId);
      setConversations(updated);
      if (activeConversationId === conversationId) {
        setActiveConversationId(null);
        setActiveMessages([]);
        setChatError(null);
      }
    },
    [activeConversationId],
  );

  const sendQuestion = useCallback(
    async (rawQuestion: string): Promise<boolean> => {
      const question = rawQuestion.trim();
      if (!question) {
        setChatError('Please enter a question.');
        return false;
      }
      if (isGenerating) {
        return false;
      }
      if (!metadata || metadata.documentCount === 0) {
        setChatError(
          'Upload and save at least one document before asking questions.',
        );
        return false;
      }

      setIsGenerating(true);
      setChatError(null);

      try {
        let convId = activeConversationId;
        if (!convId) {
          const created = await createConversation({
            workspaceId: metadata.workspaceId,
          });
          convId = created.id;
          setActiveConversationId(convId);
          setConversations((prev) => [created, ...prev]);
        }

        const userSaved = await appendConversationMessage({
          conversationId: convId,
          role: 'user',
          content: question,
        });
        setActiveMessages((prev) => [...prev, userSaved.message]);
        setConversations((prev) => [
          userSaved.conversation,
          ...prev.filter((c) => c.id !== userSaved.conversation.id),
        ]);

        const outcome = await askWorkspaceQuestion(question);
        if (outcome.status === 'empty_workspace') {
          setChatError(
            'Upload and save at least one document before asking questions.',
          );
          return false;
        }

        const assistantSaved = await appendConversationMessage({
          conversationId: convId,
          role: 'assistant',
          content: outcome.answer,
          citations: outcome.citations,
          insufficientContext: outcome.insufficientContext,
          modelName: outcome.modelName,
          cacheHit: outcome.cacheHit,
          recoveredFromCacheMiss: outcome.recoveredFromCacheMiss,
          totalEndpointMs: outcome.totalEndpointMs,
        });
        setActiveMessages((prev) => [...prev, assistantSaved.message]);
        setConversations((prev) => [
          assistantSaved.conversation,
          ...prev.filter((c) => c.id !== assistantSaved.conversation.id),
        ]);
        return true;
      } catch (error) {
        setChatError(
          toSafeMessage(
            error,
            'Unable to generate an answer right now. Please try again.',
          ),
        );
        return false;
      } finally {
        setIsGenerating(false);
      }
    },
    [activeConversationId, isGenerating, metadata],
  );

  return (
    <ConversationContext.Provider
      value={{
        conversations,
        activeConversationId,
        activeMessages,
        isLoadingHistory,
        historyError,
        isGenerating,
        chatError,
        clearChatError: () => setChatError(null),
        refreshHistory,
        startNewConversation,
        openConversation,
        sendQuestion,
        removeConversation,
      }}
    >
      {children}
    </ConversationContext.Provider>
  );
}

export function useConversations(): ConversationContextValue {
  const ctx = useContext(ConversationContext);
  if (!ctx) {
    throw new Error('useConversations must be used within a ConversationProvider.');
  }
  return ctx;
}
