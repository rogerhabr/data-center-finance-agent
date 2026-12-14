/**
 * Handing a provided document to the model in the form the API takes for it.
 *
 * There are three forms, and which one a document needs is decided by what it is, not by
 * how we happen to be holding it:
 *
 *  - an image goes as an `image` block, base64;
 *  - a PDF goes as a `document` block with a **base64** source — and base64 is the ONLY
 *    source type the API accepts for a document, unless that document is text;
 *  - text goes as a `document` block with a **text** source, carrying the characters
 *    themselves. Sending text base64-encoded is refused outright:
 *    `document.source.base64.media_type: Input should be 'application/pdf'`.
 *
 * That refusal is why this file exists. Both readers held every document as base64 — which
 * is how it arrives over the wire, and what the gates need for a PDF — and sent all of them
 * the same way. For PDFs and images that is correct and it was all either reader had ever
 * been given. The first text document put through it failed at the API, in production, on
 * the first live call: the kind of defect a scripted model cannot catch, because a script
 * accepts any shape you hand it and only the real API knows which one is legal.
 *
 * One copy, so the two readers cannot drift on it again.
 */

export interface ProvidedDocument {
  name: string;
  mediaType: 'application/pdf' | 'text/plain' | 'image/png' | 'image/jpeg' | 'image/webp';
  /** Base64 with no newlines, as it arrives over the wire. */
  base64: string;
}

/**
 * The characters of a document that arrived as text, or null for one that did not.
 *
 * Also what the requirements gate checks a quote against, so a quote is compared with the
 * same bytes the model was shown rather than a second decoding of them.
 */
export function textOf(document: ProvidedDocument): string | null {
  if (document.mediaType !== 'text/plain') return null;
  try {
    const binary =
      typeof atob === 'function'
        ? atob(document.base64)
        : Buffer.from(document.base64, 'base64').toString('binary');
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return null;
  }
}

/** The content block for a provided document, in the form the API accepts for its kind. */
export function documentBlock(document: ProvidedDocument): Record<string, unknown> {
  if (document.mediaType.startsWith('image/')) {
    return { type: 'image', source: { type: 'base64', media_type: document.mediaType, data: document.base64 } };
  }
  if (document.mediaType === 'text/plain') {
    // A text document whose characters cannot be recovered is sent as nothing rather than
    // as base64 the API will refuse; the caller's own empty-document check then answers.
    const text = textOf(document) ?? '';
    return { type: 'document', source: { type: 'text', media_type: 'text/plain', data: text }, title: document.name };
  }
  return { type: 'document', source: { type: 'base64', media_type: document.mediaType, data: document.base64 }, title: document.name };
}
