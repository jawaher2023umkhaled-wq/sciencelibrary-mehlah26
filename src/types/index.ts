import { VideoSourceType, isDirectVideoFileUrl, parseYouTubeVideoId, parseExternalVideoProvider } from '../utils/videoUtils';

export type { VideoSourceType };
export type UserRole = 'user' | 'reviewer' | 'admin' | 'administrator';

export const isAdminRole = (role?: UserRole | null): boolean => {
  return role === 'admin' || role === 'administrator';
};

export const getRoleArabicLabel = (role?: UserRole | null): string => {
  if (isAdminRole(role)) return 'المدير';
  if (role === 'reviewer') return 'المراجع';
  return 'المستخدم';
};

/**
 * Universal helper to determine if a resource is an interactive HTML simulation,
/**
 * Determines whether a resource is a PDF document based on URL, file name,
 * title, file extension, mime type, or resource type indicator.
 */
export const isPdfResource = (
  resource?: {
    type?: string;
    resourceType?: string;
    file_type?: string;
    fileType?: string;
    file_name?: string;
    fileName?: string;
    title?: string;
    url?: string;
    download_url?: string;
    fileUrl?: string;
    file_url?: string;
    file_path?: string;
  } | null
): boolean => {
  if (!resource || typeof resource !== 'object') return false;

  const urlStr = String(
    resource.download_url ||
    resource.url ||
    resource.fileUrl ||
    resource.file_url ||
    resource.file_path ||
    ''
  ).toLowerCase();

  const nameStr = String(resource.fileName || resource.file_name || '').toLowerCase();
  const titleStr = String(resource.title || '').toLowerCase();
  const fileTypeStr = String(resource.fileType || resource.file_type || '').toLowerCase();
  const resTypeStr = String(resource.resourceType || resource.type || '').toLowerCase();

  return (
    urlStr.endsWith('.pdf') ||
    urlStr.includes('.pdf?') ||
    urlStr.includes('.pdf/') ||
    nameStr.endsWith('.pdf') ||
    titleStr.endsWith('.pdf') ||
    titleStr.includes('.pdf') ||
    fileTypeStr === '.pdf' ||
    fileTypeStr === 'pdf' ||
    fileTypeStr === 'application/pdf' ||
    resTypeStr.includes('pdf') ||
    resTypeStr.includes('ملف pdf') ||
    resTypeStr.includes('مستند pdf') ||
    resTypeStr.includes('ورقة عمل pdf')
  );
};

/**
 * Determines whether a resource is a PowerPoint presentation (.pptx or .ppt)
 * based on URL, file name, title, file extension, mime type, or resource type indicator.
 */
export const isPptxResource = (
  resource?: {
    type?: string;
    resourceType?: string;
    file_type?: string;
    fileType?: string;
    file_name?: string;
    fileName?: string;
    title?: string;
    url?: string;
    download_url?: string;
    fileUrl?: string;
    file_url?: string;
    file_path?: string;
    previewType?: string;
  } | null
): boolean => {
  if (!resource || typeof resource !== 'object') return false;

  const urlStr = String(
    resource.download_url ||
    resource.url ||
    resource.fileUrl ||
    resource.file_url ||
    resource.file_path ||
    ''
  ).toLowerCase();

  const nameStr = String(resource.fileName || resource.file_name || '').toLowerCase();
  const titleStr = String(resource.title || '').toLowerCase();
  const fileTypeStr = String(resource.fileType || resource.file_type || '').toLowerCase();
  const resTypeStr = String(resource.resourceType || resource.type || '').toLowerCase();
  const previewTypeStr = String(resource.previewType || '').toLowerCase();

  return (
    urlStr.endsWith('.pptx') ||
    urlStr.endsWith('.ppt') ||
    urlStr.includes('.pptx?') ||
    urlStr.includes('.ppt?') ||
    urlStr.includes('.pptx/') ||
    urlStr.includes('.ppt/') ||
    nameStr.endsWith('.pptx') ||
    nameStr.endsWith('.ppt') ||
    titleStr.endsWith('.pptx') ||
    titleStr.endsWith('.ppt') ||
    titleStr.includes('.pptx') ||
    titleStr.includes('.ppt') ||
    fileTypeStr === '.pptx' ||
    fileTypeStr === 'pptx' ||
    fileTypeStr === '.ppt' ||
    fileTypeStr === 'ppt' ||
    fileTypeStr === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    fileTypeStr === 'application/vnd.ms-powerpoint' ||
    resTypeStr.includes('عرض تقديمي') ||
    resTypeStr.includes('بوربوينت') ||
    resTypeStr.includes('بور بوينت') ||
    resTypeStr.includes('powerpoint') ||
    resTypeStr.includes('pptx') ||
    resTypeStr.includes('ppt') ||
    previewTypeStr === 'presentation'
  );
};

