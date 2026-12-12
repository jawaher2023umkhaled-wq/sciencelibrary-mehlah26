import { supabase } from './supabase';
import { ResourceItem, PreviewType, ResourceStatus, isPdfResource, isPptxResource, isVideoResource, VideoSourceType } from '../types';
import { resolveVideoSource, getYouTubeThumbnailUrl, parseYouTubeVideoId } from '../utils/videoUtils';
import { getSimulationContent } from '../data/simulations';

export type ReviewDecision = 'approved' | 'needs_revision' | 'rejected';
const VALID_REVIEW_DECISIONS: ReadonlyArray<ReviewDecision> = ['approved', 'needs_revision', 'rejected'];

/**
 * Validates whether a string is a standard RFC4122 v4 UUID.
 */
export function isValidUuid(str?: string | null): boolean {
  if (!str) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(str.trim());
}

/**
 * Generates a standard RFC4122 v4 UUID.
 */
export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function parseDbVideoSource(raw: unknown): VideoSourceType | undefined {
  if (typeof raw !== 'string') return undefined;
  const val = raw.trim().toLowerCase();
  if (val === 'upload' || val === 'direct' || val === 'youtube' || val === 'external') {
    return val;
  }
  return undefined;
}

function parseDbTags(rawTags: unknown): string[] {
  if (Array.isArray(rawTags)) {
    return rawTags.map((t) => String(t).trim()).filter(Boolean);
  }
  if (typeof rawTags === 'string' && rawTags.trim().length > 0) {
    const trimmed = rawTags.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      return trimmed
        .slice(1, -1)
        .split(',')
        .map((s) => s.replace(/^"|"$/g, '').trim())
        .filter(Boolean);
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((t) => String(t).trim()).filter(Boolean);
      }
    } catch {
      return trimmed
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return [];
}

function formatSupabaseMutationError(error: { code?: string; message?: string }, status?: number): string {
  const msg = error?.message || 'خطأ غير معروف في قاعدة البيانات';
  if (error?.code === 'PGRST204' || error?.code === '42703') {
    const colMatch = msg.match(/'([^']+)' column/) || msg.match(/column\s+[^.]*\.?([a-zA-Z0-9_]+)\s+does not exist/i);
    const missingCol = colMatch?.[1] || 'غير محدد';
    return `[Status ${status || 400} - Code ${error.code}] العمود (${missingCol}) غير موجود في جدول public.resources. يرجى تنفيذ ملف الترحيل SQL (supabase/migrations/20261113_add_video_metadata_columns.sql) في لوحة Supabase أولاً. (${msg})`;
  }
  return `[Status ${status || 'N/A'}${error.code ? ` - Code ${error.code}` : ''}] ${msg}`;
}

/**
 * Normalizes grade text to canonical grade ID and display name.
 */
export function normalizeGrade(gradeStr?: string | null): { gradeId: string; gradeName: string } {
  if (!gradeStr) return { gradeId: 'grade-10', gradeName: 'الصف العاشر' };
  const str = gradeStr.trim();
  if (str.includes('خامس') || str === '5' || str === 'grade-5') return { gradeId: 'grade-5', gradeName: 'الصف الخامس' };
  if (str.includes('سادس') || str === '6' || str === 'grade-6') return { gradeId: 'grade-6', gradeName: 'الصف السادس' };
  if (str.includes('سابع') || str === '7' || str === 'grade-7') return { gradeId: 'grade-7', gradeName: 'الصف السابع' };
  if (str.includes('ثامن') || str === '8' || str === 'grade-8') return { gradeId: 'grade-8', gradeName: 'الصف الثامن' };
  if (str.includes('تاسع') || str === '9' || str === 'grade-9') return { gradeId: 'grade-9', gradeName: 'الصف التاسع' };
  if (str.includes('حادي عشر') || str === '11' || str === 'grade-11') return { gradeId: 'grade-11', gradeName: 'الصف الحادي عشر' };
  if (str.includes('ثاني عشر') || str === '12' || str === 'grade-12') return { gradeId: 'grade-12', gradeName: 'الصف الثاني عشر' };
  if (str.includes('عاشر') || str === '10' || str === 'grade-10') return { gradeId: 'grade-10', gradeName: 'الصف العاشر' };
  return { gradeId: 'grade-' + str, gradeName: str };
}

/**
 * Normalizes subject text to canonical subject ID and display name.
 */
export function normalizeSubject(subjectStr?: string | null): { subjectId: string; subjectName: string } {
  if (!subjectStr) return { subjectId: 'general-science', subjectName: 'العلوم' };
  const str = subjectStr.trim();
  if (str.includes('كيمياء') || str === 'chemistry') return { subjectId: 'chemistry', subjectName: 'الكيمياء' };
  if (str.includes('فيزياء') || str === 'physics') return { subjectId: 'physics', subjectName: 'الفيزياء' };
  if (str.includes('أحياء') || str.includes('احياء') || str === 'biology') return { subjectId: 'biology', subjectName: 'الأحياء' };
  if (str.includes('بيئ') || str === 'environmental-science') return { subjectId: 'environmental-science', subjectName: 'العلوم البيئية' };
  if (str.includes('علوم') || str === 'general-science') return { subjectId: 'general-science', subjectName: 'العلوم' };
  return { subjectId: str, subjectName: str };
}

/**
 * Transforms a frontend ResourceItem into columns for `public.resources`:
 */
