import { Settings } from 'lucide-react';
import { PlaceholderNotice } from '../components/PlaceholderNotice';

export function SettingsPage() {
  return (
    <PlaceholderNotice
      icon={Settings}
      title="Settings"
      description="Workspace preferences, storage controls, and assistant configuration options will be added in a later phase. API connection settings are managed via environment variables."
      badgeText="Planned for a later phase"
    />
  );
}
