import React, { useState, useEffect, useCallback } from 'react';
import { useResources } from '../context/ResourceContext';
import { useAuth } from '../context/AuthContext';
import { supabaseResourceService } from '../services/supabaseResourceService';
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
  Loader2
} from 'lucide-react';

interface ReviewWorkflowPageProps {
  onOpenDetails: (res: ResourceItem) => void;
  onLaunch: (res: ResourceItem) => void;
}

const REVIEW_QUEUE_STATUSES: ResourceStatus[] = ['pending', 'submitted', 'under_review', 'needs_revision', 'approved'];

export const ReviewWorkflowPage: React.FC<ReviewWorkflowPageProps> = ({
  onOpenDetails,
  onLaunch
}) => {
  const { resources, reloadLiveResources, reviewResource, publishResource, startReview, showToast } = useResources();
  const { role } = useAuth();

  const [selectedRes, setSelectedRes] = useState<ResourceItem | null>(null);
  const [reviewAction, setReviewAction] = useState<ResourceStatus | null>(null);
  const [commentText, setCommentText] = useState('');
  const [filterTab, setFilterTab] = useState<'all' | 'pending' | 'submitted' | 'under_review' | 'needs_revision' | 'approved'>('all');
  const [expandedNotesId, setExpandedNotesId] = useState<string | null>(null);
  const [liveQueueResources, setLiveQueueResources] = useState<ResourceItem[] | null>(null);
  const [isLoadingQueue, setIsLoadingQueue] = useState<boolean>(true);
  const [queueError, setQueueError] = useState<string | null>(null);

  const fetchReviewQueue = useCallback(async () => {
    setIsLoadingQueue(true);
    setQueueError(null);
    try {
      const [pendingRes] = await Promise.all([
        supabaseResourceService.fetchPendingResources(),
        reloadLiveResources()
      ]);
      if (pendingRes.isLive) {
        setLiveQueueResources(pendingRes.data);
      } else {
        setQueueError(pendingRes.error || 'تعذر جلب قائمة المراجعة من Supabase.');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setQueueError(msg);
    } finally {
      setIsLoadingQueue(false);
    }
  }, []);

  useEffect(() => {
    void fetchReviewQueue();
  }, [fetchReviewQueue]);

  // Merge context resources with live queue so optimistic/confirmed updates reflect immediately
  const reviewPool = React.useMemo(() => {
    const contextQueue = resources.filter(r => REVIEW_QUEUE_STATUSES.includes(r.status));
    if (!liveQueueResources) return contextQueue;
    const byId = new Map<string, ResourceItem>();
    for (const item of liveQueueResources) {
      byId.set(item.id, item);
    }
    for (const item of resources) {
      if (REVIEW_QUEUE_STATUSES.includes(item.status)) {
        byId.set(item.id, item);
      } else {
        // If status moved to published/rejected/draft in context, remove from queue
        byId.delete(item.id);
      }
    }
    return Array.from(byId.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [resources, liveQueueResources]);

  // Filter items in review queue
  const queueItems = reviewPool.filter(r => {
    if (filterTab === 'submitted' || filterTab === 'pending') return r.status === 'submitted' || r.status === 'pending';
    if (filterTab === 'under_review') return r.status === 'under_review';
    if (filterTab === 'needs_revision') return r.status === 'needs_revision';
    if (filterTab === 'approved') return r.status === 'approved';
    return REVIEW_QUEUE_STATUSES.includes(r.status);
  });

  const openActionDialog = (res: ResourceItem, action: ResourceStatus) => {
    setSelectedRes(res);
    setReviewAction(action);
    if (action === 'needs_revision') {
      setCommentText('يرجى تعديل وصف المورد وإعادة إرساله للمراجعة.');
    } else if (action === 'rejected') {
      setCommentText('عذراً، المورد لا يتوافق مع المعايير العلمية المعتمدة للمنصة.');
    } else if (action === 'approved') {
      setCommentText('تم فحص المورد واعتماده بنجاح لمطابقته للمواصفات التربوية والعلمية المعتمدة.');
    } else {
      setCommentText('');
    }
  };

  const handleExecuteAction = async () => {
    if (!selectedRes || !reviewAction) return;

    if (reviewAction === 'needs_revision' && !commentText.trim()) {
      showToast('يرجى كتابة ملاحظات المراجعة وتحديد التعديلات المطلوبة لإرجاع المورد.', 'warning');
      return;
    }

    const targetId = selectedRes.id;
    const targetAction = reviewAction;
    const trimmedComment = commentText.trim();
    setSelectedRes(null);
    setReviewAction(null);
    setCommentText('');
    await reviewResource(targetId, targetAction, trimmedComment);
    await fetchReviewQueue();
  };

  const handleDirectPublish = async (id: string) => {
    await publishResource(id);
    await fetchReviewQueue();
  };

  const handleStartReview = async (id: string) => {
    await startReview(id);
    await fetchReviewQueue();
  };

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
            onClick={() => void fetchReviewQueue()}
            disabled={isLoadingQueue}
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
              الكل ({reviewPool.length})
            </button>
            <button
              onClick={() => setFilterTab('pending')}
              className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
                filterTab === 'pending' || filterTab === 'submitted' ? 'bg-amber-500 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              قيد المراجعة ({reviewPool.filter(r => r.status === 'pending' || r.status === 'submitted').length})
            </button>
            <button
              onClick={() => setFilterTab('under_review')}
              className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
                filterTab === 'under_review' ? 'bg-sky-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              قيد التحكيم ({reviewPool.filter(r => r.status === 'under_review').length})
            </button>
            <button
              onClick={() => setFilterTab('needs_revision')}
              className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
                filterTab === 'needs_revision' ? 'bg-orange-500 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              تحتاج تعديل ({reviewPool.filter(r => r.status === 'needs_revision').length})
            </button>
            <button
              onClick={() => setFilterTab('approved')}
              className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
                filterTab === 'approved' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              معتمدة ({reviewPool.filter(r => r.status === 'approved').length})
            </button>
          </div>
        </div>
      </div>

      {queueError && (
        <div className="mb-6 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>تعذر تحديث قائمة المراجعة من قاعدة البيانات: {queueError}</span>
        </div>
      )}

      {/* Queue Table / Cards */}
      {isLoadingQueue && queueItems.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 text-center border border-slate-200 shadow-sm max-w-lg mx-auto">
          <Loader2 className="w-8 h-8 text-amber-600 animate-spin mx-auto mb-3" />
          <p className="text-sm font-bold text-slate-700">جارٍ جلب الموارد قيد المراجعة من Supabase...</p>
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
          {queueItems.map((res) => (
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
                  {(res.status === 'submitted' || res.status === 'pending') && (
                    <button
                      onClick={() => handleStartReview(res.id)}
                      className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>بدء المراجعة</span>
                    </button>
                  )}

                  {/* Approve Button */}
                  {res.status !== 'approved' && (
                    <button
                      onClick={() => openActionDialog(res, 'approved')}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>اعتماد</span>
                    </button>
                  )}

                  {/* Publish Button (Only Administrator can publish to production library) */}
                  {isAdminRole(role) && res.status === 'approved' && (
                    <button
                      onClick={() => handleDirectPublish(res.id)}
                      className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-600 hover:from-sky-600 hover:to-cyan-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-cyan-500/20 transition-all cursor-pointer"
                    >
                      <Globe className="w-3.5 h-3.5" />
                      <span>نشر في المكتبة</span>
                    </button>
                  )}

                  {/* Return for revision */}
                  <button
                    onClick={() => openActionDialog(res, 'needs_revision')}
                    className="px-3.5 py-2 rounded-xl bg-orange-50 hover:bg-orange-100 text-orange-700 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer border border-orange-200"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>إرجاع للتعديل</span>
                  </button>

                  {/* Reject */}
                  <button
                    onClick={() => openActionDialog(res, 'rejected')}
                    className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer border border-rose-200"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>رفض</span>
                  </button>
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
          ))}
        </div>
      )}

      {/* Review Feedback Comment Modal */}
      {selectedRes && reviewAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-in fade-in">
          <div className="bg-white rounded-3xl p-6 max-w-lg w-full border border-slate-200 shadow-2xl text-right animate-in zoom-in-95">
            <h3 className="text-lg font-bold text-slate-900 mb-1 flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-amber-600" />
              <span>
                {reviewAction === 'approved' && 'تأكيد اعتماد المورد الأكاديمي'}
                {reviewAction === 'needs_revision' && 'إرجاع المورد للمستخدم مع التوجيهات'}
                {reviewAction === 'rejected' && 'رفض المورد مع توضيح السبب'}
              </span>
            </h3>

            <p className="text-xs text-slate-500 mb-4">
              المورد: <strong>{selectedRes.title}</strong>
            </p>

            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              ملاحظات المراجعة الأكاديمية (ستصل كإشعار رسمي لصاحب المورد):
            </label>
            <textarea
              rows={4}
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              className="w-full p-3 bg-slate-50 rounded-xl border border-slate-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500 text-xs font-medium resize-none mb-4"
              placeholder="اكتب التوجيهات أو الملاحظات المطلوبة هنا..."
            />

            <div className="flex items-center justify-end gap-2">
              <button
                onClick={() => { setSelectedRes(null); setReviewAction(null); }}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-bold transition-colors cursor-pointer"
              >
                إلغاء
              </button>

              <button
                onClick={handleExecuteAction}
                className={`px-5 py-2 rounded-xl text-white text-xs font-bold flex items-center gap-2 shadow-md transition-all cursor-pointer ${
                  reviewAction === 'approved'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : reviewAction === 'needs_revision'
                    ? 'bg-orange-600 hover:bg-orange-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                <Send className="w-4 h-4" />
                <span>تنفيذ القرار وإرسال الإشعار</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
