import { DocumentUploader } from '../components/DocumentUploader';

export function DocumentsPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <section className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Documents
        </h1>
        <p className="text-sm leading-relaxed text-slate-600">
          Upload a PDF, DOCX, or TXT document to extract text, split it into
          overlapping chunks, and generate 384-dimensional FastEmbed embeddings.
        </p>
      </section>

      <DocumentUploader />
    </div>
  );
}
