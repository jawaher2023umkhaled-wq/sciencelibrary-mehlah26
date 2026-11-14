import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  Download,
  ExternalLink,
  AlertTriangle,
  RotateCw,
  Loader2,
  Film,
  Gauge,
  Sliders
} from 'lucide-react';
import {
  VideoSourceType,
  resolveVideoSource,
  formatVideoDuration
} from '../utils/videoUtils';

export interface VideoQualityOption {
  label: string;
  url: string;
}

export interface VideoPlayerProps {
  url?: string | null;
  title: string;
  posterUrl?: string;
  videoSource?: VideoSourceType;
  allowDownload?: boolean;
  onDownload?: () => void;
  qualitySources?: VideoQualityOption[];
  autoPlay?: boolean;
  className?: string;
}

const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  url,
  title,
  posterUrl,
  videoSource,
  allowDownload = true,
  onDownload,
  qualitySources,
  autoPlay = false,
  className = ''
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const resolved = useMemo(
    () => resolveVideoSource(url || '', videoSource),
    [url, videoSource]
  );

  const [selectedQualityUrl, setSelectedQualityUrl] = useState<string>('');
  const [detectedQualityLabel, setDetectedQualityLabel] = useState<string>('تلقائي');
  const [hasStarted, setHasStarted] = useState<boolean>(autoPlay);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isBuffering, setIsBuffering] = useState<boolean>(false);
  const [hasError, setHasError] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [bufferedEnd, setBufferedEnd] = useState<number>(0);
  const [volume, setVolume] = useState<number>(1);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [reloadCounter, setReloadCounter] = useState<number>(0);
  const [iframeLoaded, setIframeLoaded] = useState<boolean>(false);
  const [showSpeedMenu, setShowSpeedMenu] = useState<boolean>(false);
  const [showQualityMenu, setShowQualityMenu] = useState<boolean>(false);

  const activeHtml5Url = selectedQualityUrl || resolved.playUrl;
  const effectivePoster =
    posterUrl && !posterUrl.startsWith('data:text/html')
      ? posterUrl
      : resolved.autoThumbnailUrl || undefined;

  // Reset player state whenever source URL changes
  useEffect(() => {
    setSelectedQualityUrl('');
    setDetectedQualityLabel('تلقائي');
    setHasStarted(autoPlay);
    setIsPlaying(false);
    setIsBuffering(false);
    setHasError(false);
    setErrorMessage('');
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setIframeLoaded(false);
    setShowSpeedMenu(false);
    setShowQualityMenu(false);
  }, [url, videoSource, autoPlay]);

  // Listen to browser fullscreen events
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onFsChange = () => {
      const fsEl = document.fullscreenElement;
      setIsFullscreen(Boolean(fsEl && containerRef.current && fsEl === containerRef.current));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Release media resources strictly on unmount or source switch
  useEffect(() => {
    const vid = videoRef.current;
    return () => {
      if (vid) {
        try {
          vid.pause();
          vid.removeAttribute('src');
          vid.load();
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [activeHtml5Url]);

  const togglePlay = async () => {
    if (!hasStarted) {
      setHasStarted(true);
    }
    const vid = videoRef.current;
    if (!vid) return;

    try {
      if (vid.paused || vid.ended) {
        await vid.play();
      } else {
        vid.pause();
      }
    } catch {
      setHasError(true);
      setErrorMessage('تعذر بدء تشغيل الفيديو تلقائياً. يرجى الضغط على زر التشغيل أو التحقق من صيغة الملف.');
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const targetTime = Number(e.target.value);
    setCurrentTime(targetTime);
    if (videoRef.current && Number.isFinite(targetTime)) {
      videoRef.current.currentTime = targetTime;
    }
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextVol = Number(e.target.value);
    setVolume(nextVol);
    const muted = nextVol <= 0.01;
    setIsMuted(muted);
    if (videoRef.current) {
      videoRef.current.volume = nextVol;
      videoRef.current.muted = muted;
    }
  };

  const toggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (videoRef.current) {
      videoRef.current.muted = nextMuted;
      if (!nextMuted && videoRef.current.volume === 0) {
        videoRef.current.volume = 0.8;
        setVolume(0.8);
      }
    }
  };

  const handleChangeSpeed = (speed: number) => {
    setPlaybackRate(speed);
    setShowSpeedMenu(false);
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
  };

  const handleSelectQuality = (nextUrl: string, label: string) => {
    const vid = videoRef.current;
    const savedTime = vid ? vid.currentTime : 0;
    const wasPlaying = vid ? !vid.paused : false;
    setSelectedQualityUrl(nextUrl);
    setDetectedQualityLabel(label);
    setShowQualityMenu(false);

    if (vid) {
      const restoreOnMeta = () => {
        try {
          vid.currentTime = savedTime;
          vid.playbackRate = playbackRate;
          if (wasPlaying) {
            void vid.play();
          }
        } catch {
          // Ignore restore error
        }
        vid.removeEventListener('loadedmetadata', restoreOnMeta);
      };
      vid.addEventListener('loadedmetadata', restoreOnMeta);
    }
  };

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el || typeof document === 'undefined') return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback for mobile Safari on video element
      const vid = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
      if (vid && typeof vid.webkitEnterFullscreen === 'function') {
        vid.webkitEnterFullscreen();
      }
    }
  };

  const handleRetry = () => {
    setHasError(false);
    setErrorMessage('');
    setIsBuffering(false);
    setIframeLoaded(false);
    setReloadCounter((prev) => prev + 1);
    if (videoRef.current) {
      try {
        videoRef.current.load();
        void videoRef.current.play();
      } catch {
        // Handled cleanly
      }
    }
  };

  const handleMetadataLoaded = () => {
    const vid = videoRef.current;
    if (!vid) return;
    setDuration(Number.isFinite(vid.duration) ? vid.duration : 0);
    vid.playbackRate = playbackRate;
    const h = vid.videoHeight;
    if (h >= 1080) setDetectedQualityLabel('1080p Full HD');
    else if (h >= 720) setDetectedQualityLabel('720p HD');
    else if (h >= 480) setDetectedQualityLabel('480p');
    else if (h > 0) setDetectedQualityLabel(`${h}p`);
  };

  const handleTimeUpdate = () => {
    const vid = videoRef.current;
    if (!vid) return;
    setCurrentTime(vid.currentTime || 0);
    if (vid.buffered && vid.buffered.length > 0) {
      try {
        setBufferedEnd(vid.buffered.end(vid.buffered.length - 1));
      } catch {
        // Ignore range error
      }
    }
  };

  // Fallback for invalid or unsupported video links — never render a fake player
  if (!resolved.valid || resolved.playbackMode === 'error' || hasError) {
    return (
      <div
        className={`relative w-full aspect-video rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 flex flex-col items-center justify-center p-6 text-center text-white ${className}`}
      >
        <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center mb-3">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <h4 className="text-sm sm:text-base font-bold text-white mb-1.5">
          تعذر تشغيل الفيديو التعليمي
        </h4>
        <p className="text-xs text-slate-300 max-w-md leading-relaxed mb-4">
          {errorMessage || resolved.error || 'ملف أو رابط الفيديو غير صالح أو غير مدعوم للتشغيل المباشر.'}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {resolved.valid && (
            <button
              type="button"
              onClick={handleRetry}
              className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>إعادة المحاولة</span>
            </button>
          )}
          {resolved.originalUrl && resolved.originalUrl.startsWith('http') && (
            <a
              href={resolved.originalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>فتح الرابط في نافذة جديدة</span>
            </a>
          )}
        </div>
      </div>
    );
  }

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      dir="rtl"
      className={`relative w-full aspect-video rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 shadow-lg select-none group ${className}`}
    >
      {/* Top Info Pill Strip */}
      <div className="pointer-events-none absolute top-3 right-3 left-3 z-20 flex items-center justify-between gap-2">
        <div className="pointer-events-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900/80 backdrop-blur-md border border-slate-700/70 text-[11px] font-bold text-slate-100 max-w-[75%] truncate">
          <Film className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="truncate">{resolved.providerLabel}</span>
        </div>

        {resolved.playbackMode === 'iframe' && (
          <div className="pointer-events-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleRetry}
              title="إعادة تحميل المشغل"
              className="p-1.5 rounded-full bg-slate-900/80 hover:bg-slate-800 text-slate-200 border border-slate-700/70 cursor-pointer transition-colors"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={toggleFullscreen}
              title={isFullscreen ? 'تصغير الشاشة' : 'ملء الشاشة'}
              className="p-1.5 rounded-full bg-slate-900/80 hover:bg-slate-800 text-slate-200 border border-slate-700/70 cursor-pointer transition-colors"
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        )}
      </div>

      {/* MODE 1: Embedded YouTube or Supported External Educational Video */}
      {resolved.playbackMode === 'iframe' && (
        <div className="relative w-full h-full bg-black">
          {!hasStarted && effectivePoster ? (
            <button
              type="button"
              onClick={() => setHasStarted(true)}
              aria-label={`تشغيل فيديو: ${title}`}
              className="relative w-full h-full flex items-center justify-center cursor-pointer group/poster focus:outline-none"
            >
              <img
                src={effectivePoster}
                alt={title}
                className="w-full h-full object-cover opacity-85 group-hover/poster:opacity-95 transition-opacity"
                loading="lazy"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/30 to-transparent" />
              <div className="relative z-10 flex flex-col items-center gap-2.5">
                <div className="w-16 h-16 rounded-full bg-sky-500 hover:bg-sky-400 text-white flex items-center justify-center shadow-2xl shadow-sky-500/40 group-hover/poster:scale-110 transition-transform">
                  <Play className="w-7 h-7 fill-white translate-x-[-1px]" />
                </div>
                <span className="px-3 py-1 rounded-full bg-slate-900/90 border border-slate-700 text-xs font-bold text-white">
                  اضغط لتشغيل الفيديو التعليمي
                </span>
              </div>
            </button>
          ) : (
            <>
              {!iframeLoaded && (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-slate-950 text-slate-200">
                  <Loader2 className="w-8 h-8 text-sky-400 animate-spin mb-2" />
                  <span className="text-xs font-semibold">جارٍ تحميل مشغل {resolved.providerLabel}...</span>
                </div>
              )}
              <iframe
                key={`${resolved.playUrl}-${reloadCounter}`}
                src={resolved.playUrl}
                title={title}
                onLoad={() => setIframeLoaded(true)}
                onError={() => {
                  setHasError(true);
                  setErrorMessage('تعذر تحميل الفيديو المدمج من المصدر الخارجي.');
                }}
                className="w-full h-full border-none bg-black"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
              />
            </>
          )}
        </div>
      )}

      {/* MODE 2: HTML5 Direct / Storage Video Player (MP4 / WebM) */}
      {resolved.playbackMode === 'html5' && (
        <div className="relative w-full h-full bg-black flex items-center justify-center">
          <video
            key={`${activeHtml5Url}-${reloadCounter}`}
            ref={videoRef}
            src={activeHtml5Url}
            poster={effectivePoster}
            playsInline
            preload="metadata"
            onClick={togglePlay}
            onLoadedMetadata={handleMetadataLoaded}
            onTimeUpdate={handleTimeUpdate}
            onPlay={() => {
              setHasStarted(true);
              setIsPlaying(true);
              setIsBuffering(false);
            }}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onWaiting={() => setIsBuffering(true)}
            onCanPlay={() => setIsBuffering(false)}
            onError={() => {
              setIsBuffering(false);
              setHasError(true);
              setErrorMessage('تعذر تشغيل ملف الفيديو. تأكد من صحة الرابط أو توافق الترميز (MP4 H.264 / WebM VP8/VP9).');
            }}
            className="w-full h-full object-contain bg-black cursor-pointer"
          />

          {/* Pre-play / Paused Center Play Button Overlay */}
          {(!isPlaying || !hasStarted) && !isBuffering && (
            <button
              type="button"
              onClick={togglePlay}
              aria-label="تشغيل الفيديو"
              className="absolute inset-0 z-10 flex items-center justify-center bg-slate-950/35 hover:bg-slate-950/25 transition-colors cursor-pointer"
            >
              <div className="w-16 h-16 rounded-full bg-sky-500/95 hover:bg-sky-400 text-white flex items-center justify-center shadow-2xl shadow-sky-500/40 transition-transform hover:scale-110">
                <Play className="w-7 h-7 fill-white translate-x-[-1px]" />
              </div>
            </button>
          )}

          {/* Buffering Spinner */}
          {isBuffering && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-slate-950/30">
              <Loader2 className="w-9 h-9 text-sky-400 animate-spin" />
            </div>
          )}

          {/* Custom Accessible HTML5 Video Control Bar */}
          <div
            dir="ltr"
            className="absolute bottom-0 inset-x-0 z-20 bg-gradient-to-t from-slate-950/95 via-slate-950/80 to-transparent px-3 sm:px-4 pt-6 pb-2.5 space-y-2"
          >
            {/* Interactive Seek / Progress Bar */}
            <div className="relative w-full h-2 flex items-center group/seek">
              <div className="absolute inset-x-0 h-1.5 rounded-full bg-slate-700/80 overflow-hidden">
                <div
                  className="h-full bg-slate-500/70 transition-all"
                  style={{ width: `${bufferedPct}%` }}
                />
              </div>
              <div
                className="pointer-events-none absolute left-0 h-1.5 rounded-full bg-gradient-to-r from-sky-400 to-cyan-400"
                style={{ width: `${progressPct}%` }}
              />
              <input
                type="range"
                aria-label="شريط تقدم الفيديو"
                min={0}
                max={duration || 0}
                step={0.1}
                value={Math.min(currentTime, duration || 0)}
                onChange={handleSeek}
                className="relative z-10 w-full h-3 opacity-0 cursor-pointer"
              />
            </div>

            {/* Bottom Buttons Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-white text-xs">
              {/* Left (LTR): Play/Pause, Volume, Time */}
              <div className="flex items-center gap-2 sm:gap-3">
                <button
                  type="button"
                  onClick={togglePlay}
                  title={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
                  className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-sky-600 text-white cursor-pointer transition-colors"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-white" />}
                </button>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={toggleMute}
                    title={isMuted ? 'إلغاء كتم الصوت' : 'كتم الصوت'}
                    className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 cursor-pointer transition-colors"
                  >
                    {isMuted || volume <= 0.01 ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                  <input
                    type="range"
                    aria-label="مستوى الصوت"
                    min={0}
                    max={1}
                    step={0.05}
                    value={isMuted ? 0 : volume}
                    onChange={handleVolumeChange}
                    className="w-14 sm:w-20 accent-sky-400 cursor-pointer"
                  />
                </div>

                <span className="font-mono text-[11px] text-slate-200 whitespace-nowrap">
                  {formatVideoDuration(currentTime)} / {formatVideoDuration(duration)}
                </span>
              </div>

              {/* Right (LTR): Speed, Quality, Download, Fullscreen */}
              <div className="flex items-center gap-1.5 sm:gap-2 relative">
                {/* Playback Speed Selector */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowSpeedMenu((prev) => !prev);
                      setShowQualityMenu(false);
                    }}
                    title="سرعة التشغيل"
                    className="px-2 py-1 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <Gauge className="w-3.5 h-3.5 text-sky-400" />
                    <span>{playbackRate}x</span>
                  </button>

                  {showSpeedMenu && (
                    <div className="absolute bottom-full right-0 mb-2 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl p-1 min-w-[76px] z-30">
                      {PLAYBACK_SPEEDS.map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => handleChangeSpeed(spd)}
                          className={`w-full text-center px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                            playbackRate === spd
                              ? 'bg-sky-600 text-white'
                              : 'text-slate-200 hover:bg-slate-800'
                          }`}
                        >
                          {spd}x
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Quality Selector / Indicator */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      if (qualitySources && qualitySources.length > 0) {
                        setShowQualityMenu((prev) => !prev);
                        setShowSpeedMenu(false);
                      }
                    }}
                    title="جودة الفيديو"
                    className={`px-2 py-1 rounded-lg bg-slate-800/80 text-[11px] font-bold flex items-center gap-1 ${
                      qualitySources && qualitySources.length > 0
                        ? 'hover:bg-slate-700 cursor-pointer'
                        : 'cursor-default text-slate-300'
                    }`}
                  >
                    <Sliders className="w-3.5 h-3.5 text-cyan-400" />
                    <span className="hidden sm:inline">{detectedQualityLabel}</span>
                  </button>

                  {showQualityMenu && qualitySources && qualitySources.length > 0 && (
                    <div className="absolute bottom-full right-0 mb-2 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl p-1 min-w-[110px] z-30">
                      {qualitySources.map((qs) => (
                        <button
                          key={qs.url}
                          type="button"
                          onClick={() => handleSelectQuality(qs.url, qs.label)}
                          className={`w-full text-right px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                            activeHtml5Url === qs.url
                              ? 'bg-sky-600 text-white'
                              : 'text-slate-200 hover:bg-slate-800'
                          }`}
                        >
                          {qs.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Download Button for Downloadable Video Files */}
                {allowDownload !== false && onDownload && resolved.isDownloadable && (
                  <button
                    type="button"
                    onClick={onDownload}
                    title="تنزيل الفيديو"
                    className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-emerald-600 text-slate-200 hover:text-white cursor-pointer transition-colors"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                )}

                {/* Fullscreen Toggle */}
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  title={isFullscreen ? 'تصغير الشاشة' : 'ملء الشاشة'}
                  className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-sky-600 text-white cursor-pointer transition-colors"
                >
                  {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default VideoPlayer;
