import type { WorkspaceFolderId } from './contracts';

export function buildGmailQueryForFolder(folderId: WorkspaceFolderId, query?: string) {
  const normalizedQuery = String(query ?? '').trim();
  let baseQuery = 'label:inbox';

  switch (folderId) {
    case 'UNREAD':
      baseQuery = 'label:inbox is:unread';
      break;
    case 'STARRED':
      baseQuery = 'label:starred';
      break;
    case 'DRAFTS':
      baseQuery = 'label:drafts';
      break;
    case 'SENT':
    case 'OUTBOX':
      baseQuery = 'label:sent';
      break;
    case 'TRASH':
      baseQuery = 'label:trash';
      break;
    case 'SPAM':
      baseQuery = 'label:spam';
      break;
    case 'ARCHIVE':
      baseQuery = '-label:inbox -label:trash -label:spam -label:drafts';
      break;
    case 'INBOX':
    default:
      baseQuery = 'label:inbox';
      break;
  }

  return normalizedQuery ? `${baseQuery} ${normalizedQuery}`.trim() : baseQuery;
}
