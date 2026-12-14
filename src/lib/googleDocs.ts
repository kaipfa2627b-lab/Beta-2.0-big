export interface GoogleDocMeta {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
}

interface DocsParagraphElement {
  textRun?: { content?: string };
}

interface DocsStructuralElement {
  endIndex?: number;
  paragraph?: {
    elements?: DocsParagraphElement[];
  };
}

interface GoogleDocumentResponse {
  documentId: string;
  title: string;
  body?: {
    content?: DocsStructuralElement[];
  };
}

export class GoogleAuthExpiredError extends Error {
  constructor(
    message = 'Deine Google-Anmeldung ist abgelaufen. Bitte melde dich erneut mit Google an.'
  ) {
    super(message);
    this.name = 'GoogleAuthExpiredError';
  }
}

async function parseGoogleApiError(res: Response, fallbackPrefix: string): Promise<Error> {
  if (res.status === 401) {
    return new GoogleAuthExpiredError();
  }
  const raw = await res.text();
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } };
    const apiMessage = parsed?.error?.message?.trim();
    if (apiMessage) {
      return new Error(`${fallbackPrefix}: ${apiMessage}`);
    }
  } catch {
    // ignore non-JSON error body
  }
  return new Error(`${fallbackPrefix} (Status ${res.status}).`);
}

function extractPlainTextFromDoc(doc: GoogleDocumentResponse): string {
  const elements = doc.body?.content ?? [];
  const lines: string[] = [];
  for (const el of elements) {
    if (el.paragraph?.elements) {
      const text = el.paragraph.elements
        .map((pe) => pe.textRun?.content ?? '')
        .join('');
      lines.push(text);
    }
  }
  return lines.join('').trim();
}

export async function createGoogleDocFromScan(
  accessToken: string,
  title: string,
  content: string
): Promise<{ googleDocId: string; googleDocUrl: string }> {
  const createRes = await fetch('https://docs.googleapis.com/v1/documents', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title }),
  });

  if (!createRes.ok) {
    throw await parseGoogleApiError(createRes, 'Google Doc konnte nicht erstellt werden');
  }

  const created = (await createRes.json()) as GoogleDocumentResponse;
  const documentId = created.documentId;

  const textToInsert = content.trim() ? `${content.trim()}\n` : '';
  if (textToInsert) {
    const updateRes = await fetch(
      `https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: [
            {
              insertText: {
                location: { index: 1 },
                text: textToInsert,
              },
            },
          ],
        }),
      }
    );

    if (!updateRes.ok) {
      throw await parseGoogleApiError(
        updateRes,
        'Inhalt konnte nicht in Google Doc geschrieben werden'
      );
    }
  }

  return {
    googleDocId: documentId,
    googleDocUrl: `https://docs.google.com/document/d/${documentId}/edit`,
  };
}

export async function fetchGoogleDocContent(
  accessToken: string,
  documentId: string
): Promise<{ title: string; content: string }> {
  const res = await fetch(`https://docs.googleapis.com/v1/documents/${documentId}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw await parseGoogleApiError(res, 'Google Doc konnte nicht geladen werden');
  }

  const doc = (await res.json()) as GoogleDocumentResponse;
  return {
    title: doc.title,
    content: extractPlainTextFromDoc(doc),
  };
}

export async function updateGoogleDocContent(
  accessToken: string,
  documentId: string,
  newContent: string
): Promise<void> {
  const getRes = await fetch(`https://docs.googleapis.com/v1/documents/${documentId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!getRes.ok) {
    throw await parseGoogleApiError(
      getRes,
      'Google Doc-Struktur konnte nicht gelesen werden'
    );
  }

  const doc = (await getRes.json()) as GoogleDocumentResponse;
  const contentArr = doc.body?.content ?? [];
  const lastEnd = contentArr[contentArr.length - 1]?.endIndex ?? 2;

  const requests: unknown[] = [];
  if (lastEnd > 2) {
    requests.push({
      deleteContentRange: {
        range: {
          startIndex: 1,
          endIndex: lastEnd - 1,
        },
      },
    });
  }

  if (newContent.trim()) {
    requests.push({
      insertText: {
        location: { index: 1 },
        text: `${newContent.trim()}\n`,
      },
    });
  }

  if (requests.length === 0) return;

  const updateRes = await fetch(
    `https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests }),
    }
  );

  if (!updateRes.ok) {
    throw await parseGoogleApiError(
      updateRes,
      'Google Doc konnte nicht aktualisiert werden'
    );
  }
}

export async function listGoogleDocsFiles(accessToken: string): Promise<GoogleDocMeta[]> {
  const q = encodeURIComponent(
    "mimeType='application/vnd.google-apps.document' and trashed=false"
  );
  const fields = encodeURIComponent('files(id,name,modifiedTime,webViewLink)');
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&orderBy=modifiedTime%20desc&pageSize=15`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (!res.ok) {
    throw await parseGoogleApiError(
      res,
      'Google Drive-Dokumente konnten nicht geladen werden'
    );
  }

  const data = (await res.json()) as { files?: GoogleDocMeta[] };
  return data.files ?? [];
}
