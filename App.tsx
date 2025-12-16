import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Play, Pause, Download, Wand2, Music, Type, Video, AlertCircle } from 'lucide-react';
import VisualizerCanvas, { VisualizerHandle } from './components/VisualizerCanvas';
import { parseLrc, formatTime } from './utils/lrcParser';
import { LyricLine, RecorderState } from './types';
import { generateBackgroundImage, generateLrcFromText } from './services/geminiService';

// Default sample lyrics
const DEFAULT_LRC = `[00:04.00] Welcome to KaraokeGenie
[00:08.00] Load an audio file to start
[00:12.00] Paste your LRC lyrics here
[00:16.00] Or use AI to generate a vibe
[00:20.00] Then record your video!
`;

const App: React.FC = () => {
  // --- State ---
  const [audioSrc, setAudioSrc] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [lrcContent, setLrcContent] = useState(DEFAULT_LRC);
  const [parsedLyrics, setParsedLyrics] = useState<LyricLine[]>(parseLrc(DEFAULT_LRC));
  const [backgroundImage, setBackgroundImage] = useState<string | null>(null);
  const [bgPrompt, setBgPrompt] = useState("");
  const [isGeneratingImg, setIsGeneratingImg] = useState(false);
  const [recorderState, setRecorderState] = useState<RecorderState>(RecorderState.IDLE);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // --- Refs ---
  const audioRef = useRef<HTMLAudioElement>(null);
  const visualizerRef = useRef<VisualizerHandle>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const destRef = useRef<MediaStreamAudioDestinationNode | null>(null);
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

  // --- Audio Handling ---
  const handleAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const url = URL.createObjectURL(file);
      setAudioSrc(url);
      setCurrentTime(0);
      setIsPlaying(false);
    }
  };

  const togglePlay = () => {
    if (!audioRef.current) return;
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

  // --- AI Features ---
  const handleGenerateImage = async () => {
    if (!bgPrompt) return;
    setIsGeneratingImg(true);
    setErrorMsg(null);
    try {
      const b64 = await generateBackgroundImage(bgPrompt);
      setBackgroundImage(b64);
    } catch (err: any) {
      setErrorMsg("Failed to generate image. Check your API key.");
      console.error(err);
    } finally {
      setIsGeneratingImg(false);
    }
  };

  const handleSmartFormat = async () => {
     if (!audioRef.current) {
         setErrorMsg("Please load audio first to estimate duration.");
         return;
     }
     setIsGeneratingImg(true); // Reuse loading state
     try {
         const newLrc = await generateLrcFromText(lrcContent, audioRef.current.duration || 180);
         setLrcContent(newLrc);
     } catch (err) {
         setErrorMsg("Failed to format lyrics.");
     } finally {
         setIsGeneratingImg(false);
     }
  };

  // --- Recording Logic ---
  const startRecording = async () => {
    if (!audioRef.current || !visualizerRef.current) return;
    
    setErrorMsg(null);
    setRecorderState(RecorderState.RECORDING);

    try {
      const canvas = visualizerRef.current.getCanvas();
      if (!canvas) throw new Error("Canvas not found");

      // 1. Setup Audio Context if not exists
      if (!audioContextRef.current) {
        const Ctx = window.AudioContext || (window as any).webkitAudioContext;
        audioContextRef.current = new Ctx();
      }
      const ctx = audioContextRef.current;

      // 2. Create Source Node (only once)
      if (!sourceNodeRef.current) {
        sourceNodeRef.current = ctx.createMediaElementSource(audioRef.current);
      }

      // 3. Create Destination for Recorder
      if (!destRef.current) {
        destRef.current = ctx.createMediaStreamDestination();
        // Connect source to BOTH destination (recording) and speakers
        sourceNodeRef.current.connect(destRef.current);
        sourceNodeRef.current.connect(ctx.destination);
      }
      
      // Resume context if suspended
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      // 4. Capture Canvas Stream
      const canvasStream = canvas.captureStream(30); // 30 FPS
      const audioTrack = destRef.current.stream.getAudioTracks()[0];
      
      if (audioTrack) {
        canvasStream.addTrack(audioTrack);
      } else {
        console.warn("No audio track found for recording");
      }

      // 5. Setup Recorder
      const recorder = new MediaRecorder(canvasStream, {
        mimeType: 'video/webm;codecs=vp9'
      });
      
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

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

      // 6. Start Process
      audioRef.current.currentTime = 0;
      setCurrentTime(0);
      recorder.start();
      audioRef.current.play();
      setIsPlaying(true);

    } catch (err: any) {
      console.error(err);
      setErrorMsg("Recording failed: " + err.message);
      setRecorderState(RecorderState.IDLE);
    }
  };

  const finishRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
      if (audioRef.current) {
        audioRef.current.pause();
        setIsPlaying(false);
      }
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col p-4 md:p-8">
      
      <header className="mb-8 flex flex-col md:flex-row justify-between items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold bg-gradient-to-r from-indigo-400 to-purple-400 bg-clip-text text-transparent">
            KaraokeGenie
          </h1>
          <p className="text-slate-400 text-sm">AI-Powered Visualizer & Video Maker</p>
        </div>
        
        <div className="flex items-center gap-2">
            {/* Hidden Audio Element */}
            <audio ref={audioRef} src={audioSrc || undefined} crossOrigin="anonymous" />
            
             <button
              onClick={() => document.getElementById('audio-upload')?.click()}
              className="flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-700 rounded-lg text-sm font-medium transition-colors"
            >
              <Music className="w-4 h-4" />
              {audioSrc ? 'Change Song' : 'Upload Song'}
            </button>
            <input
              id="audio-upload"
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={handleAudioUpload}
            />
        </div>
      </header>

      <main className="flex-1 grid grid-cols-1 lg:grid-cols-3 gap-8">
        
        {/* Left Column: Visualizer */}
        <div className="lg:col-span-2 flex flex-col gap-4">
          <div className="relative w-full aspect-video bg-black rounded-xl overflow-hidden shadow-2xl border border-slate-800 ring-1 ring-white/10">
            <VisualizerCanvas
              ref={visualizerRef}
              lyrics={parsedLyrics}
              currentTime={currentTime}
              backgroundImage={backgroundImage}
              width={1280}
              height={720}
              isPlaying={isPlaying}
            />
            
            {/* Overlay Controls if needed, or simple status */}
            {recorderState === RecorderState.RECORDING && (
              <div className="absolute top-4 right-4 flex items-center gap-2 bg-red-500/90 text-white px-3 py-1 rounded-full text-xs font-bold animate-pulse">
                <div className="w-2 h-2 bg-white rounded-full" />
                RECORDING
              </div>
            )}
          </div>

          {/* Transport Controls */}
          <div className="bg-slate-900/50 p-4 rounded-xl border border-slate-800 flex flex-col gap-4">
            <div className="flex items-center gap-4">
                <button
                    onClick={togglePlay}
                    disabled={!audioSrc || recorderState === RecorderState.RECORDING}
                    className="w-12 h-12 flex items-center justify-center bg-indigo-600 hover:bg-indigo-500 rounded-full text-white shadow-lg disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                >
                    {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-1" />}
                </button>
                
                <div className="flex-1 flex flex-col gap-1">
                    <input
                        type="range"
                        min="0"
                        max={duration || 100}
                        value={currentTime}
                        onChange={handleSeek}
                        disabled={!audioSrc || recorderState === RecorderState.RECORDING}
                        className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-indigo-500"
                    />
                    <div className="flex justify-between text-xs text-slate-400 font-mono">
                        <span>{formatTime(currentTime)}</span>
                        <span>{formatTime(duration)}</span>
                    </div>
                </div>
            </div>

            <div className="flex justify-between items-center border-t border-slate-800 pt-4">
                 <div className="text-sm text-slate-500">
                    {recorderState === RecorderState.RECORDING 
                        ? "Recording in progress... Let the song finish." 
                        : "Ready to visualize"}
                 </div>
                 
                 <button
                    onClick={startRecording}
                    disabled={!audioSrc || recorderState !== RecorderState.IDLE}
                    className={`flex items-center gap-2 px-6 py-2 rounded-lg font-bold shadow-lg transition-all ${
                        recorderState === RecorderState.IDLE 
                        ? 'bg-gradient-to-r from-pink-600 to-rose-600 hover:from-pink-500 hover:to-rose-500 text-white' 
                        : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                    }`}
                 >
                    {recorderState === RecorderState.RECORDING ? (
                        <>Recording...</>
                    ) : (
                        <>
                           <Video className="w-4 h-4" />
                           Export Video
                        </>
                    )}
                 </button>
            </div>
          </div>
        </div>

        {/* Right Column: Editors & AI */}
        <div className="flex flex-col gap-6">
            
            {/* Image Gen */}
            <div className="bg-slate-900 p-6 rounded-xl border border-slate-800">
                <div className="flex items-center gap-2 mb-4 text-indigo-400">
                    <Wand2 className="w-5 h-5" />
                    <h2 className="font-semibold">AI Background</h2>
                </div>
                <div className="flex gap-2">
                    <input 
                        type="text" 
                        placeholder="Describe the vibe (e.g. 'neon rainy city')"
                        className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                        value={bgPrompt}
                        onChange={(e) => setBgPrompt(e.target.value)}
                    />
                    <button 
                        onClick={handleGenerateImage}
                        disabled={isGeneratingImg || !bgPrompt}
                        className="bg-slate-800 hover:bg-slate-700 p-2 rounded-lg disabled:opacity-50"
                    >
                        {isGeneratingImg ? (
                            <div className="w-5 h-5 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
                        ) : (
                            <Wand2 className="w-5 h-5" />
                        )}
                    </button>
                </div>
            </div>

            {/* Lyrics Editor */}
            <div className="flex-1 bg-slate-900 p-6 rounded-xl border border-slate-800 flex flex-col min-h-[400px]">
                <div className="flex justify-between items-center mb-4">
                     <div className="flex items-center gap-2 text-indigo-400">
                        <Type className="w-5 h-5" />
                        <h2 className="font-semibold">Lyrics (LRC)</h2>
                    </div>
                    <button 
                        onClick={handleSmartFormat}
                        disabled={isGeneratingImg || !audioSrc}
                        className="text-xs text-indigo-300 hover:text-indigo-200 underline disabled:opacity-50"
                        title="AI will try to format raw text to LRC"
                    >
                        Auto-Format
                    </button>
                </div>
                
                <textarea
                    className="flex-1 bg-slate-950 border border-slate-700 rounded-lg p-4 font-mono text-sm leading-relaxed text-slate-300 focus:ring-2 focus:ring-indigo-500 outline-none resize-none scrollbar-hide"
                    value={lrcContent}
                    onChange={(e) => setLrcContent(e.target.value)}
                    placeholder="[00:12.50] Lyric line goes here..."
                />
                <p className="text-xs text-slate-500 mt-2">
                    Format: [mm:ss.xx] Text. Paste raw text and click 'Auto-Format' for AI help.
                </p>
            </div>
            
            {errorMsg && (
                <div className="bg-red-500/10 border border-red-500/50 text-red-400 p-4 rounded-lg flex items-start gap-3 text-sm">
                    <AlertCircle className="w-5 h-5 shrink-0" />
                    <p>{errorMsg}</p>
                </div>
            )}
        </div>

      </main>
    </div>
  );
};

export default App;
