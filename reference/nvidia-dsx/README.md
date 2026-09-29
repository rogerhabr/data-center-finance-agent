# NVIDIA DSX reference documents

This folder is where the NVIDIA DSX documents go. **Its contents are gitignored and
must stay that way.**

## Why nothing here is committed

These are vendor documents supplied under agreement. They are somebody else's
intellectual property and they are usually confidential, so they belong on the
machine that needs them and not in a repository's history, which is permanent and
which travels. The rule is the same one that keeps `*.xer` out: a real vendor or
programme document is live commercial data.

What *is* committed is the figure extracted from a document, with a citation
precise enough to find it again — document title, revision, date, and the section
or table it came from. That is what `src/engine/nvidia/requirements.ts` holds, and
it is enough for a reviewer to check the model without the model carrying the
document.

## How to load it

Copy the folder contents here, keeping the original filenames and revisions:

```
reference/nvidia-dsx/
  <document name> <revision>.pdf
  ...
```

On Windows, from the source this reference was built for:

```
robocopy "C:\Users\Roger\OneDrive - Gulfdatahubfzco\DATA CENTERS\NVIDIA DSX" ^
         "<repo>\reference\nvidia-dsx" /E
```

A cloud session cannot reach a local OneDrive path, so in a cloud session the
documents have to be attached to the conversation or pasted instead. Nothing in
the harness assumes the files are present: with the folder empty, every
requirement reads `unread` and the analysis reports compliance as *unknown*.

## How a figure gets from a document into the model

1. Find the requirement in `src/engine/nvidia/requirements.ts` by its `id`. If the
   requirement is not there, add it with `state: 'unread'` first, so the question is
   recorded before the answer is.
2. Replace its `value` with a `sourced` one: the figure, `basis: 'published'`, the
   document title and revision as `source`, the section or table as `method`, and
   `verified: true` with `verifiedOn` set to the day you read it.
3. Run `npm run audit:nvidia`. It reports what is still unread and fails on a
   requirement that claims to be published without a citation.
4. Run `npm run audit:provenance`, `npm run typecheck` and `npx vitest run`.

Do not write `basis: 'published'` for a figure you have not seen in the document.
If you believe a figure is in there but cannot reach it, leave the requirement
`unread` and say so — that is honest and it keeps the remaining work mechanical.
Never paste a figure from a forum, a vendor blog or another project's spec into a
requirement sourced to an NVIDIA document.
