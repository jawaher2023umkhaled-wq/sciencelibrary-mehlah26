import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useResources } from '../context/ResourceContext';
import { useAuth } from '../context/AuthContext';
import { supabaseResourceService, ReviewDecision } from '../services/supabaseResourceService';
import { ResourceItem, ResourceStatus, isAdminRole, isVideoResource } from '../types';
import {
  ClipboardCheck,
  CheckCircle2,
  RotateCcw,
  XCircle,
  Eye,
  Play,
  MessageSquare,
  Calendar,
  User,
  Send,
  Globe,
  Clock,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  AlertCircle,
  Loader2,
  ShieldAlert
} from 'lucide-react';

interface ReviewWorkflowPageProps {
  onOpenDetails: (res: ResourceItem) => void;
  onLaunch: (res: ResourceItem) => void;
}

const REVIEWABLE_STATUSES: ResourceStatus[] = ['submitted', 'pending', 'under_review'];

export const ReviewWorkflowPage: React.FC<ReviewWorkflowPageProps> = ({
  onOpenDetails,
  onLaunch
}) => {
  const { resources, reloadLiveResources, publishResource, startReview, showToast } = useResources();
  const { user, isAuthenticated, isLoadingAuth, role } = useAuth();

  const isAuthReady = !isLoadingAuth && isAuthenticated && Boolean(user?.id);
  const hasReviewAccess = isAuthReady && (role === 'reviewer' || isAdminRole(role));

  const [selectedRes, setSelectedRes] = useState<ResourceItem | null>(null);
  const [reviewAction, setReviewAction] = useState<ReviewDecision | null>(null);
  const [commentText, setCommentText] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSubmittingReview, setIsSubmittingReview] = useState<boolean>(false);
  const [busyResourceId, setBusyResourceId] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<'all' | 'pending' | 'submitted' | 'under_review' | 'needs_revision' | 'approved'>('all');
  const [expandedNotesId, setExpandedNotesId] = useState<string | null>(null);
  const [liveQueueResources, setLiveQueueResources] = useState<ResourceItem[] | null>(null);
  const [isLoadingQueue, setIsLoadingQueue] = useState<boolean>(true);
  const [hasCompletedFetch, setHasCompletedFetch] = useState<boolean>(false);
  const [queueError, setQueueError] = useState<string | null>(null);

  const reloadLiveResourcesRef = useRef(reloadLiveResources);
  reloadLiveResourcesRef.current = reloadLiveResources;
  const fetchSeqRef = useRef<number>(0);
  const isMountedRef = useRef<boolean>(true);
  const inFlightKeyRef = useRef<string | null>(null);
  const lastResolvedAuthKeyRef = useRef<string | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      fetchSeqRef.current += 1;
      inFlightKeyRef.current = null;
    };
  }, []);

  const isOwnResource = useCallback(
    (res: ResourceItem): boolean => {
      if (!user?.id) return false;
      return Boolean((res.user_id && res.user_id === user.id) || (res.authorId && res.authorId === user.id));
    },
    [user?.id]
  );

  const isSelfReviewBlocked = useCallback(
    (res: ResourceItem): boolean => {
      if (isAdminRole(role)) return false;
      return isOwnResource(res);
    },
    [isOwnResource, role]
  );

  const fetchReviewQueue = useCallback(async (options?: { force?: boolean }) => {
    // Wait until AuthContext finishes verifying session and DB/admin role
    if (isLoadingAuth) {
      setIsLoadingQueue(true);
      return;
    }

    if (!isAuthenticated || !user?.id || !(role === 'reviewer' || isAdminRole(role))) {
      fetchSeqRef.current += 1;
      inFlightKeyRef.current = null;
      lastResolvedAuthKeyRef.current = null;
      setLiveQueueResources([]);
      setQueueError(null);
      setHasCompletedFetch(true);
      setIsLoadingQueue(false);
      return;
    }

    const authKey = `${user.id}:${role}`;
    if (!options?.force && inFlightKeyRef.current === authKey) {
      return;
    }

    if (lastResolvedAuthKeyRef.current !== authKey && !options?.force) {
      setLiveQueueResources(null);
      setHasCompletedFetch(false);
    }

    const seq = ++fetchSeqRef.current;
    inFlightKeyRef.current = authKey;
    setIsLoadingQueue(true);
    setQueueError(null);

    try {
      const [pendingRes] = await Promise.all([
        supabaseResourceService.fetchPendingResources(),
        reloadLiveResourcesRef.current()
      ]);

      if (!isMountedRef.current || seq !== fetchSeqRef.current) {
        return;
      }

      if (pendingRes.isLive) {
        lastResolvedAuthKeyRef.current = authKey;
        setLiveQueueResources(
          pendingRes.data.filter(item => REVIEWABLE_STATUSES.includes(item.status))
        );
        setQueueError(null);
      } else {
        setQueueError(pendingRes.error || 'تعذر جلب قائمة المراجعة من Supabase.');
      }
      setHasCompletedFetch(true);
    } catch (err: unknown) {
      if (!isMountedRef.current || seq !== fetchSeqRef.current) {
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      setQueueError(msg);
      setHasCompletedFetch(true);
    } finally {
      if (inFlightKeyRef.current === authKey && seq === fetchSeqRef.current) {
        inFlightKeyRef.current = null;
      }
      if (isMountedRef.current && seq === fetchSeqRef.current) {
        setIsLoadingQueue(false);
      }
    }
  }, [isAuthenticated, isLoadingAuth, role, user?.id]);

  useEffect(() => {
    void fetchReviewQueue();
  }, [fetchReviewQueue]);

  // Active shared review queue sourced directly from Supabase fetchPendingResources()
  const activeReviewPool = React.useMemo(() => {
    if (!hasReviewAccess) return [];
    const base = liveQueueResources !== null
      ? liveQueueResources.filter(r => REVIEWABLE_STATUSES.includes(r.status))
      : hasCompletedFetch
      ? resources.filter(r => REVIEWABLE_STATUSES.includes(r.status))
      : [];
    return [...base].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [hasCompletedFetch, hasReviewAccess, liveQueueResources, resources]);

  // Admin-only secondary views for post-review tracking and publishing (approved !== published)
  const adminNeedsRevisionItems = React.useMemo(() => {
    if (!isAdminRole(role)) return [];
    return resources
      .filter(r => r.status === 'needs_revision')
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [resources, role]);

  const adminApprovedItems = React.useMemo(() => {
    if (!isAdminRole(role)) return [];
    return resources
      .filter(r => r.status === 'approved')
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [resources, role]);

  // Filter items based on selected tab
  const queueItems = React.useMemo(() => {
    if (filterTab === 'submitted' || filterTab === 'pending') {
      return activeReviewPool.filter(r => r.status === 'submitted' || r.status === 'pending');
    }
    if (filterTab === 'under_review') {
      return activeReviewPool.filter(r => r.status === 'under_review');
    }
    if (filterTab === 'needs_revision' && isAdminRole(role)) {
      return adminNeedsRevisionItems;
    }
    if (filterTab === 'approved' && isAdminRole(role)) {
      return adminApprovedItems;
    }
    return activeReviewPool;
  }, [activeReviewPool, adminApprovedItems, adminNeedsRevisionItems, filterTab, role]);

  const openActionDialog = (res: ResourceItem, action: ReviewDecision) => {
    if (isSubmittingReview || busyResourceId) return;

    if (isSelfReviewBlocked(res)) {
      showToast('لا يمكن مراجعة أو اعتماد أو رفض موردك الشخصي.', 'warning');
      return;
    }

    setSelectedRes(res);
    setReviewAction(action);
    setCommentText('');
    setActionError(null);
  };

  const handleExecuteAction = async () => {
    if (isSubmittingReview || !selectedRes || !reviewAction) return;

    if (!hasReviewAccess) {
      const deniedMsg = 'ليس لديك صلاحية تنفيذ قرارات المراجعة.';
      setActionError(deniedMsg);
      showToast(deniedMsg, 'error');
      return;
    }

    if (isSelfReviewBlocked(selectedRes)) {
      const selfMsg = 'لا يمكن مراجعة المورد الشخصي؛ تتولى قاعدة البيانات التحقق النهائي من عدم مراجعة المالك لمورده.';
      setActionError(selfMsg);
      showToast(selfMsg, 'warning');
      return;
    }

    const trimmedComment = commentText.trim();
    const isCommentRequired = reviewAction === 'needs_revision' || reviewAction === 'rejected';
    if (isCommentRequired && !trimmedComment) {
      const missingCommentMsg =
        reviewAction === 'needs_revision'
          ? 'يرجى كتابة ملاحظات المراجعة وتحديد التعديلات المطلوبة قبل إرجاع المورد.'
          : 'يرجى كتابة سبب رفض المورد في حقل التعليق الإلزامي.';
      setActionError(missingCommentMsg);
      showToast(missingCommentMsg, 'warning');
      return;
    }

    const targetId = selectedRes.id;
    const targetAction = reviewAction;

    setIsSubmittingReview(true);
    setActionError(null);

    try {
      const result = await supabaseResourceService.reviewResource(targetId, targetAction, trimmedComment);

      if (result.success === true && result.savedToSupabase === true) {
        const successMessage =
          targetAction === 'approved'
            ? 'تم اعتماد المورد بنجاح. أصبح جاهزاً للنشر في المكتبة'
            : targetAction === 'needs_revision'
            ? 'تم إرجاع المورد للتعديل بنجاح مع توثيق الملاحظات.'
            : 'تم رفض المورد بنجاح وتوثيق القرار.';

        setSelectedRes(null);
        setReviewAction(null);
        setCommentText('');
        setActionError(null);

        setLiveQueueResources(prev => (prev ? prev.filter(item => item.id !== targetId) : prev));
        await fetchReviewQueue({ force: true });

        if (!isMountedRef.current) {
          return;
        }

        if (targetAction === 'approved' && isAdminRole(role)) {
          setFilterTab('approved');
        }

        showToast(successMessage, 'success');
      } else {
        const errMessage = result.error || 'تعذر حفظ قرار المراجعة في Supabase.';
        setActionError(errMessage);
        showToast(errMessage, 'error');
      }
    } catch (err: unknown) {
      const errMessage = err instanceof Error ? err.message : String(err);
      setActionError(errMessage);
      showToast(errMessage, 'error');
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const handleDirectPublish = async (id: string) => {
    if (busyResourceId || isSubmittingReview) return;
    setBusyResourceId(id);
    try {
      await publishResource(id);
      await fetchReviewQueue({ force: true });
    } finally {
      setBusyResourceId(null);
    }
  };

  const handleStartReview = async (res: ResourceItem) => {
    if (busyResourceId || isSubmittingReview) return;
    if (isSelfReviewBlocked(res)) {
      showToast('لا يمكن بدء مراجعة موردك الشخصي.', 'warning');
      return;
    }
    setBusyResourceId(res.id);
    try {
      await startReview(res.id);
      await fetchReviewQueue({ force: true });
    } finally {
      setBusyResourceId(null);
    }
  };

  if (isLoadingAuth) {
    return (
      <div className="py-16 max-w-2xl mx-auto px-4 text-center animate-in fade-in">
        <div className="bg-white rounded-3xl p-12 border border-slate-200 shadow-sm">
          <Loader2 className="w-8 h-8 text-amber-600 animate-spin mx-auto mb-3" />
          <p className="text-sm font-bold text-slate-700">جارٍ التحقق من الجلسة وصلاحيات المراجعة...</p>
        </div>
      </div>
    );
  }

  if (!hasReviewAccess) {
    return (
      <div className="py-16 max-w-2xl mx-auto px-4 text-center animate-in fade-in">
        <div className="bg-white rounded-3xl p-10 border border-rose-200 shadow-sm">
          <div className="w-16 h-16 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto mb-4">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-bold text-slate-900 mb-2">الوصول مقتصر على لجنة المراجعة والمديرة</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            واجهة مراجعة الموارد متاحة فقط للمراجعين المعتمدين والمديرة الرسمية وفق صلاحيات قاعدة البيانات.
          </p>
        </div>
      </div>
    );
  }

  const isCommentRequired = reviewAction === 'needs_revision' || reviewAction === 'rejected';
  const isCommentValid = !isCommentRequired || commentText.trim().length > 0;

  return (
    <div className="py-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 animate-in fade-in">
      
      {/* Page Header */}
      <div className="mb-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-50 text-amber-800 text-xs font-bold mb-2">
            <ClipboardCheck className="w-4 h-4 text-amber-600" />
            <span>لجنة التحكيم والمراجعة الأكاديمية</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
            مراجعة الموارد التعليمية
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            مراجعة، تدقيق، اعتماد، ونشر الموارد المقدمة وفق معايير مدرسة محلاح للبنات (5–12)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
          <button
            type="button"
            onClick={() => void fetchReviewQueue({ force: true })}
            disabled={isLoadingQueue || isSubmittingReview}
            className="px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingQueue ? 'animate-spin' : ''}`} />
            <span>تحديث القائمة</span>
          </button>

          {/* Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1.5 rounded-2xl text-xs font-bold">
            <button
              onClick={() => setFilterTab('all')}
              className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
                filterTab === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              الكل ({activeReviewPool.length})
            </button>
            <button
              onClick={() => setFilterTab('pending')}
              className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
                filterTab === 'pending' || filterTab === 'submitted' ? 'bg-amber-500 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              قيد المراجعة ({activeReviewPool.filter(r => r.status === 'pending' || r.status === 'submitted').length})
            </button>
            <button
              onClick={() => setFilterTab('under_review')}
              className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
                filterTab === 'under_review' ? 'bg-sky-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              قيد التحكيم ({activeReviewPool.filter(r => r.status === 'under_review').length})
            </button>
            {isAdminRole(role) && (
              <>
                <button
                  onClick={() => setFilterTab('needs_revision')}
                  className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
                    filterTab === 'needs_revision' ? 'bg-orange-500 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  تحتاج تعديل ({adminNeedsRevisionItems.length})
                </button>
                <button
                  onClick={() => setFilterTab('approved')}
                  className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
                    filterTab === 'approved' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  معتمدة ({adminApprovedItems.length})
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {queueError && queueItems.length > 0 && (
        <div className="mb-6 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>تعذر تحديث قائمة المراجعة من قاعدة البيانات: {queueError}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchReviewQueue({ force: true })}
            disabled={isLoadingQueue}
            className="px-3 py-1.5 rounded-xl bg-white border border-rose-200 hover:bg-rose-100 text-rose-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingQueue ? 'animate-spin' : ''}`} />
            <span>إعادة المحاولة</span>
          </button>
        </div>
      )}

      {/* Queue Table / Cards */}
      {(isLoadingQueue || !hasCompletedFetch) && queueItems.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 text-center border border-slate-200 shadow-sm max-w-lg mx-auto">
          <Loader2 className="w-8 h-8 text-amber-600 animate-spin mx-auto mb-3" />
          <p className="text-sm font-bold text-slate-700">جارٍ جلب الموارد قيد المراجعة من Supabase...</p>
        </div>
      ) : queueError && queueItems.length === 0 ? (
        <div className="bg-white rounded-3xl p-10 text-center border border-rose-200 shadow-sm max-w-lg mx-auto">
          <div className="w-16 h-16 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto mb-4">
            <AlertCircle className="w-8 h-8" />
          </div>
          <h3 className="text-lg font-bold text-slate-900 mb-2">تعذر تحميل قائمة المراجعة</h3>
          <p className="text-xs text-rose-700 leading-relaxed mb-5">{queueError}</p>
          <button
            type="button"
            onClick={() => void fetchReviewQueue({ force: true })}
            disabled={isLoadingQueue}
            className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isLoadingQueue ? 'animate-spin' : ''}`} />
            <span>إعادة المحاولة</span>
          </button>
        </div>
      ) : queueItems.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 text-center border border-slate-200 shadow-sm max-w-lg mx-auto">
          <div className="w-16 h-16 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-4">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <h3 className="text-lg font-bold text-slate-900 mb-2">لا توجد موارد مطابقة في قائمة المراجعة</h3>
          <p className="text-xs text-slate-500 leading-relaxed">
            جميع الموارد التعليمية المرفوعة تمت مراجعتها وتدقيقها وفق الصلاحيات المعطاة.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {queueItems.map((res) => {
            const selfReviewBlocked = isSelfReviewBlocked(res);
            const isReviewable = REVIEWABLE_STATUSES.includes(res.status);
            const isCardBusy = isSubmittingReview || busyResourceId === res.id;

            return (
              <div
                key={res.id}
                className="bg-white rounded-2xl p-5 border border-slate-200/90 hover:border-amber-300 shadow-xs hover:shadow-lg transition-all flex flex-col gap-4"
              >
                <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
                  
                  {/* Resource Basic Info */}
                  <div className="flex items-start gap-4 flex-1">
                    <img
                      src={res.thumbnailUrl}
                      alt={res.title}
                      className="w-20 h-20 rounded-2xl object-cover shrink-0 shadow-sm"
                    />

                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-bold text-slate-900">{res.title}</h3>
                        <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                          res.status === 'pending' || res.status === 'submitted'
                            ? 'bg-amber-100 text-amber-800 border border-amber-200'
                            : res.status === 'under_review'
                            ? 'bg-sky-100 text-sky-800 border border-sky-200'
                            : res.status === 'needs_revision'
                            ? 'bg-orange-100 text-orange-800 border border-orange-200'
                            : res.status === 'approved'
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            : 'bg-slate-100 text-slate-700'
                        }`}>
                          {res.status === 'pending' || res.status === 'submitted' ? 'قيد المراجعة' : res.status === 'under_review' ? 'قيد المراجعة الفعالة' : res.status === 'needs_revision' ? 'يحتاج إلى تعديل' : res.status === 'approved' ? 'معتمد' : 'مسودة'}
                        </span>
                        {selfReviewBlocked && isReviewable && (
                          <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                            موردك الشخصي (لا يُراجع ذاتياً)
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-slate-600 line-clamp-2 max-w-2xl leading-relaxed">
                        {res.description}
                      </p>

                      <div className="flex items-center gap-3 text-xs text-slate-500 pt-1 flex-wrap">
                        <span className="font-semibold text-sky-700">{res.gradeName}</span>
                        <span>•</span>
                        <span className="font-semibold text-purple-700">{res.subjectName}</span>
                        <span>•</span>
                        <span className="bg-slate-100 px-2 py-0.5 rounded text-slate-600 font-medium">
                          {res.resourceType}
                        </span>
                        <span>•</span>
                        <span className="flex items-center gap-1">
                          <User className="w-3.5 h-3.5 text-slate-400" />
                          <span>{res.authorName}</span>
                        </span>
                        <span>•</span>
                        <span className="flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span>{new Date(res.createdAt).toLocaleDateString('ar-OM')}</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Reviewer Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 self-end lg:self-center shrink-0">
                    <button
                      onClick={() => onOpenDetails(res)}
                      className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>معاينة</span>
                    </button>

                    {(res.htmlContent || isVideoResource(res)) && (
                      <button
                        onClick={() => onLaunch(res)}
                        className="px-3.5 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-700 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 fill-sky-600" />
                        <span>{isVideoResource(res) ? 'عرض الفيديو' : 'تشغيل المحاكاة'}</span>
                      </button>
                    )}

                    {/* Start Review (moves from pending/submitted to under_review) */}
                    {isReviewable && (res.status === 'submitted' || res.status === 'pending') && (
                      <button
                        type="button"
                        onClick={() => void handleStartReview(res)}
                        disabled={isCardBusy || selfReviewBlocked}
                        title={selfReviewBlocked ? 'لا يمكن مراجعة موردك الشخصي' : undefined}
                        className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>بدء المراجعة</span>
                      </button>
                    )}

                    {/* Approve Button -> sends 'approved' via review_resource RPC */}
                    {isReviewable && (
                      <button
                        type="button"
                        onClick={() => openActionDialog(res, 'approved')}
                        disabled={isCardBusy || selfReviewBlocked}
                        title={selfReviewBlocked ? 'لا يمكن مراجعة موردك الشخصي' : undefined}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>قبول المورد</span>
                      </button>
                    )}

                    {/* Publish Button (Only Administrator can publish approved resources to production library) */}
                    {isAdminRole(role) && res.status === 'approved' && (
                      <button
                        type="button"
                        onClick={() => void handleDirectPublish(res.id)}
                        disabled={isCardBusy}
                        className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-600 hover:from-sky-600 hover:to-cyan-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-cyan-500/20 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>نشر في المكتبة</span>
                      </button>
                    )}

                    {/* Return for revision -> sends 'needs_revision' via review_resource RPC */}
                    {isReviewable && (
                      <button
                        type="button"
                        onClick={() => openActionDialog(res, 'needs_revision')}
                        disabled={isCardBusy || selfReviewBlocked}
                        title={selfReviewBlocked ? 'لا يمكن مراجعة موردك الشخصي' : undefined}
                        className="px-3.5 py-2 rounded-xl bg-orange-50 hover:bg-orange-100 text-orange-700 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer border border-orange-200 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>إرجاع للتعديل</span>
                      </button>
                    )}

                    {/* Reject -> sends 'rejected' via review_resource RPC */}
                    {isReviewable && (
                      <button
                        type="button"
                        onClick={() => openActionDialog(res, 'rejected')}
                        disabled={isCardBusy || selfReviewBlocked}
                        title={selfReviewBlocked ? 'لا يمكن مراجعة موردك الشخصي' : undefined}
                        className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer border border-rose-200 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>رفض المورد</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Review History / Notes Accordion */}
                {res.reviewNotes && res.reviewNotes.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 text-xs">
                    <button
                      onClick={() => setExpandedNotesId(expandedNotesId === res.id ? null : res.id)}
                      className="flex items-center gap-1 text-slate-500 hover:text-slate-800 font-bold cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-amber-500" />
                      <span>سجل المراجعة والقرارات السابقة ({res.reviewNotes.length})</span>
                      {expandedNotesId === res.id ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                    </button>

                    {expandedNotesId === res.id && (
                      <div className="mt-2 space-y-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                        {res.reviewNotes.map((note) => (
                          <div key={note.id} className="text-right">
                            <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                              <span>{note.reviewerName}</span>
                              <span className="text-slate-400">{new Date(note.createdAt).toLocaleDateString('ar-OM')}</span>
                            </div>
                            <p className="text-slate-600 mt-0.5">"{note.comment}"</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Review Feedback Comment Modal */}
      {selectedRes && reviewAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-in fade-in">
          <div className="bg-white rounded-3xl p-6 max-w-lg w-full border border-slate-200 shadow-2xl text-right animate-in zoom-in-95">
            <h3 className="text-lg font-bold text-slate-900 mb-1 flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-amber-600" />
              <span>
                {reviewAction === 'approved' && 'تأكيد قبول المورد الأكاديمي'}
                {reviewAction === 'needs_revision' && 'إرجاع المورد للتعديل مع الملاحظات'}
                {reviewAction === 'rejected' && 'رفض المورد مع توضيح السبب'}
              </span>
            </h3>

            <p className="text-xs text-slate-500 mb-4">
              المورد: <strong>{selectedRes.title}</strong>
            </p>

            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              {isCommentRequired ? (
                <>
                  <span>ملاحظات المراجعة الأكاديمية (إلزامي):</span>{' '}
                  <span className="text-rose-600">*</span>
                </>
              ) : (
                <span>ملاحظات المراجعة الأكاديمية (اختياري عند القبول):</span>
              )}
            </label>
            <textarea
              rows={4}
              value={commentText}
              required={isCommentRequired}
              disabled={isSubmittingReview}
              onChange={(e) => {
                setCommentText(e.target.value);
                if (actionError) setActionError(null);
              }}
              className="w-full p-3 bg-slate-50 rounded-xl border border-slate-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500 text-xs font-medium resize-none mb-2 disabled:opacity-60"
              placeholder={
                isCommentRequired
                  ? 'اكتب سبب الرفض أو التعديلات المطلوبة هنا (إلزامي)...'
                  : 'يمكنك إضافة ملاحظة اختيارية عند قبول المورد...'
              }
            />

            {isCommentRequired && !commentText.trim() && (
              <p className="text-[11px] font-semibold text-amber-700 mb-3">
                التعليق إلزامي لإتمام قرار الإرجاع للتعديل أو الرفض.
              </p>
            )}

            {actionError && (
              <div className="mb-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
                <span>{actionError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 mt-2">
              <button
                type="button"
                disabled={isSubmittingReview}
                onClick={() => {
                  setSelectedRes(null);
                  setReviewAction(null);
                  setCommentText('');
                  setActionError(null);
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                إلغاء
              </button>

              <button
                type="button"
                disabled={isSubmittingReview || !isCommentValid}
                onClick={() => void handleExecuteAction()}
                className={`px-5 py-2 rounded-xl text-white text-xs font-bold flex items-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  reviewAction === 'approved'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : reviewAction === 'needs_revision'
                    ? 'bg-orange-600 hover:bg-orange-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {isSubmittingReview ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جارٍ تنفيذ القرار...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>تأكيد تنفيذ القرار</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
