import React, { useState, useRef, useEffect, useCallback } from 'react';
import { 
    Play, Pause, Music, Video, AlertCircle, CheckCircle2, 
    Loader2, Sparkles, ChevronRight, Upload, RefreshCw, 
    Edit3, ArrowLeft, Image as ImageIcon, Film, Download, Layers 
} from 'lucide-react';
import VisualizerCanvas, { VisualizerHandle } from './components/VisualizerCanvas';
import { parseLrc, formatTime } from './utils/lrcParser';
import { LyricLine, RecorderState, Scene } from './types';
import { generateBackgroundImage, generateLrcFromAudio, generateStoryboardFromAudio } from './services/geminiService';

const fileToBase64 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = error => reject(error);
  });
};

type Step = 'upload' | 'processing' | 'studio' | 'export';

const App: React.FC = () => {
  // Global Flow
  const [currentStep, setCurrentStep] = useState<Step>('upload');
  
  // Audio
  const [audioSrc, setAudioSrc] = useState<string | null>(null);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  
  // Data
  const [lrcContent, setLrcContent] = useState<string>("");
  const [parsedLyrics, setParsedLyrics] = useState<LyricLine[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  
  // Status
  const [processingStatus, setProcessingStatus] = useState({ lyrics: 'idle', storyboard: 'idle' });
  const [recorderState, setRecorderState] = useState<RecorderState>(RecorderState.IDLE);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  
  // Audio Graph
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);

  // Refs
  const audioRef = useRef<HTMLAudioElement>(null);
  const visualizerRef = useRef<VisualizerHandle>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);

  // --- Effects ---

  useEffect(() => {
    setParsedLyrics(parseLrc(lrcContent));
  }, [lrcContent]);

  // Sync Audio
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const updateTime = () => setCurrentTime(audio.currentTime);
    const updateDuration = () => setDuration(audio.duration);
    const onEnded = () => {
      setIsPlaying(false);
      if (recorderState === RecorderState.RECORDING) finishRecording();
    };

    audio.addEventListener('timeupdate', updateTime);
    audio.addEventListener('loadedmetadata', updateDuration);
    audio.addEventListener('ended', onEnded);
    return () => {
      audio.removeEventListener('timeupdate', updateTime);
      audio.removeEventListener('loadedmetadata', updateDuration);
      audio.removeEventListener('ended', onEnded);
    };
  }, [recorderState]);

  // Volume
  useEffect(() => {
      if(audioRef.current) audioRef.current.volume = volume;
  }, [volume]);

  // --- IMAGE GENERATION QUEUE ---
  // Watches 'scenes' for items that are 'pending' and processes them sequentially
  useEffect(() => {
    const processQueue = async () => {
        // Find first pending scene
        const pendingIndex = scenes.findIndex(s => s.status === 'pending');
        if (pendingIndex === -1) return; // Nothing to do

        // Mark as generating
        const sceneToProcess = scenes[pendingIndex];
        setScenes(prev => {
            const newScenes = [...prev];
            newScenes[pendingIndex] = { ...sceneToProcess, status: 'generating' };
            return newScenes;
        });

        try {
            console.log(`Generating scene ${pendingIndex + 1}/${scenes.length}: ${sceneToProcess.description}`);
            const imageUrl = await generateBackgroundImage(sceneToProcess.prompt);
            
            setScenes(prev => {
                const newScenes = [...prev];
                newScenes[pendingIndex] = { ...sceneToProcess, imageUrl, status: 'completed' };
                return newScenes;
            });
        } catch (err) {
            console.error(`Failed scene ${pendingIndex}`, err);
            setScenes(prev => {
                const newScenes = [...prev];
                newScenes[pendingIndex] = { ...sceneToProcess, status: 'error' };
                return newScenes;
            });
        }
    };

    // If we have scenes and aren't currently generating one (simple concurrency control)
    const isGenerating = scenes.some(s => s.status === 'generating');
    if (!isGenerating && scenes.length > 0) {
        processQueue();
    }
  }, [scenes]);


  // --- Logic ---

  const initAudioSystem = useCallback(() => {
    if (audioContextRef.current || !audioRef.current) return;
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new AudioContextClass();
    const analyserNode = ctx.createAnalyser();
    analyserNode.fftSize = 256; 
    const source = ctx.createMediaElementSource(audioRef.current);
    source.connect(analyserNode);
    analyserNode.connect(ctx.destination);
    audioContextRef.current = ctx;
    sourceNodeRef.current = source;
    setAnalyser(analyserNode);
  }, []);

  const handleAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setAudioFile(file);
    setAudioSrc(URL.createObjectURL(file));
    setCurrentTime(0);
    setLrcContent("");
    setScenes([]);
    setCurrentStep('processing');
    
    await startProcessing(file);
  };

  const startProcessing = async (file: File) => {
    try {
        const base64Full = await fileToBase64(file);
        const base64Data = base64Full.split(',')[1];
        
        // 1. Lyrics
        setProcessingStatus(p => ({ ...p, lyrics: 'loading' }));
        generateLrcFromAudio(base64Data, file.type)
            .then(lrc => {
                setLrcContent(lrc);
                setProcessingStatus(p => ({ ...p, lyrics: 'success' }));
            })
            .catch(e => {
                console.error(e);
                setProcessingStatus(p => ({ ...p, lyrics: 'error' }));
            });

        // 2. Storyboard -> Scene 1
        setProcessingStatus(p => ({ ...p, storyboard: 'loading' }));
        
        try {
            const rawScenes = await generateStoryboardFromAudio(base64Data, file.type);
            // Convert to internal Scene format
            const sceneObjects: Scene[] = rawScenes.map((s: any, idx: number) => ({
                id: `scene-${idx}`,
                time: s.time || (idx * 15),
                description: s.description || `Scene ${idx+1}`,
                prompt: s.prompt,
                imageUrl: null,
                status: 'pending'
            }));
            
            // Generate FIRST image immediately before moving to studio
            if (sceneObjects.length > 0) {
                sceneObjects[0].status = 'generating';
                // Update state immediately so UI knows we have scenes
                setScenes(sceneObjects);
                
                const firstImg = await generateBackgroundImage(sceneObjects[0].prompt);
                sceneObjects[0].imageUrl = firstImg;
                sceneObjects[0].status = 'completed';
                setScenes([...sceneObjects]);
            } else {
                // Fallback scene if analysis failed
                const fallback: Scene = {
                    id: 'default', time: 0, description: 'Main', prompt: 'Abstract music visualization', imageUrl: null, status: 'pending'
                };
                setScenes([fallback]);
            }
            
            setProcessingStatus(p => ({ ...p, storyboard: 'success' }));
            setTimeout(() => setCurrentStep('studio'), 1000);

        } catch (e) {
            console.error("Storyboard failed", e);
            setProcessingStatus(p => ({ ...p, storyboard: 'error' }));
            // Add a default scene so user isn't stuck
            setScenes([{ id: 'err', time: 0, description: 'Default', prompt: 'Abstract nebula', imageUrl: null, status: 'pending' }]);
            setTimeout(() => setCurrentStep('studio'), 1000);
        }

    } catch (err: any) {
        setErrorMsg("Processing failed: " + err.message);
        setCurrentStep('upload');
    }
  };

  const togglePlay = async () => {
    if (!audioRef.current) return;
    if (!audioContextRef.current) initAudioSystem();
    if (audioContextRef.current?.state === 'suspended') await audioContextRef.current.resume();

    if (isPlaying) audioRef.current.pause();
    else audioRef.current.play();
    setIsPlaying(!isPlaying);
  };

  const startRecording = async () => {
    if (!audioRef.current || !visualizerRef.current) return;
    setRecorderState(RecorderState.RECORDING);

    try {
      const canvas = visualizerRef.current.getCanvas();
      if (!canvas) throw new Error("Canvas missing");
      if (!audioContextRef.current) initAudioSystem();
      const ctx = audioContextRef.current!;
      if (ctx.state === 'suspended') await ctx.resume();

      const dest = ctx.createMediaStreamDestination();
      if (sourceNodeRef.current) sourceNodeRef.current.connect(dest);

      const canvasStream = canvas.captureStream(30);
      const audioTrack = dest.stream.getAudioTracks()[0];
      if (audioTrack) canvasStream.addTrack(audioTrack);

      const recorder = new MediaRecorder(canvasStream, { mimeType: 'video/webm;codecs=vp9' });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };

      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `karaoke_genie_${Date.now()}.webm`;
        a.click();
        setRecorderState(RecorderState.COMPLETED);
        setTimeout(() => setRecorderState(RecorderState.IDLE), 3000);
      };

      mediaRecorderRef.current = recorder;
      audioRef.current.currentTime = 0;
      setCurrentTime(0);
      recorder.start();
      audioRef.current.play();
      setIsPlaying(true);
    } catch (err: any) {
      setErrorMsg("Recording Error: " + err.message);
      setRecorderState(RecorderState.IDLE);
    }
  };

  const finishRecording = () => {
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.stop();
      audioRef.current?.pause();
      setIsPlaying(false);
    }
  };

  // --- Render Steps ---

  const renderUpload = () => (
    <div className="flex flex-col items-center justify-center min-h-[80vh] animate-in fade-in zoom-in-95 duration-700">
      <div className="text-center mb-16 relative">
        <div className="absolute -top-20 left-1/2 -translate-x-1/2 w-64 h-64 bg-indigo-500/20 rounded-full blur-[100px]" />
        <h1 className="text-7xl font-black text-transparent bg-clip-text bg-gradient-to-r from-indigo-200 via-white to-indigo-200 tracking-tighter mb-4">
          KaraokeGenie
        </h1>
        <p className="text-slate-400 text-lg font-light tracking-wide">
          AI-POWERED CINEMATIC MUSIC VISUALIZER
        </p>
      </div>

      <label className="group relative cursor-pointer w-full max-w-xl aspect-[3/1]">
        <input type="file" accept="audio/*" onChange={handleAudioUpload} className="hidden" />
        <div className="absolute inset-0 bg-gradient-to-r from-indigo-500 to-purple-600 rounded-2xl opacity-0 group-hover:opacity-100 blur-xl transition-opacity duration-500" />
        <div className="absolute inset-0 bg-slate-900 border border-slate-700 group-hover:border-indigo-500/50 rounded-2xl flex flex-col items-center justify-center gap-4 transition-all duration-300">
            <Upload className="w-8 h-8 text-indigo-400 group-hover:scale-110 transition-transform" />
            <div className="text-center">
                <span className="text-slate-200 font-medium text-lg">Drop your audio file</span>
                <p className="text-slate-500 text-sm mt-1">WAV, MP3, OGG up to 20MB</p>
            </div>
        </div>
      </label>
    </div>
  );

  const renderProcessing = () => (
    <div className="flex flex-col items-center justify-center min-h-[80vh] max-w-md mx-auto animate-in fade-in duration-500">
        <div className="w-16 h-16 mb-8 relative">
            <div className="absolute inset-0 border-4 border-slate-800 rounded-full" />
            <div className="absolute inset-0 border-4 border-indigo-500 rounded-full border-t-transparent animate-spin" />
            <Sparkles className="absolute inset-0 m-auto text-indigo-400 w-6 h-6 animate-pulse" />
        </div>
        
        <h2 className="text-2xl font-bold text-white mb-8">Analyzing Track...</h2>
        
        <div className="w-full space-y-3">
            <StatusRow 
                icon={Music} 
                label="Transcribing Lyrics" 
                status={processingStatus.lyrics as any} 
            />
            <StatusRow 
                icon={Film} 
                label="Designing Visual Storyboard" 
                status={processingStatus.storyboard as any} 
            />
        </div>
    </div>
  );

  const renderStudio = () => (
    <div className="flex h-screen overflow-hidden bg-slate-950">
        {/* LEFT SIDEBAR: SCENES */}
        <div className="w-72 bg-slate-900/50 border-r border-slate-800 flex flex-col backdrop-blur-xl z-20">
            <div className="p-4 border-b border-slate-800 font-bold text-slate-400 text-xs uppercase tracking-wider flex justify-between items-center">
                <span>Story Scenes</span>
                <span className="bg-slate-800 px-2 py-0.5 rounded text-indigo-400">
                    {scenes.filter(s => s.status === 'completed').length}/{scenes.length}
                </span>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
                {scenes.map((scene, idx) => (
                    <div 
                        key={scene.id} 
                        onClick={() => {
                             if(audioRef.current) {
                                 audioRef.current.currentTime = scene.time;
                                 setCurrentTime(scene.time);
                             }
                        }}
                        className={`group relative rounded-lg overflow-hidden border transition-all cursor-pointer ${
                            currentTime >= scene.time && (!scenes[idx+1] || currentTime < scenes[idx+1].time)
                            ? 'border-indigo-500 ring-1 ring-indigo-500/50' 
                            : 'border-slate-800 hover:border-slate-600'
                        }`}
                    >
                        <div className="aspect-video bg-slate-950 relative">
                            {scene.imageUrl ? (
                                <img src={scene.imageUrl} className="w-full h-full object-cover opacity-80 group-hover:opacity-100 transition-opacity" />
                            ) : (
                                <div className="w-full h-full flex items-center justify-center text-slate-700">
                                    {scene.status === 'generating' ? <Loader2 className="w-5 h-5 animate-spin text-indigo-500" /> : <ImageIcon className="w-6 h-6" />}
                                </div>
                            )}
                            <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 to-transparent p-2">
                                <div className="text-xs font-medium text-white">{scene.description}</div>
                                <div className="text-[10px] text-slate-400 font-mono">{formatTime(scene.time)}</div>
                            </div>
                        </div>
                    </div>
                ))}
            </div>
        </div>

        {/* CENTER: STAGE */}
        <div className="flex-1 flex flex-col relative z-10">
            {/* Header */}
            <div className="h-14 border-b border-slate-800 flex items-center justify-between px-6 bg-slate-900/30 backdrop-blur-md">
                 <button onClick={() => setCurrentStep('upload')} className="flex items-center gap-2 text-slate-500 hover:text-white transition-colors text-sm">
                    <ArrowLeft className="w-4 h-4" /> Start Over
                 </button>
                 <div className="font-semibold text-slate-200 text-sm tracking-wide">STUDIO MODE</div>
                 <button 
                    onClick={() => setCurrentStep('export')}
                    className="bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-1.5 rounded text-sm font-medium transition-all flex items-center gap-2"
                 >
                    Export <ChevronRight className="w-4 h-4" />
                 </button>
            </div>
            
            {/* Canvas Area */}
            <div className="flex-1 bg-black relative flex items-center justify-center overflow-hidden p-8">
                 <div className="aspect-video w-full max-h-full shadow-2xl ring-1 ring-slate-800 relative bg-slate-900 rounded-lg overflow-hidden">
                    <VisualizerCanvas
                        ref={visualizerRef}
                        lyrics={parsedLyrics}
                        scenes={scenes}
                        currentTime={currentTime}
                        width={1920}
                        height={1080}
                        isPlaying={isPlaying}
                        analyser={analyser}
                    />
                 </div>
            </div>

            {/* Bottom Transport Bar */}
            <div className="h-20 bg-slate-900 border-t border-slate-800 flex items-center px-6 gap-6">
                 <button
                    onClick={togglePlay}
                    className="w-12 h-12 flex items-center justify-center bg-white text-black hover:scale-105 rounded-full transition-all shadow-lg shadow-white/10"
                >
                    {isPlaying ? <Pause className="fill-current w-5 h-5" /> : <Play className="fill-current w-5 h-5 ml-1" />}
                </button>
                
                <div className="flex-1 flex flex-col gap-2">
                    <div className="flex justify-between text-xs font-mono text-slate-400">
                        <span>{formatTime(currentTime)}</span>
                        <span>{formatTime(duration)}</span>
                    </div>
                    <div className="relative group h-2 bg-slate-800 rounded-full cursor-pointer">
                         <div 
                            className="absolute left-0 top-0 bottom-0 bg-indigo-500 rounded-full group-hover:bg-indigo-400 transition-colors"
                            style={{ width: `${(currentTime/duration)*100}%` }}
                         />
                         <input
                            type="range"
                            min="0"
                            max={duration || 100}
                            value={currentTime}
                            onChange={(e) => {
                                const t = parseFloat(e.target.value);
                                if(audioRef.current) audioRef.current.currentTime = t;
                                setCurrentTime(t);
                            }}
                            className="absolute inset-0 w-full opacity-0 cursor-pointer"
                        />
                    </div>
                </div>

                <div className="w-32 flex flex-col gap-1">
                     <span className="text-[10px] text-slate-500 uppercase font-bold tracking-wider">Volume</span>
                     <input 
                        type="range" min="0" max="1" step="0.05" 
                        value={volume} onChange={(e) => setVolume(parseFloat(e.target.value))}
                        className="h-1 bg-slate-700 rounded-full accent-slate-300 cursor-pointer"
                     />
                </div>
            </div>
        </div>

        {/* RIGHT SIDEBAR: LYRICS */}
        <div className="w-80 bg-slate-900/50 border-l border-slate-800 flex flex-col backdrop-blur-xl z-20">
            <div className="p-4 border-b border-slate-800 font-bold text-slate-400 text-xs uppercase tracking-wider flex items-center gap-2">
                <Edit3 className="w-3 h-3" /> Lyrics Editor
            </div>
            <textarea
                className="flex-1 bg-transparent p-4 text-sm font-mono text-slate-300 resize-none outline-none focus:bg-slate-800/50 transition-colors"
                value={lrcContent}
                onChange={(e) => setLrcContent(e.target.value)}
                spellCheck={false}
            />
            <div className="p-4 border-t border-slate-800 bg-slate-900/80">
                <button 
                    onClick={() => {
                        if(audioFile) startProcessing(audioFile); // Dirty regenerate all
                    }}
                    className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium rounded border border-slate-700 flex items-center justify-center gap-2 transition-all"
                >
                    <RefreshCw className="w-3 h-3" /> Regenerate Analysis
                </button>
            </div>
        </div>
    </div>
  );

  const renderExport = () => (
     <div className="flex flex-col items-center justify-center h-screen bg-black relative">
        <div className="absolute top-8 left-8 z-50">
             <button onClick={() => setCurrentStep('studio')} className="text-white/50 hover:text-white flex items-center gap-2 transition-colors">
                <ArrowLeft className="w-5 h-5" /> Back to Studio
             </button>
        </div>

        <div className="relative w-[80vw] aspect-video bg-black shadow-2xl ring-1 ring-slate-800 rounded-lg overflow-hidden group">
            <VisualizerCanvas
                ref={visualizerRef}
                lyrics={parsedLyrics}
                scenes={scenes}
                currentTime={currentTime}
                width={1920}
                height={1080}
                isPlaying={isPlaying}
                analyser={analyser}
            />
            
            {/* Overlay Controls for Export */}
            <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity duration-500 flex items-center justify-center backdrop-blur-sm">
                {recorderState === RecorderState.IDLE || recorderState === RecorderState.COMPLETED ? (
                    <button
                        onClick={startRecording}
                        className="bg-white text-black px-10 py-5 rounded-full font-bold text-xl hover:scale-110 transition-transform shadow-[0_0_50px_rgba(255,255,255,0.3)] flex items-center gap-4"
                    >
                        <div className="w-4 h-4 bg-red-600 rounded-full animate-pulse" />
                        START RECORDING
                    </button>
                ) : (
                    <div className="flex flex-col items-center gap-4">
                        <div className="w-16 h-16 border-4 border-white/20 border-t-red-500 rounded-full animate-spin" />
                        <span className="text-white font-mono tracking-widest uppercase">Recording in progress</span>
                    </div>
                )}
            </div>

            {recorderState === RecorderState.RECORDING && (
                 <div className="absolute top-8 right-8 flex items-center gap-2 bg-red-600 text-white px-4 py-1.5 rounded font-bold animate-pulse z-20">
                    REC
                </div>
            )}
        </div>
        
        {recorderState === RecorderState.COMPLETED && (
             <div className="mt-8 flex items-center gap-2 text-green-400 animate-in slide-in-from-bottom-4">
                <CheckCircle2 className="w-5 h-5" />
                <span>Video saved successfully</span>
             </div>
        )}
     </div>
  );

  return (
    <>
        <audio ref={audioRef} src={audioSrc || undefined} crossOrigin="anonymous" />
        
        {errorMsg && (
            <div className="fixed top-4 right-4 z-[100] bg-red-500 text-white px-6 py-4 rounded shadow-2xl animate-in slide-in-from-top-4 flex items-center gap-4">
                <AlertCircle className="w-5 h-5" />
                {errorMsg}
                <button onClick={() => setErrorMsg(null)} className="ml-2 opacity-50 hover:opacity-100">✕</button>
            </div>
        )}

        {currentStep === 'upload' && renderUpload()}
        {currentStep === 'processing' && renderProcessing()}
        {currentStep === 'studio' && renderStudio()}
        {currentStep === 'export' && renderExport()}
    </>
  );
};

// Sub-component for Processing UI
const StatusRow = ({ icon: Icon, label, status }: { icon: any, label: string, status: 'idle'|'loading'|'success'|'error' }) => (
    <div className="bg-slate-900 border border-slate-800 p-4 rounded flex items-center justify-between w-full">
        <div className="flex items-center gap-4 text-slate-300">
            <Icon className="w-5 h-5 text-indigo-400" />
            <span className="font-medium">{label}</span>
        </div>
        {status === 'loading' && <Loader2 className="w-5 h-5 text-indigo-500 animate-spin" />}
        {status === 'success' && <CheckCircle2 className="w-5 h-5 text-emerald-500" />}
        {status === 'error' && <AlertCircle className="w-5 h-5 text-red-500" />}
        {status === 'idle' && <div className="w-2 h-2 bg-slate-700 rounded-full" />}
    </div>
);

export default App;
