import { FileText } from 'lucide-react';
import { PlaceholderNotice } from '../components/PlaceholderNotice';

export function DocumentsPage() {
  return (
    <PlaceholderNotice
      icon={FileText}
      title="Documents"
      description="Your workspace document library will live here. Uploading files, text extraction, chunking, and local indexing will be implemented in a later phase."
    />
  );
}
