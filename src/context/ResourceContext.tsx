import React, { createContext, useContext, useState, useEffect } from 'react';
import {
  ResourceItem,
  LibraryFilterState,
  ResourceStatus,
  UserNotification,
  ResourceTypeItem,
  CurriculumItem,
  UnitItem,
  TopicItem,
  GradeItem,
  SubjectItem,
  AuditLogItem,
  isPdfResource,
  isPptxResource,
  isVideoResource
} from '../types';
import { resolveVideoSource } from '../utils/videoUtils';
import { storageService } from '../services/storageService';
import { supabase } from '../services/supabase';
import { supabaseResourceService, generateUuid, isValidUuid } from '../services/supabaseResourceService';
import { supabaseNotificationService } from '../services/supabaseNotificationService';
import { useAuth } from './AuthContext';

export interface ToastMessage {
  id: string;
  message: string;
  type: 'success' | 'info' | 'warning' | 'error';
}

interface ResourceContextType {
  resources: ResourceItem[];
  isSupabaseLive: boolean;
  isSyncingWithSupabase: boolean;
  reloadLiveResources: () => Promise<void>;
  syncAllWithSupabase: () => Promise<number>;
  resourceTypes: ResourceTypeItem[];
  curricula: CurriculumItem[];
  units: UnitItem[];
  topics: TopicItem[];
  grades: GradeItem[];
  subjects: SubjectItem[];
  auditLogs: AuditLogItem[];
  favorites: string[];
  filters: LibraryFilterState;
  activeResource: ResourceItem | null;
  editingResource: ResourceItem | null;
  sandboxResource: ResourceItem | null;
  isSandboxOpen: boolean;
  toasts: ToastMessage[];
  notifications: UserNotification[];
  setFilters: (newFilters: Partial<LibraryFilterState>) => void;
  resetFilters: () => void;
  setActiveResource: (resource: ResourceItem | null) => void;
  setEditingResource: (resource: ResourceItem | null) => void;
  openResource: (resource: ResourceItem) => void;
  launchResource: (resource: ResourceItem) => void;
  closeSandbox: () => void;
  toggleFavorite: (resourceId: string) => void;
  rateResource: (resourceId: string, score: number) => void;
  createResource: (resourceData: Omit<ResourceItem, 'id' | 'createdAt' | 'updatedAt' | 'ratingAverage' | 'ratingCount' | 'usageCount' | 'downloadCount'> & { id?: string }) => Promise<ResourceItem | null>;
  updateResource: (id: string, updates: Partial<ResourceItem>) => Promise<{ success: boolean; data?: ResourceItem | null; error?: string }>;
  startReview: (id: string) => Promise<void>;
  reviewResource: (id: string, status: ResourceStatus, comment: string) => Promise<void>;
  publishResource: (id: string) => Promise<void>;
  unpublishResource: (id: string) => Promise<void>;
  archiveResource: (id: string) => void;
  restoreResource: (id: string) => void;
  duplicateResource: (id: string) => ResourceItem | null;
  deleteResource: (id: string) => void;
  downloadResource: (resource: ResourceItem) => void;
  addResourceType: (item: Omit<ResourceTypeItem, 'id'>) => void;
  deleteResourceType: (id: string) => void;
  addCurriculum: (item: Omit<CurriculumItem, 'id'>) => void;
  updateCurriculum: (id: string, updates: Partial<CurriculumItem>) => void;
  deleteCurriculum: (id: string) => { success: boolean; message?: string };
  toggleCurriculumActive: (id: string) => void;
  addGrade: (item: Omit<GradeItem, 'id'>) => void;
  updateGrade: (id: string, updates: Partial<GradeItem>) => void;
  deleteGrade: (id: string) => { success: boolean; message?: string };
  toggleGradeActive: (id: string) => void;
  reorderGrades: (grades: GradeItem[]) => void;
  addSubject: (item: Omit<SubjectItem, 'id'>) => void;
  updateSubject: (id: string, updates: Partial<SubjectItem>) => void;
  deleteSubject: (id: string) => { success: boolean; message?: string };
  toggleSubjectActive: (id: string) => void;
  reorderSubjects: (subjects: SubjectItem[]) => void;
  addUnit: (item: Omit<UnitItem, 'id'>) => void;
  updateUnit: (id: string, updates: Partial<UnitItem>) => void;
  deleteUnit: (id: string) => { success: boolean; message?: string };
  toggleUnitActive: (id: string) => void;
  reorderUnits: (units: UnitItem[]) => void;
  addTopic: (item: Omit<TopicItem, 'id'>) => void;
  updateTopic: (id: string, updates: Partial<TopicItem>) => void;
  deleteTopic: (id: string) => { success: boolean; message?: string };
  toggleTopicActive: (id: string) => void;
  reorderTopics: (topics: TopicItem[]) => void;
  uploadNewVersion: (resourceId: string, versionNumber: string, changeNotes: string, fileUrl?: string) => void;
  bulkImportResources: (items: Array<Omit<ResourceItem, 'id' | 'createdAt' | 'updatedAt' | 'ratingAverage' | 'ratingCount' | 'usageCount' | 'downloadCount'>>) => number;
  findPotentialDuplicates: (title: string, fileName?: string, fileSize?: string) => ResourceItem[];
  exportResourcesData: (format: 'json' | 'csv') => string;
  addAuditLog: (item: Omit<AuditLogItem, 'id' | 'timestamp'>) => void;
  showToast: (message: string, type?: 'success' | 'info' | 'warning' | 'error') => void;
  markNotificationAsRead: (id: string) => void;
  clearNotifications: () => void;
  getRecommendedResources: (resource?: ResourceItem | null) => ResourceItem[];
  getSimilarResources: (resource: ResourceItem) => ResourceItem[];
  refreshResources: () => void;
  refreshCurriculum: () => void;
  refreshGradesAndSubjects: () => void;
  refreshAuditLogs: () => void;
}

const DEFAULT_FILTERS: LibraryFilterState = {
  searchQuery: '',
  gradeId: '',
  subjectId: '',
  curriculumId: '',
  resourceType: '',
  unit: '',
  topic: '',
  keyword: '',
  author: '',
  minRating: 0,
  sortBy: 'newest'
};

let lastCreateErrorHolder: string | null = null;