export function toSupabaseRow(item: ResourceItem): Record<string, unknown> {
  const id = isValidUuid(item.id) ? item.id : generateUuid();

  const isPdf = isPdfResource(item);
  const isPptx = isPptxResource(item);
  const isVideo = isVideoResource(item);

  const rawHtml = (isPdf || isPptx || isVideo) ? undefined : (item.htmlContent || item.html_content);
  let url = item.url || item.download_url || item.fileUrl || item.file_url || '';

  if (!isPdf && !isPptx && !isVideo) {
    if (rawHtml && rawHtml.trim().length > 0) {
      if (!url || url.startsWith('https://images.unsplash.com') || url.startsWith('data:image') || !url.startsWith('http')) {
        url = 'data:text/html;charset=utf-8,' + encodeURIComponent(rawHtml);
      }
    } else if (!url || url.startsWith('https://images.unsplash.com')) {
      const builtinSim = getSimulationContent(item);
      if (builtinSim) {
        url = 'data:text/html;charset=utf-8,' + encodeURIComponent(builtinSim);
      } else {
        url = item.thumbnailUrl || item.thumbnail_url || item.image_url || 'https://images.unsplash.com/photo-1532094349884-543bc11b234d?auto=format&fit=crop&w=600&q=80';
      }
    }
  }

  let downloadUrl: string | undefined = undefined;
  let resolvedVideoSourceForRow: VideoSourceType | undefined = undefined;
  if (isVideo) {
    const resolvedVideo = resolveVideoSource(
      {
        url: item.url || item.fileUrl || item.file_url || url,
        download_url: item.download_url,
        fileUrl: item.fileUrl,
        file_url: item.file_url,
        videoSource: item.videoSource
      },
      item.videoSource
    );
    if (resolvedVideo.valid) {
      url = resolvedVideo.originalUrl;
      downloadUrl = resolvedVideo.isDownloadable ? resolvedVideo.originalUrl : undefined;
      if (resolvedVideo.sourceType !== 'unsupported' && resolvedVideo.sourceType !== 'invalid') {
        resolvedVideoSourceForRow = resolvedVideo.sourceType;
      }
    } else if (item.videoSource) {
      resolvedVideoSourceForRow = item.videoSource;
    }
  } else {
    downloadUrl = (item.download_url && item.download_url.startsWith('http'))
      ? item.download_url
      : (item.url && item.url.startsWith('http') && !item.url.startsWith('https://images.unsplash.com'))
      ? item.url
      : (item.fileUrl && item.fileUrl.startsWith('http') && !item.fileUrl.startsWith('https://images.unsplash.com'))
      ? item.fileUrl
      : (url.startsWith('http') && !url.startsWith('https://images.unsplash.com') ? url : undefined);
  }

  const { gradeName } = normalizeGrade(item.gradeName || item.gradeId);
  const { subjectName } = normalizeSubject(item.subjectName || item.subjectId);

  // Full schema columns in public.resources:
  // id, title, description, subject, grade, type, url, download_url, created_at, status,
  // user_id, published_at, author_name, thumbnail_url,
  // video_source, video_duration, unit, topic, tags, usage_rights
  const effectiveAuthorName = (item.authorName || item.author || (item as any).author_name || '').trim();
  let effectiveThumbnailUrl = (item.thumbnailUrl || item.thumbnail_url || item.image_url || '').trim();
  if (isVideo && (!effectiveThumbnailUrl || effectiveThumbnailUrl.startsWith('blob:') || effectiveThumbnailUrl.startsWith('data:'))) {
    const ytId = parseYouTubeVideoId(url);
    if (ytId) {
      effectiveThumbnailUrl = getYouTubeThumbnailUrl(ytId);
    }
  }

  const effectiveUnit = typeof item.unit === 'string' ? item.unit.trim() : '';
  const effectiveTopic = typeof item.topic === 'string' ? item.topic.trim() : '';
  const effectiveTags = Array.isArray(item.tags)
    ? item.tags.map((t) => String(t).trim()).filter(Boolean)
    : [];
  const effectiveUsageRights = typeof item.usageRights === 'string' ? item.usageRights.trim() : '';
  const effectiveVideoDuration = isVideo && typeof item.videoDuration === 'string' ? item.videoDuration.trim() : '';

  const row: Record<string, unknown> = {
    id,
    title: item.title || 'مورد تعليمي بدون عنوان',
    description: item.description || '',
    type: item.resourceType || item.type || (isPdf ? 'ملف PDF' : isPptx ? 'عرض تقديمي' : isVideo ? 'فيديو تعليمي' : 'محاكاة'),
    subject: subjectName,
    grade: gradeName,
    url,
    created_at: item.createdAt || new Date().toISOString()
  };

  if (downloadUrl) {
    row.download_url = downloadUrl;
  }

  if (item.status) {
    row.status = item.status;
  }

  if (item.user_id && isValidUuid(item.user_id)) {
    row.user_id = item.user_id;
  }

  if (effectiveAuthorName) {
    row.author_name = effectiveAuthorName;
  }

  if (effectiveThumbnailUrl && !effectiveThumbnailUrl.startsWith('data:image') && !effectiveThumbnailUrl.startsWith('blob:')) {
    row.thumbnail_url = effectiveThumbnailUrl;
  }

  if (resolvedVideoSourceForRow) {
    row.video_source = resolvedVideoSourceForRow;
  }

  if (effectiveVideoDuration) {
    row.video_duration = effectiveVideoDuration;
  }

  if (effectiveUnit) {
    row.unit = effectiveUnit;
  }

  if (effectiveTopic) {
    row.topic = effectiveTopic;
  }

  if (effectiveTags.length > 0) {
    row.tags = effectiveTags;
  }

  if (effectiveUsageRights) {
    row.usage_rights = effectiveUsageRights;
  }

  if (item.publishedAt) {
    row.published_at = item.publishedAt;
  } else if (item.status === 'published') {
    row.published_at = item.createdAt || new Date().toISOString();
  } else if (item.status) {
    row.published_at = null;
  }

  return row;
}

/**
 * Transforms a Supabase database row from `public.resources` into a frontend ResourceItem.
 */
