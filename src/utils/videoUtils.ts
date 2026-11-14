export type VideoSourceType = 'upload' | 'direct' | 'youtube' | 'external';
export type VideoPlaybackMode = 'html5' | 'iframe' | 'error';

export const MAX_VIDEO_FILE_SIZE = 52428800; // 50 MB
export const ALLOWED_VIDEO_EXTENSIONS = ['.mp4', '.webm'] as const;
export const ALLOWED_VIDEO_MIME_TYPES = ['video/mp4', 'video/webm'] as const;

export interface VideoFileValidationResult {
  valid: boolean;
  extension?: '.mp4' | '.webm';
  mimeType?: string;
  error?: string;
}

export interface VideoUrlSanitizeResult {
  valid: boolean;
  normalizedUrl?: string;
  error?: string;
}

export interface ResolvedVideoSource {
  valid: boolean;
  sourceType: VideoSourceType | 'unsupported' | 'invalid';
  playbackMode: VideoPlaybackMode;
  originalUrl: string;
  playUrl: string;
  providerLabel: string;
  isDownloadable: boolean;
  youtubeId?: string;
  autoThumbnailUrl?: string;
  mimeType?: string;
  error?: string;
}

const DISALLOWED_SCHEMES = ['javascript:', 'data:', 'vbscript:', 'file:', 'blob:'];
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com'
]);

/**
 * Formats seconds into mm:ss or hh:mm:ss.
 */
export function formatVideoDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return '00:00';
  }
  const rounded = Math.floor(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/**
 * Validates uploaded video file format (MP4 / WebM only) and size (<= 50 MB).
 */
export function validateVideoFile(file?: File | null): VideoFileValidationResult {
  if (!file) {
    return { valid: false, error: 'يرجى اختيار ملف فيديو أولاً.' };
  }

  if (file.size <= 0) {
    return { valid: false, error: 'ملف الفيديو المختار فارغ أو تالف (0 بايت).' };
  }

  if (file.size > MAX_VIDEO_FILE_SIZE) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `حجم ملف الفيديو (${sizeMb} ميجابايت) يتجاوز الحد الأقصى المسموح به (50 ميجابايت).`
    };
  }

  const lowerName = (file.name || '').toLowerCase().trim();
  const extMatch = lowerName.endsWith('.mp4')
    ? '.mp4'
    : lowerName.endsWith('.webm')
    ? '.webm'
    : undefined;

  if (!extMatch) {
    return {
      valid: false,
      error: 'صيغة الفيديو غير مدعومة. الصيغ المسموح برفعها هي MP4 وWebM فقط.'
    };
  }

  const mime = (file.type || '').toLowerCase().trim();
  if (mime && !ALLOWED_VIDEO_MIME_TYPES.includes(mime as (typeof ALLOWED_VIDEO_MIME_TYPES)[number])) {
    return {
      valid: false,
      error: `نوع الملف (${mime}) غير مدعوم. يجب أن يكون الفيديو بصيغة MP4 أو WebM فعلية.`
    };
  }

  return {
    valid: true,
    extension: extMatch,
    mimeType: mime || (extMatch === '.webm' ? 'video/webm' : 'video/mp4')
  };
}

/**
 * Strictly sanitizes external/direct HTTP(S) video URLs against unsafe schemes or malformed inputs.
 */
export function sanitizeVideoHttpUrl(rawUrl?: string | null): VideoUrlSanitizeResult {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, error: 'يرجى إدخال رابط الفيديو.' };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'يرجى إدخال رابط الفيديو.' };
  }

  // Reject whitespace/control chars in URL
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
    return { valid: false, error: 'رابط الفيديو يحتوي على محارف غير صالحة.' };
  }

  const lower = trimmed.toLowerCase();
  for (const scheme of DISALLOWED_SCHEMES) {
    if (lower.startsWith(scheme)) {
      return { valid: false, error: 'نوع الرابط غير مسموح لأسباب أمنية. يرجى استخدام رابط http أو https صالح.' };
    }
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, error: 'يجب أن يبدأ رابط الفيديو بـ https:// أو http://.' };
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return { valid: false, error: 'نطاق رابط الفيديو غير صالح.' };
    }
    return { valid: true, normalizedUrl: parsed.toString() };
  } catch {
    return { valid: false, error: 'صيغة رابط الفيديو غير صالحة. يرجى التحقق من الرابط وإعادة المحاولة.' };
  }
}