/**
 * Returns the most recent error message encountered during resource creation in Supabase.
 */
export const getLastCreateError = (): string | null => lastCreateErrorHolder;

const ResourceContext = createContext<ResourceContextType | undefined>(undefined);

export const ResourceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [resources, setResources] = useState<ResourceItem[]>([]);
  const [resourceTypes, setResourceTypes] = useState<ResourceTypeItem[]>([]);
  const [curricula, setCurricula] = useState<CurriculumItem[]>([]);
  const [units, setUnits] = useState<UnitItem[]>([]);
  const [topics, setTopics] = useState<TopicItem[]>([]);
  const [grades, setGrades] = useState<GradeItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [filters, setFiltersState] = useState<LibraryFilterState>(DEFAULT_FILTERS);
  const [activeResource, setActiveResource] = useState<ResourceItem | null>(null);
  const [editingResource, setEditingResource] = useState<ResourceItem | null>(null);
  const [sandboxResource, setSandboxResource] = useState<ResourceItem | null>(null);
  const [isSandboxOpen, setIsSandboxOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [isSupabaseLive, setIsSupabaseLive] = useState<boolean>(false);
  const [isSyncingWithSupabase, setIsSyncingWithSupabase] = useState<boolean>(false);

  // Always fetch the latest live records directly from Supabase on platform load
  const reloadLiveResources = async () => {
    setIsSyncingWithSupabase(true);
    try {
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.removeItem('maktabat_aloloom_resources_v2');
        } catch {
          // Ignore storage cleanup error
        }
      }
      const { data, isLive, error } = await supabaseResourceService.fetchLiveResources();
      if (isLive) {
        // Real database records directly populate the UI from Supabase public.resources
        setResources(data);
        setIsSupabaseLive(true);
      } else {
        console.error('Supabase fetch live error:', error);
        setIsSupabaseLive(false);
        setResources([]);
        if (error) {
          showToast(`تنبيه جلب البيانات من Supabase: ${error}`, 'error');
        }
      }
    } catch (e) {
      console.error('Supabase fetch exception:', e);
      setIsSupabaseLive(false);
      setResources([]);
    } finally {
      setIsSyncingWithSupabase(false);
    }
  };

  const syncAllWithSupabase = async (): Promise<number> => {
    setIsSyncingWithSupabase(true);
    try {
      const currentList = resources;
      if (currentList.length === 0) return 0;
      const res = await supabaseResourceService.syncBatchToSupabase(currentList);
      if (res.count > 0) {
        setIsSupabaseLive(true);
        showToast(`تمت مزامنة وحفظ ${res.count} مورد بنجاح في جدول Supabase`, 'success');
      } else if (res.error) {
        showToast(`تنبيه Supabase: ${res.error}`, 'warning');
      }
      return res.count;
    } finally {
      setIsSyncingWithSupabase(false);
    }
  };

  const refreshResources = () => {
    // Keep UI strictly connected to authoritative database
    reloadLiveResources();
  };

  const refreshResourceTypes = () => {
    const types = storageService.getResourceTypes();
    setResourceTypes([...types]);
  };

  const refreshCurriculum = () => {
    setCurricula(storageService.getCurricula());
    setUnits(storageService.getUnits());
    setTopics(storageService.getTopics());
  };

  const refreshGradesAndSubjects = () => {
    setGrades(storageService.getGrades());
    setSubjects(storageService.getSubjects());
  };

  const refreshAuditLogs = () => {
    setAuditLogs(storageService.getAuditLogs());
  };

  const refreshNotifications = async () => {
    if (user) {
      try {
        const res = await supabaseNotificationService.fetchUserNotifications(user.id, user.email);
        if (res.isLive) {
          setNotifications(res.data);
          return;
        }
      } catch (e) {
        console.warn('Failed to fetch notifications from Supabase:', e);
      }
      // Strictly do not display unverified localStorage notifications
      setNotifications([]);
    } else {
      setNotifications([]);
    }
  };

  useEffect(() => {
    refreshResourceTypes();
    refreshCurriculum();
    refreshGradesAndSubjects();
    refreshAuditLogs();
  }, []);

  useEffect(() => {
    void reloadLiveResources();
    if (user) {
      setFavorites(storageService.getFavorites(user.id));
      void refreshNotifications();
    } else {
      setFavorites([]);
      setNotifications([]);
    }
  }, [user?.id]);

  const showToast = (message: string, type: 'success' | 'info' | 'warning' | 'error' = 'success') => {
    const id = 'toast-' + Date.now() + '-' + Math.random().toString(36).substring(2, 5);
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4000);
  };

  const markNotificationAsRead = async (id: string) => {
    if (!user) return;
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, isRead: true } : n));
    try {
      await supabaseNotificationService.markAsRead(id);
    } catch (e) {
      console.warn('Supabase markAsRead error:', e);
    }
    storageService.markNotificationAsRead(user.id, id);
  };

  const clearNotifications = async () => {
    if (!user) return;
    setNotifications([]);
    try {
      await supabaseNotificationService.markAllAsRead(user.id);
    } catch (e) {
      console.warn('Supabase markAllAsRead error:', e);
    }
    storageService.clearNotifications(user.id);
  };

  const setFilters = (newFilters: Partial<LibraryFilterState>) => {
    setFiltersState(prev => ({ ...prev, ...newFilters }));
  };

  const resetFilters = () => {
    setFiltersState(DEFAULT_FILTERS);
  };

  const openResource = (resource: ResourceItem) => {
    const nextCount = (resource.usageCount || 0) + 1;
    const updatedView = { ...resource, usageCount: nextCount };
    setResources(prev => prev.map(r => (r.id === resource.id ? { ...r, usageCount: nextCount } : r)));
    setActiveResource(updatedView);
  };

  const launchResource = (resource: ResourceItem) => {
    const nextCount = (resource.usageCount || 0) + 1;
    const updatedView = { ...resource, usageCount: nextCount };
    setResources(prev => prev.map(r => (r.id === resource.id ? { ...r, usageCount: nextCount } : r)));
    setSandboxResource(updatedView);
    setIsSandboxOpen(true);
  };

  const closeSandbox = () => {
    setIsSandboxOpen(false);
    setSandboxResource(null);
  };

  const toggleFavorite = (resourceId: string) => {
    if (!user) {
      showToast('يرجى تسجيل الدخول لحفظ المورد في المفضلة', 'warning');
      return;
    }
    const isFav = storageService.toggleFavorite(user.id, resourceId);
    setFavorites(storageService.getFavorites(user.id));
    if (isFav) {
      showToast('تمت إضافة المورد إلى المفضلة', 'success');
    } else {
      showToast('تمت إزالة المورد من المفضلة', 'info');
    }
  };

  const rateResource = (resourceId: string, score: number) => {
    if (!user) {
      showToast('يرجى تسجيل الدخول لتقييم المورد', 'warning');
      return;
    }
    const target = resources.find(r => r.id === resourceId);
    if (target) {
      const currentCount = target.ratingCount || 0;
      const currentAvg = target.ratingAverage || 0;
      const nextCount = currentCount + 1;
      const nextAvg = Math.round(((currentAvg * currentCount + score) / nextCount) * 10) / 10;
      const updated = { ...target, ratingAverage: nextAvg, ratingCount: nextCount };
      setResources(prev => prev.map(r => (r.id === resourceId ? updated : r)));
      if (activeResource && activeResource.id === resourceId) {
        setActiveResource(updated);
      }
    }
    showToast('شكراً لك، تم تسجيل تقييمك بنجاح', 'success');
  };

  const createResource = async (resourceData: Omit<ResourceItem, 'id' | 'createdAt' | 'updatedAt' | 'ratingAverage' | 'ratingCount' | 'usageCount' | 'downloadCount'> & { id?: string }): Promise<ResourceItem | null> => {
    // 1. Verify authenticated Supabase user authoritatively to get actual auth.uid() UUID
    const { data: userData, error: userErr } = await supabase.auth.getUser();
    const authUser = userData?.user;
    if (userErr || !authUser) {
      const msg = 'يجب تسجيل الدخول أولاً بحساب معتمد في Supabase لإدراج مورد.';
      lastCreateErrorHolder = msg;
      showToast(msg, 'warning');
      return null;
    }

    const sessionEmail = (authUser.email || '').trim().toLowerCase();
    const isAdmin = sessionEmail === 'sciencelibrary8@gmail.com';
    const authUserId = authUser.id; // True UUID from Supabase Auth

    const newId = resourceData.id && isValidUuid(resourceData.id) ? resourceData.id : generateUuid();
    const now = new Date().toISOString();

    // Rule: regular user can only create 'draft' or 'pending', published_at = null, user_id = auth.uid()
    const normalizedReqStatus = resourceData.status === 'submitted' ? 'pending' : resourceData.status;
    const effectiveStatus: ResourceStatus = isAdmin
      ? (normalizedReqStatus || 'published')
      : (normalizedReqStatus === 'draft' ? 'draft' : 'pending');

    const effectivePublishedAt = (isAdmin && effectiveStatus === 'published')
      ? (resourceData.publishedAt || now)
      : undefined;

    const effectiveThumb = resourceData.thumbnailUrl || (resourceData as any).thumbnail_url || (resourceData as any).image_url || 'https://images.unsplash.com/photo-1532094349884-543bc11b234d?auto=format&fit=crop&w=600&q=80';

    const preparedResource: ResourceItem = {
      ...resourceData,
      id: newId,
      status: effectiveStatus,
      user_id: authUserId,
      authorId: authUserId,
      authorName: resourceData.authorName || authUser.user_metadata?.displayName || user?.displayName || (isAdmin ? 'مدير مكتبة العلوم الرقمية' : sessionEmail.split('@')[0]),
      author: resourceData.author || resourceData.authorName || user?.displayName,
      thumbnailUrl: effectiveThumb,
      thumbnail_url: effectiveThumb,
      image_url: effectiveThumb,
      ratingAverage: 0,
      ratingCount: 0,
      usageCount: 0,
      downloadCount: 0,
      createdAt: now,
      updatedAt: now,
      publishedAt: effectivePublishedAt,
      versions: [
        {
          versionNumber: resourceData.version || 'الإصدار 1.0',
          fileUrl: resourceData.fileUrl,
          changeNotes: 'الإنشاء الأولي للمورد',
          createdAt: now,
          createdBy: resourceData.authorName || user?.displayName || 'مكتبة العلوم الرقمية'
        }
      ]
    };

    // Direct persistence to Supabase resources table (Authoritative Save)
    const { data: savedRecord, savedToSupabase, error } = await supabaseResourceService.createResource(preparedResource);

    if (savedToSupabase && savedRecord && isValidUuid(savedRecord.id)) {
      lastCreateErrorHolder = null;
      // ONLY update UI React state AFTER confirmed database response
      setResources(prev => [savedRecord, ...prev.filter(r => r.id !== savedRecord.id)]);
      setIsSupabaseLive(true);

      // Audit log
      storageService.addAuditLog({
        actorId: authUserId,
        userId: authUserId,
        actorName: savedRecord.authorName || preparedResource.authorName,
        action: savedRecord.status === 'published' ? 'publish' : 'submit',
        resourceId: savedRecord.id,
        resourceTitle: savedRecord.title,
        details: savedRecord.status === 'published' ? 'إنشاء المورد ونشره مباشرة كمسؤول' : 'إنشاء المورد وإرساله للتحكيم (قيد المراجعة)'
      });

      // Notification
      if (savedRecord.status === 'pending') {
        const notifPayload = {
          userId: authUserId,
          title: 'تم إرسال المورد للمراجعة',
          message: `تم استلام المورد "${savedRecord.title}" بنجاح وإحالته إلى لجنة التحكيم وحالته الآن قيد المراجعة.`,
          resourceId: savedRecord.id,
          type: 'info' as const
        };
        supabaseNotificationService.addNotification(notifPayload).catch(console.warn);
        refreshNotifications();
      }

      showToast(
        savedRecord.status === 'published'
          ? 'تم حفظ ونشر المورد بنجاح في قاعدة بيانات Supabase'
          : 'تم حفظ المورد وإرساله للمراجعة بنجاح في قاعدة بيانات Supabase (قيد المراجعة)',
        'success'
      );
      return savedRecord;
    } else {
      console.error('Supabase create persistence failure:', error);
      // Ensure the resource is NOT in UI state
      setResources(prev => prev.filter(r => r.id !== newId));
      const actionableError = error || 'تعذر حفظ المورد في Supabase.';
      lastCreateErrorHolder = actionableError;
      showToast(`فشل حفظ المورد في Supabase: ${actionableError}`, 'error');
      return null;
    }
  };

  const updateResource = async (id: string, updates: Partial<ResourceItem>): Promise<{ success: boolean; data?: ResourceItem | null; error?: string }> => {
    if (!isValidUuid(id)) {
      const msg = `معرف المورد ليس بصيغة UUID صالحة: ${id}`;
      showToast(`فشل تحديث المورد في Supabase: ${msg}`, 'error');
      return { success: false, error: msg };
    }

    const effectiveThumb = updates.thumbnailUrl || (updates as any).thumbnail_url || (updates as any).image_url;
    const isPendingReview = updates.status === 'pending' || updates.status === 'submitted';
    const effectiveStatus: ResourceStatus | undefined = isPendingReview ? 'pending' : updates.status;

    const normalizedUpdates: Partial<ResourceItem> = {
      ...updates,
      ...(effectiveStatus !== undefined ? { status: effectiveStatus } : {}),
      ...(effectiveThumb ? {
        thumbnailUrl: effectiveThumb,
        thumbnail_url: effectiveThumb,
        image_url: effectiveThumb
      } : {})
    };

    // Direct persistence to Supabase public.resources table (all resource metadata columns)
    const { data: savedRecord, savedToSupabase, error } = await supabaseResourceService.updateResource(id, normalizedUpdates);
    if (savedToSupabase && savedRecord && isValidUuid(savedRecord.id)) {
      setIsSupabaseLive(true);
      setResources(prev => {
        const exists = prev.some(r => r.id === id);
        return exists ? prev.map(r => (r.id === id ? savedRecord : r)) : [savedRecord, ...prev];
      });
      if (activeResource && activeResource.id === id) {
        setActiveResource(savedRecord);
      }
      refreshNotifications();
      const successMsg =
        savedRecord.status === 'pending'
          ? 'تم حفظ المورد وإرساله للمراجعة في قاعدة بيانات Supabase بنجاح'
          : savedRecord.status === 'draft'
          ? 'تم حفظ المسودة في قاعدة بيانات Supabase بنجاح'
          : 'تم تحديث بيانات المورد في Supabase بنجاح';
      showToast(successMsg, 'success');
      return { success: true, data: savedRecord };
    } else {
      console.error('Supabase update persistence failure:', error);
      const actionableError = error || 'لم يتم تحديث أي سجل في قاعدة البيانات (matched 0 rows). قد تكون سياسة RLS تمنع التحديث للحساب الحالي أو أن المورد غير موجود.';
      showToast(`فشل تحديث المورد في Supabase: ${actionableError}`, 'error');
      return { success: false, error: actionableError };
    }
  };

  const startReview = async (id: string) => {
    const { data: authData, error: authErr } = await supabase.auth.getUser();
    if (authErr || !authData?.user) {
      showToast('يرجى تسجيل الدخول بحساب موثق أولاً لبدء المراجعة', 'warning');
      return;
    }

    const previous = resources.find(r => r.id === id);
    const { data: savedRecord, savedToSupabase, error } = await supabaseResourceService.updateResource(id, {
      status: 'under_review'
    });

    if (savedToSupabase && savedRecord && isValidUuid(savedRecord.id)) {
      setResources(prev => {
        const exists = prev.some(r => r.id === id);
        return exists ? prev.map(r => (r.id === id ? savedRecord : r)) : [savedRecord, ...prev];
      });
      showToast('بدأت عملية المراجعة الأكاديمية للمورد وتم حفظ الحالة في قاعدة البيانات', 'info');
    } else {
      if (previous) {
        setResources(prev => prev.map(r => (r.id === id ? previous : r)));
      }
      showToast(`تعذر بدء المراجعة في Supabase: ${error || 'فشل التحديث'}`, 'error');
    }
  };

  const reviewResource = async (id: string, status: ResourceStatus, comment: string) => {
    const { data: authData, error: authErr } = await supabase.auth.getUser();
    if (!user || authErr || !authData?.user) {
      showToast('يرجى تسجيل الدخول بحساب موثق أولاً لإجراء المراجعة والتحكيم', 'warning');
      return;
    }
    const previous = resources.find(r => r.id === id);

    // Persist status change to Supabase resources table
    const { data: savedRecord, savedToSupabase, error } = await supabaseResourceService.updateResource(id, {
      status
    });

    if (savedToSupabase && savedRecord && isValidUuid(savedRecord.id)) {
      const reviewNote = {
        id: 'rev-' + Date.now(),
        resourceId: id,
        reviewerId: authData.user.id,
        reviewerName: user.displayName,
        status,
        comment,
        createdAt: new Date().toISOString()
      };
      const finalItem: ResourceItem = {
        ...savedRecord,
        reviewNotes: [reviewNote, ...(previous?.reviewNotes || [])]
      };
      setResources(prev => {
        const exists = prev.some(r => r.id === id);
        return exists ? prev.map(r => (r.id === id ? finalItem : r)) : [finalItem, ...prev];
      });
      if (activeResource && activeResource.id === id) {
        setActiveResource(finalItem);
      }

      if (savedRecord.authorId) {
        const notifTitle =
          status === 'approved'
            ? 'تم اعتماد المورد بنجاح!'
            : status === 'needs_revision'
            ? 'ملاحظات المراجعة: يحتاج إلى تعديل'
            : status === 'rejected'
            ? 'اعتذار عن قبول المورد'
            : 'تحديث حالة المورد';
        const notifType =
          status === 'approved'
            ? ('success' as const)
            : status === 'needs_revision'
            ? ('warning' as const)
            : status === 'rejected'
            ? ('error' as const)
            : ('info' as const);
        supabaseNotificationService
          .addNotification({
            userId: savedRecord.authorId,
            title: notifTitle,
            message: comment ? `قرار المراجع: ${comment}` : `تم تغيير حالة مورد "${savedRecord.title}".`,
            resourceId: id,
            type: notifType
          })
          .catch(console.warn);
      }
      refreshNotifications();

      if (status === 'approved') {
        showToast('تم اعتماد المورد بنجاح في قاعدة البيانات', 'success');
      } else if (status === 'needs_revision') {
        showToast('تم إرجاع المورد للتعديل وحفظ الحالة في قاعدة البيانات', 'warning');
      } else if (status === 'rejected') {
        showToast('تم رفض المورد وحفظ الحالة في قاعدة البيانات', 'error');
      } else {
        showToast('تم تحديث حالة المورد في Supabase', 'success');
      }
    } else {
      if (previous) {
        setResources(prev => prev.map(r => (r.id === id ? previous : r)));
      }
      const actionableError = error || 'تعذر تحديث حالة المورد في قاعدة البيانات.';
      showToast(`فشل مراجعة المورد في Supabase: ${actionableError}`, 'error');
    }
  };

  const publishResource = async (id: string) => {
    const previous = resources.find(r => r.id === id);

    // 1. Verify active Supabase authentication session first
    try {
      const { data: userData, error: userErr } = await supabase.auth.getUser();
      if (userErr) {
        showToast(`خطأ في التحقق من جلسة المصادقة: ${userErr.message}`, 'error');
        return;
      }

      const activeEmail = userData?.user?.email?.trim().toLowerCase();
      if (!activeEmail) {
        showToast('يرجى تسجيل الدخول الفعلي بحساب المديرة أولاً للمتابعة ونشر المورد.', 'warning');
        return;
      }

      if (activeEmail !== 'sciencelibrary8@gmail.com') {
        showToast(`الحساب الحالي (${activeEmail}) ليس حساب المديرة الرسمي المعتمد (sciencelibrary8@gmail.com). تم رفض النشر.`, 'error');
        return;
      }
    } catch (authErr: unknown) {
      const msg = authErr instanceof Error ? authErr.message : String(authErr);
      showToast(`فشل التحقق من الجلسة: ${msg}`, 'error');
      return;
    }

    // 2. Perform publishing in Supabase resources table (Authoritative Save)
    const { data: savedRecord, savedToSupabase, error } = await supabaseResourceService.publishResource(id);

    if (savedToSupabase && savedRecord) {
      setResources(prev => prev.map(r => (r.id === id ? savedRecord : r)));
      if (activeResource && activeResource.id === id) {
        setActiveResource(savedRecord);
      }
      refreshNotifications();
      showToast('تم نشر المورد بنجاح وتحديث حالته في قاعدة بيانات Supabase', 'success');
    } else {
      if (previous) {
        setResources(prev => prev.map(r => (r.id === id ? previous : r)));
      }
      const actionableError = error || 'تعذر نشر المورد في قاعدة البيانات (matched 0 rows).';
      showToast(`فشل نشر المورد في Supabase: ${actionableError}`, 'error');
    }
  };

  const unpublishResource = async (id: string) => {
    const previous = resources.find(r => r.id === id);

    const { data: savedRecord, savedToSupabase, error } = await supabaseResourceService.unpublishResource(id);

    if (savedToSupabase && savedRecord) {
      setResources(prev => prev.map(r => (r.id === id ? savedRecord : r)));
      if (activeResource && activeResource.id === id) {
        setActiveResource(savedRecord);
      }
      showToast('تم إلغاء نشر المورد وإعادته إلى قائمة المعتمدة في Supabase', 'info');
    } else {
      if (previous) {
        setResources(prev => prev.map(r => (r.id === id ? previous : r)));
      }
      const actionableError = error || 'تعذر إلغاء نشر المورد في قاعدة البيانات.';
      showToast(`فشل إلغاء نشر المورد في Supabase: ${actionableError}`, 'error');
    }
  };

  const archiveResource = (id: string) => {
    void updateResource(id, { status: 'archived' });
  };

  const duplicateResource = (id: string): ResourceItem | null => {
    const source = resources.find(r => r.id === id);
    if (!source) return null;
    void createResource({
      ...source,
      id: undefined,
      title: `نسخة من ${source.title}`,
      status: 'draft',
      publishedAt: undefined
    });
    return null;
  };

  const restoreResource = (id: string) => {
    void updateResource(id, { status: 'draft' });
  };

  const deleteResource = (id: string) => {
    const previousResource = resources.find(r => r.id === id);
    setResources(prev => prev.filter(r => r.id !== id));
    if (activeResource && activeResource.id === id) {
      setActiveResource(null);
    }

    // Direct deletion from Supabase resources table
    supabaseResourceService.deleteResource(id).then(({ deletedFromSupabase, error }) => {
      if (deletedFromSupabase) {
        showToast('تم حذف المورد من قاعدة بيانات Supabase بنجاح', 'info');
      } else {
        console.error('Supabase delete persistence failure:', error);
        if (previousResource) {
          setResources(prev => [...prev, previousResource]);
        }
        showToast(`فشل حذف المورد من Supabase: ${error || 'تحقق من الصلاحيات'}`, 'error');
      }
    });
  };

  const uploadNewVersion = (resourceId: string, versionNumber: string, changeNotes: string, fileUrl?: string) => {
    const target = resources.find(r => r.id === resourceId);
    if (!target) return;
    const authorName = user?.displayName || 'المشرف';
    const nextVersion = {
      versionNumber,
      fileUrl: fileUrl || target.fileUrl,
      changeNotes,
      createdAt: new Date().toISOString(),
      createdBy: authorName
    };
    const updated: ResourceItem = {
      ...target,
      version: versionNumber,
      versions: [nextVersion, ...(target.versions || [])]
    };
    setResources(prev => prev.map(r => (r.id === resourceId ? updated : r)));
    if (activeResource && activeResource.id === resourceId) {
      setActiveResource(updated);
    }
    showToast(`تم توثيق الإصدار (${versionNumber})`, 'success');
  };

  const bulkImportResources = (items: Array<Omit<ResourceItem, 'id' | 'createdAt' | 'updatedAt' | 'ratingAverage' | 'ratingCount' | 'usageCount' | 'downloadCount'>>): number => {
    let count = 0;
    for (const item of items) {
      void createResource(item);
      count++;
    }
    return count;
  };

  const findPotentialDuplicates = (title: string, fileName?: string, fileSize?: string): ResourceItem[] => {
    const normalizedTitle = title.trim().toLowerCase();
    if (!normalizedTitle) return [];
    return resources.filter((r) => {
      const titleMatch = r.title.trim().toLowerCase() === normalizedTitle || r.title.toLowerCase().includes(normalizedTitle);
      const fileMatch = Boolean(fileName && fileSize && r.fileName === fileName && r.fileSize === fileSize);
      return titleMatch || fileMatch;
    });
  };

  const exportResourcesData = (format: 'json' | 'csv'): string => {
    if (format === 'json') {
      return JSON.stringify(resources, null, 2);
    }
    const headers = ['id', 'title', 'type', 'subjectName', 'gradeName', 'unit', 'topic', 'status', 'authorName', 'url'];
    const csvRows = [
      headers.join(','),
      ...resources.map((r) =>
        [
          r.id,
          r.title,
          r.resourceType || r.type || '',
          r.subjectName,
          r.gradeName,
          r.unit || '',
          r.topic || '',
          r.status,
          r.authorName || '',
          r.url || ''
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(',')
      )
    ];
    return csvRows.join('\n');
  };

  const addAuditLog = (item: Omit<AuditLogItem, 'id' | 'timestamp'>) => {
    storageService.addAuditLog(item);
    refreshAuditLogs();
  };

  // Curricula CRUD
  const addCurriculum = (item: Omit<CurriculumItem, 'id'>) => {
    storageService.addCurriculum(item);
    refreshCurriculum();
    showToast(`تمت إضافة المنهج الدراسي "${item.name}" بنجاح`, 'success');
  };

  const updateCurriculum = (id: string, updates: Partial<CurriculumItem>) => {
    storageService.updateCurriculum(id, updates);
    refreshCurriculum();
    showToast('تم تحديث بيانات المنهج بنجاح', 'success');
  };

  const deleteCurriculum = (id: string): { success: boolean; message?: string } => {
    const res = storageService.deleteCurriculum(id);
    if (res.success) {
      refreshCurriculum();
      showToast('تم حذف المنهج بنجاح', 'info');
    } else {
      showToast(res.message || 'تعذر حذف المنهج', 'warning');
    }
    return res;
  };

  const toggleCurriculumActive = (id: string) => {
    storageService.toggleCurriculumActive(id);
    refreshCurriculum();
    showToast('تم تحديث حالة تفعيل المنهج بنجاح', 'info');
  };

  // Grades CRUD
  const addGrade = (item: Omit<GradeItem, 'id'>) => {
    storageService.addGrade(item);
    refreshGradesAndSubjects();
    showToast(`تمت إضافة الصف الدراسي "${item.name}" بنجاح`, 'success');
  };

  const updateGrade = (id: string, updates: Partial<GradeItem>) => {
    storageService.updateGrade(id, updates);
    refreshGradesAndSubjects();
    showToast('تم تحديث بيانات الصف الدراسي بنجاح', 'success');
  };

  const deleteGrade = (id: string): { success: boolean; message?: string } => {
    const res = storageService.deleteGrade(id);
    if (res.success) {
      refreshGradesAndSubjects();
      showToast('تم حذف الصف بنجاح', 'info');
    } else {
      showToast(res.message || 'تعذر حذف الصف', 'warning');
    }
    return res;
  };

  const toggleGradeActive = (id: string) => {
    storageService.toggleGradeActive(id);
    refreshGradesAndSubjects();
    showToast('تم تحديث حالة تفعيل الصف الدراسي', 'info');
  };

  const reorderGrades = (gradesList: GradeItem[]) => {
    storageService.reorderGrades(gradesList);
    refreshGradesAndSubjects();
  };

  // Subjects CRUD
  const addSubject = (item: Omit<SubjectItem, 'id'>) => {
    storageService.addSubject(item);
    refreshGradesAndSubjects();
    showToast(`تمت إضافة المادة العلمية "${item.name}" بنجاح`, 'success');
  };

  const updateSubject = (id: string, updates: Partial<SubjectItem>) => {
    storageService.updateSubject(id, updates);
    refreshGradesAndSubjects();
    showToast('تم تحديث بيانات المادة العلمية بنجاح', 'success');
  };

  const deleteSubject = (id: string): { success: boolean; message?: string } => {
    const res = storageService.deleteSubject(id);
    if (res.success) {
      refreshGradesAndSubjects();
      showToast('تم حذف المادة بنجاح', 'info');
    } else {
      showToast(res.message || 'تعذر حذف المادة', 'warning');
    }
    return res;
  };

  const toggleSubjectActive = (id: string) => {
    storageService.toggleSubjectActive(id);
    refreshGradesAndSubjects();
    showToast('تم تحديث حالة تفعيل المادة العلمية', 'info');
  };

  const reorderSubjects = (subjectsList: SubjectItem[]) => {
    storageService.reorderSubjects(subjectsList);
    refreshGradesAndSubjects();
  };

  // Units CRUD
  const addUnit = (item: Omit<UnitItem, 'id'>) => {
    storageService.addUnit(item);
    refreshCurriculum();
    showToast(`تمت إضافة الوحدة الدراسية "${item.name}" بنجاح`, 'success');
  };

  const updateUnit = (id: string, updates: Partial<UnitItem>) => {
    storageService.updateUnit(id, updates);
    refreshCurriculum();
    showToast('تم تحديث بيانات الوحدة الدراسية بنجاح', 'success');
  };

  const deleteUnit = (id: string): { success: boolean; message?: string } => {
    const res = storageService.deleteUnit(id);
    if (res.success) {
      refreshCurriculum();
      showToast('تم حذف الوحدة بنجاح', 'info');
    } else {
      showToast(res.message || 'تعذر حذف الوحدة', 'warning');
    }
    return res;
  };

  const toggleUnitActive = (id: string) => {
    storageService.toggleUnitActive(id);
    refreshCurriculum();
    showToast('تم تحديث حالة تفعيل الوحدة الدراسية', 'info');
  };

  const reorderUnits = (unitsList: UnitItem[]) => {
    storageService.reorderUnits(unitsList);
    refreshCurriculum();
  };

  // Topics CRUD
  const addTopic = (item: Omit<TopicItem, 'id'>) => {
    storageService.addTopic(item);
    refreshCurriculum();
    showToast(`تمت إضافة الموضوع / الدرس "${item.name}" بنجاح`, 'success');
  };

  const updateTopic = (id: string, updates: Partial<TopicItem>) => {
    storageService.updateTopic(id, updates);
    refreshCurriculum();
    showToast('تم تحديث بيانات الموضوع / الدرس بنجاح', 'success');
  };

  const deleteTopic = (id: string): { success: boolean; message?: string } => {
    const res = storageService.deleteTopic(id);
    if (res.success) {
      refreshCurriculum();
      showToast('تم حذف الموضوع / الدرس بنجاح', 'info');
    } else {
      showToast(res.message || 'تعذر حذف الموضوع', 'warning');
    }
    return res;
  };

  const toggleTopicActive = (id: string) => {
    storageService.toggleTopicActive(id);
    refreshCurriculum();
    showToast('تم تحديث حالة تفعيل الدرس / الموضوع', 'info');
  };

  const reorderTopics = (topicsList: TopicItem[]) => {
    storageService.reorderTopics(topicsList);
    refreshCurriculum();
  };

  const downloadResource = async (resource: ResourceItem) => {
    setResources(prev =>
      prev.map(r =>
        r.id === resource.id
          ? { ...r, usageCount: (r.usageCount || 0) + 1, downloadCount: (r.downloadCount || 0) + 1 }
          : r
      )
    );

    const isPdf = isPdfResource(resource);
    const isPptx = isPptxResource(resource);
    const isVideo = isVideoResource(resource);

    if (isVideo) {
      const resolvedVideo = resolveVideoSource(resource, resource.videoSource);
      if (!resolvedVideo.valid || !resolvedVideo.isDownloadable || !resolvedVideo.originalUrl) {
        showToast('هذا الفيديو مرتبط بمنصة عرض خارجية ولا يدعم التنزيل المباشر كملف. يمكنك مشاهدته عبر المشغل أو فتح مصدره.', 'info');
        return;
      }
    }

    const storageOrHttpUrl = (isPdf || isPptx)
      ? (resource.download_url || resource.url || resource.fileUrl || resource.file_url)
      : isVideo
      ? (resource.download_url || resource.url || resource.fileUrl || resource.file_url)
      : ((resource.download_url && resource.download_url.startsWith('http'))
          ? resource.download_url
          : (resource.url && resource.url.startsWith('http') && !resource.url.startsWith('https://images.unsplash.com'))
          ? resource.url
          : (resource.fileUrl && resource.fileUrl.startsWith('http') && !resource.fileUrl.startsWith('https://images.unsplash.com'))
          ? resource.fileUrl
          : undefined);

    let targetFileName = resource.fileName;
    if (isPdf) {
      if (!targetFileName || !targetFileName.toLowerCase().endsWith('.pdf') || /^_+(\.pdf)?$/i.test(targetFileName) || targetFileName.startsWith('___')) {
        if (storageOrHttpUrl && storageOrHttpUrl.includes('/')) {
          const rawPart = storageOrHttpUrl.split('/').pop()?.split('?')[0];
          if (rawPart && rawPart.toLowerCase().endsWith('.pdf') && !/^_+(\.pdf)?$/i.test(rawPart)) {
            try {
              targetFileName = decodeURIComponent(rawPart);
            } catch {
              targetFileName = rawPart;
            }
          }
        }
      }
      if (!targetFileName || !targetFileName.toLowerCase().endsWith('.pdf') || /^_+(\.pdf)?$/i.test(targetFileName) || targetFileName.startsWith('___')) {
        targetFileName = resource.title?.toLowerCase().endsWith('.pdf')
          ? resource.title
          : `${(resource.title || 'document').replace(/\s+/g, '_')}.pdf`;
      }
    } else if (isPptx) {
      if (!targetFileName || (!targetFileName.toLowerCase().endsWith('.pptx') && !targetFileName.toLowerCase().endsWith('.ppt')) || /^_+(\.pptx|\.ppt)?$/i.test(targetFileName) || targetFileName.startsWith('___')) {
        if (storageOrHttpUrl && storageOrHttpUrl.includes('/')) {
          const rawPart = storageOrHttpUrl.split('/').pop()?.split('?')[0];
          if (rawPart && (rawPart.toLowerCase().endsWith('.pptx') || rawPart.toLowerCase().endsWith('.ppt')) && !/^_+(\.pptx|\.ppt)?$/i.test(rawPart)) {
            try {
              targetFileName = decodeURIComponent(rawPart);
            } catch {
              targetFileName = rawPart;
            }
          }
        }
      }
      if (!targetFileName || (!targetFileName.toLowerCase().endsWith('.pptx') && !targetFileName.toLowerCase().endsWith('.ppt')) || /^_+(\.pptx|\.ppt)?$/i.test(targetFileName) || targetFileName.startsWith('___')) {
        const ext = storageOrHttpUrl?.toLowerCase().includes('.ppt?') || storageOrHttpUrl?.toLowerCase().endsWith('.ppt') ? '.ppt' : '.pptx';
        targetFileName = (resource.title?.toLowerCase().endsWith('.pptx') || resource.title?.toLowerCase().endsWith('.ppt'))
          ? resource.title
          : `${(resource.title || 'presentation').replace(/\s+/g, '_')}${ext}`;
      }
    } else if (isVideo) {
      const ext = storageOrHttpUrl?.toLowerCase().includes('.webm') || targetFileName?.toLowerCase().endsWith('.webm') ? '.webm' : '.mp4';
      if (!targetFileName || !/\.(mp4|webm|ogv|m4v)$/i.test(targetFileName) || /^_+(\.(mp4|webm))?$/i.test(targetFileName)) {
        targetFileName = `${(resource.title || 'educational_video').replace(/\s+/g, '_')}${ext}`;
      }
    } else if (!targetFileName) {
      targetFileName = `${(resource.title || 'resource').replace(/\s+/g, '_')}.html`;
    }

    if (storageOrHttpUrl) {
      try {
        const response = await fetch(storageOrHttpUrl);
        if (response.ok) {
          const blob = await response.blob();
          const blobUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = blobUrl;
          a.download = targetFileName;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(blobUrl);
          showToast(`تم تحميل الملف (${targetFileName}) بنجاح`, 'success');
          return;
        }
      } catch (fetchErr) {
        console.warn('Direct blob fetch failed, falling back to anchor download:', fetchErr);
      }

      const a = document.createElement('a');
      a.href = storageOrHttpUrl;
      a.download = targetFileName;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      showToast('جارٍ تحميل ملف المورد من التخزين السحابي...', 'success');
      return;
    }

    // Fallback: Create a real downloadable file from memory content for legacy resources
    const content = resource.htmlContent || `مكتبة العلوم الرقمية - مدرسة محلاح للبنات (5-12)\n\nعنوان المورد: ${resource.title}\nالصف: ${resource.gradeName}\nالمادة: ${resource.subjectName}\nنوع المورد: ${resource.resourceType}\nالوحدة: ${resource.unit}\nالموضوع: ${resource.topic}\nالوصف:\n${resource.description}\n\nتاريخ الإنشاء: ${resource.createdAt}\nالكاتب: ${resource.authorName}\nالإصدار: ${resource.version}`;
    const mime = resource.htmlContent ? 'text/html;charset=utf-8' : 'text/plain;charset=utf-8';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const cleanFileName = (resource.fileName || resource.title.replace(/\s+/g, '_')) + (resource.htmlContent && !resource.fileName?.endsWith('.html') ? '.html' : '');
    a.download = cleanFileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast('جارٍ تحميل ملف المورد...', 'success');
  };

  const addResourceType = (item: Omit<ResourceTypeItem, 'id'>) => {
    storageService.addResourceType(item);
    refreshResourceTypes();
    showToast(`تمت إضافة نوع المورد الجديد "${item.name}" بنجاح`, 'success');
  };

  const deleteResourceType = (id: string) => {
    storageService.deleteResourceType(id);
    refreshResourceTypes();
    showToast('تم حذف نوع المورد بنجاح', 'info');
  };

  // Modular Recommendation Engine
  const getRecommendedResources = (current?: ResourceItem | null): ResourceItem[] => {
    const published = resources.filter(r => r.status === 'published' && (!current || r.id !== current.id));
    if (!current) {
      // Sort by rating & usage
      return published.sort((a, b) => (b.ratingAverage * b.usageCount) - (a.ratingAverage * a.usageCount)).slice(0, 4);
    }

    // Score based on matching Grade, Subject, Type, and Unit
    const scored = published.map(item => {
      let score = 0;
      if (item.gradeId === current.gradeId) score += 4;
      if (item.subjectId === current.subjectId) score += 3;
      if (item.resourceType === current.resourceType) score += 2;
      if (item.unit && current.unit && item.unit === current.unit) score += 2;
      // Tag overlap
      const sharedTags = item.tags.filter(t => current.tags.includes(t));
      score += sharedTags.length;
      return { item, score };
    });

    return scored.sort((a, b) => b.score - a.score).map(s => s.item).slice(0, 4);
  };

  const getSimilarResources = (current: ResourceItem): ResourceItem[] => {
    const candidates = resources.filter(r => r.status === 'published' && r.id !== current.id);
    const scored = candidates.map(r => {
      let score = 0;
      // Same topic/lesson (+5)
      if (r.topicId && current.topicId && r.topicId === current.topicId) score += 5;
      else if (r.topic && current.topic && r.topic.trim() === current.topic.trim()) score += 4;

      // Same unit (+4)
      if (r.unitId && current.unitId && r.unitId === current.unitId) score += 4;
      else if (r.unit && current.unit && r.unit.trim() === current.unit.trim()) score += 3;

      // Shared scientific concepts (+3 per shared concept)
      if (current.scientificConcepts && r.scientificConcepts) {
        const shared = r.scientificConcepts.filter(c => current.scientificConcepts?.includes(c));
        score += shared.length * 3;
      }

      // Same subject & grade (+3)
      if (r.subjectId === current.subjectId && r.gradeId === current.gradeId) score += 3;
      else if (r.subjectId === current.subjectId) score += 2;
      else if (r.gradeId === current.gradeId) score += 1;

      // Same resource type (+1)
      if (r.resourceType === current.resourceType) score += 1;

      return { item: r, score };
    });

    // Only include genuinely relevant resources (threshold score >= 3)
    return scored
      .filter(s => s.score >= 3)
      .sort((a, b) => b.score - a.score)
      .map(s => s.item)
      .slice(0, 4);
  };

  return (
    <ResourceContext.Provider
      value={{
        resources,
        isSupabaseLive,
        isSyncingWithSupabase,
        reloadLiveResources,
        syncAllWithSupabase,
        resourceTypes,
        curricula,
        units,
        topics,
        grades,
        subjects,
        auditLogs,
        favorites,
        filters,
        activeResource,
        editingResource,
        sandboxResource,
        isSandboxOpen,
        toasts,
        notifications,
        setFilters,
        resetFilters,
        setActiveResource,
        setEditingResource,
        openResource,
        launchResource,
        closeSandbox,
        toggleFavorite,
        rateResource,
        createResource,
        updateResource,
        startReview,
        reviewResource,
        publishResource,
        unpublishResource,
        archiveResource,
        restoreResource,
        duplicateResource,
        deleteResource,
        downloadResource,
        addResourceType,
        deleteResourceType,
        addCurriculum,
        updateCurriculum,
        deleteCurriculum,
        toggleCurriculumActive,
        addGrade,
        updateGrade,
        deleteGrade,
        toggleGradeActive,
        reorderGrades,
        addSubject,
        updateSubject,
        deleteSubject,
        toggleSubjectActive,
        reorderSubjects,
        addUnit,
        updateUnit,
        deleteUnit,
        toggleUnitActive,
        reorderUnits,
        addTopic,
        updateTopic,
        deleteTopic,
        toggleTopicActive,
        reorderTopics,
        uploadNewVersion,
        bulkImportResources,
        findPotentialDuplicates,
        exportResourcesData,
        addAuditLog,
        showToast,
        markNotificationAsRead,
        clearNotifications,
        getRecommendedResources,
        getSimilarResources,
        refreshResources,
        refreshCurriculum,
        refreshGradesAndSubjects,
        refreshAuditLogs
      }}
    >
      {children}
    </ResourceContext.Provider>
  );
};

export const useResources = () => {
  const context = useContext(ResourceContext);
  if (!context) {
    throw new Error('useResources must be used within a ResourceProvider');
  }
  return context;
};