export function fromSupabaseRow(row: Record<string, unknown>): ResourceItem {
  const id = String(row.id);
  const title = String(row.title || 'مورد تعليمي');
  const description = String(row.description || '');
  const type = String(row.type || 'محاكاة');
  const subject = String(row.subject || 'العلوم');
  const grade = String(row.grade || 'الصف الخامس');
  
  // Inspect all potential columns and aliases (url, file_url, file_path, html_content, download_url)
  const rawUrl = String(row.url || row.file_url || row.file_path || '');
  const downloadUrl = row.download_url ? String(row.download_url) : '';
  const rawHtmlField = row.html_content ? String(row.html_content) : '';
  const createdAt = String(row.created_at || new Date().toISOString());

  const rawUrlLower = rawUrl.toLowerCase();
  const downloadUrlLower = downloadUrl.toLowerCase();
  const typeLower = type.toLowerCase();

  const isPdf = isPdfResource({
    url: rawUrl,
    download_url: downloadUrl,
    type,
    title,
    fileName: String(row.file_name || '')
  });

  const isPptx = isPptxResource({
    url: rawUrl,
    download_url: downloadUrl,
    type,
    title,
    fileName: String(row.file_name || '')
  });

  const isVideo = isVideoResource({
    url: rawUrl,
    download_url: downloadUrl,
    type,
    title,
    fileName: String(row.file_name || '')
  });

  const resolvedVideo = isVideo
    ? resolveVideoSource({
        url: rawUrl || downloadUrl,
        download_url: downloadUrl
      })
    : null;

  // Detect and decode HTML content from database record (NEVER for PDF, PPTX, or Video resources)
  let extractedHtml: string | undefined = undefined;

  if (!isPdf && !isPptx && !isVideo) {
    if (rawHtmlField && rawHtmlField.trim().length > 0) {
      extractedHtml = rawHtmlField;
    } else if (rawUrl.startsWith('data:text/html;charset=utf-8,')) {
      try {
        extractedHtml = decodeURIComponent(rawUrl.replace('data:text/html;charset=utf-8,', ''));
      } catch {
        extractedHtml = rawUrl;
      }
    } else if (rawUrl.startsWith('data:text/html;base64,')) {
      try {
        extractedHtml = decodeURIComponent(escape(atob(rawUrl.replace('data:text/html;base64,', ''))));
      } catch {
        try {
          extractedHtml = atob(rawUrl.replace('data:text/html;base64,', ''));
        } catch {
          extractedHtml = undefined;
        }
      }
    } else if (rawUrl.trim().startsWith('<!DOCTYPE html') || rawUrl.trim().startsWith('<html') || (rawUrl.includes('</') && rawUrl.includes('<script'))) {
      extractedHtml = rawUrl;
    }

    // If HTML is still not extracted and NOT an external URL, PDF, PPTX, or Video, check built-in simulation repository
    if (!extractedHtml && !rawUrl.startsWith('http')) {
      const builtinSim = getSimulationContent({ title, description, topic: title, resourceType: type, type });
      if (builtinSim) {
        extractedHtml = builtinSim;
      }
    }
  }

  const isRawUrlImage = rawUrl.startsWith('https://images.unsplash.com') ||
                        /\.(png|jpg|jpeg|gif|webp|svg)($|\?)/i.test(rawUrl);

  const isRawUrlHtmlOrStorage = !isPdf && !isPptx && !isVideo && (
    rawUrl.toLowerCase().includes('.html') ||
    rawUrl.toLowerCase().includes('.htm') ||
    (rawUrl.includes('/storage/') && (rawUrl.endsWith('.html') || rawUrl.endsWith('.htm') || rawUrl.endsWith('.zip'))) ||
    rawUrl.startsWith('data:text/html')
  );

  let fileUrl: string | undefined = undefined;
  if (isVideo) {
    fileUrl = rawUrl || downloadUrl || resolvedVideo?.originalUrl || undefined;
  } else if (isPdf || isPptx) {
    fileUrl = downloadUrl || rawUrl;
  } else if (isRawUrlHtmlOrStorage || (!isRawUrlImage && rawUrl.startsWith('http'))) {
    fileUrl = rawUrl;
  } else if (downloadUrl && downloadUrl.startsWith('http')) {
    fileUrl = downloadUrl;
  } else if (extractedHtml) {
    fileUrl = `data:text/html;charset=utf-8,${encodeURIComponent(extractedHtml)}`;
  }

  // Read strictly from Supabase database row (no localStorage fallback)
  const dbVideoSource = parseDbVideoSource(row.video_source ?? row.videoSource);
  const dbVideoDuration =
    typeof row.video_duration === 'string' && row.video_duration.trim().length > 0
      ? row.video_duration.trim()
      : typeof row.videoDuration === 'string' && row.videoDuration.trim().length > 0
      ? row.videoDuration.trim()
      : undefined;
  const dbUnit = typeof row.unit === 'string' && row.unit.trim().length > 0 ? row.unit.trim() : '';
  const dbTopic = typeof row.topic === 'string' && row.topic.trim().length > 0 ? row.topic.trim() : '';
  const dbTags = parseDbTags(row.tags);
  const dbUsageRights =
    typeof row.usage_rights === 'string' && row.usage_rights.trim().length > 0
      ? row.usage_rights.trim()
      : typeof row.usageRights === 'string' && row.usageRights.trim().length > 0
      ? row.usageRights.trim()
      : undefined;

  let detectedPdfName = title.toLowerCase().endsWith('.pdf') ? title : `${title}.pdf`;
  let detectedPptxName = (title.toLowerCase().endsWith('.pptx') || title.toLowerCase().endsWith('.ppt')) ? title : `${title}.pptx`;
  let detectedVideoName = (title.toLowerCase().endsWith('.mp4') || title.toLowerCase().endsWith('.webm')) ? title : `${title}.mp4`;
  const pathSource = rawUrl || downloadUrl;
  if (pathSource && pathSource.includes('/')) {
    const segment = pathSource.split('/').pop()?.split('?')[0];
    if (segment) {
      if (segment.toLowerCase().endsWith('.pdf')) {
        try {
          const decoded = decodeURIComponent(segment);
          if (!/^_+(\.pdf)?$/i.test(decoded)) {
            detectedPdfName = decoded;
          }
        } catch {
          if (!/^_+(\.pdf)?$/i.test(segment)) {
            detectedPdfName = segment;
          }
        }
      } else if (segment.toLowerCase().endsWith('.pptx') || segment.toLowerCase().endsWith('.ppt')) {
        try {
          const decoded = decodeURIComponent(segment);
          if (!/^_+(\.pptx|\.ppt)?$/i.test(decoded)) {
            detectedPptxName = decoded;
          }
        } catch {
          if (!/^_+(\.pptx|\.ppt)?$/i.test(segment)) {
            detectedPptxName = segment;
          }
        }
      } else if (/\.(mp4|webm|ogv|m4v)$/i.test(segment)) {
        try {
          const decoded = decodeURIComponent(segment);
          if (!/^_+(\.(mp4|webm|ogv|m4v))?$/i.test(decoded)) {
            detectedVideoName = decoded;
          }
        } catch {
          if (!/^_+(\.(mp4|webm|ogv|m4v))?$/i.test(segment)) {
            detectedVideoName = segment;
          }
        }
      }
    }
  }

  let finalFileName = isPdf
    ? detectedPdfName
    : isPptx
    ? detectedPptxName
    : isVideo
    ? (resolvedVideo?.isDownloadable ? detectedVideoName : title)
    : `${title}.html`;

  if (isPdf && (/^_+(\.pdf)?$/i.test(finalFileName) || finalFileName.startsWith('___'))) {
    finalFileName = title.toLowerCase().endsWith('.pdf') ? title : `${title}.pdf`;
  }
  if (isPptx && (/^_+(\.pptx|\.ppt)?$/i.test(finalFileName) || finalFileName.startsWith('___'))) {
    finalFileName = (title.toLowerCase().endsWith('.pptx') || title.toLowerCase().endsWith('.ppt')) ? title : `${title}.pptx`;
  }

  const finalFileType = isPdf
    ? '.pdf'
    : isPptx
    ? (rawUrlLower.endsWith('.ppt') ? '.ppt' : '.pptx')
    : isVideo
    ? (rawUrlLower.includes('.webm') || downloadUrlLower.includes('.webm') ? '.webm' : resolvedVideo?.isDownloadable ? '.mp4' : 'video')
    : (isRawUrlHtmlOrStorage ? '.html' : undefined);

  const isInteractiveType = !isPdf && !isPptx && !isVideo && (
    typeLower === 'simulation' ||
    typeLower.includes('simulation') ||
    typeLower.includes('محاكاة') ||
    typeLower.includes('تفاعلي') ||
    typeLower.includes('interactive') ||
    !!extractedHtml ||
    Boolean(fileUrl && (fileUrl.includes('.html') || (fileUrl.includes('/storage/') && (fileUrl.endsWith('.html') || fileUrl.endsWith('.htm') || fileUrl.endsWith('.zip')))))
  );

  const rawThumbnailField = row.thumbnail_url || row.image_url || row.thumbnail;
  const dbThumbnail = (rawThumbnailField && typeof rawThumbnailField === 'string' && rawThumbnailField.trim().length > 0)
    ? rawThumbnailField.trim()
    : undefined;

  const youtubeAutoThumb = isVideo ? resolvedVideo?.autoThumbnailUrl : undefined;

  const thumbnailUrl = dbThumbnail
    || youtubeAutoThumb
    || (isRawUrlImage ? rawUrl : 'https://images.unsplash.com/photo-1532094349884-543bc11b234d?auto=format&fit=crop&w=600&q=80');

  const rowStatus = row.status ? String(row.status) : undefined;
  const status: ResourceStatus = (rowStatus as ResourceStatus) || 'pending';
  const userId = (row.user_id && isValidUuid(String(row.user_id))) ? String(row.user_id) : undefined;
  const authorId = userId || '';
  
  // Authoritative author_name from Supabase public.resources
  const dbAuthorName = (row.author_name && typeof row.author_name === 'string' && row.author_name.trim().length > 0)
    ? row.author_name.trim()
    : undefined;
  const authorName = dbAuthorName || 'مكتبة العلوم الرقمية';
  const publishedAt = row.published_at ? String(row.published_at) : (status === 'published' ? createdAt : undefined);

  const { gradeId, gradeName } = normalizeGrade(grade);
  const { subjectId, subjectName } = normalizeSubject(subject);

  const resolvedVideoSource: VideoSourceType | undefined = isVideo
    ? (dbVideoSource ||
        (resolvedVideo && resolvedVideo.sourceType !== 'unsupported' && resolvedVideo.sourceType !== 'invalid'
          ? resolvedVideo.sourceType
          : undefined))
    : undefined;

  return {
    id,
    title,
    description,
    thumbnailUrl,
    thumbnail_url: thumbnailUrl,
    image_url: thumbnailUrl,
    url: isVideo ? (rawUrl || downloadUrl || fileUrl) : (isPdf || isPptx) ? (downloadUrl || rawUrl || fileUrl) : (rawUrl || downloadUrl || fileUrl),
    download_url: isVideo
      ? (resolvedVideo?.isDownloadable ? (downloadUrl || rawUrl || fileUrl) : undefined)
      : (isPdf || isPptx)
      ? (downloadUrl || rawUrl || fileUrl)
      : (downloadUrl || rawUrl || fileUrl),
    fileUrl: isVideo
      ? (rawUrl || downloadUrl || fileUrl)
      : (isPdf || isPptx)
      ? (downloadUrl || rawUrl || fileUrl)
      : (fileUrl || (extractedHtml ? `data:text/html;charset=utf-8,${encodeURIComponent(extractedHtml)}` : undefined)),
    file_url: isVideo ? (rawUrl || downloadUrl || fileUrl) : (isPdf || isPptx) ? (downloadUrl || rawUrl || fileUrl) : fileUrl,
    htmlContent: (isPdf || isPptx || isVideo) ? undefined : extractedHtml,
    html_content: (isPdf || isPptx || isVideo) ? undefined : extractedHtml,
    fileName: finalFileName,
    fileType: finalFileType,
    resourceType: isPdf ? 'ملف PDF' : isPptx ? 'عرض تقديمي' : isVideo ? 'فيديو تعليمي' : type,
    type: isPdf ? 'ملف PDF' : isPptx ? 'عرض تقديمي' : isVideo ? 'فيديو تعليمي' : type,
    videoSource: resolvedVideoSource,
    videoDuration: dbVideoDuration,
    subjectName,
    gradeName,
    gradeId,
    subjectId,
    curriculum: 'منهج سلطنة عُمان المعتمد',
    unit: dbUnit,
    topic: dbTopic || title,
    user_id: userId,
    authorId,
    authorName,
    author: authorName,
    status,
    version: '1.0',
    tags: dbTags.length > 0 ? dbTags : [subjectName, gradeName, isVideo ? 'فيديو تعليمي' : type],
    supportingFiles: [],
    units: [],
    ratingAverage: 0,
    ratingCount: 0,
    usageCount: 0,
    downloadCount: 0,
    previewType: isPdf ? 'document' : isPptx ? 'presentation' : isVideo ? 'video' : (isInteractiveType ? 'html' : 'document'),
    allowDownload: isVideo ? Boolean(resolvedVideo?.isDownloadable) : true,
    allowPreview: true,
    usageRights: dbUsageRights,
    createdAt,
    updatedAt: createdAt,
    publishedAt: publishedAt || (status === 'published' ? createdAt : undefined)
  };
}

