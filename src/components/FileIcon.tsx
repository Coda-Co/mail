import { fileKind, type FileKind } from '../lib/fileTypes';

// Microsoft's Fluent file-type icons, bundled so attachments never fetch from Microsoft's CDN.
// Use of these icons is subject to https://aka.ms/fluentui-assets-license (see assets/file-icons/README.md).
// Each icon is drawn at two sizes: 16px for compact chips, 40px for attachment cards.
const urls = import.meta.glob<string>('../assets/file-icons/*/*.svg', { eager: true, query: '?url', import: 'default' });

type FluentIcon =
  | 'pdf' | 'pptx' | 'presentation' | 'xlsx' | 'spreadsheet' | 'csv' | 'docx' | 'rtf' | 'photo' | 'zip' | 'audio'
  | 'video' | 'email' | 'calendar' | 'code' | 'html' | 'xml' | 'md' | 'txt' | 'genericfile';

/** Extensions that have a more specific icon than their kind, or that aren't Office files despite their kind. */
const BY_EXTENSION: Record<string, FluentIcon> = {
  csv: 'csv', tsv: 'csv',
  key: 'presentation', odp: 'presentation',
  numbers: 'spreadsheet', ods: 'spreadsheet',
  rtf: 'rtf', pages: 'rtf', odt: 'rtf',
  html: 'html', htm: 'html',
  xml: 'xml',
  md: 'md',
};

const BY_KIND: Record<FileKind, FluentIcon> = {
  pdf: 'pdf',
  slides: 'pptx',
  sheet: 'xlsx',
  doc: 'docx',
  image: 'photo',
  archive: 'zip',
  audio: 'audio',
  video: 'video',
  email: 'email',
  calendar: 'calendar',
  code: 'code',
  text: 'txt',
  other: 'genericfile',
};

/** The file's extension, upper-cased for display ("XLSX"), or '' when it has none. */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toUpperCase() : '';
}

function fluentIcon(name: string, contentType?: string): FluentIcon {
  return BY_EXTENSION[fileExtension(name).toLowerCase()] ?? BY_KIND[fileKind(name, contentType)];
}

/** File-type icon: Word, Excel, PowerPoint, PDF and so on, in Fluent's own colours. */
export function FileIcon({ name, contentType, size = 16 }: { name: string; contentType?: string; size?: number }) {
  const icon = fluentIcon(name, contentType);
  const src = urls[`../assets/file-icons/${size > 20 ? 40 : 16}/${icon}.svg`];
  return <img src={src} width={size} height={size} className="file-icon" alt="" aria-hidden="true" draggable={false} />;
}
