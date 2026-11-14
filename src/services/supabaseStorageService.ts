import { supabase, supabaseUrl, supabaseAnonKey } from './supabase';
import { isValidUuid } from './supabaseResourceService';

export const STORAGE_BUCKET = 'educational-resources';

export interface StorageUploadResult {
  success: boolean;
  publicUrl?: string;
  storagePath?: string;
  error?: string;
}

export interface StorageUploadOptions {
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

export const MAX_STORAGE_FILE_SIZE = 52428800; // 50 MB
export const OFFICIAL_ADMIN_EMAIL = 'sciencelibrary8@gmail.com';

/**
 * Checks whether the educational-resources Storage bucket is provisioned and accessible.
 */
export async function isStorageBucketAvailable(): Promise<boolean> {
  try {
    const { data, error } = await supabase.storage.getBucket(STORAGE_BUCKET);
    if (error || !data) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the canonical public URL for an object inside the educational-resources bucket.
 */
export function getStoragePublicUrl(storagePath: string): string {
  const { data } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(storagePath);
  return data.publicUrl;
}

/**
 * Determines whether a URL points to the Supabase Storage educational-resources bucket.
 */
export function isStorageUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  return url.includes('/storage/v1/object/public/' + STORAGE_BUCKET) ||
         url.includes('/' + STORAGE_BUCKET + '/');
}

function uploadViaXhrWithProgress(
  storagePath: string,
  body: Blob | File,
  accessToken: string,
  onProgress: (percent: number) => void,
  signal?: AbortSignal
): Promise<{ path: string; error?: string }> {
  return new Promise((resolve) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      resolve({ path: storagePath, error: 'انقطع الاتصال بالإنترنت. يرجى التحقق من الشبكة والمحاولة مرة أخرى.' });
      return;
    }

    const encodedPath = storagePath
      .replace(/^\/+|\/+$/g, '')
      .split('/')
      .filter(Boolean)
      .map(encodeURIComponent)
      .join('/');

    const endpoint = `${supabaseUrl}/storage/v1/object/${STORAGE_BUCKET}/${encodedPath}`;
    const formData = new FormData();
    formData.append('cacheControl', '3600');
    formData.append('', body);

    const xhr = new XMLHttpRequest();
    let settled = false;

    const finish = (res: { path: string; error?: string }) => {
      if (settled) return;
      settled = true;
      if (signal) {
        signal.removeEventListener('abort', onAbortSignal);
      }
      resolve(res);
    };

    const onAbortSignal = () => {
      try {
        xhr.abort();
      } catch {
        // Ignore
      }
      finish({ path: storagePath, error: 'تم إلغاء عملية الرفع.' });
    };

    if (signal) {
      if (signal.aborted) {
        finish({ path: storagePath, error: 'تم إلغاء عملية الرفع.' });
        return;
      }
      signal.addEventListener('abort', onAbortSignal);
    }

    xhr.open('POST', endpoint, true);
    xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    xhr.setRequestHeader('apikey', supabaseAnonKey);
    xhr.setRequestHeader('x-upsert', 'true');

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        const pct = Math.min(99, Math.max(1, Math.round((evt.loaded / evt.total) * 100)));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        finish({ path: storagePath });
        return;
      }

      let serverMsg = `فشل رفع الملف إلى التخزين السحابي (رمز الحالة ${xhr.status}).`;
      try {
        const parsed = JSON.parse(xhr.responseText);
        if (parsed && typeof parsed.message === 'string') {
          serverMsg = parsed.message;
        } else if (parsed && typeof parsed.error === 'string') {
          serverMsg = parsed.error;
        }
      } catch {
        // Keep status message
      }
      finish({ path: storagePath, error: serverMsg });
    };

    xhr.onerror = () => {
      finish({
        path: storagePath,
        error: 'تعذر الاتصال بخادم التخزين السحابي أثناء الرفع. تحقق من اتصال الإنترنت وأعد المحاولة.'
      });
    };

    xhr.ontimeout = () => {
      finish({
        path: storagePath,
        error: 'انتهت مهلة رفع الملف. يرجى التأكد من استقرار الشبكة وإعادة المحاولة.'
      });
    };

    xhr.onabort = () => {
      finish({ path: storagePath, error: 'تم إيقاف عملية الرفع قبل اكتمالها.' });
    };

    xhr.send(formData);
  });
}

/**
 * Uploads an educational resource file, simulation HTML, video, or asset to Supabase Storage.
 * Generates an approved path under {userId}/{resourceId}/{cleanFileName}.
 *
 * Rules:
 * - Anonymous users: upload rejected.
 * - Authenticated users: upload only inside their own {userId} folder.
 * - Admin (sciencelibrary8@gmail.com): full upload access across bucket.
 */
