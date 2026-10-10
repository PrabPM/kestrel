import { extractText, getDocumentProxy } from "unpdf";

export const MAX_RESUME_BYTES = 5 * 1024 * 1024;
export const RESUME_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "text/plain": "txt",
};

/** Text for parsing and scoring. PDFs and plain text are read here; DOCX is stored for upload but not parsed yet. */
export async function resumeText(bytes: Uint8Array, mime: string): Promise<string> {
  if (mime === "text/plain") return new TextDecoder().decode(bytes);
  if (mime !== "application/pdf") return "";
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: false });
  return (Array.isArray(text) ? text.join("\n") : text).trim();
}