export const supabaseResourceService = {
  /**
   * Check if Supabase resources table is active and report total row count.
   */
  async checkTableStatus(): Promise<{ exists: boolean; count: number; error?: string }> {
    try {
      const { count, error } = await supabase
        .from('resources')
        .select('*', { count: 'exact', head: true });

      if (error) {
        return { exists: false, count: 0, error: error.message };
      }
      return { exists: true, count: count ?? 0 };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { exists: false, count: 0, error: message };
    }
  },

  /**
   * Fetch all resources live from the Supabase `resources` table.
   * RLS automatically filters: visitors see published, users see published + own, admin sees all.
   */
  async fetchLiveResources(): Promise<{ data: ResourceItem[]; isLive: boolean; error?: string }> {
    try {
      const { data, error } = await supabase
        .from('resources')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        console.error('Supabase fetchLiveResources error:', error);
        return { data: [], isLive: false, error: error.message };
      }

      if (data) {
        const mapped = data.map((row: Record<string, unknown>) => fromSupabaseRow(row));
        return { data: mapped, isLive: true };
      }

      return { data: [], isLive: true };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Supabase fetch connection exception:', message);
      return { data: [], isLive: false, error: message };
    }
  },

  /**
   * Fetch shared resources awaiting review directly from Supabase `public.resources`.
   * Relies strictly on Supabase RLS (`resources_reviewer_select_policy` for reviewers, admin policy for administrator).
   */
  async fetchPendingResources(): Promise<{ data: ResourceItem[]; isLive: boolean; error?: string }> {
    try {
      const reviewStatuses: ResourceStatus[] = ['submitted', 'pending', 'under_review'];
      const { data, error } = await supabase
        .from('resources')
        .select('*')
        .in('status', reviewStatuses)
        .order('created_at', { ascending: false });

      if (error) {
        console.error('Supabase fetchPendingResources error:', error);
        return { data: [], isLive: false, error: error.message };
      }

      if (data) {
        const mapped = data.map((row: Record<string, unknown>) => fromSupabaseRow(row));
        return { data: mapped, isLive: true };
      }

      return { data: [], isLive: true };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Supabase fetchPendingResources exception:', message);
      return { data: [], isLive: false, error: message };
    }
  },

  /**
   * Execute an atomic review decision via the Supabase `review_resource` RPC.
   * Does not mutate `resources.status` or insert into `resource_reviews` directly from the client.
   * Note: `review_resource` returns VOID (`data: null` on success), so success is determined by absence of `error`.
   */
  async reviewResource(
    resourceId: string,
    decision: ReviewDecision,
    comment: string = ''
  ): Promise<{ success: boolean; savedToSupabase: boolean; error?: string }> {
    const cleanResourceId = typeof resourceId === 'string' ? resourceId.trim() : '';
    if (!cleanResourceId) {
      return {
        success: false,
        savedToSupabase: false,
        error: 'معرف المورد مطلوب لتنفيذ قرار المراجعة.'
      };
    }

    if (!isValidUuid(cleanResourceId)) {
      return {
        success: false,
        savedToSupabase: false,
        error: `معرف المورد ليس بصيغة UUID صالحة: ${resourceId}`
      };
    }

    if (!VALID_REVIEW_DECISIONS.includes(decision)) {
      return {
        success: false,
        savedToSupabase: false,
        error: 'قرار المراجعة غير صالح. القيم المعتمدة هي: approved أو needs_revision أو rejected.'
      };
    }

    const trimmedComment = typeof comment === 'string' ? comment.trim() : '';
    if ((decision === 'needs_revision' || decision === 'rejected') && trimmedComment.length === 0) {
      return {
        success: false,
        savedToSupabase: false,
        error: 'التعليق إلزامي عند إرجاع المورد للتعديل أو رفضه.'
      };
    }

    try {
      const { data: userData, error: userErr } = await supabase.auth.getUser();
      const authUser = userData?.user;
      if (userErr || !authUser) {
        return {
          success: false,
          savedToSupabase: false,
          error: 'لا توجد جلسة مصادقة نشطة في Supabase. يرجى تسجيل الدخول أولاً لتنفيذ قرار المراجعة.'
        };
      }

      const { error, status } = await supabase.rpc('review_resource', {
        p_resource_id: cleanResourceId,
        p_decision: decision,
        p_comment: trimmedComment
      });

      if (error) {
        console.error('Supabase review_resource RPC rejected:', error, 'status:', status);
        return {
          success: false,
          savedToSupabase: false,
          error: formatSupabaseMutationError(error, status)
        };
      }

      return { success: true, savedToSupabase: true };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Supabase review_resource RPC exception:', message);
      return { success: false, savedToSupabase: false, error: message };
    }
  },

  /**
   * Create a new resource directly in Supabase `resources` table.
   * Enforces:
   * - Active Supabase Auth session required.
   * - user_id strictly equals session auth.uid() (UUID).
   * - Regular users: status = 'pending', published_at = null.
   * - Admin (sciencelibrary8@gmail.com): can insert as published or pending.
   */
  async createResource(item: ResourceItem): Promise<{ data: ResourceItem | null; savedToSupabase: boolean; error?: string }> {
    try {
      const { data: userData, error: userErr } = await supabase.auth.getUser();
      const authUser = userData?.user;
      if (userErr || !authUser) {
        return {
          data: null,
          savedToSupabase: false,
          error: 'يجب تسجيل الدخول أولاً بحساب معتمد في Supabase لإدراج المورد في قاعدة البيانات.'
        };
      }

      const sessionEmail = (authUser.email || '').trim().toLowerCase();
      const isAdmin = sessionEmail === 'sciencelibrary8@gmail.com';
      const authUserId = authUser.id;

      if (!isValidUuid(authUserId)) {
        return {
          data: null,
          savedToSupabase: false,
          error: 'معرف المستخدم في جلسة Supabase غير صالح (ليس UUID).'
        };
      }

      const id = isValidUuid(item.id) ? item.id : generateUuid();
      const { gradeName } = normalizeGrade(item.gradeName || item.gradeId);
      const { subjectName } = normalizeSubject(item.subjectName || item.subjectId);

      const isPdf = isPdfResource(item);
      const isPptx = isPptxResource(item);
      const isVideo = isVideoResource(item);

      const rawHtml = (isPdf || isPptx || isVideo) ? undefined : (item.htmlContent || item.html_content);
      let url = item.url || item.download_url || item.fileUrl || item.file_url || '';

      if (isVideo) {
        const resolvedVideo = resolveVideoSource(
          {
            url: item.url || item.fileUrl || item.file_url || url,
            download_url: item.download_url,
            fileUrl: item.fileUrl,
            file_url: item.file_url,
            videoSource: item.videoSource
          },
          item.videoSource
        );
        if (!resolvedVideo.valid) {
          return {
            data: null,
            savedToSupabase: false,
            error: resolvedVideo.error || 'رابط أو ملف الفيديو غير صالح. يرجى التحقق من مصدر الفيديو.'
          };
        }
        url = resolvedVideo.originalUrl;
      } else if (!isPdf && !isPptx) {
        if (rawHtml && rawHtml.trim().length > 0) {
          if (!url || url.startsWith('https://images.unsplash.com') || url.startsWith('data:image') || !url.startsWith('http')) {
            url = 'data:text/html;charset=utf-8,' + encodeURIComponent(rawHtml);
          }
        } else if (!url || url.startsWith('https://images.unsplash.com')) {
          const builtinSim = getSimulationContent(item);
          if (builtinSim) {
            url = 'data:text/html;charset=utf-8,' + encodeURIComponent(builtinSim);
          } else {
            url = item.thumbnailUrl || item.thumbnail_url || item.image_url || 'https://images.unsplash.com/photo-1532094349884-543bc11b234d?auto=format&fit=crop&w=600&q=80';
          }
        }
      }

      let downloadUrl: string | undefined = undefined;
      let resolvedVideoSourceForRow: VideoSourceType | undefined = undefined;
      if (isVideo) {
        const resolvedVideo = resolveVideoSource({ url, videoSource: item.videoSource }, item.videoSource);
        downloadUrl = resolvedVideo.isDownloadable ? resolvedVideo.originalUrl : undefined;
        if (resolvedVideo.sourceType !== 'unsupported' && resolvedVideo.sourceType !== 'invalid') {
          resolvedVideoSourceForRow = resolvedVideo.sourceType;
        } else if (item.videoSource) {
          resolvedVideoSourceForRow = item.videoSource;
        }
      } else {
        downloadUrl = (item.download_url && item.download_url.startsWith('http'))
          ? item.download_url
          : (item.url && item.url.startsWith('http') && !item.url.startsWith('https://images.unsplash.com'))
          ? item.url
          : (item.fileUrl && item.fileUrl.startsWith('http') && !item.fileUrl.startsWith('https://images.unsplash.com'))
          ? item.fileUrl
          : (url.startsWith('http') && !url.startsWith('https://images.unsplash.com') ? url : undefined);
      }

      const now = new Date().toISOString();
      const normalizedReqStatus = item.status === 'submitted' ? 'pending' : item.status;
      const finalStatus: ResourceStatus = isAdmin
        ? (normalizedReqStatus || 'published')
        : (normalizedReqStatus === 'draft' ? 'draft' : 'pending');
      const finalPublishedAt: string | null = (isAdmin && finalStatus === 'published')
        ? (item.publishedAt || now)
        : null;

      // Full public.resources schema columns:
      // id, title, description, subject, grade, type, url, download_url, created_at, status,
      // user_id, published_at, author_name, thumbnail_url,
      // video_source, video_duration, unit, topic, tags, usage_rights
      const effectiveAuthorName = (item.authorName || item.author || (item as any).author_name || '').trim();
      let effectiveThumbnailUrl = (item.thumbnailUrl || item.thumbnail_url || item.image_url || '').trim();
      if (isVideo && (!effectiveThumbnailUrl || effectiveThumbnailUrl.startsWith('blob:') || effectiveThumbnailUrl.startsWith('data:'))) {
        const ytId = parseYouTubeVideoId(url);
        if (ytId) {
          effectiveThumbnailUrl = getYouTubeThumbnailUrl(ytId);
        }
      }

      const effectiveUnit = typeof item.unit === 'string' ? item.unit.trim() : '';
      const effectiveTopic = typeof item.topic === 'string' ? item.topic.trim() : '';
      const effectiveTags = Array.isArray(item.tags)
        ? item.tags.map((t) => String(t).trim()).filter(Boolean)
        : [];
      const effectiveUsageRights = typeof item.usageRights === 'string' ? item.usageRights.trim() : '';
      const effectiveVideoDuration = isVideo && typeof item.videoDuration === 'string' ? item.videoDuration.trim() : '';

      const row: Record<string, unknown> = {
        id,
        title: item.title || 'مورد تعليمي بدون عنوان',
        description: item.description || '',
        type: item.resourceType || item.type || (isPdf ? 'ملف PDF' : isPptx ? 'عرض تقديمي' : isVideo ? 'فيديو تعليمي' : 'محاكاة'),
        subject: subjectName,
        grade: gradeName,
        url,
        created_at: item.createdAt || now,
        status: finalStatus,
        user_id: authUserId,
        published_at: finalPublishedAt
      };

      if (downloadUrl) {
        row.download_url = downloadUrl;
      }

      if (effectiveAuthorName) {
        row.author_name = effectiveAuthorName;
      }

      if (effectiveThumbnailUrl && !effectiveThumbnailUrl.startsWith('data:image') && !effectiveThumbnailUrl.startsWith('blob:')) {
        row.thumbnail_url = effectiveThumbnailUrl;
      }

      if (resolvedVideoSourceForRow) {
        row.video_source = resolvedVideoSourceForRow;
      }

      if (effectiveVideoDuration) {
        row.video_duration = effectiveVideoDuration;
      }

      if (effectiveUnit) {
        row.unit = effectiveUnit;
      }

      if (effectiveTopic) {
        row.topic = effectiveTopic;
      }

      if (effectiveTags.length > 0) {
        row.tags = effectiveTags;
      }

      if (effectiveUsageRights) {
        row.usage_rights = effectiveUsageRights;
      }

      const { data, error, status } = await supabase
        .from('resources')
        .insert(row)
        .select()
        .maybeSingle();

      if (error) {
        console.error('Supabase INSERT rejected:', error, 'status:', status);
        return { data: null, savedToSupabase: false, error: formatSupabaseMutationError(error, status) };
      }

      if (data && (data as Record<string, unknown>).id) {
        const mapped = fromSupabaseRow(data as Record<string, unknown>);
        return { data: mapped, savedToSupabase: true };
      }

      return {
        data: null,
        savedToSupabase: false,
        error: `[Status ${status || 200}] لم يتم تأكيد إرجاع سجل محفوظ من قاعدة البيانات.`
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Supabase INSERT exception:', message);
      return { data: null, savedToSupabase: false, error: message };
    }
  },

  /**
   * Update an existing resource directly in Supabase `resources` table by its UUID.
   * Enforces:
   * - Active Supabase Auth session required.
   * - Publishing (status = 'published') strictly restricted to sciencelibrary8@gmail.com.
   * - Regular user can update their own resource (via resources_owner_update_policy) but cannot change user_id or status to published.
   * - Admin can update any resource (via resources_admin_update_policy).
   */
  async updateResource(id: string, updates: Partial<ResourceItem>): Promise<{ data: ResourceItem | null; savedToSupabase: boolean; error?: string }> {
    if (!isValidUuid(id)) {
      return { data: null, savedToSupabase: false, error: `معرف المورد ليس بصيغة UUID صالحة: ${id}` };
    }

    try {
      const { data: userData, error: userErr } = await supabase.auth.getUser();
      const authUser = userData?.user;
      if (userErr || !authUser) {
        return {
          data: null,
          savedToSupabase: false,
          error: 'لا توجد جلسة مصادقة نشطة في Supabase. يرجى تسجيل الدخول أولاً لإجراء التعديل.'
        };
      }

      const sessionEmail = (authUser.email || '').trim().toLowerCase();
      const isAdmin = sessionEmail === 'sciencelibrary8@gmail.com';

      // Security check: non-admin cannot publish or approve resources
      if ((updates.status === 'published' || updates.status === 'approved' || updates.publishedAt !== undefined) && !isAdmin) {
        return {
          data: null,
          savedToSupabase: false,
          error: 'عملية النشر والاعتماد مقتصرة حصرياً على حساب المديرة الرسمي (sciencelibrary8@gmail.com).'
        };
      }

      // Build payload with confirmed + extended columns in public.resources
      const partialRow: Record<string, unknown> = {};
      if (updates.title !== undefined) partialRow.title = updates.title;
      if (updates.description !== undefined) partialRow.description = updates.description;
      if (updates.resourceType !== undefined || updates.type !== undefined) {
        partialRow.type = updates.resourceType || updates.type;
      }
      if (updates.subjectName !== undefined || updates.subjectId !== undefined) {
        const { subjectName } = normalizeSubject(updates.subjectName || updates.subjectId);
        partialRow.subject = subjectName;
      }
      if (updates.gradeName !== undefined || updates.gradeId !== undefined) {
        const { gradeName } = normalizeGrade(updates.gradeName || updates.gradeId);
        partialRow.grade = gradeName;
      }

      const isVideoUpdate = isVideoResource(updates);
      let resolvedVideoFromUpdate: ReturnType<typeof resolveVideoSource> | null = null;

      if (updates.url !== undefined || updates.fileUrl !== undefined) {
        const candidateUrl = updates.url || updates.fileUrl;
        if (isVideoUpdate && candidateUrl) {
          resolvedVideoFromUpdate = resolveVideoSource({ url: candidateUrl, videoSource: updates.videoSource }, updates.videoSource);
          if (!resolvedVideoFromUpdate.valid) {
            return {
              data: null,
              savedToSupabase: false,
              error: resolvedVideoFromUpdate.error || 'رابط أو ملف الفيديو غير صالح.'
            };
          }
          partialRow.url = resolvedVideoFromUpdate.originalUrl;
          partialRow.download_url = resolvedVideoFromUpdate.isDownloadable ? resolvedVideoFromUpdate.originalUrl : null;
          if (
            updates.videoSource === undefined &&
            resolvedVideoFromUpdate.sourceType !== 'unsupported' &&
            resolvedVideoFromUpdate.sourceType !== 'invalid'
          ) {
            partialRow.video_source = resolvedVideoFromUpdate.sourceType;
          }
        } else {
          partialRow.url = candidateUrl;
        }
      } else if (!isVideoUpdate && updates.htmlContent !== undefined && updates.htmlContent.trim().length > 0) {
        partialRow.url = 'data:text/html;charset=utf-8,' + encodeURIComponent(updates.htmlContent);
      }

      if (!isVideoUpdate) {
        if (updates.download_url !== undefined && typeof updates.download_url === 'string') {
          partialRow.download_url = updates.download_url;
        } else if (partialRow.url && typeof partialRow.url === 'string' && partialRow.url.startsWith('http') && !partialRow.url.startsWith('https://images.unsplash.com')) {
          partialRow.download_url = partialRow.url;
        }
      }

      // Extended metadata columns in public.resources
      if (updates.videoSource !== undefined) {
        partialRow.video_source = updates.videoSource || null;
      }
      if (updates.videoDuration !== undefined) {
        partialRow.video_duration = updates.videoDuration.trim() || null;
      }
      if (updates.unit !== undefined) {
        partialRow.unit = updates.unit.trim() || null;
      }
      if (updates.topic !== undefined) {
        partialRow.topic = updates.topic.trim() || null;
      }
      if (updates.tags !== undefined) {
        partialRow.tags = Array.isArray(updates.tags)
          ? updates.tags.map((t) => String(t).trim()).filter(Boolean)
          : [];
      }
      if (updates.usageRights !== undefined) {
        partialRow.usage_rights = updates.usageRights.trim() || null;
      }

      // Author name support (maps to author_name column in Supabase public.resources)
      const authorVal = updates.authorName !== undefined
        ? updates.authorName
        : (updates as any).author_name !== undefined
        ? (updates as any).author_name
        : (updates as any).author;
      if (authorVal !== undefined && typeof authorVal === 'string' && authorVal.trim().length > 0) {
        partialRow.author_name = authorVal.trim();
      }

      // Thumbnail URL support (maps to thumbnail_url column in Supabase public.resources)
      const thumbVal = updates.thumbnailUrl !== undefined
        ? updates.thumbnailUrl
        : (updates as any).thumbnail_url !== undefined
        ? (updates as any).thumbnail_url
        : (updates as any).image_url;
      if (thumbVal !== undefined && typeof thumbVal === 'string' && thumbVal.trim().length > 0 && !thumbVal.startsWith('data:image') && !thumbVal.startsWith('blob:')) {
        partialRow.thumbnail_url = thumbVal.trim();
      } else if (resolvedVideoFromUpdate?.autoThumbnailUrl && !partialRow.thumbnail_url) {
        partialRow.thumbnail_url = resolvedVideoFromUpdate.autoThumbnailUrl;
      }

      // Status & published_at columns
      if (updates.status !== undefined) {
        partialRow.status = updates.status;
        if (updates.status === 'published') {
          partialRow.published_at = updates.publishedAt || new Date().toISOString();
        } else if (updates.publishedAt === undefined) {
          partialRow.published_at = null;
        }
      } else if (updates.publishedAt !== undefined) {
        partialRow.published_at = updates.publishedAt;
      }

      // Only admin can reassign user_id, and it must be a valid UUID
      if (isAdmin && (updates as any).user_id && isValidUuid((updates as any).user_id)) {
        partialRow.user_id = (updates as any).user_id;
      }

      // Prevent empty UPDATE payload
      if (Object.keys(partialRow).length === 0) {
        return {
          data: null,
          savedToSupabase: false,
          error: 'لا توجد حقول مدعومة للتحديث في جدول resources.'
        };
      }

      const { data, error, status } = await supabase
        .from('resources')
        .update(partialRow)
        .eq('id', id)
        .select()
        .maybeSingle();

      if (error) {
        console.error('Supabase UPDATE rejected:', error, 'status:', status);
        return { data: null, savedToSupabase: false, error: formatSupabaseMutationError(error, status) };
      }

      if (data && (data as Record<string, unknown>).id) {
        const mapped = fromSupabaseRow(data as Record<string, unknown>);
        return { data: mapped, savedToSupabase: true };
      }

      return {
        data: null,
        savedToSupabase: false,
        error: `[Status ${status || 200}] لم يتم تحديث أي سجل في قاعدة البيانات (matched 0 rows). قد تكون سياسة RLS تمنع التحديث للحساب الحالي أو أن المورد غير موجود.`
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Supabase UPDATE exception:', message);
      return { data: null, savedToSupabase: false, error: message };
    }
  },

  /**
   * Publish a resource to public.resources.
   * Strictly restricted to the official administrator: sciencelibrary8@gmail.com.
   * Updates `status = 'published'` and `published_at = now()`.
   */
  async publishResource(id: string): Promise<{ data: ResourceItem | null; savedToSupabase: boolean; error?: string }> {
    if (!isValidUuid(id)) {
      return { data: null, savedToSupabase: false, error: `معرف المورد ليس بصيغة UUID صالحة: ${id}` };
    }

    try {
      const { data: userData, error: userErr } = await supabase.auth.getUser();
      const authUser = userData?.user;
      if (userErr || !authUser) {
        return {
          data: null,
          savedToSupabase: false,
          error: 'لا توجد جلسة مصادقة نشطة في Supabase. يرجى تسجيل الدخول الفعلي بحساب المديرة أولاً للمتابعة ونشر المورد.'
        };
      }

      const sessionEmail = (authUser.email || '').trim().toLowerCase();
      if (sessionEmail !== 'sciencelibrary8@gmail.com') {
        return {
          data: null,
          savedToSupabase: false,
          error: `حساب الجلسة الحالي (${sessionEmail}) غير مخول بنشر الموارد. النشر مقتصر على حساب المديرة الرسمي (sciencelibrary8@gmail.com).`
        };
      }

      const now = new Date().toISOString();
      const payload = {
        status: 'published',
        published_at: now
      };

      const { data, error, status } = await supabase
        .from('resources')
        .update(payload)
        .eq('id', id)
        .select()
        .maybeSingle();

      if (error) {
        console.error('Supabase PUBLISH rejected:', error, 'status:', status);
        return { data: null, savedToSupabase: false, error: formatSupabaseMutationError(error, status) };
      }

      if (!data || !(data as Record<string, unknown>).id) {
        return {
          data: null,
          savedToSupabase: false,
          error: `[Status ${status || 200}] لم يتم تحديث أي سجل في قاعدة البيانات (matched 0 rows). تأكد من وجود السجل وصلاحيات سياسة resources_admin_update_policy.`
        };
      }

      const mapped = fromSupabaseRow(data as Record<string, unknown>);
      return { data: mapped, savedToSupabase: true };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Supabase PUBLISH exception:', message);
      return { data: null, savedToSupabase: false, error: message };
    }
  },

  /**
   * Unpublish a resource from public.resources (reverts to 'approved' and clears published_at).
   * Strictly restricted to the official administrator: sciencelibrary8@gmail.com.
   */
  async unpublishResource(id: string): Promise<{ data: ResourceItem | null; savedToSupabase: boolean; error?: string }> {
    if (!isValidUuid(id)) {
      return { data: null, savedToSupabase: false, error: `معرف المورد ليس بصيغة UUID صالحة: ${id}` };
    }

    try {
      const { data: userData, error: userErr } = await supabase.auth.getUser();
      const authUser = userData?.user;
      if (userErr || !authUser) {
        return {
          data: null,
          savedToSupabase: false,
          error: 'لا توجد جلسة مصادقة نشطة في Supabase.'
        };
      }

      const sessionEmail = (authUser.email || '').trim().toLowerCase();
      if (sessionEmail !== 'sciencelibrary8@gmail.com') {
        return {
          data: null,
          savedToSupabase: false,
          error: 'إلغاء النشر مقتصر على حساب المديرة الرسمي (sciencelibrary8@gmail.com).'
        };
      }

      const payload = {
        status: 'approved',
        published_at: null
      };

      const { data, error, status } = await supabase
        .from('resources')
        .update(payload)
        .eq('id', id)
        .select()
        .maybeSingle();

      if (error) {
        return {
          data: null,
          savedToSupabase: false,
          error: formatSupabaseMutationError(error, status)
        };
      }

      if (!data || !(data as Record<string, unknown>).id) {
        return {
          data: null,
          savedToSupabase: false,
          error: `[Status ${status || 200}] لم يتم العثور على المورد المطلوب لتحديثه (matched 0 rows).`
        };
      }

      const mapped = fromSupabaseRow(data as Record<string, unknown>);
      return { data: mapped, savedToSupabase: true };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { data: null, savedToSupabase: false, error: message };
    }
  },

  /**
   * Delete a resource directly from Supabase `resources` table by its UUID.
   */
  async deleteResource(id: string): Promise<{ success: boolean; deletedFromSupabase: boolean; error?: string }> {
    if (!isValidUuid(id)) {
      if (id === 'res-chem-acid-base-10') {
        return { success: true, deletedFromSupabase: true };
      }
      return { success: false, deletedFromSupabase: false, error: `معرف المورد ليس بصيغة UUID صالحة: ${id}` };
    }

    try {
      const { error } = await supabase
        .from('resources')
        .delete()
        .eq('id', id);

      if (error) {
        console.error('Supabase DELETE rejected:', error);
        return { success: false, deletedFromSupabase: false, error: error.message };
      }

      return { success: true, deletedFromSupabase: true };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Supabase DELETE exception:', message);
      return { success: false, deletedFromSupabase: false, error: message };
    }
  },

  /**
   * Sync a batch of resources to Supabase resources table.
   */
  async syncBatchToSupabase(items: ResourceItem[]): Promise<{ count: number; error?: string }> {
    try {
      const rows = items.map(item => toSupabaseRow(item));
      const { data, error } = await supabase
        .from('resources')
        .upsert(rows, { onConflict: 'id' })
        .select('id');

      if (error) {
        console.error('Supabase batch upsert error:', error);
        return { count: 0, error: error.message };
      }

      return { count: data?.length || 0 };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { count: 0, error: message };
    }
  }
};