/**
 * Determines whether a resource is an educational video (uploaded MP4/WebM,
 * direct video URL, YouTube, or supported external educational video link).
 */
export const isVideoResource = (
  resource?: {
    type?: string;
    resourceType?: string;
    resourceTypeId?: string;
    file_type?: string;
    fileType?: string;
    file_name?: string;
    fileName?: string;
    title?: string;
    url?: string;
    download_url?: string;
    fileUrl?: string;
    file_url?: string;
    file_path?: string;
    previewType?: string;
    videoSource?: string;
  } | null
): boolean => {
  if (!resource || typeof resource !== 'object') return false;
  if (isPdfResource(resource) || isPptxResource(resource)) return false;

  const urlStr = String(
    resource.url ||
    resource.fileUrl ||
    resource.file_url ||
    resource.download_url ||
    resource.file_path ||
    ''
  ).trim();

  const nameStr = String(resource.fileName || resource.file_name || '').toLowerCase();
  const fileTypeStr = String(resource.fileType || resource.file_type || '').toLowerCase();
  const resTypeStr = String(resource.resourceType || resource.type || resource.resourceTypeId || '').toLowerCase();
  const previewTypeStr = String(resource.previewType || '').toLowerCase();

  if (
    previewTypeStr === 'video' ||
    Boolean(resource.videoSource) ||
    resTypeStr.includes('فيديو') ||
    resTypeStr.includes('video') ||
    fileTypeStr === '.mp4' ||
    fileTypeStr === 'mp4' ||
    fileTypeStr === '.webm' ||
    fileTypeStr === 'webm' ||
    fileTypeStr === 'video/mp4' ||
    fileTypeStr === 'video/webm' ||
    nameStr.endsWith('.mp4') ||
    nameStr.endsWith('.webm') ||
    nameStr.endsWith('.ogv') ||
    nameStr.endsWith('.m4v')
  ) {
    return true;
  }

  if (urlStr) {
    if (
      isDirectVideoFileUrl(urlStr) ||
      Boolean(parseYouTubeVideoId(urlStr)) ||
      parseExternalVideoProvider(urlStr).supported
    ) {
      return true;
    }
  }

  return false;
};

/**
 * Determines whether a resource is an interactive HTML simulation,
 * experiment, or web package requiring sandbox iframe execution.
 * PDF documents, PowerPoint presentations, and videos are strictly non-HTML-sandbox resources.
 */
