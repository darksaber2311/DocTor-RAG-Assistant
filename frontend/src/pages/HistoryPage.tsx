import { History } from 'lucide-react';
import { PlaceholderNotice } from '../components/PlaceholderNotice';

export function HistoryPage() {
  return (
    <PlaceholderNotice
      icon={History}
      title="Chat history"
      description="Previous workspace conversations and cited answers will appear here once interactive document Q&A is enabled in a later phase."
    />
  );
}