export async function uploadResourceFile(
  file: File | Blob | string,
  fileName: string,
  resourceId: string,
  userId?: string,
  contentType?: string,
  options?: StorageUploadOptions
): Promise<StorageUploadResult> {
  try {
    // 1. Verify active authentication session from Supabase
    const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
    let sessionUser = sessionData?.session?.user;
    const accessToken = sessionData?.session?.access_token;
    if (!sessionUser && !sessionErr) {
      const { data: userData } = await supabase.auth.getUser();
      sessionUser = userData?.user || undefined;
    }

    if (!sessionUser) {
      return {
        success: false,
        error: 'يجب تسجيل الدخول أولاً لرفع الملفات إلى التخزين السحابي (غير مصرح للمستخدمين المجهولين)'
      };
    }
    const sessionUserId = sessionUser.id;
    const sessionEmail = (sessionUser.email || '').trim().toLowerCase();
    const isAdmin = sessionEmail === OFFICIAL_ADMIN_EMAIL;

    // 2. Validate and resolve effective user ID
    // Always default to authenticated session user ID to satisfy Supabase Storage RLS
    let effectiveUserId = sessionUserId;
    if (isAdmin && userId && isValidUuid(userId)) {
      effectiveUserId = userId.trim();
    }

    if (!effectiveUserId || !isValidUuid(effectiveUserId) || effectiveUserId === 'public' || effectiveUserId === 'guest-author' || effectiveUserId.includes('/') || effectiveUserId.includes('..')) {
      return {
        success: false,
        error: 'معرف المستخدم غير صالح أو مفقود. تعذر إكمال الرفع إلى التخزين السحابي'
      };
    }

    // Validate resourceId
    const cleanResourceId = (resourceId || '').trim();
    if (!cleanResourceId || cleanResourceId.includes('/') || cleanResourceId.includes('..') || cleanResourceId.includes('\\')) {
      return {
        success: false,
        error: 'معرف المورد غير صالح'
      };
    }

    // 3. Sanitize filename and prevent path traversal
    const baseName = fileName.replace(/\\/g, '/').split('/').pop() || 'resource';
    if (baseName.includes('..') || baseName.includes('/') || baseName.includes('\\')) {
      return {
        success: false,
        error: 'اسم الملف غير صالح ويحتوي على مسار غير آمن'
      };
    }

    let cleanFileName = baseName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '') || 'resource_file';
    const ext = baseName.includes('.') ? '.' + baseName.split('.').pop()?.toLowerCase() : '';
    if (ext && /^_+$/.test(cleanFileName.replace(new RegExp(`\\${ext}$`), ''))) {
      cleanFileName = `document_${Date.now()}${ext}`;
    }

    // 4. Construct approved storage path: {userId}/{resourceId}/{cleanFileName}
    const storagePath = `${effectiveUserId}/${cleanResourceId}/${cleanFileName}`;

    // 5. Prepare body and check file size limit (50 MB)
    let body: Blob | File;
    let resolvedContentType = contentType;

    if (typeof file === 'string') {
      resolvedContentType = resolvedContentType || 'text/html;charset=utf-8';
      body = new Blob([file], { type: resolvedContentType });
    } else {
      body = file;
      if (!resolvedContentType && file.type) {
        resolvedContentType = file.type;
      }
    }

    if (body.size <= 0) {
      return {
        success: false,
        error: 'الملف المختار فارغ ولا يمكن رفعه.'
      };
    }

    if (body.size > MAX_STORAGE_FILE_SIZE) {
      return {
        success: false,
        error: 'حجم الملف يتجاوز الحد الأقصى المسموح به (50 ميجابايت)'
      };
    }

    // 6. Perform upload with real XHR progress if requested and supported
    if (options?.onProgress && accessToken && typeof XMLHttpRequest !== 'undefined') {
      const xhrRes = await uploadViaXhrWithProgress(
        storagePath,
        body,
        accessToken,
        options.onProgress,
        options.signal
      );

      if (xhrRes.error) {
        return {
          success: false,
          error: xhrRes.error
        };
      }

      const publicUrl = getStoragePublicUrl(xhrRes.path);
      return {
        success: true,
        publicUrl,
        storagePath: xhrRes.path
      };
    }

    // Standard SDK upload path
    const { data, error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, body, {
        contentType: resolvedContentType,
        upsert: true
      });

    if (error) {
      return {
        success: false,
        error: error.message
      };
    }

    const publicUrl = getStoragePublicUrl(data.path);

    return {
      success: true,
      publicUrl,
      storagePath: data.path
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      error: msg
    };
  }
}

/**
 * Removes a file from Supabase Storage by its storage path.
 */
export async function deleteResourceFile(storagePath: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .remove([storagePath]);

    if (error) {
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}
