import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ConversationProvider } from './context/ConversationContext';
import { WorkspaceProvider } from './context/WorkspaceContext';
import { AppLayout } from './layouts/AppLayout';
import { DocumentsPage } from './pages/DocumentsPage';
import { HistoryPage } from './pages/HistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { WorkspacePage } from './pages/WorkspacePage';

export default function App() {
  return (
    <WorkspaceProvider>
      <ConversationProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<AppLayout />}>
              <Route index element={<WorkspacePage />} />
              <Route path="documents" element={<DocumentsPage />} />
              <Route path="history" element={<HistoryPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ConversationProvider>
    </WorkspaceProvider>
  );
}
