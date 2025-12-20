import React, { useState, useRef, useEffect } from 'react';
import { 
    Play, Pause, Music, AlertCircle, CheckCircle2, 
    Loader2, Sparkles, ChevronRight, Upload, RefreshCw, 
    Edit3, ArrowLeft, Image as ImageIcon, Film, Key, Palette, Smartphone, Monitor
} from 'lucide-react';

import VisualizerCanvas, { VisualizerHandle } from './components/VisualizerCanvas';
import { parseLrc, formatTime } from './utils/lrcParser';
import { fileToBase64, extractBase64Data } from './utils/fileUtils';
import { generateBackgroundImage, generateLrcFromAudio, generateStoryboardFromAudio } from './services/geminiService';
import { LyricLine, RecorderState, Scene, AppStep, ProcessingState, AspectRatio } from './types';
import { ART_STYLES, APP_NAME } from './config/constants';
import { useAudioPlayer } from './hooks/useAudioPlayer';
import { useVideoExport } from './hooks/useVideoExport';

const App: React.FC = () => {
  // --- Audio Hook ---
  const { 
    audioRef, analyser, isPlaying, currentTime, duration, 
    volume, setVolume, togglePlay, seek, initAudioSystem, sourceNodeRef, audioContext 
  } = useAudioPlayer();

  // --- Main State ---
  const [hasApiKey, setHasApiKey] = useState(false);
  const [currentStep, setCurrentStep] = useState<AppStep>('upload');
  
  const [selectedStyle, setSelectedStyle] = useState<string>("Cinematic");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  
  const [audioSrc, setAudioSrc] = useState<string | null>(null);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [lrcContent, setLrcContent] = useState<string>("");
  const [parsedLyrics, setParsedLyrics] = useState<LyricLine[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  
  const [processingStatus, setProcessingStatus] = useState<ProcessingState>({ lyrics: 'idle', storyboard: 'idle' });
  const [appError, setAppError] = useState<string | null>(null);
  
  const visualizerRef = useRef<VisualizerHandle>(null);

  // --- Export Hook ---
  const { recorderState, exportError, startExport, cancelExport } = useVideoExport(
    audioRef, 
    visualizerRef, 
    audioContext, 
    sourceNodeRef, 
    seek
  );

  // --- Effects ---

  // Stop recording if audio ends naturally
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onEnded = () => {
      if (recorderState === RecorderState.RECORDING) {
        cancelExport(); // Actually finishes the recording in our logic if stop is called
      }
    };
    audio.addEventListener('ended', onEnded);
    return () => audio.removeEventListener('ended', onEnded);
  }, [recorderState, cancelExport]);

  useEffect(() => {
    const checkKey = async () => {
      if ((window as any).aistudio) {
        setHasApiKey(await (window as any).aistudio.hasSelectedApiKey());
      } else {
        setHasApiKey(true);
      }
    };
    checkKey();
  }, []);

  useEffect(() => {
    setParsedLyrics(parseLrc(lrcContent));
  }, [lrcContent]);

  // Image Generation Queue
  useEffect(() => {
    const processQueue = async () => {
        const pendingIndex = scenes.findIndex(s => s.status === 'pending');
        if (pendingIndex === -1) return;

        const scene = scenes[pendingIndex];
        setScenes(prev => {
            const next = [...prev];
            next[pendingIndex] = { ...scene, status: 'generating' };
            return next;
        });

        try {
            const imageUrl = await generateBackgroundImage(scene.prompt, aspectRatio);
            setScenes(prev => {
                const next = [...prev];
                next[pendingIndex] = { ...scene, imageUrl, status: 'completed' };
                return next;
            });
        } catch (err) {
            console.error(`Failed scene ${pendingIndex}`, err);
            setScenes(prev => {
                const next = [...prev];
                next[pendingIndex] = { ...scene, status: 'error' };
                return next;
            });
        }
    };

    const isGenerating = scenes.some(s => s.status === 'generating');
    if (!isGenerating && scenes.length > 0) processQueue();
  }, [scenes, aspectRatio]);

  // --- Handlers ---

  const handleSelectKey = async () => {
    if ((window as any).aistudio) {
        await (window as any).aistudio.openSelectKey();
        setHasApiKey(true);
    }
  };

  const startProcessing = async (file: File) => {
    try {
        if (file.size > 25 * 1024 * 1024) throw new Error("File too large (>25MB)");
        const base64Data = extractBase64Data(await fileToBase64(file));
        
        setProcessingStatus({ lyrics: 'loading', storyboard: 'loading' });

        const [lyricsRes, storyboardRes] = await Promise.allSettled([
            generateLrcFromAudio(base64Data, file.type),
            generateStoryboardFromAudio(base64Data, file.type, selectedStyle)
        ]);

        if (lyricsRes.status === 'fulfilled') {
            setLrcContent(lyricsRes.value);
            setProcessingStatus(p => ({ ...p, lyrics: 'success' }));
        } else {
            setLrcContent("[00:00.00] (Generation failed)");
            setProcessingStatus(p => ({ ...p, lyrics: 'error' }));
        }

        if (storyboardRes.status === 'fulfilled') {
            const raw = storyboardRes.value;
            const validScenes = (Array.isArray(raw) && raw.length) ? raw : [{ time: 0, description: "Start", prompt: `Abstract ${selectedStyle}` }];
            
            setScenes(validScenes.map((s: any, i: number) => ({
                id: `scene-${i}`,
                time: s.time || (i*15),
                description: s.description || `Scene ${i+1}`,
                prompt: s.prompt || "Abstract",
                imageUrl: null,
                status: 'pending'
            })));
            setProcessingStatus(p => ({ ...p, storyboard: 'success' }));
            setTimeout(() => setCurrentStep('studio'), 800);
        } else {
            throw new Error("Storyboard generation failed");
        }
    } catch (err: any) {
        setAppError(err.message);
        setProcessingStatus({ lyrics: 'error', storyboard: 'error' });
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.[0]) return;
    const file = e.target.files[0];
    setAudioFile(file);
    setAudioSrc(URL.createObjectURL(file));
    seek(0);
    setLrcContent("");
    setScenes([]);
    setCurrentStep('processing');
    await startProcessing(file);
  };

  // --- Render Helpers ---

  const canvasW = aspectRatio === '16:9' ? 1920 : 1080;
  const canvasH = aspectRatio === '16:9' ? 1080 : 1920;
  const error = appError || exportError;

  if (!hasApiKey) return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-slate-950 text-white p-6 text-center">
        <Key className="w-12 h-12 text-indigo-400 mb-6" />
        <h1 className="text-3xl font-bold mb-4">Access Required</h1>
        <button onClick={handleSelectKey} className="bg-indigo-600 px-8 py-3 rounded-lg font-bold">Connect Google AI Studio</button>
    </div>
  );

  return (
    <>
        <audio ref={audioRef} src={audioSrc || undefined} crossOrigin="anonymous" />
        
        {error && (
            <div className="fixed top-4 right-4 z-[100] bg-red-500 text-white px-6 py-4 rounded shadow-2xl flex items-center gap-4">
                <AlertCircle className="w-5 h-5" /> {error}
                <button onClick={() => setAppError(null)} className="ml-2 opacity-50 hover:opacity-100">✕</button>
            </div>
        )}

        {currentStep === 'upload' && (
            <div className="flex flex-col items-center justify-center min-h-[80vh] animate-in fade-in zoom-in-95 duration-500">
                <div className="text-center mb-10">
                    <h1 className="text-6xl font-black text-transparent bg-clip-text bg-gradient-to-r from-indigo-200 via-white to-indigo-200 tracking-tighter mb-4">{APP_NAME}</h1>
                </div>
                
                <div className="w-full max-w-2xl mb-8 space-y-6">
                    <div>
                        <div className="flex items-center gap-2 mb-3 text-slate-300 font-medium px-1"><Palette className="w-4 h-4" /><span>Visual Style</span></div>
                        <div className="grid grid-cols-4 gap-3">
                            {ART_STYLES.map(style => (
                                <button key={style} onClick={() => setSelectedStyle(style)} className={`px-4 py-3 rounded-xl border text-sm font-medium transition-all ${selectedStyle === style ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-slate-900 border-slate-800 text-slate-400'}`}>{style}</button>
                            ))}
                        </div>
                    </div>
                    <div>
                        <div className="flex items-center gap-2 mb-3 text-slate-300 font-medium px-1"><Monitor className="w-4 h-4" /><span>Format</span></div>
                        <div className="grid grid-cols-2 gap-3">
                            <button onClick={() => setAspectRatio('16:9')} className={`flex items-center justify-center gap-2 px-4 py-4 rounded-xl border font-medium ${aspectRatio === '16:9' ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-slate-900 border-slate-800 text-slate-400'}`}><Monitor className="w-5 h-5" /> 16:9</button>
                            <button onClick={() => setAspectRatio('9:16')} className={`flex items-center justify-center gap-2 px-4 py-4 rounded-xl border font-medium ${aspectRatio === '9:16' ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-slate-900 border-slate-800 text-slate-400'}`}><Smartphone className="w-5 h-5" /> 9:16</button>
                        </div>
                    </div>
                </div>

                <label className="group relative cursor-pointer w-full max-w-2xl aspect-[5/1] mt-2">
                    <input type="file" accept="audio/*" onChange={handleUpload} className="hidden" />
                    <div className="absolute inset-0 bg-slate-900 border border-slate-700 hover:border-indigo-500 rounded-2xl flex flex-col items-center justify-center gap-3 transition-all">
                        <Upload className="w-8 h-8 text-indigo-400" />
                        <span className="text-slate-200 font-medium text-lg">Upload Song</span>
                    </div>
                </label>
            </div>
        )}

        {currentStep === 'processing' && (
             <div className="flex flex-col items-center justify-center min-h-[80vh] max-w-md mx-auto">
                <Loader2 className="w-12 h-12 text-indigo-500 animate-spin mb-6" />
                <h2 className="text-2xl font-bold text-white mb-8">Creating Experience...</h2>
                <div className="w-full space-y-3">
                    <div className="bg-slate-900 border border-slate-800 p-4 rounded flex justify-between text-slate-300"><span>Lyrics</span>{processingStatus.lyrics === 'loading' ? <Loader2 className="animate-spin w-5 h-5"/> : <CheckCircle2 className="text-emerald-500 w-5 h-5"/>}</div>
                    <div className="bg-slate-900 border border-slate-800 p-4 rounded flex justify-between text-slate-300"><span>Visuals</span>{processingStatus.storyboard === 'loading' ? <Loader2 className="animate-spin w-5 h-5"/> : <CheckCircle2 className="text-emerald-500 w-5 h-5"/>}</div>
                </div>
            </div>
        )}

        {(currentStep === 'studio' || currentStep === 'export') && (
            <div className={`flex h-screen overflow-hidden bg-slate-950 ${currentStep === 'export' ? 'justify-center items-center' : ''}`}>
                {currentStep === 'studio' && (
                    <div className="w-72 bg-slate-900/50 border-r border-slate-800 flex flex-col backdrop-blur-xl z-20">
                         <div className="p-4 border-b border-slate-800 font-bold text-slate-400 text-xs">SCENES</div>
                         <div className="flex-1 overflow-y-auto p-3 space-y-3">
                            {scenes.map((scene) => (
                                <div key={scene.id} onClick={() => seek(scene.time)} className={`cursor-pointer rounded-lg overflow-hidden border ${currentTime >= scene.time ? 'border-indigo-500' : 'border-slate-800'}`}>
                                    <div className="aspect-video bg-slate-900 relative">
                                        {scene.imageUrl ? <img src={scene.imageUrl} className="w-full h-full object-cover"/> : <div className="flex items-center justify-center h-full"><Loader2 className="animate-spin"/></div>}
                                        <div className="absolute bottom-0 left-0 right-0 bg-black/60 p-2 text-xs">{scene.description}</div>
                                    </div>
                                </div>
                            ))}
                         </div>
                    </div>
                )}

                <div className={`flex flex-col relative ${currentStep === 'export' ? 'w-auto h-auto' : 'flex-1'}`}>
                    {currentStep === 'studio' && (
                        <div className="h-14 border-b border-slate-800 flex items-center justify-between px-6 bg-slate-900/30">
                            <button onClick={() => setCurrentStep('upload')} className="text-sm text-slate-500 hover:text-white flex gap-2"><ArrowLeft className="w-4 h-4"/> Back</button>
                            <button onClick={() => setCurrentStep('export')} className="bg-indigo-600 text-white px-4 py-1.5 rounded text-sm font-medium flex gap-2">Export <ChevronRight className="w-4 h-4"/></button>
                        </div>
                    )}

                    <div className={`${currentStep === 'studio' ? 'flex-1 p-8 bg-black flex items-center justify-center' : ''}`}>
                         <div className={`relative overflow-hidden shadow-2xl ring-1 ring-slate-800 bg-slate-900 ${
                             aspectRatio === '16:9' 
                             ? (currentStep === 'studio' ? 'aspect-video w-full max-h-full' : 'w-[80vw] aspect-video') 
                             : (currentStep === 'studio' ? 'aspect-[9/16] h-full max-h-full' : 'h-[80vh] aspect-[9/16]')
                         }`}>
                             <VisualizerCanvas
                                ref={visualizerRef}
                                lyrics={parsedLyrics}
                                scenes={scenes}
                                currentTime={currentTime}
                                width={canvasW}
                                height={canvasH}
                                isPlaying={isPlaying}
                                analyser={analyser}
                            />
                            {currentStep === 'export' && (
                                <div className="absolute inset-0 flex items-center justify-center bg-black/60 opacity-0 hover:opacity-100 transition-opacity backdrop-blur-sm">
                                    {recorderState === RecorderState.IDLE || recorderState === RecorderState.COMPLETED ? (
                                        <button onClick={startExport} className="bg-white text-black px-8 py-4 rounded-full font-bold shadow-2xl hover:scale-105 transition-transform">
                                            PROCESS VIDEO
                                        </button>
                                    ) : (
                                        <div className="flex flex-col items-center">
                                            <div className="w-12 h-12 border-4 border-white/20 border-t-red-500 rounded-full animate-spin mb-4" />
                                            <span className="text-white font-mono uppercase tracking-widest">Processing...</span>
                                        </div>
                                    )}
                                </div>
                            )}
                             {currentStep === 'export' && recorderState === RecorderState.RECORDING && (
                                <div className="absolute top-4 right-4 bg-red-600 text-white px-3 py-1 rounded text-xs font-bold animate-pulse">
                                    REC
                                </div>
                            )}
                         </div>
                    </div>

                    {currentStep === 'studio' && (
                        <div className="h-20 bg-slate-900 border-t border-slate-800 flex items-center px-6 gap-6">
                            <button onClick={togglePlay} className="w-12 h-12 bg-white text-black rounded-full flex items-center justify-center">{isPlaying ? <Pause className="w-5 h-5"/> : <Play className="ml-1 w-5 h-5"/>}</button>
                            <div className="flex-1 flex flex-col gap-2">
                                <div className="flex justify-between text-xs font-mono text-slate-400"><span>{formatTime(currentTime)}</span><span>{formatTime(duration)}</span></div>
                                <input type="range" min="0" max={duration||100} value={currentTime} onChange={(e) => seek(parseFloat(e.target.value))} className="w-full h-2 bg-slate-800 rounded-lg appearance-none cursor-pointer"/>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        )}
    </>
  );
};

export default App;