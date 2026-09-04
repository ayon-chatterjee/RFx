import EvalUploadForm from "./EvalUploadForm";

export default function EvalPage() {
  return (
    <div className="flex flex-col gap-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Test your own dataset</h1>
        <p className="text-sm text-gray-500 mt-1">
          Upload vendor quote files — Excel, PDF, Word, or images — and see exactly what this system extracts from them,
          run through the same real parsers as the live product. No demo data, no shortcuts: whatever you upload is what gets parsed.
        </p>
      </div>
      <EvalUploadForm />
    </div>
  );
}