export const isResourceInteractive = (
  resource?: (ResourceItem & {
    type?: string;
    file_url?: string;
    file_path?: string;
    html_content?: string;
    url?: string;
    download_url?: string;
  }) | null
): boolean => {
  if (!resource) return false;

  // Strict rule: Any resource whose actual file is a PDF, PPTX, or Video NEVER enters the HTML simulation sandbox
  if (isPdfResource(resource) || isPptxResource(resource) || isVideoResource(resource)) {
    return false;
  }

  const directHtml = resource.htmlContent || resource.html_content;

  // 1. Direct HTML content presence (camelCase or snake_case)
  if (directHtml && typeof directHtml === 'string' && directHtml.trim().length > 0) {
    return true;
  }

  // 2. Explicit previewType === 'html'
  if (resource.previewType === 'html') return true;

  // 3. File extension or mime type check
  const fType = (resource.fileType || '').toLowerCase();
  if (fType === '.html' || fType === 'html' || fType === '.htm' || fType === 'text/html' || fType === '.zip') {
    return true;
  }

  const fName = (resource.fileName || '').toLowerCase();
  if (fName.endsWith('.html') || fName.endsWith('.htm') || fName.endsWith('.zip')) {
    return true;
  }

  // 4. File URLs or Supabase storage paths presence (HTML/ZIP only)
  const fileUrl = (resource.fileUrl || resource.file_url || resource.file_path || resource.url || resource.download_url || '').toLowerCase();
  if (
    fileUrl.startsWith('data:text/html') ||
    fileUrl.endsWith('.html') ||
    fileUrl.endsWith('.htm') ||
    fileUrl.includes('.html?') ||
    fileUrl.includes('.htm?') ||
    (fileUrl.includes('/storage/') && (fileUrl.endsWith('.html') || fileUrl.endsWith('.htm') || fileUrl.endsWith('.zip') || fileUrl.includes('.html?') || fileUrl.includes('.htm?'))) ||
    fileUrl.endsWith('.zip')
  ) {
    return true;
  }

  // 5. type === 'simulation' or resourceType check
  const anyType = (
    (resource.type || '') + ' ' +
    (resource.resourceType || '') + ' ' +
    (resource.resourceTypeId || '')
  ).toLowerCase();

  if (
    anyType === 'simulation' ||
    anyType.includes('simulation') ||
    anyType.includes('محاكاة') ||
    anyType.includes('تفاعلي') ||
    anyType.includes('interactive') ||
    anyType.includes('تجربة') ||
    anyType.includes('مختبر')
  ) {
    return true;
  }

  // 6. Category or pedagogical category
  const cat = ((resource.category || '') + ' ' + (resource.pedagogicalCategory || '')).toLowerCase();
  if (
    cat.includes('simulation') ||
    cat.includes('محاكاة') ||
    cat.includes('تفاعلي') ||
    cat.includes('interactive')
  ) {
    return true;
  }

  // 7. Title or Topic mentions simulation or interactive
  const titleAndTopic = ((resource.title || '') + ' ' + (resource.topic || '')).toLowerCase();
  if (
    titleAndTopic.includes('محاكاة') ||
    titleAndTopic.includes('simulation') ||
    titleAndTopic.includes('تفاعلي') ||
    titleAndTopic.includes('interactive')
  ) {
    return true;
  }

  return false;
};

export interface UserProfile {
  id: string;
  uid?: string;
  displayName: string;
  email: string;
  role: UserRole;
  avatar?: string;
  photoURL?: string;
  school: string;
  createdAt: string;
  lastLoginAt: string;
}

export type ResourceStatus =
  | 'draft'           // مسودة
  | 'submitted'       // تم الإرسال للمراجعة
  | 'pending'         // قيد المراجعة / معلق
  | 'under_review'    // قيد المراجعة الفعالة
  | 'approved'        // معتمد
  | 'published'       // منشور
  | 'rejected'        // مرفوض
  | 'needs_revision'  // يحتاج إلى تعديل
  | 'archived';       // مؤرشف

export interface CurriculumItem {
  id: string;
  name: string;
  description?: string;
  isDefault?: boolean;
  isActive?: boolean;
}

export interface UnitItem {
  id: string;
  curriculumId?: string;
  gradeId: string;
  subjectId: string;
  name: string;
  order: number;
  description?: string;
  isActive?: boolean;
}

export interface TopicItem {
  id: string;
  unitId: string;
  gradeId: string;
  subjectId: string;
  name: string;
  order: number;
  description?: string;
  isActive?: boolean;
}

export type PreviewType = 'html' | 'pdf' | 'video' | 'image' | 'presentation' | 'document' | 'other';

export interface ReviewNote {
  id: string;
  resourceId: string;
  reviewerId: string;
  reviewerName: string;
  status: ResourceStatus;
  comment: string;
  checklist?: Record<string, boolean>;
  createdAt: string;
}

export interface ResourceVersion {
  versionNumber: string;
  fileUrl?: string;
  changeNotes: string;
  createdAt: string;
  createdBy: string;
}

export interface SupportingFile {
  name: string;
  url: string;
  size?: string;
  type?: string;
}

