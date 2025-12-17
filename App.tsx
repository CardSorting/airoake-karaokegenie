import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Play, Pause, Music, Video, AlertCircle, CheckCircle2, Loader2, Sparkles, ChevronRight, Upload, RefreshCw, Edit3, ArrowLeft } from 'lucide-react';
import VisualizerCanvas, { VisualizerHandle } from './components/VisualizerCanvas';
import { parseLrc, formatTime } from './utils/lrcParser';
import { LyricLine, RecorderState } from './types';
import { generateBackgroundImage, generateLrcFromAudio, generateMoodPromptFromAudio } from './services/geminiService';

// Default sample lyrics
const DEFAULT_LRC = `[00:00.00] ...`;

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
  // --- Global State ---
  const [currentStep, setCurrentStep] = useState<Step>('upload');
  
  // --- Audio State ---
  const [audioSrc, setAudioSrc] = useState<string | null>(null);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  
  // --- Content State ---
  const [lrcContent, setLrcContent] = useState(DEFAULT_LRC);
  const [parsedLyrics, setParsedLyrics] = useState<LyricLine[]>([]);
  const [backgroundImage, setBackgroundImage] = useState<string | null>(null);
  
  // --- Processing State ---
  const [processingStatus, setProcessingStatus] = useState({
    lyrics: 'idle', // idle, loading, success, error
    art: 'idle'
  });
  
  // --- Recorder State ---
  const [recorderState, setRecorderState] = useState<RecorderState>(RecorderState.IDLE);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  
  // --- Audio Graph State ---
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);

  // --- Refs ---
  const audioRef = useRef<HTMLAudioElement>(null);
  const visualizerRef = useRef<VisualizerHandle>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);

  // --- Effects ---
  useEffect(() => {
    setParsedLyrics(parseLrc(lrcContent));
  }, [lrcContent]);

  // Sync Audio Time
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const updateTime = () => setCurrentTime(audio.currentTime);
    const updateDuration = () => setDuration(audio.duration);
    const onEnded = () => {
      setIsPlaying(false);
      if (recorderState === RecorderState.RECORDING) {
        finishRecording();
      }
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

  // --- Audio System Initialization ---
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

  // --- Core Handlers ---

  const handleAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Reset State
    setAudioFile(file);
    const url = URL.createObjectURL(file);
    setAudioSrc(url);
    setCurrentTime(0);
    setIsPlaying(false);
    setLrcContent(DEFAULT_LRC);
    setBackgroundImage(null);
    setErrorMsg(null);
    
    // Move to Processing
    setCurrentStep('processing');
    
    // Trigger Automation
    await processAudio(file);
  };

  const processAudio = async (file: File) => {
    try {
        const base64Full = await fileToBase64(file);
        const base64Data = base64Full.split(',')[1];
        
        // Parallel Execution
        const lyricsPromise = (async () => {
            setProcessingStatus(prev => ({ ...prev, lyrics: 'loading' }));
            try {
                const lrc = await generateLrcFromAudio(base64Data, file.type);
                setLrcContent(lrc);
                setProcessingStatus(prev => ({ ...prev, lyrics: 'success' }));
            } catch (e) {
                console.error("Lyrics error", e);
                setProcessingStatus(prev => ({ ...prev, lyrics: 'error' }));
            }
        })();

        const artPromise = (async () => {
            setProcessingStatus(prev => ({ ...prev, art: 'loading' }));
            try {
                const prompt = await generateMoodPromptFromAudio(base64Data, file.type);
                const img = await generateBackgroundImage(prompt);
                setBackgroundImage(img);
                setProcessingStatus(prev => ({ ...prev, art: 'success' }));
            } catch (e) {
                console.error("Art error", e);
                setProcessingStatus(prev => ({ ...prev, art: 'error' }));
            }
        })();

        await Promise.allSettled([lyricsPromise, artPromise]);
        
        // Auto advance after short delay to let user see green checks
        setTimeout(() => {
            setCurrentStep('studio');
        }, 1500);

    } catch (err: any) {
        setErrorMsg("Critical error processing file: " + err.message);
        setCurrentStep('upload');
    }
  };

  const togglePlay = async () => {
    if (!audioRef.current) return;
    if (!audioContextRef.current) initAudioSystem();
    if (audioContextRef.current?.state === 'suspended') await audioContextRef.current.resume();

    if (isPlaying) {
      audioRef.current.pause();
    } else {
      audioRef.current.play();
    }
    setIsPlaying(!isPlaying);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(e.target.value);
    if (audioRef.current) {
      audioRef.current.currentTime = time;
      setCurrentTime(time);
    }
  };

  // --- Recorder Logic ---
  const startRecording = async () => {
    if (!audioRef.current || !visualizerRef.current) return;
    setRecorderState(RecorderState.RECORDING);

    try {
      const canvas = visualizerRef.current.getCanvas();
      if (!canvas) throw new Error("Canvas not found");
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
        a.download = `karaoke_${Date.now()}.webm`;
        a.click();
        setRecorderState(RecorderState.COMPLETED);
        setTimeout(() => setRecorderState(RecorderState.IDLE), 2000);
      };

      mediaRecorderRef.current = recorder;
      audioRef.current.currentTime = 0;
      setCurrentTime(0);
      recorder.start();
      audioRef.current.play();
      setIsPlaying(true);
    } catch (err: any) {
      setErrorMsg("Recording failed: " + err.message);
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

  // --- Renders ---

  // 1. Upload Step
  const renderUpload = () => (
    <div className="flex flex-col items-center justify-center h-full animate-in fade-in zoom-in-95 duration-500">
      <div className="text-center mb-12">
        <h1 className="text-5xl md:text-7xl font-extrabold bg-gradient-to-br from-indigo-400 via-purple-400 to-pink-400 bg-clip-text text-transparent mb-6 tracking-tight">
          KaraokeGenie
        </h1>
        <p className="text-slate-400 text-lg md:text-xl max-w-xl mx-auto">
          Turn any song into a professional karaoke video instantly.
          <br/>
          <span className="text-slate-500 text-base mt-2 block">AI generates the lyrics and visuals. You just press record.</span>
        </p>
      </div>

      <div className="relative group cursor-pointer w-full max-w-2xl">
        <input
          type="file"
          accept="audio/*"
          onChange={handleAudioUpload}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-20"
        />
        <div className="bg-slate-900/50 border-2 border-dashed border-indigo-500/30 group-hover:border-indigo-500 group-hover:bg-slate-900 transition-all rounded-3xl p-16 flex flex-col items-center justify-center gap-6 shadow-2xl backdrop-blur-sm">
            <div className="w-20 h-20 bg-indigo-500/10 rounded-full flex items-center justify-center group-hover:scale-110 transition-transform">
                <Upload className="w-10 h-10 text-indigo-400" />
            </div>
            <div className="text-center">
                <h3 className="text-2xl font-bold text-slate-200">Drop your song here</h3>
                <p className="text-slate-500 mt-2">MP3, WAV, or OGG (Max 20MB)</p>
            </div>
            <button className="bg-indigo-600 px-8 py-3 rounded-xl font-semibold hover:bg-indigo-500 transition-colors shadow-lg shadow-indigo-500/20">
                Select Audio File
            </button>
        </div>
      </div>
    </div>
  );

  // 2. Processing Step
  const renderProcessing = () => (
    <div className="flex flex-col items-center justify-center h-full max-w-md mx-auto animate-in fade-in duration-500">
        <h2 className="text-2xl font-bold mb-8 flex items-center gap-2">
            <Sparkles className="w-6 h-6 text-indigo-400" />
            Creating your experience...
        </h2>
        
        <div className="w-full space-y-4">
            {/* Task 1: Lyrics */}
            <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-3">
                    <Music className="w-5 h-5 text-indigo-400" />
                    <div>
                        <div className="font-medium text-slate-200">Listening & Transcribing</div>
                        <div className="text-xs text-slate-500">Generating synced lyrics...</div>
                    </div>
                </div>
                <div>
                    {processingStatus.lyrics === 'loading' && <Loader2 className="w-5 h-5 animate-spin text-indigo-500" />}
                    {processingStatus.lyrics === 'success' && <CheckCircle2 className="w-5 h-5 text-green-500" />}
                    {processingStatus.lyrics === 'error' && <AlertCircle className="w-5 h-5 text-red-500" />}
                </div>
            </div>

            {/* Task 2: Art */}
            <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-3">
                    <Video className="w-5 h-5 text-purple-400" />
                    <div>
                        <div className="font-medium text-slate-200">Analyzing Vibe</div>
                        <div className="text-xs text-slate-500">Generating reactive background...</div>
                    </div>
                </div>
                <div>
                    {processingStatus.art === 'loading' && <Loader2 className="w-5 h-5 animate-spin text-purple-500" />}
                    {processingStatus.art === 'success' && <CheckCircle2 className="w-5 h-5 text-green-500" />}
                    {processingStatus.art === 'error' && <AlertCircle className="w-5 h-5 text-red-500" />}
                </div>
            </div>
        </div>
        
        <div className="mt-8 text-sm text-slate-500">
            This usually takes about 10-20 seconds.
        </div>
    </div>
  );

  // 3. Studio Step
  const renderStudio = () => (
    <div className="h-full flex flex-col gap-6 animate-in fade-in slide-in-from-right-8 duration-500">
        {/* Header with Navigation */}
        <div className="flex justify-between items-center">
             <button onClick={() => setCurrentStep('upload')} className="flex items-center gap-2 text-slate-400 hover:text-white transition-colors">
                <ArrowLeft className="w-4 h-4" /> Start Over
             </button>
             <h2 className="text-xl font-bold">Studio Mode</h2>
             <button 
                onClick={() => setCurrentStep('export')}
                className="bg-green-600 hover:bg-green-500 text-white px-6 py-2 rounded-lg font-bold flex items-center gap-2 transition-all shadow-lg hover:shadow-green-500/20"
             >
                Next: Export <ChevronRight className="w-4 h-4" />
             </button>
        </div>

        <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 gap-8 min-h-0">
            {/* Visualizer Preview (Main) */}
            <div className="lg:col-span-2 flex flex-col gap-4">
                <div className="relative aspect-video bg-black rounded-xl overflow-hidden shadow-2xl border border-slate-800">
                    <VisualizerCanvas
                        ref={visualizerRef}
                        lyrics={parsedLyrics}
                        currentTime={currentTime}
                        backgroundImage={backgroundImage}
                        analyser={analyser}
                        width={1280}
                        height={720}
                        isPlaying={isPlaying}
                    />
                </div>
                {/* Playback Controls */}
                <div className="bg-slate-900/50 p-4 rounded-xl border border-slate-800 flex items-center gap-4">
                    <button
                        onClick={togglePlay}
                        className="w-10 h-10 flex items-center justify-center bg-indigo-600 hover:bg-indigo-500 rounded-full text-white shadow-lg transition-all"
                    >
                        {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-1" />}
                    </button>
                    <input
                        type="range"
                        min="0"
                        max={duration || 100}
                        value={currentTime}
                        onChange={handleSeek}
                        className="flex-1 h-2 bg-slate-700 rounded-lg cursor-pointer accent-indigo-500"
                    />
                    <span className="text-xs font-mono text-slate-400 w-12 text-right">{formatTime(currentTime)}</span>
                </div>
            </div>

            {/* Quick Edits Panel */}
            <div className="flex flex-col gap-4 min-h-0 overflow-y-auto pr-2">
                
                {/* Lyrics Quick Edit */}
                <div className="bg-slate-900 rounded-xl border border-slate-800 flex flex-col flex-1 min-h-[200px]">
                    <div className="p-4 border-b border-slate-800 flex justify-between items-center">
                        <h3 className="font-semibold flex items-center gap-2"><Edit3 className="w-4 h-4 text-indigo-400"/> Lyrics</h3>
                        <span className="text-xs text-slate-500">Edit below if needed</span>
                    </div>
                    <textarea
                        className="flex-1 bg-transparent p-4 text-sm font-mono text-slate-300 resize-none outline-none scrollbar-hide"
                        value={lrcContent}
                        onChange={(e) => setLrcContent(e.target.value)}
                    />
                </div>

                {/* BG Quick Regenerate */}
                <div className="bg-slate-900 p-4 rounded-xl border border-slate-800">
                     <h3 className="font-semibold flex items-center gap-2 mb-3"><Sparkles className="w-4 h-4 text-purple-400"/> Background</h3>
                     <button 
                        onClick={() => processAudio(audioFile!)}
                        className="w-full py-2 bg-slate-800 hover:bg-slate-700 rounded-lg text-sm flex items-center justify-center gap-2 transition-colors"
                     >
                        <RefreshCw className="w-3 h-3" /> Regenerate All
                     </button>
                </div>
            </div>
        </div>
    </div>
  );

  // 4. Export Step
  const renderExport = () => (
     <div className="flex flex-col items-center justify-center h-full animate-in fade-in zoom-in-95 duration-500">
        <div className="w-full max-w-4xl flex flex-col gap-6">
            <div className="flex items-center justify-between mb-4">
                 <button onClick={() => setCurrentStep('studio')} className="text-slate-400 hover:text-white flex items-center gap-2">
                    <ArrowLeft className="w-4 h-4" /> Back to Studio
                 </button>
                 <h2 className="text-2xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-green-400 to-emerald-400">
                    {recorderState === RecorderState.RECORDING ? 'Recording in Progress...' : 'Ready to Export'}
                 </h2>
                 <div className="w-24"></div> {/* Spacer */}
            </div>

            <div className="relative aspect-video bg-black rounded-2xl overflow-hidden shadow-[0_0_50px_-12px_rgba(99,102,241,0.25)] border border-slate-700 ring-4 ring-slate-900">
                <VisualizerCanvas
                    ref={visualizerRef}
                    lyrics={parsedLyrics}
                    currentTime={currentTime}
                    backgroundImage={backgroundImage}
                    analyser={analyser}
                    width={1280}
                    height={720}
                    isPlaying={isPlaying}
                />
                {recorderState === RecorderState.RECORDING && (
                    <div className="absolute top-6 right-6 flex items-center gap-2 bg-red-600 text-white px-4 py-2 rounded-full font-bold animate-pulse shadow-xl">
                        <div className="w-3 h-3 bg-white rounded-full" />
                        REC
                    </div>
                )}
            </div>

            <div className="flex justify-center mt-4">
                {recorderState === RecorderState.IDLE || recorderState === RecorderState.COMPLETED ? (
                    <button
                        onClick={startRecording}
                        className="group relative flex items-center gap-4 bg-white text-slate-900 px-8 py-4 rounded-full font-bold text-lg hover:scale-105 transition-all shadow-[0_0_40px_-10px_rgba(255,255,255,0.3)]"
                    >
                        <div className="w-10 h-10 rounded-full bg-red-600 border-4 border-slate-200 group-hover:bg-red-500 transition-colors" />
                        Start Recording
                    </button>
                ) : (
                    <button
                        className="bg-slate-800 text-slate-400 px-8 py-4 rounded-full font-bold text-lg cursor-not-allowed flex items-center gap-3"
                        disabled
                    >
                        <Loader2 className="w-5 h-5 animate-spin" /> Recording... Wait for end
                    </button>
                )}
            </div>
            
            {recorderState === RecorderState.COMPLETED && (
                <p className="text-center text-green-400 mt-2 animate-in fade-in slide-in-from-bottom-2">
                    Video downloaded! Check your downloads folder.
                </p>
            )}
        </div>
     </div>
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-8 flex flex-col">
        {/* Hidden Audio Element (Global) */}
        <audio 
            ref={audioRef} 
            src={audioSrc || undefined} 
            crossOrigin="anonymous" 
        />
        
        {/* Error Toast */}
        {errorMsg && (
            <div className="fixed top-4 right-4 z-50 bg-red-500/90 text-white px-6 py-4 rounded-xl shadow-2xl flex items-center gap-3 animate-in fade-in slide-in-from-top-4">
                <AlertCircle className="w-6 h-6" />
                <p>{errorMsg}</p>
                <button onClick={() => setErrorMsg(null)} className="ml-auto hover:bg-white/20 p-1 rounded">
                    <AlertCircle className="w-4 h-4" /> 
                </button>
            </div>
        )}

        {/* Main Content Area */}
        <main className="flex-1 container mx-auto h-[calc(100vh-4rem)]">
            {currentStep === 'upload' && renderUpload()}
            {currentStep === 'processing' && renderProcessing()}
            {currentStep === 'studio' && renderStudio()}
            {currentStep === 'export' && renderExport()}
        </main>
        
        {/* Step Indicator (Bottom) */}
        <div className="fixed bottom-0 left-0 w-full p-4 flex justify-center pointer-events-none">
            <div className="bg-slate-900/80 backdrop-blur-md px-6 py-2 rounded-full border border-slate-800 flex gap-4 pointer-events-auto">
                {(['upload', 'processing', 'studio', 'export'] as Step[]).map((step, idx) => (
                    <div 
                        key={step}
                        className={`w-2 h-2 rounded-full transition-all duration-500 ${
                            currentStep === step ? 'bg-indigo-500 w-8' : 
                            (['upload', 'processing', 'studio', 'export'].indexOf(currentStep) > idx) ? 'bg-indigo-900' : 'bg-slate-800'
                        }`}
                    />
                ))}
            </div>
        </div>
    </div>
  );
};

export default App;