/**
 * Extracts and validates an 11-character YouTube video ID from standard, short, shorts, live, or embed URLs.
 */
export function parseYouTubeVideoId(rawUrl?: string | null): string | null {
  const sanitized = sanitizeVideoHttpUrl(rawUrl);
  if (!sanitized.valid || !sanitized.normalizedUrl) return null;

  try {
    const url = new URL(sanitized.normalizedUrl);
    const host = url.hostname.toLowerCase();
    if (!YOUTUBE_HOSTS.has(host)) return null;

    let candidateId: string | null = null;

    if (host === 'youtu.be' || host === 'www.youtu.be') {
      const seg = url.pathname.replace(/^\/+/, '').split('/')[0];
      candidateId = seg || null;
    } else {
      const path = url.pathname;
      if (path === '/watch' || path === '/watch/') {
        candidateId = url.searchParams.get('v');
      } else if (path.startsWith('/embed/')) {
        candidateId = path.slice('/embed/'.length).split('/')[0] || null;
      } else if (path.startsWith('/shorts/')) {
        candidateId = path.slice('/shorts/'.length).split('/')[0] || null;
      } else if (path.startsWith('/live/')) {
        candidateId = path.slice('/live/'.length).split('/')[0] || null;
      } else if (path.startsWith('/v/')) {
        candidateId = path.slice('/v/'.length).split('/')[0] || null;
      } else if (url.searchParams.get('v')) {
        candidateId = url.searchParams.get('v');
      }
    }

    if (candidateId && /^[a-zA-Z0-9_-]{11}$/.test(candidateId)) {
      return candidateId;
    }
    return null;
  } catch {
    return null;
  }
}

export function getYouTubeEmbedUrl(videoId: string): string {
  return `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1&playsinline=1&enablejsapi=1`;
}

export function getYouTubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

/**
 * Checks if URL points directly to a playable HTML5 video file (.mp4, .webm, .ogv, .m4v).
 */
export function isDirectVideoFileUrl(rawUrl?: string | null): boolean {
  const sanitized = sanitizeVideoHttpUrl(rawUrl);
  if (!sanitized.valid || !sanitized.normalizedUrl) return false;

  try {
    const url = new URL(sanitized.normalizedUrl);
    const pathname = url.pathname.toLowerCase();
    return (
      pathname.endsWith('.mp4') ||
      pathname.endsWith('.webm') ||
      pathname.endsWith('.ogv') ||
      pathname.endsWith('.m4v')
    );
  } catch {
    return false;
  }
}

/**
 * Checks whether a URL belongs to a supported external educational video platform
 * and returns a safe embed URL.
 */
export function parseExternalVideoProvider(rawUrl?: string | null): {
  supported: boolean;
  providerId?: string;
  providerLabel?: string;
  embedUrl?: string;
} {
  const sanitized = sanitizeVideoHttpUrl(rawUrl);
  if (!sanitized.valid || !sanitized.normalizedUrl) {
    return { supported: false };
  }

  try {
    const url = new URL(sanitized.normalizedUrl);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const path = url.pathname;

    // 1. Vimeo (vimeo.com/{id} or player.vimeo.com/video/{id})
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const match =
        host === 'player.vimeo.com'
          ? path.match(/^\/video\/(\d+)/)
          : path.match(/^\/(?:channels\/[^/]+\/|groups\/[^/]+\/videos\/)?(\d+)/);
      if (match && match[1]) {
        return {
          supported: true,
          providerId: 'vimeo',
          providerLabel: 'فيديو خارجي (Vimeo)',
          embedUrl: `https://player.vimeo.com/video/${match[1]}?dnt=1`
        };
      }
    }

    // 2. Dailymotion (dailymotion.com/video/{id} or dai.ly/{id})
    if (host === 'dailymotion.com' || host === 'dai.ly' || host === 'geo.dailymotion.com') {
      const match =
        host === 'dai.ly'
          ? path.match(/^\/([a-zA-Z0-9]+)/)
          : path.match(/^\/(?:embed\/)?video\/([a-zA-Z0-9]+)/);
      if (match && match[1]) {
        return {
          supported: true,
          providerId: 'dailymotion',
          providerLabel: 'فيديو خارجي (Dailymotion)',
          embedUrl: `https://www.dailymotion.com/embed/video/${match[1]}`
        };
      }
    }

    // 3. Google Drive (drive.google.com/file/d/{id}/view or /preview or open?id={id})
    if (host === 'drive.google.com') {
      const fileMatch = path.match(/^\/file\/d\/([a-zA-Z0-9_-]+)/);
      const queryId = url.searchParams.get('id');
      const driveId = fileMatch?.[1] || (queryId && /^[a-zA-Z0-9_-]+$/.test(queryId) ? queryId : null);
      if (driveId) {
        return {
          supported: true,
          providerId: 'google-drive',
          providerLabel: 'فيديو تعليمي (Google Drive)',
          embedUrl: `https://drive.google.com/file/d/${driveId}/preview`
        };
      }
    }

    // 4. Loom (loom.com/share/{id} or loom.com/embed/{id})
    if (host === 'loom.com') {
      const match = path.match(/^\/(?:share|embed)\/([a-zA-Z0-9]+)/);
      if (match && match[1]) {
        return {
          supported: true,
          providerId: 'loom',
          providerLabel: 'فيديو تعليمي (Loom)',
          embedUrl: `https://www.loom.com/embed/${match[1]}`
        };
      }
    }

    // 5. Streamable (streamable.com/{id} or streamable.com/e/{id})
    if (host === 'streamable.com') {
      const match = path.match(/^\/(?:e\/)?([a-zA-Z0-9]+)/);
      if (match && match[1]) {
        return {
          supported: true,
          providerId: 'streamable',
          providerLabel: 'فيديو خارجي (Streamable)',
          embedUrl: `https://streamable.com/e/${match[1]}`
        };
      }
    }

    return { supported: false };
  } catch {
    return { supported: false };
  }
}

