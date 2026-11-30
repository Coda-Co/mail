import {
  Calendar,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileType2,
  FileVideo,
  Mail,
  Presentation,
  type LucideIcon,
} from 'lucide-react';
import { fileKind, type FileKind } from '../lib/fileTypes';

// Microsoft's Fluent file-type icons for Office files only, bundled so attachments never fetch from Microsoft.
// The Fabric Assets License permits them only "where file type icons are used to represent and/or launch Office
// files", so every other type keeps our own icons. See assets/file-icons/README.md.
const urls = import.meta.glob<string>('../assets/file-icons/*/*.svg', { eager: true, query: '?url', import: 'default' });

type OfficeIcon = 'docx' | 'xlsx' | 'pptx' | 'csv';

const OFFICE_BY_EXTENSION: Record<string, OfficeIcon> = {
  doc: 'docx', docx: 'docx', docm: 'docx', dot: 'docx', dotx: 'docx', dotm: 'docx',
  xls: 'xlsx', xlsx: 'xlsx', xlsm: 'xlsx', xlsb: 'xlsx', xlt: 'xlsx', xltx: 'xlsx', xltm: 'xlsx',
  csv: 'csv',
  ppt: 'pptx', pptx: 'pptx', pptm: 'pptx', pps: 'pptx', ppsx: 'pptx', ppsm: 'pptx', pot: 'pptx', potx: 'pptx', potm: 'pptx',
};

/** Office files that arrive without an extension, by MIME type. OpenDocument types are not Office files. */
function officeByContentType(contentType: string): OfficeIcon | undefined {
  const ct = contentType.toLowerCase();
  if (ct.includes('wordprocessingml') || ct === 'application/msword') return 'docx';
  if (ct.includes('spreadsheetml') || ct === 'application/vnd.ms-excel') return 'xlsx';
  if (ct.includes('presentationml') || ct === 'application/vnd.ms-powerpoint') return 'pptx';
  if (ct === 'text/csv') return 'csv';
  return undefined;
}

const ICONS: Record<FileKind, LucideIcon> = {
  pdf: FileType2,
  slides: Presentation,
  sheet: FileSpreadsheet,
  doc: FileText,
  image: FileImage,
  archive: FileArchive,
  audio: FileAudio,
  video: FileVideo,
  email: Mail,
  calendar: Calendar,
  code: FileCode,
  text: FileText,
  other: File,
};

/** The file's extension, upper-cased for display ("XLSX"), or '' when it has none. */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toUpperCase() : '';
}

/**
 * File-type icon. Office files get Microsoft's own icon; anything else gets a line icon coloured by kind
 * (PDF red, images purple and so on). With `tile`, that line icon sits in a tinted square the same size as
 * the Office icon, for attachment cards.
 */
export function FileIcon({ name, contentType = '', size = 16, tile = false }: { name: string; contentType?: string; size?: number; tile?: boolean }) {
  const office = OFFICE_BY_EXTENSION[fileExtension(name).toLowerCase()] ?? (fileExtension(name) ? undefined : officeByContentType(contentType));
  if (office) {
    const src = urls[`../assets/file-icons/${size > 20 ? 40 : 16}/${office}.svg`];
    return <img src={src} width={size} height={size} className="file-icon" alt="" aria-hidden="true" draggable={false} />;
  }
  const kind = fileKind(name, contentType);
  const Icon = ICONS[kind];
  if (!tile) return <Icon size={size} className={`file-icon file-${kind}`} aria-hidden="true" />;
  return (
    <span className={`file-icon file-tile file-${kind}`} style={{ width: size, height: size }} aria-hidden="true">
      <Icon size={Math.round(size * 0.56)} />
    </span>
  );
}