export interface ResourceItem {
  id: string;
  title: string;
  description: string;
  thumbnailUrl: string;
  fileUrl?: string;
  fileName?: string;
  fileType?: string;
  fileSize?: string;
  resourceType: string;
  resourceTypeId?: string;
  category?: string; // التصنيف (تجربة، نشاط، مهارة...)
  pedagogicalCategory?: string; // الفئة التربوية
  gradeId: string;
  gradeName: string;
  subjectId: string;
  subjectName: string;
  curriculum: string;
  curriculumId?: string;
  unit: string;
  unitId?: string;
  topic: string;
  topicId?: string;
  authorId: string;
  authorName: string;
  author?: string; // Optional author alias
  user_id?: string; // Authenticated user ID for Supabase persistence & ownership
  thumbnail_url?: string; // Explicit thumbnail URL for Supabase
  image_url?: string; // Alternate image URL alias for Supabase
  units?: UnitItem[] | string[]; // Fallback units array alias
  status: ResourceStatus;
  version: string;
  tags: string[];
  ratingAverage: number;
  ratingCount: number;
  usageCount: number;
  downloadCount: number;
  previewType: PreviewType;
  htmlContent?: string; // Sandboxed HTML code or simulator
  type?: string; // Alias for Supabase type column
  file_url?: string; // Alias for Supabase file_url column
  file_path?: string; // Alias for Supabase file_path column
  html_content?: string; // Alias for Supabase html_content column
  url?: string; // Direct database url column
  download_url?: string; // Direct database download_url column
  educationalObjectives?: string[]; // الأهداف التعليمية
  scientificConcepts?: string[]; // المفاهيم العلمية
  executionTime?: string; // زمن التنفيذ (مثل: 45 دقيقة)
  usageContext?: string; // نمط الاستخدام: الاستخدام الصفي، المخبري، الفردي، الجماعي، عن بعد
  targetSkill?: string; // المهارة المستهدفة
  requiredTools?: string[]; // الأدوات المطلوبة
  allowDownload?: boolean; // إتاحة التحميل (افتراضياً true)
  allowPreview?: boolean; // إتاحة المعاينة (افتراضياً true)
  usageRights?: string; // حقوق الاستخدام والملكية
  videoSource?: VideoSourceType; // مصدر الفيديو التعليمي
  videoDuration?: string; // مدة الفيديو الاختيارية
  supportingFiles?: SupportingFile[]; // الملفات المساندة
  isDemo?: boolean; // علامة المورد التجريبي الاسترشادي
  versions?: ResourceVersion[];
  reviewNotes?: ReviewNote[];
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
}

export interface AuditLogItem {
  id: string;
  actorId: string;
  userId?: string;
  actorName: string;
  action: 'create' | 'update' | 'submit' | 'approve' | 'reject' | 'needs_revision' | 'publish' | 'unpublish' | 'version' | 'delete' | 'duplicate' | 'archive' | 'import' | 'bulk_import';
  resourceId: string;
  resourceTitle: string;
  timestamp: string;
  details?: string;
}

export interface GradeItem {
  id: string;
  name: string;
  number: number;
  stage: string;
  order?: number;
  isActive?: boolean;
  resourceCount?: number;
}

export interface SubjectItem {
  id: string;
  name: string;
  iconName: string;
  color: string;
  grades: string[];
  description: string;
  order?: number;
  isActive?: boolean;
  resourceCount?: number;
}

export interface ResourceTypeItem {
  id: string;
  name: string;
  iconName: string;
  description: string;
  isActive?: boolean;
}

export interface RatingRecord {
  id: string;
  userId: string;
  resourceId: string;
  score: number;
  createdAt: string;
}

export interface FavoriteRecord {
  id: string;
  userId: string;
  resourceId: string;
  createdAt: string;
}

export interface UsageMetric {
  id: string;
  resourceId: string;
  action: 'open' | 'launch' | 'download' | 'favorite' | 'rate';
  timestamp: string;
}

export interface UserNotification {
  id: string;
  userId: string;
  title: string;
  message: string;
  resourceId?: string;
  type: 'info' | 'success' | 'warning' | 'error';
  isRead: boolean;
  createdAt: string;
}

export interface LibraryFilterState {
  searchQuery: string;
  gradeId: string;
  subjectId: string;
  curriculumId?: string;
  resourceType: string;
  unit: string;
  unitId?: string;
  topic: string;
  topicId?: string;
  category?: string;
  keyword?: string;
  author: string;
  minRating: number;
  sortBy: 'newest' | 'usage' | 'rating' | 'alphabetical';
}