/**
 * Classifies and resolves any video resource or raw URL into a canonical playback descriptor.
 */
export function resolveVideoSource(
  resourceOrUrl?:
    | string
    | {
        url?: string | null;
        download_url?: string | null;
        fileUrl?: string | null;
        file_url?: string | null;
        videoSource?: VideoSourceType;
      }
    | null,
  explicitSource?: VideoSourceType
): ResolvedVideoSource {
  let rawCandidate = '';
  let sourceHint = explicitSource;

  if (typeof resourceOrUrl === 'string') {
    rawCandidate = resourceOrUrl;
  } else if (resourceOrUrl && typeof resourceOrUrl === 'object') {
    sourceHint = sourceHint || resourceOrUrl.videoSource;
    const candidates = [
      resourceOrUrl.url,
      resourceOrUrl.fileUrl,
      resourceOrUrl.file_url,
      resourceOrUrl.download_url
    ];
    for (const c of candidates) {
      if (
        typeof c === 'string' &&
        c.trim().length > 0 &&
        !c.startsWith('https://images.unsplash.com') &&
        !c.startsWith('data:text/html') &&
        !c.startsWith('data:image')
      ) {
        rawCandidate = c.trim();
        break;
      }
    }
  }

  const sanitized = sanitizeVideoHttpUrl(rawCandidate);
  if (!sanitized.valid || !sanitized.normalizedUrl) {
    return {
      valid: false,
      sourceType: 'invalid',
      playbackMode: 'error',
      originalUrl: rawCandidate,
      playUrl: '',
      providerLabel: 'رابط غير صالح',
      isDownloadable: false,
      error: sanitized.error || 'رابط الفيديو غير صالح أو مفقود.'
    };
  }

  const cleanUrl = sanitized.normalizedUrl;

  // 1. Check YouTube
  const ytId = parseYouTubeVideoId(cleanUrl);
  if (ytId) {
    return {
      valid: true,
      sourceType: 'youtube',
      playbackMode: 'iframe',
      originalUrl: cleanUrl,
      playUrl: getYouTubeEmbedUrl(ytId),
      providerLabel: 'يوتيوب (YouTube)',
      isDownloadable: false,
      youtubeId: ytId,
      autoThumbnailUrl: getYouTubeThumbnailUrl(ytId)
    };
  }

  // If caller explicitly requested YouTube mode, enforce YouTube URL validity
  if (sourceHint === 'youtube') {
    return {
      valid: false,
      sourceType: 'invalid',
      playbackMode: 'error',
      originalUrl: cleanUrl,
      playUrl: '',
      providerLabel: 'يوتيوب (YouTube)',
      isDownloadable: false,
      error: 'رابط YouTube غير صالح. يرجى استخدام رابط مثل https://www.youtube.com/watch?v=... أو https://youtu.be/...'
    };
  }

  // 2. Check supported external educational video embeds
  const extProvider = parseExternalVideoProvider(cleanUrl);
  if (extProvider.supported && extProvider.embedUrl) {
    return {
      valid: true,
      sourceType: 'external',
      playbackMode: 'iframe',
      originalUrl: cleanUrl,
      playUrl: extProvider.embedUrl,
      providerLabel: extProvider.providerLabel || 'منصة فيديو خارجية',
      isDownloadable: false
    };
  }

  if (sourceHint === 'external') {
    return {
      valid: false,
      sourceType: 'unsupported',
      playbackMode: 'error',
      originalUrl: cleanUrl,
      playUrl: '',
      providerLabel: 'منصة غير مدعومة',
      isDownloadable: false,
      error: 'المنصة الخارجية غير مدعومة للتشغيل المدمج. المنصات المدعومة هي: Vimeo وDailymotion وGoogle Drive وLoom وStreamable.'
    };
  }

  // 3. Check direct / Storage MP4 or WebM video
  const isStorage =
    cleanUrl.includes('/storage/v1/object/public/educational-resources') ||
    cleanUrl.includes('/educational-resources/');

  if (isDirectVideoFileUrl(cleanUrl)) {
    const lowerPath = new URL(cleanUrl).pathname.toLowerCase();
    const mimeType = lowerPath.endsWith('.webm')
      ? 'video/webm'
      : lowerPath.endsWith('.ogv')
      ? 'video/ogg'
      : 'video/mp4';

    return {
      valid: true,
      sourceType: isStorage || sourceHint === 'upload' ? 'upload' : 'direct',
      playbackMode: 'html5',
      originalUrl: cleanUrl,
      playUrl: cleanUrl,
      providerLabel: isStorage ? 'ملف فيديو مرفوع (MP4 / WebM)' : 'رابط فيديو مباشر',
      isDownloadable: true,
      mimeType
    };
  }

  return {
    valid: false,
    sourceType: 'unsupported',
    playbackMode: 'error',
    originalUrl: cleanUrl,
    playUrl: '',
    providerLabel: 'رابط غير مدعوم',
    isDownloadable: false,
    error:
      sourceHint === 'direct'
        ? 'الرابط المباشر يجب أن يشير إلى ملف فيديو فعلي بصيغة .mp4 أو .webm.'
        : 'الرابط لا يطابق ملف فيديو مباشر (MP4/WebM) أو منصة فيديو مدعومة (YouTube، Vimeo، Dailymotion، Google Drive، Loom، Streamable).'
  };
}

/**
 * Captures a JPEG frame thumbnail from an HTML5 video File or direct video URL.
 * Returns null safely if browser/codec/CORS prevents frame extraction.
 */
export async function captureVideoThumbnailFile(
  fileOrUrl: File | string,
  baseName = 'video_cover'
): Promise<{ file: File; previewUrl: string } | null> {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return null;
  }

  return new Promise((resolve) => {
    const video = document.createElement('video');
    let objectUrl: string | null = null;
    let settled = false;

    const cleanup = () => {
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // Ignore media cleanup error
      }
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    };

    const finish = (result: { file: File; previewUrl: string } | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(result);
    };

    const timer = window.setTimeout(() => finish(null), 5000);

    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';

    if (typeof fileOrUrl === 'string') {
      video.crossOrigin = 'anonymous';
      video.src = fileOrUrl;
    } else {
      objectUrl = URL.createObjectURL(fileOrUrl);
      video.src = objectUrl;
    }

    video.onloadeddata = () => {
      try {
        const targetTime = Number.isFinite(video.duration) && video.duration > 1.5
          ? Math.min(2, video.duration * 0.2)
          : 0.1;
        video.currentTime = targetTime;
      } catch {
        finish(null);
      }
    };

    video.onseeked = () => {
      try {
        const width = video.videoWidth || 640;
        const height = video.videoHeight || 360;
        const canvas = document.createElement('canvas');
        const maxWidth = 800;
        const scale = width > maxWidth ? maxWidth / width : 1;
        canvas.width = Math.max(320, Math.round(width * scale));
        canvas.height = Math.max(180, Math.round(height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              finish(null);
              return;
            }
            const cleanBase = baseName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'video_cover';
            const thumbFile = new File([blob], `${cleanBase}_${Date.now()}.jpg`, { type: 'image/jpeg' });
            const previewUrl = URL.createObjectURL(thumbFile);
            finish({ file: thumbFile, previewUrl });
          },
          'image/jpeg',
          0.85
        );
      } catch {
        finish(null);
      }
    };

    video.onerror = () => finish(null);
  });
}
