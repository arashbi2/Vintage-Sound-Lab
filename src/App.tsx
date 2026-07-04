import React, { useState, useEffect, useRef } from 'react';
import { 
  Upload, Play, Pause, Download, Radio, Phone, Disc, 
  Volume2, VolumeX, FileAudio, AlertCircle, RefreshCw, 
  Music, Sliders, CheckCircle2, RotateCcw
} from 'lucide-react';

// WAV Header Helper
function writeString(view: DataView, offset: number, string: string) {
  for (let i = 0; i < string.length; i++) {
    view.setUint8(offset + i, string.charCodeAt(i));
  }
}

// Convert AudioBuffer to 16-bit Lossless PCM WAV format
function audioBufferToWav(buffer: AudioBuffer): Blob {
  const numOfChan = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const format = 1; // PCM
  const bitDepth = 16;
  
  let result;
  if (numOfChan === 2) {
    // Interleave stereo channels
    const lData = buffer.getChannelData(0);
    const rData = buffer.getChannelData(1);
    result = new Float32Array(lData.length * 2);
    for (let i = 0; i < lData.length; i++) {
      result[i * 2] = lData[i];
      result[i * 2 + 1] = rData[i];
    }
  } else {
    result = buffer.getChannelData(0);
  }

  const bufferLength = result.length * 2; // 16-bit PCM = 2 bytes per sample
  const arrayBuffer = new ArrayBuffer(44 + bufferLength);
  const view = new DataView(arrayBuffer);

  /* RIFF identifier */
  writeString(view, 0, 'RIFF');
  /* file length */
  view.setUint32(4, 36 + bufferLength, true);
  /* RIFF type */
  writeString(view, 8, 'WAVE');
  /* format chunk identifier */
  writeString(view, 12, 'fmt ');
  /* format chunk length */
  view.setUint32(16, 16, true);
  /* sample format (raw) */
  view.setUint16(20, format, true);
  /* channel count */
  view.setUint16(22, numOfChan, true);
  /* sample rate */
  view.setUint32(24, sampleRate, true);
  /* byte rate (sample rate * block align) */
  view.setUint32(28, sampleRate * numOfChan * (bitDepth / 8), true);
  /* block align (channel count * bytes per sample) */
  view.setUint16(32, numOfChan * (bitDepth / 8), true);
  /* bits per sample */
  view.setUint16(34, bitDepth, true);
  /* data chunk identifier */
  writeString(view, 36, 'data');
  /* data chunk length */
  view.setUint32(40, bufferLength, true);

  // Write PCM audio data
  let offset = 44;
  for (let i = 0; i < result.length; i++) {
    let sample = Math.max(-1, Math.min(1, result[i]));
    sample = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    view.setInt16(offset, sample, true);
    offset += 2;
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

// Noise generators & Reverb synthetic impulse responses (Context-independent logic)
function createVintageHissBuffer(context: BaseAudioContext, duration: number = 3): AudioBuffer {
  const sampleRate = context.sampleRate;
  const length = sampleRate * duration;
  const buffer = context.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    // Pink noise filter approximation (Paul Kellet's method)
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;

    // Blend of warm pink noise and gentle high hiss
    data[i] = pink * 0.12 + white * 0.04;
  }
  return buffer;
}

function createVinylCrackleBuffer(context: BaseAudioContext, duration: number = 4): AudioBuffer {
  const sampleRate = context.sampleRate;
  const length = sampleRate * duration;
  const buffer = context.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  // Surface rumble lowpass noise
  let rumble = 0;
  for (let i = 0; i < length; i++) {
    const r = Math.random() * 2 - 1;
    rumble = 0.985 * rumble + 0.015 * r;
    data[i] = rumble * 0.012; 
  }

  // Random clicks and pops
  const numClicks = duration * 14; 
  for (let p = 0; p < numClicks; p++) {
    const pos = Math.floor(Math.random() * length);
    const amp = 0.15 + Math.random() * 0.35;
    const pLength = Math.floor(sampleRate * (0.0015 + Math.random() * 0.0025)); // 1.5ms to 4ms
    const polarity = Math.random() > 0.5 ? 1 : -1;

    for (let i = 0; i < pLength; i++) {
      if (pos + i < length) {
        const t = i / pLength;
        const decay = Math.exp(-t * 5);
        data[pos + i] += polarity * amp * decay;
      }
    }
  }
  return buffer;
}

function createImpulseResponseBuffer(context: BaseAudioContext, duration: number = 1.2, decay: number = 4.5, isCabinet: boolean = false): AudioBuffer {
  const sampleRate = context.sampleRate;
  const length = sampleRate * duration;
  const buffer = context.createBuffer(2, length, sampleRate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  let lpL = 0;
  let lpR = 0;

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const env = Math.exp(-t * decay);
    let nL = Math.random() * 2 - 1;
    let nR = Math.random() * 2 - 1;

    if (isCabinet) {
      // Direct muffled box resonance
      lpL = 0.82 * lpL + 0.18 * nL;
      lpR = 0.82 * lpR + 0.18 * nR;
      nL = lpL;
      nR = lpR;
    }

    left[i] = nL * env;
    right[i] = nR * env;
  }
  return buffer;
}

function makeSaturationCurve(drive: number): Float32Array {
  const k = drive * 35; // 0 to 35 coefficient
  const n_samples = 44100;
  const curve = new Float32Array(n_samples);
  for (let i = 0; i < n_samples; ++i) {
    const x = (i * 2) / n_samples - 1;
    if (k === 0) {
      curve[i] = x;
    } else {
      // Smooth non-linear vacuum tube style saturation
      curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
    }
  }
  return curve;
}

// Types and Configs
interface AudioGraphParams {
  lowCut: number;
  highCut: number;
  bandpassFreq: number;
  bandpassQ: number;
  bandpassEnabled: boolean;
  distortion: number;
  hissVolume: number;
  crackleVolume: number;
  wowFlutter: number;
  reverbDepth: number;
  reverbSize: 'small' | 'medium' | 'large';
  outputGain: number;
}

interface AudioGraph {
  sourceNode: AudioBufferSourceNode;
  gainNode: GainNode;
  highpassNode: BiquadFilterNode;
  lowpassNode: BiquadFilterNode;
  bandpassNode: BiquadFilterNode;
  shaperNode: WaveShaperNode;
  delayNode: DelayNode;
  lfoNode: OscillatorNode;
  lfoGainNode: GainNode;
  reverbNode: ConvolverNode;
  reverbDryGain: GainNode;
  reverbWetGain: GainNode;
  hissSourceNode: AudioBufferSourceNode;
  hissGainNode: GainNode;
  crackleSourceNode: AudioBufferSourceNode;
  crackleGainNode: GainNode;
  analyserNode: AnalyserNode;
  compressorNode: DynamicsCompressorNode;
  outputGainNode: GainNode;
}

// Standardised factory to construct matching Web Audio Node Graphs (Live and Offline)
function buildAudioGraph(
  context: BaseAudioContext,
  audioBuffer: AudioBuffer,
  params: AudioGraphParams,
  hissBuffer: AudioBuffer,
  crackleBuffer: AudioBuffer,
  reverbSmall: AudioBuffer,
  reverbMedium: AudioBuffer,
  reverbLarge: AudioBuffer
): AudioGraph {
  const sourceNode = context.createBufferSource();
  sourceNode.buffer = audioBuffer;

  const gainNode = context.createGain();
  gainNode.gain.value = 0.95;

  const highpassNode = context.createBiquadFilter();
  highpassNode.type = 'highpass';
  highpassNode.frequency.value = params.lowCut;

  const lowpassNode = context.createBiquadFilter();
  lowpassNode.type = 'lowpass';
  lowpassNode.frequency.value = params.highCut;

  const bandpassNode = context.createBiquadFilter();
  bandpassNode.type = params.bandpassEnabled ? 'bandpass' : 'allpass';
  bandpassNode.frequency.value = params.bandpassFreq;
  bandpassNode.Q.value = params.bandpassQ;

  const shaperNode = context.createWaveShaper();
  shaperNode.curve = makeSaturationCurve(params.distortion / 100);
  shaperNode.oversample = '4x';

  // LFO Pitch Wobble
  const delayNode = context.createDelay(0.1);
  delayNode.delayTime.value = 0.004;

  const lfoNode = context.createOscillator();
  lfoNode.type = 'sine';
  lfoNode.frequency.value = 3.2; // 3.2 Hz tape speed variance

  const lfoGainNode = context.createGain();
  lfoGainNode.gain.value = (params.wowFlutter / 100) * 0.0016; // Up to 1.6ms modulation

  lfoNode.connect(lfoGainNode);
  lfoGainNode.connect(delayNode.delayTime);

  // Convolver Reverb
  const reverbNode = context.createConvolver();
  if (params.reverbSize === 'small') {
    reverbNode.buffer = reverbSmall;
  } else if (params.reverbSize === 'medium') {
    reverbNode.buffer = reverbMedium;
  } else {
    reverbNode.buffer = reverbLarge;
  }

  const reverbDryGain = context.createGain();
  const reverbWetGain = context.createGain();
  const wetRatio = params.reverbDepth / 100;
  reverbDryGain.gain.value = 1.0 - wetRatio * 0.35;
  reverbWetGain.gain.value = wetRatio * 0.65;

  // Background Atmosphere Noise Sources
  const hissSourceNode = context.createBufferSource();
  hissSourceNode.buffer = hissBuffer;
  hissSourceNode.loop = true;

  const hissGainNode = context.createGain();
  hissGainNode.gain.value = (params.hissVolume / 100) * 0.14;

  const crackleSourceNode = context.createBufferSource();
  crackleSourceNode.buffer = crackleBuffer;
  crackleSourceNode.loop = true;

  const crackleGainNode = context.createGain();
  crackleGainNode.gain.value = (params.crackleVolume / 100) * 0.38;

  // Visualizer Analyser
  const analyserNode = context.createAnalyser();
  analyserNode.fftSize = 512;

  // Radio transmitter gluing dynamics compressor
  const compressorNode = context.createDynamicsCompressor();
  compressorNode.threshold.value = -14;
  compressorNode.knee.value = 10;
  compressorNode.ratio.value = 4.0;
  compressorNode.attack.value = 0.008;
  compressorNode.release.value = 0.12;

  const outputGainNode = context.createGain();
  outputGainNode.gain.value = params.outputGain / 100;

  // Wiring Graph
  sourceNode.connect(gainNode);
  gainNode.connect(highpassNode);
  highpassNode.connect(lowpassNode);
  lowpassNode.connect(bandpassNode);
  bandpassNode.connect(shaperNode);
  shaperNode.connect(delayNode);

  // Dry & Wet paths
  delayNode.connect(reverbDryGain);
  delayNode.connect(reverbNode);
  reverbNode.connect(reverbWetGain);

  reverbDryGain.connect(analyserNode);
  reverbWetGain.connect(analyserNode);

  // Mixer injection for atmosphere
  hissSourceNode.connect(hissGainNode);
  hissGainNode.connect(analyserNode);

  crackleSourceNode.connect(crackleGainNode);
  crackleGainNode.connect(analyserNode);

  analyserNode.connect(compressorNode);
  compressorNode.connect(outputGainNode);
  outputGainNode.connect(context.destination);

  return {
    sourceNode,
    gainNode,
    highpassNode,
    lowpassNode,
    bandpassNode,
    shaperNode,
    delayNode,
    lfoNode,
    lfoGainNode,
    reverbNode,
    reverbDryGain,
    reverbWetGain,
    hissSourceNode,
    hissGainNode,
    crackleSourceNode,
    crackleGainNode,
    analyserNode,
    compressorNode,
    outputGainNode,
  };
}

export default function App() {
  // File state
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [isDecoding, setIsDecoding] = useState<boolean>(false);
  const [decodeError, setDecodeError] = useState<string | null>(null);

  // Playback state
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [preset, setPreset] = useState<'radio' | 'telephone' | 'gramophone' | 'custom'>('radio');

  // Sliders state
  const [lowCut, setLowCut] = useState<number>(220); // HPF
  const [highCut, setHighCut] = useState<number>(3800); // LPF
  const [bandpassFreq, setBandpassFreq] = useState<number>(1500); // BPF
  const [bandpassQ, setBandpassQ] = useState<number>(1.8);
  const [bandpassEnabled, setBandpassEnabled] = useState<boolean>(true);
  const [distortion, setDistortion] = useState<number>(35); // Tube warmth drive
  const [hissVolume, setHissVolume] = useState<number>(22); // Static hiss
  const [crackleVolume, setCrackleVolume] = useState<number>(14); // Vinyl pops
  const [wowFlutter, setWowFlutter] = useState<number>(28); // LFO wow
  const [reverbDepth, setReverbDepth] = useState<number>(16); // Wet depth
  const [reverbSize, setReverbSize] = useState<'small' | 'medium' | 'large'>('small');
  const [outputGain, setOutputGain] = useState<number>(85); // Output volume

  // Offline compilation state
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [processedAudioUrl, setProcessedAudioUrl] = useState<string | null>(null);
  const [processedBlob, setProcessedBlob] = useState<Blob | null>(null);
  const [processedName, setProcessedName] = useState<string>('');

  // Processed player local states
  const [isProcessedPlaying, setIsProcessedPlaying] = useState<boolean>(false);
  const [processedCurrentTime, setProcessedCurrentTime] = useState<number>(0);
  const [processedDuration, setProcessedDuration] = useState<number>(0);

  // Audio Context references for real-time preview
  const audioCtxRef = useRef<AudioContext | null>(null);
  const liveGraphRef = useRef<AudioGraph | null>(null);
  
  const startTimeRef = useRef<number>(0);
  const pauseOffsetRef = useRef<number>(0);
  const progressIntervalRef = useRef<any>(null);

  // Common pre-generated buffers
  const hissBufferRef = useRef<AudioBuffer | null>(null);
  const crackleBufferRef = useRef<AudioBuffer | null>(null);
  const reverbSmallRef = useRef<AudioBuffer | null>(null);
  const reverbMediumRef = useRef<AudioBuffer | null>(null);
  const reverbLargeRef = useRef<AudioBuffer | null>(null);

  // Canvas visualizer and element refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const processedAudioRef = useRef<HTMLAudioElement | null>(null);
  const vuSmoothRef = useRef<number>(0);
  const animationFrameRef = useRef<number | null>(null);

  // Initialize live AudioContext safely
  const initAudioContext = () => {
    if (!audioCtxRef.current) {
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      audioCtxRef.current = new AudioCtxClass();
    }
  };

  // Drag and Drop files
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };
  const handleDragLeave = () => {
    setIsDragging(false);
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      loadSelectedFile(files[0]);
    }
  };

  // Load select input
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      loadSelectedFile(files[0]);
    }
  };

  // Decode array buffer from file
  const loadSelectedFile = async (file: File) => {
    // Basic file type check
    if (!file.type.startsWith('audio/')) {
      setDecodeError('Please select a valid audio file (MP3, WAV, M4A, OGG, etc.).');
      return;
    }

    setDecodeError(null);
    setIsDecoding(true);
    setAudioFile(file);
    setProcessedAudioUrl(null);
    setProcessedBlob(null);
    stopLivePlayback(false);

    try {
      initAudioContext();
      const ctx = audioCtxRef.current!;
      const arrayBuffer = await file.arrayBuffer();
      
      // Decodes audio data safely
      ctx.decodeAudioData(arrayBuffer, (decoded) => {
        setAudioBuffer(decoded);
        setDuration(decoded.duration);
        setIsDecoding(false);
      }, (err) => {
        console.error('Decoding error:', err);
        setDecodeError('Could not decode audio. The file format may be corrupted or unsupported.');
        setIsDecoding(false);
      });
    } catch (err: any) {
      console.error('File load failed:', err);
      setDecodeError('Failed to read file. Make sure your browser supports standard Web Audio.');
      setIsDecoding(false);
    }
  };

  // Real-time parameters syncing
  useEffect(() => {
    if (!liveGraphRef.current || !audioCtxRef.current) return;
    const ctx = audioCtxRef.current;
    const graph = liveGraphRef.current;
    const t = ctx.currentTime;

    graph.highpassNode.frequency.setTargetAtTime(lowCut, t, 0.04);
    graph.lowpassNode.frequency.setTargetAtTime(highCut, t, 0.04);
    graph.bandpassNode.frequency.setTargetAtTime(bandpassFreq, t, 0.04);
    graph.bandpassNode.Q.setTargetAtTime(bandpassQ, t, 0.04);
    graph.bandpassNode.type = bandpassEnabled ? 'bandpass' : 'allpass';
    
    // Saturation curves
    graph.shaperNode.curve = makeSaturationCurve(distortion / 100);

    // LFO Wow & Flutter modulation depth
    graph.lfoGainNode.gain.setTargetAtTime((wowFlutter / 100) * 0.0016, t, 0.04);

    // Atmospheric sounds gain
    graph.hissGainNode.gain.setTargetAtTime((hissVolume / 100) * 0.14, t, 0.04);
    graph.crackleGainNode.gain.setTargetAtTime((crackleVolume / 100) * 0.38, t, 0.04);

    // Reverb wet depth
    const wetRatio = reverbDepth / 100;
    graph.reverbDryGain.gain.setTargetAtTime(1.0 - wetRatio * 0.35, t, 0.04);
    graph.reverbWetGain.gain.setTargetAtTime(wetRatio * 0.65, t, 0.04);

    // Swap reverb impulse response buffers on size change
    if (reverbSize === 'small' && reverbSmallRef.current) {
      graph.reverbNode.buffer = reverbSmallRef.current;
    } else if (reverbSize === 'medium' && reverbMediumRef.current) {
      graph.reverbNode.buffer = reverbMediumRef.current;
    } else if (reverbSize === 'large' && reverbLargeRef.current) {
      graph.reverbNode.buffer = reverbLargeRef.current;
    }

    // Master volume gain
    graph.outputGainNode.gain.setTargetAtTime(outputGain / 100, t, 0.04);

  }, [lowCut, highCut, bandpassFreq, bandpassQ, bandpassEnabled, distortion, hissVolume, crackleVolume, wowFlutter, reverbDepth, reverbSize, outputGain]);

  // Live real-time audio playback controls
  const startLivePlayback = (startOffset: number) => {
    if (!audioCtxRef.current || !audioBuffer) return;
    const ctx = audioCtxRef.current;

    if (ctx.state === 'suspended') {
      ctx.resume();
    }

    // Stop current nodes
    stopLivePlayback(false);

    // Pre-generate loop noise buffers once on ctx to prevent lag spikes
    if (!hissBufferRef.current) hissBufferRef.current = createVintageHissBuffer(ctx);
    if (!crackleBufferRef.current) crackleBufferRef.current = createVinylCrackleBuffer(ctx);
    if (!reverbSmallRef.current) reverbSmallRef.current = createImpulseResponseBuffer(ctx, 0.6, 6.0, true);
    if (!reverbMediumRef.current) reverbMediumRef.current = createImpulseResponseBuffer(ctx, 1.2, 4.0, false);
    if (!reverbLargeRef.current) reverbLargeRef.current = createImpulseResponseBuffer(ctx, 2.3, 2.5, false);

    const graph = buildAudioGraph(
      ctx,
      audioBuffer,
      {
        lowCut,
        highCut,
        bandpassFreq,
        bandpassQ,
        bandpassEnabled,
        distortion,
        hissVolume,
        crackleVolume,
        wowFlutter,
        reverbDepth,
        reverbSize,
        outputGain,
      },
      hissBufferRef.current,
      crackleBufferRef.current,
      reverbSmallRef.current,
      reverbMediumRef.current,
      reverbLargeRef.current
    );

    liveGraphRef.current = graph;

    // Start playback buffers
    graph.sourceNode.start(0, startOffset);
    graph.hissSourceNode.start(0);
    graph.crackleSourceNode.start(0);
    graph.lfoNode.start(0);

    startTimeRef.current = ctx.currentTime;
    pauseOffsetRef.current = startOffset;
    setIsPlaying(true);

    // Progress updates
    progressIntervalRef.current = setInterval(() => {
      const elapsed = pauseOffsetRef.current + (ctx.currentTime - startTimeRef.current);
      if (elapsed >= audioBuffer.duration) {
        setIsPlaying(false);
        setCurrentTime(0);
        stopLivePlayback(false);
      } else {
        setCurrentTime(elapsed);
      }
    }, 100);

    // Natural end triggers
    graph.sourceNode.onended = () => {
      const elapsed = pauseOffsetRef.current + (ctx.currentTime - startTimeRef.current);
      if (elapsed >= audioBuffer.duration - 0.25) {
        setIsPlaying(false);
        setCurrentTime(0);
        stopLivePlayback(false);
      }
    };
  };

  const stopLivePlayback = (keepOffset: boolean = true) => {
    if (progressIntervalRef.current) {
      clearInterval(progressIntervalRef.current);
      progressIntervalRef.current = null;
    }

    const graph = liveGraphRef.current;
    const ctx = audioCtxRef.current;

    if (graph) {
      if (keepOffset && ctx && isPlaying) {
        pauseOffsetRef.current = Math.min(
          audioBuffer ? audioBuffer.duration : 0,
          pauseOffsetRef.current + (ctx.currentTime - startTimeRef.current)
        );
      }

      try { graph.sourceNode.stop(); } catch (e) {}
      try { graph.hissSourceNode.stop(); } catch (e) {}
      try { graph.crackleSourceNode.stop(); } catch (e) {}
      try { graph.lfoNode.stop(); } catch (e) {}

      // GC Disconnects
      try { graph.sourceNode.disconnect(); } catch (e) {}
      try { graph.hissSourceNode.disconnect(); } catch (e) {}
      try { graph.crackleSourceNode.disconnect(); } catch (e) {}
      try { graph.lfoNode.disconnect(); } catch (e) {}
      try { graph.lfoGainNode.disconnect(); } catch (e) {}
      try { graph.delayNode.disconnect(); } catch (e) {}
      try { graph.highpassNode.disconnect(); } catch (e) {}
      try { graph.lowpassNode.disconnect(); } catch (e) {}
      try { graph.bandpassNode.disconnect(); } catch (e) {}
      try { graph.shaperNode.disconnect(); } catch (e) {}
      try { graph.reverbDryGain.disconnect(); } catch (e) {}
      try { graph.reverbWetGain.disconnect(); } catch (e) {}
      try { graph.reverbNode.disconnect(); } catch (e) {}
      try { graph.analyserNode.disconnect(); } catch (e) {}
      try { graph.compressorNode.disconnect(); } catch (e) {}
      try { graph.outputGainNode.disconnect(); } catch (e) {}

      liveGraphRef.current = null;
    }

    if (!keepOffset) {
      pauseOffsetRef.current = 0;
      setCurrentTime(0);
    }
    setIsPlaying(false);
  };

  const togglePlayPreview = () => {
    if (!audioBuffer) return;
    if (isPlaying) {
      stopLivePlayback(true);
    } else {
      startLivePlayback(pauseOffsetRef.current);
    }
  };

  const handleSeek = (newTime: number) => {
    if (!audioBuffer) return;
    const clampedTime = Math.max(0, Math.min(audioBuffer.duration, newTime));
    pauseOffsetRef.current = clampedTime;
    setCurrentTime(clampedTime);
    if (isPlaying) {
      startLivePlayback(clampedTime);
    }
  };

  // Direct Preset configs
  const applyPreset = (presetName: 'radio' | 'telephone' | 'gramophone' | 'custom') => {
    setPreset(presetName);
    if (presetName === 'radio') {
      setLowCut(280);
      setHighCut(3400);
      setBandpassFreq(1400);
      setBandpassQ(1.5);
      setBandpassEnabled(true);
      setDistortion(38);
      setHissVolume(26);
      setCrackleVolume(10);
      setWowFlutter(24);
      setReverbDepth(18);
      setReverbSize('small');
    } else if (presetName === 'telephone') {
      setLowCut(400);
      setHighCut(2800);
      setBandpassFreq(1000);
      setBandpassQ(3.0);
      setBandpassEnabled(true);
      setDistortion(68);
      setHissVolume(14);
      setCrackleVolume(0);
      setWowFlutter(5);
      setReverbDepth(6);
      setReverbSize('small');
    } else if (presetName === 'gramophone') {
      setLowCut(180);
      setHighCut(5500);
      setBandpassFreq(1200);
      setBandpassQ(0.7);
      setBandpassEnabled(false);
      setDistortion(16);
      setHissVolume(18);
      setCrackleVolume(65);
      setWowFlutter(38);
      setReverbDepth(24);
      setReverbSize('medium');
    }
  };

  // Detect custom adjustment to update preset badge
  const triggerCustomChange = () => {
    if (preset !== 'custom') {
      setPreset('custom');
    }
  };

  // Compile Lossless WAV on OfflineAudioContext
  const handleCompileWav = async () => {
    if (!audioBuffer || !audioFile) return;

    // Pause live monitor if playing
    stopLivePlayback(true);
    setIsProcessing(true);

    try {
      const offlineCtx = new OfflineAudioContext(
        audioBuffer.numberOfChannels,
        audioBuffer.length,
        audioBuffer.sampleRate
      );

      // Programmatic synthesis on offline context (safe context isolation)
      const offHiss = createVintageHissBuffer(offlineCtx);
      const offCrackle = createVinylCrackleBuffer(offlineCtx);
      const offRevSmall = createImpulseResponseBuffer(offlineCtx, 0.6, 6.0, true);
      const offRevMed = createImpulseResponseBuffer(offlineCtx, 1.2, 4.0, false);
      const offRevLg = createImpulseResponseBuffer(offlineCtx, 2.3, 2.5, false);

      const offGraph = buildAudioGraph(
        offlineCtx,
        audioBuffer,
        {
          lowCut,
          highCut,
          bandpassFreq,
          bandpassQ,
          bandpassEnabled,
          distortion,
          hissVolume,
          crackleVolume,
          wowFlutter,
          reverbDepth,
          reverbSize,
          outputGain,
        },
        offHiss,
        offCrackle,
        offRevSmall,
        offRevMed,
        offRevLg
      );

      // Start triggers offline
      offGraph.sourceNode.start(0);
      offGraph.hissSourceNode.start(0);
      offGraph.crackleSourceNode.start(0);
      offGraph.lfoNode.start(0);

      const renderedBuffer = await offlineCtx.startRendering();
      const wav = audioBufferToWav(renderedBuffer);
      const url = URL.createObjectURL(wav);

      setProcessedBlob(wav);
      setProcessedAudioUrl(url);
      setProcessedName(`${audioFile.name.replace(/\.[^/.]+$/, '')}_vintage_retro.wav`);
      setIsProcessing(false);

      // Auto scroll down to the tape deck player section
      setTimeout(() => {
        const target = document.getElementById('vintage-tape-deck');
        if (target) {
          target.scrollIntoView({ behavior: 'smooth' });
        }
      }, 300);

    } catch (err) {
      console.error('Offline compile failed:', err);
      setIsProcessing(false);
      alert('High-fidelity audio compiling failed. Please check your browser audio compatibility.');
    }
  };

  // Canvas Oscilloscope and VU Meter renderloop
  useEffect(() => {
    const draw = () => {
      animationFrameRef.current = requestAnimationFrame(draw);

      if (!canvasRef.current) return;
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = canvas.width;
      const h = canvas.height;

      // Deep dark slate background
      ctx.fillStyle = '#0a0f1d';
      ctx.fillRect(0, 0, w, h);

      // Faint glowing radar grid
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.04)';
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 40) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y < h; y += 30) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      const activeGraph = liveGraphRef.current;
      const bufferLength = activeGraph ? activeGraph.analyserNode.frequencyBinCount : 256;
      const dataArray = new Uint8Array(bufferLength);

      if (activeGraph && isPlaying) {
        activeGraph.analyserNode.getByteTimeDomainData(dataArray);

        // Real-time RMS for VU needle
        let sum = 0;
        for (let i = 0; i < bufferLength; i++) {
          const val = (dataArray[i] - 128) / 128;
          sum += val * val;
        }
        const rms = Math.sqrt(sum / bufferLength);
        // Bouncing dampening needle
        vuSmoothRef.current = 0.65 * vuSmoothRef.current + 0.35 * rms;
      } else {
        // Idle noise oscillations
        for (let i = 0; i < bufferLength; i++) {
          dataArray[i] = 128 + Math.sin(i * 0.08) * 2;
        }
        vuSmoothRef.current = 0.02 * Math.sin(Date.now() * 0.003) + 0.02;
        if (vuSmoothRef.current < 0) vuSmoothRef.current = 0;
      }

      // Render Analog VU Dial on Left (w = 200)
      const vuX = 100;
      const vuY = 160;
      const vuRad = 85;

      // Draw dial arc
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(vuX, vuY, vuRad, Math.PI, 2 * Math.PI);
      ctx.stroke();

      // Colored range limits
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#10b981'; // Green zone
      ctx.beginPath();
      ctx.arc(vuX, vuY, vuRad - 12, Math.PI, Math.PI * 1.75);
      ctx.stroke();

      ctx.strokeStyle = '#f43f5e'; // Red zone
      ctx.beginPath();
      ctx.arc(vuX, vuY, vuRad - 12, Math.PI * 1.75, 2 * Math.PI);
      ctx.stroke();

      // Tick markers and DB levels
      ctx.fillStyle = '#64748b';
      ctx.font = '9px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const vuLabels = ['-20', '-10', '-5', '-2', '0', '+3'];
      const vuAngles = [Math.PI, Math.PI * 1.2, Math.PI * 1.4, Math.PI * 1.6, Math.PI * 1.8, Math.PI * 2.0];
      for (let i = 0; i < vuLabels.length; i++) {
        const angle = vuAngles[i];
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(vuX + (vuRad - 18) * c, vuY + (vuRad - 18) * s);
        ctx.lineTo(vuX + (vuRad - 10) * c, vuY + (vuRad - 10) * s);
        ctx.stroke();

        ctx.fillText(vuLabels[i], vuX + (vuRad - 28) * c, vuY + (vuRad - 28) * s);
      }

      // Title gauge text
      ctx.fillStyle = 'rgba(245, 158, 11, 0.7)';
      ctx.font = 'bold 9px monospace';
      ctx.fillText('ANALOG VU METER', vuX, vuY - 35);

      // Render needle sweep
      const needleAngle = Math.PI + Math.min(vuSmoothRef.current, 1.25) * Math.PI * 0.8;
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(vuX, vuY);
      ctx.lineTo(vuX + (vuRad - 6) * Math.cos(needleAngle), vuY + (vuRad - 6) * Math.sin(needleAngle));
      ctx.stroke();

      // Center Spindle pin
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.arc(vuX, vuY, 8, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();

      // Render CRT Oscilloscope Waveform on Right (w = remaining)
      const oscX = 220;
      const oscY = 15;
      const oscW = w - oscX - 15;
      const oscH = h - 30;

      // Box bezel
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2;
      ctx.fillStyle = 'rgba(9, 13, 26, 0.65)';
      ctx.fillRect(oscX, oscY, oscW, oscH);
      ctx.strokeRect(oscX, oscY, oscW, oscH);

      // Grid line axes
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(oscX, oscY + oscH / 2);
      ctx.lineTo(oscX + oscW, oscY + oscH / 2);
      ctx.moveTo(oscX + oscW / 2, oscY);
      ctx.lineTo(oscX + oscW / 2, oscY + oscH);
      ctx.stroke();

      // Trace line plot
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#f59e0b';
      ctx.shadowColor = '#d97706';
      ctx.shadowBlur = isPlaying ? 5 : 2;
      ctx.beginPath();

      const sliceW = oscW / dataArray.length;
      let pX = oscX;

      for (let i = 0; i < dataArray.length; i++) {
        const val = dataArray[i] / 128.0; // Normalized float
        const pY = oscY + (val * oscH) / 2;

        if (i === 0) {
          ctx.moveTo(pX, pY);
        } else {
          ctx.lineTo(pX, pY);
        }
        pX += sliceW;
      }
      ctx.stroke();
      ctx.shadowBlur = 0; // reset glow

      // Trace sweeping glare simulation
      ctx.fillStyle = 'rgba(255, 255, 255, 0.015)';
      ctx.beginPath();
      ctx.moveTo(oscX, oscY);
      ctx.lineTo(oscX + oscW, oscY);
      ctx.lineTo(oscX, oscY + oscH);
      ctx.fill();
    };

    draw();

    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, [isPlaying]);

  // Handle Processed Player HTML5 triggers
  const toggleProcessedPlay = () => {
    if (!processedAudioRef.current) return;
    if (isProcessedPlaying) {
      processedAudioRef.current.pause();
    } else {
      processedAudioRef.current.play();
    }
  };

  const handleProcessedTimeUpdate = () => {
    if (!processedAudioRef.current) return;
    setProcessedCurrentTime(processedAudioRef.current.currentTime);
  };

  const handleProcessedLoadedMetadata = () => {
    if (!processedAudioRef.current) return;
    setProcessedDuration(processedAudioRef.current.duration);
  };

  const handleProcessedEnded = () => {
    setIsProcessedPlaying(false);
    setProcessedCurrentTime(0);
  };

  const handleProcessedSeek = (newTime: number) => {
    if (!processedAudioRef.current) return;
    processedAudioRef.current.currentTime = newTime;
    setProcessedCurrentTime(newTime);
  };

  // Helper seconds format (00:00)
  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  // Clean up
  useEffect(() => {
    return () => {
      stopLivePlayback(false);
    };
  }, []);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans antialiased pb-20">
      {/* Visual Header */}
      <header id="app-header" className="border-b border-slate-900 bg-slate-950/80 backdrop-blur sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="bg-amber-500/10 p-2 rounded-lg border border-amber-500/20 text-amber-500">
              <Radio className="w-6 h-6 animate-pulse" />
            </div>
            <div>
              <h1 className="font-bold text-lg tracking-wider text-amber-500 font-mono">VINTAGE SOUND LAB</h1>
              <p className="text-xs text-slate-400">High-Fidelity Retro EQ & Radio Transmitter Physics Model</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden md:inline text-xs text-slate-500 font-mono px-2.5 py-1 rounded-full bg-slate-900 border border-slate-800">
              ⚡ Web Audio DSP Engine v2.0
            </span>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 mt-8 grid grid-cols-1 gap-8">
        
        {/* Top section: Upload Dropzone & Waveform state */}
        <section id="audio-input-deck" className="bg-slate-900/60 border border-slate-900 rounded-2xl p-6 backdrop-blur-sm shadow-xl">
          {!audioBuffer ? (
            <div 
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-all duration-300 ${
                isDragging 
                  ? 'border-amber-500 bg-amber-500/5 shadow-amber-500/10 scale-[0.99]' 
                  : 'border-slate-800 hover:border-slate-700 bg-slate-950/40 hover:bg-slate-950/60'
              }`}
            >
              <input 
                type="file" 
                ref={fileInputRef}
                onChange={handleFileChange}
                accept="audio/*" 
                className="hidden" 
              />
              <div className="bg-slate-900/80 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 border border-slate-800 shadow-md">
                {isDecoding ? (
                  <RefreshCw className="w-8 h-8 text-amber-500 animate-spin" />
                ) : (
                  <Upload className="w-8 h-8 text-slate-400" />
                )}
              </div>
              <h2 className="font-semibold text-lg text-slate-200 mb-1">
                {isDecoding ? 'Decoding Vintage Signals...' : 'Upload your Song / Audio file'}
              </h2>
              <p className="text-xs text-slate-400 max-w-md mx-auto mb-3">
                {isDecoding 
                  ? 'Analyzing frequency blocks and allocating memory buffers.' 
                  : 'Drag and drop your audio file here, or click to browse. Supports WAV, MP3, M4A, OGG, and FLAC.'}
              </p>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-900 border border-slate-800 text-[10px] text-slate-500 font-mono">
                <span>44.1kHz - 48kHz Stereo Support</span>
              </div>
            </div>
          ) : (
            <div className="flex flex-col md:flex-row items-center justify-between gap-6">
              <div className="flex items-center gap-4 w-full md:w-auto">
                <div className="bg-amber-500/10 p-3 rounded-xl border border-amber-500/25 text-amber-500 shrink-0">
                  <FileAudio className="w-8 h-8" />
                </div>
                <div className="overflow-hidden">
                  <h3 className="font-semibold text-slate-100 truncate max-w-xs md:max-w-md text-base">{audioFile?.name}</h3>
                  <div className="flex items-center gap-3 text-xs text-slate-400 font-mono mt-0.5">
                    <span>{((audioFile?.size || 0) / (1024 * 1024)).toFixed(2)} MB</span>
                    <span className="text-slate-600">•</span>
                    <span>{formatTime(duration)}</span>
                    <span className="text-slate-600">•</span>
                    <span className="text-emerald-500 bg-emerald-500/10 px-1.5 py-0.5 rounded text-[10px] uppercase font-bold">Loaded</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3 w-full md:w-auto shrink-0 justify-end">
                <button 
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full md:w-auto px-4 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-semibold hover:bg-slate-900 hover:border-slate-700 transition flex items-center justify-center gap-2 text-slate-300"
                >
                  <RefreshCw className="w-4 h-4" /> Load Different File
                </button>
                <input 
                  type="file" 
                  ref={fileInputRef}
                  onChange={handleFileChange}
                  accept="audio/*" 
                  className="hidden" 
                />
              </div>
            </div>
          )}

          {decodeError && (
            <div className="mt-4 p-3 bg-rose-500/10 border border-rose-500/20 text-rose-400 rounded-xl flex items-start gap-2.5 text-xs animate-fadeIn">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{decodeError}</span>
            </div>
          )}
        </section>

        {audioBuffer && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            
            {/* Left Console Deck - Visualizer & Presets (5 cols) */}
            <div className="lg:col-span-5 flex flex-col gap-6">
              
              {/* Retro Signal Monitor Panel */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-lg">
                <div className="flex items-center justify-between mb-3.5">
                  <span className="text-xs font-mono font-bold tracking-widest text-slate-400 uppercase flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping"></span>
                    CRT SIGNAL MONITOR
                  </span>
                  <span className="text-[10px] text-amber-500 font-mono px-2 py-0.5 rounded bg-amber-500/5 border border-amber-500/10">
                    {isPlaying ? 'MONITORING AC' : 'SWEEP AC LEVEL'}
                  </span>
                </div>
                
                {/* Visualizer Canvas */}
                <div className="bg-slate-950 rounded-xl overflow-hidden border border-slate-950 relative shadow-inner">
                  <canvas 
                    ref={canvasRef} 
                    width={500} 
                    height={190} 
                    className="w-full h-48 block"
                  />
                  {/* CRT Screen scanline reflection overlay */}
                  <div className="absolute inset-0 pointer-events-none bg-gradient-to-b from-transparent via-white/[0.01] to-black/20 mix-blend-overlay"></div>
                </div>
              </div>

              {/* Classic Vintage Presets Deck */}
              <div className="bg-slate-900/60 border border-slate-900 rounded-2xl p-5 backdrop-blur-sm shadow-md">
                <h3 className="text-xs font-mono font-bold tracking-widest text-slate-400 uppercase mb-4">VINTAGE PRESET SELECTOR</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  
                  {/* Preset 1940s Radio */}
                  <button 
                    onClick={() => applyPreset('radio')}
                    className={`p-4 rounded-xl border text-left transition-all relative ${
                      preset === 'radio'
                        ? 'bg-amber-500/10 border-amber-500 text-amber-400 shadow-md shadow-amber-500/5'
                        : 'bg-slate-950/40 border-slate-800 hover:border-slate-700 text-slate-300 hover:bg-slate-950/60'
                    }`}
                  >
                    <div className="flex items-center gap-3 mb-1.5">
                      <Radio className="w-5 h-5 text-amber-500" />
                      <span className="font-bold text-sm">1940s Tube Radio</span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-normal">Muffled cabinet warmth, gentle tube compression, surface radio static, AM wave drift.</p>
                  </button>

                  {/* Preset Telephone */}
                  <button 
                    onClick={() => applyPreset('telephone')}
                    className={`p-4 rounded-xl border text-left transition-all relative ${
                      preset === 'telephone'
                        ? 'bg-amber-500/10 border-amber-500 text-amber-400 shadow-md shadow-amber-500/5'
                        : 'bg-slate-950/40 border-slate-800 hover:border-slate-700 text-slate-300 hover:bg-slate-950/60'
                    }`}
                  >
                    <div className="flex items-center gap-3 mb-1.5">
                      <Phone className="w-5 h-5 text-amber-500" />
                      <span className="font-bold text-sm">1920s Telephone</span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-normal">Harsh bandpass filter, clipping saturation, carbon receiver distortion, booth resonance.</p>
                  </button>

                  {/* Preset Gramophone */}
                  <button 
                    onClick={() => applyPreset('gramophone')}
                    className={`p-4 rounded-xl border text-left transition-all relative ${
                      preset === 'gramophone'
                        ? 'bg-amber-500/10 border-amber-500 text-amber-400 shadow-md shadow-amber-500/5'
                        : 'bg-slate-950/40 border-slate-800 hover:border-slate-700 text-slate-300 hover:bg-slate-950/60'
                    }`}
                  >
                    <div className="flex items-center gap-3 mb-1.5">
                      <Disc className="w-5 h-5 text-amber-500" />
                      <span className="font-bold text-sm">Gramophone</span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-normal">Heavy vinyl crackles, acoustic brass horn reverb, warm lows, high surface scratch.</p>
                  </button>

                  {/* Custom Vintage Lab */}
                  <button 
                    onClick={() => applyPreset('custom')}
                    className={`p-4 rounded-xl border text-left transition-all relative ${
                      preset === 'custom'
                        ? 'bg-amber-500/10 border-amber-500 text-amber-400 shadow-md shadow-amber-500/5'
                        : 'bg-slate-950/40 border-slate-800 hover:border-slate-700 text-slate-300 hover:bg-slate-950/60'
                    }`}
                  >
                    <div className="flex items-center gap-3 mb-1.5">
                      <Sliders className="w-5 h-5 text-amber-500" />
                      <span className="font-bold text-sm">Vintage Lab (Custom)</span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-normal">Fully unlocked acoustic workbench. Fine-tune filter thresholds, delay modulations, and gains.</p>
                  </button>

                </div>
              </div>

            </div>

            {/* Right Control Panel Deck - Real-time acoustic sliders (7 cols) */}
            <div className="lg:col-span-7 bg-slate-900 border border-slate-850 rounded-2xl p-6 shadow-xl flex flex-col gap-6">
              
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="font-bold text-slate-200 flex items-center gap-2">
                  <Sliders className="w-5 h-5 text-amber-500" /> Vintage Acoustic Controls
                </h3>
                <span className="text-xs text-slate-400 font-mono">
                  Preset: <strong className="text-amber-500 uppercase">{preset}</strong>
                </span>
              </div>

              {/* Group 1: Filter EQ */}
              <div className="bg-slate-950/40 border border-slate-950 rounded-xl p-4 flex flex-col gap-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold text-amber-500">BANDWIDTH LIMITER & EQ</span>
                  <div className="flex items-center gap-2">
                    <label className="text-[10px] text-slate-400 font-mono cursor-pointer" htmlFor="bpf-toggle">ENABLE SQUAWK BANDPASS</label>
                    <input 
                      id="bpf-toggle"
                      type="checkbox" 
                      checked={bandpassEnabled}
                      onChange={(e) => {
                        setBandpassEnabled(e.target.checked);
                        triggerCustomChange();
                      }}
                      className="rounded border-slate-700 text-amber-500 focus:ring-amber-500 bg-slate-900 w-3.5 h-3.5"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Low Cut Highpass */}
                  <div>
                    <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-1.5">
                      <span htmlFor="lowcut-slider">Low Frequency Cut (HPF)</span>
                      <span className="text-slate-300">{lowCut} Hz</span>
                    </div>
                    <input 
                      id="lowcut-slider"
                      type="range" 
                      min="20" 
                      max="1200" 
                      value={lowCut}
                      onChange={(e) => {
                        setLowCut(Number(e.target.value));
                        triggerCustomChange();
                      }}
                      className="w-full accent-amber-500 bg-slate-800 h-1.5 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>

                  {/* High Cut Lowpass */}
                  <div>
                    <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-1.5">
                      <span htmlFor="highcut-slider">High Frequency Cut (LPF)</span>
                      <span className="text-slate-300">{highCut} Hz</span>
                    </div>
                    <input 
                      id="highcut-slider"
                      type="range" 
                      min="1000" 
                      max="16000" 
                      value={highCut}
                      onChange={(e) => {
                        setHighCut(Number(e.target.value));
                        triggerCustomChange();
                      }}
                      className="w-full accent-amber-500 bg-slate-800 h-1.5 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>

                  {/* Bandpass Frequency */}
                  <div className={bandpassEnabled ? 'opacity-100 transition' : 'opacity-40 pointer-events-none transition'}>
                    <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-1.5">
                      <span htmlFor="bpf-freq-slider">Squawk Peak Center Freq</span>
                      <span className="text-amber-500 font-bold">{bandpassFreq} Hz</span>
                    </div>
                    <input 
                      id="bpf-freq-slider"
                      type="range" 
                      min="400" 
                      max="3500" 
                      value={bandpassFreq}
                      onChange={(e) => {
                        setBandpassFreq(Number(e.target.value));
                        triggerCustomChange();
                      }}
                      className="w-full accent-amber-500 bg-slate-800 h-1.5 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>

                  {/* Bandpass resonance */}
                  <div className={bandpassEnabled ? 'opacity-100 transition' : 'opacity-40 pointer-events-none transition'}>
                    <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-1.5">
                      <span htmlFor="bpf-q-slider">Bandpass Selectivity (Q)</span>
                      <span className="text-slate-300">{bandpassQ.toFixed(1)}</span>
                    </div>
                    <input 
                      id="bpf-q-slider"
                      type="range" 
                      min="0.3" 
                      max="8.0" 
                      step="0.1"
                      value={bandpassQ}
                      onChange={(e) => {
                        setBandpassQ(Number(e.target.value));
                        triggerCustomChange();
                      }}
                      className="w-full accent-amber-500 bg-slate-800 h-1.5 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              {/* Group 2: Saturated warmth & LFO Wobble */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                
                {/* Vacuum Tube Distortion */}
                <div className="bg-slate-950/40 border border-slate-950 rounded-xl p-4 flex flex-col justify-between">
                  <div className="mb-2">
                    <span className="text-xs font-mono font-bold text-amber-500 block mb-1">VACUUM TUBE DRIVE</span>
                    <p className="text-[10px] text-slate-400 leading-normal">Non-linear triode valve saturation and clipping harmonics.</p>
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-1.5">
                      <span htmlFor="distortion-slider">Warmth / Saturation</span>
                      <span className="text-amber-500 font-semibold">{distortion}%</span>
                    </div>
                    <input 
                      id="distortion-slider"
                      type="range" 
                      min="0" 
                      max="100" 
                      value={distortion}
                      onChange={(e) => {
                        setDistortion(Number(e.target.value));
                        triggerCustomChange();
                      }}
                      className="w-full accent-amber-500 bg-slate-800 h-1.5 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>
                </div>

                {/* Tape wow / signal drift */}
                <div className="bg-slate-950/40 border border-slate-950 rounded-xl p-4 flex flex-col justify-between">
                  <div className="mb-2">
                    <span className="text-xs font-mono font-bold text-amber-500 block mb-1">TAPE WOW & SIGNAL FLUTTER</span>
                    <p className="text-[10px] text-slate-400 leading-normal">Analog speed instability and AM carrier signal phase drifting.</p>
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-1.5">
                      <span htmlFor="wow-slider">Pitch Wow-Flutter</span>
                      <span className="text-amber-500 font-semibold">{wowFlutter}%</span>
                    </div>
                    <input 
                      id="wow-slider"
                      type="range" 
                      min="0" 
                      max="100" 
                      value={wowFlutter}
                      onChange={(e) => {
                        setWowFlutter(Number(e.target.value));
                        triggerCustomChange();
                      }}
                      className="w-full accent-amber-500 bg-slate-800 h-1.5 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>
                </div>

              </div>

              {/* Group 3: Atmosphere (Static & Vinyl Crackle) */}
              <div className="bg-slate-950/40 border border-slate-950 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                
                {/* Radio static hiss */}
                <div>
                  <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-1.5">
                    <span htmlFor="hiss-slider">Atmospheric Radio Hiss (White/Pink)</span>
                    <span className="text-slate-300">{hissVolume}%</span>
                  </div>
                  <input 
                    id="hiss-slider"
                    type="range" 
                    min="0" 
                    max="100" 
                    value={hissVolume}
                    onChange={(e) => {
                      setHissVolume(Number(e.target.value));
                      triggerCustomChange();
                    }}
                    className="w-full accent-amber-500 bg-slate-800 h-1.5 rounded-lg appearance-none cursor-pointer"
                  />
                </div>

                {/* Vinyl Crackles */}
                <div>
                  <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-1.5">
                    <span htmlFor="crackle-slider">Vinyl Dust Pops & Crackles</span>
                    <span className="text-slate-300">{crackleVolume}%</span>
                  </div>
                  <input 
                    id="crackle-slider"
                    type="range" 
                    min="0" 
                    max="100" 
                    value={crackleVolume}
                    onChange={(e) => {
                      setCrackleVolume(Number(e.target.value));
                      triggerCustomChange();
                    }}
                    className="w-full accent-amber-500 bg-slate-800 h-1.5 rounded-lg appearance-none cursor-pointer"
                  />
                </div>

              </div>

              {/* Group 4: Acoustic Cabinet convolution Reverb */}
              <div className="bg-slate-950/40 border border-slate-950 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                
                {/* Reverb Impulse space selector */}
                <div>
                  <span className="text-xs font-mono text-slate-400 block mb-2">Vintage Reverb Room Size</span>
                  <div className="grid grid-cols-3 gap-2">
                    {(['small', 'medium', 'large'] as const).map((size) => (
                      <button
                        key={size}
                        onClick={() => {
                          setReverbSize(size);
                          triggerCustomChange();
                        }}
                        className={`py-1.5 rounded-lg font-mono text-[10px] uppercase font-bold border transition ${
                          reverbSize === size
                            ? 'bg-amber-500/15 border-amber-500 text-amber-500'
                            : 'bg-slate-900 border-slate-800 hover:border-slate-700 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {size === 'small' ? 'Wood Cabinet' : size === 'medium' ? 'Phone Booth' : 'Grand Hall'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Wet Depth Slider */}
                <div>
                  <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-1.5">
                    <span htmlFor="reverb-slider">Reverb Wetness Blend</span>
                    <span className="text-slate-300">{reverbDepth}%</span>
                  </div>
                  <input 
                    id="reverb-slider"
                    type="range" 
                    min="0" 
                    max="100" 
                    value={reverbDepth}
                    onChange={(e) => {
                      setReverbDepth(Number(e.target.value));
                      triggerCustomChange();
                    }}
                    className="w-full accent-amber-500 bg-slate-800 h-1.5 rounded-lg appearance-none cursor-pointer"
                  />
                </div>

              </div>

              {/* Real-time playback seek and action bar */}
              <div className="mt-2 border-t border-slate-800 pt-5 flex flex-col md:flex-row items-center justify-between gap-4">
                
                {/* Live Play controls */}
                <div className="flex items-center gap-3.5 w-full md:w-auto">
                  <button 
                    onClick={togglePlayPreview}
                    className={`w-12 h-12 rounded-full flex items-center justify-center transition-all shadow-md shrink-0 border ${
                      isPlaying 
                        ? 'bg-amber-500 border-amber-500 text-slate-950 hover:bg-amber-400 scale-[0.98]' 
                        : 'bg-slate-950 border-slate-800 hover:border-slate-700 text-amber-500 hover:bg-slate-900'
                    }`}
                    title={isPlaying ? 'Pause live preview' : 'Play live preview'}
                  >
                    {isPlaying ? <Pause className="w-5.5 h-5.5 fill-current" /> : <Play className="w-5.5 h-5.5 fill-current translate-x-0.5" />}
                  </button>
                  
                  <div className="flex-1 md:w-44">
                    <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono mb-1">
                      <span>Live Preview</span>
                      <span>{formatTime(currentTime)} / {formatTime(duration)}</span>
                    </div>
                    <input 
                      type="range" 
                      min="0" 
                      max={duration || 1} 
                      step="0.1"
                      value={currentTime}
                      onChange={(e) => handleSeek(Number(e.target.value))}
                      className="w-full accent-amber-500 bg-slate-800 h-1 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>
                </div>

                {/* Main render compiler button */}
                <button 
                  onClick={handleCompileWav}
                  disabled={isProcessing}
                  className="w-full md:w-auto shrink-0 px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-amber-600 disabled:opacity-60 text-slate-950 font-bold text-sm shadow-lg shadow-amber-500/10 flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  {isProcessing ? (
                    <>
                      <RefreshCw className="w-5.5 h-5.5 animate-spin" /> Compiling Lossless WAV...
                    </>
                  ) : (
                    <>
                      <RotateCcw className="w-5 h-5 text-slate-950" /> Render Vintage Audio File
                    </>
                  )}
                </button>

              </div>

            </div>

          </div>
        )}

        {/* Bottom Section - cassette tape player deck */}
        {processedAudioUrl && (
          <section 
            id="vintage-tape-deck" 
            className="bg-slate-900 border-2 border-slate-800 rounded-3xl p-6 md:p-8 shadow-2xl relative overflow-hidden transition-all duration-500"
          >
            {/* Glossy casing glass gradient */}
            <div className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/[0.015] to-white/[0.025] pointer-events-none" />

            <div className="flex items-center gap-2 mb-6 text-emerald-400 font-mono text-xs uppercase tracking-widest font-bold">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" /> Signal compiled successfully!
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              
              {/* Retro Casette visual (5 cols) */}
              <div className="lg:col-span-5 bg-slate-950 border border-slate-850 rounded-2xl p-6 shadow-inner relative flex flex-col items-center">
                
                {/* Cassette face layout */}
                <div className="w-full max-w-[280px] aspect-[1.58] bg-slate-900 border-4 border-slate-800 rounded-xl p-3 shadow-md flex flex-col justify-between relative">
                  
                  {/* Cassette label */}
                  <div className="bg-amber-500/10 border border-amber-500/20 text-center py-1.5 px-3 rounded-md">
                    <p className="text-[10px] text-amber-500 font-mono font-bold uppercase tracking-wider truncate px-1">
                      {processedName || 'RETRO SIGNAL TAPE'}
                    </p>
                    <div className="flex justify-between items-center text-[7px] text-slate-500 font-mono mt-0.5">
                      <span>NR [OFF]</span>
                      <span>HIGH-BIAS CHROME</span>
                      <span>EQ 120µs</span>
                    </div>
                  </div>

                  {/* Windows with rotating reels */}
                  <div className="bg-slate-950/90 border-2 border-slate-850 h-10 rounded-lg flex items-center justify-around relative px-4">
                    
                    {/* Left Reel spindle */}
                    <div className="relative">
                      <div className={`w-8 h-8 rounded-full border border-slate-700 bg-slate-900 flex items-center justify-center relative ${isProcessedPlaying ? 'animate-spin' : ''}`} style={{ animationDuration: '6s' }}>
                        <div className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                        <div className="absolute top-0 w-full h-px bg-slate-700/50" />
                        <div className="absolute left-0 w-px h-full bg-slate-700/50" />
                      </div>
                    </div>

                    {/* Window slot */}
                    <div className="h-2 w-10 bg-amber-500/10 border border-amber-500/20 rounded"></div>

                    {/* Right Reel spindle */}
                    <div className="relative">
                      <div className={`w-8 h-8 rounded-full border border-slate-700 bg-slate-900 flex items-center justify-center relative ${isProcessedPlaying ? 'animate-spin' : ''}`} style={{ animationDuration: '6s' }}>
                        <div className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                        <div className="absolute top-0 w-full h-px bg-slate-700/50" />
                        <div className="absolute left-0 w-px h-full bg-slate-700/50" />
                      </div>
                    </div>

                  </div>

                  {/* Tape label details bottom */}
                  <div className="flex justify-between text-[7px] text-slate-600 font-mono">
                    <span>SIDE A</span>
                    <span>MADE IN VINTAGE LAB</span>
                  </div>

                </div>

                <div className="mt-4 text-center">
                  <span className="text-[10px] text-slate-500 font-mono">CASSETTE DECK PLAYBACK MODEL</span>
                </div>

              </div>

              {/* Tape Deck Controllers (7 cols) */}
              <div className="lg:col-span-7 flex flex-col gap-6">
                
                <div>
                  <h3 className="font-bold text-lg text-slate-100 font-mono uppercase tracking-wider mb-1">PROCESSED AUDIO OUTPUT</h3>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Your customized physical EQ and atmospheric filters are rendered directly into CD-quality 
                    lossless linear PCM. This format preserves the absolute raw warmth and static effects you configured.
                  </p>
                </div>

                {/* HTML5 audio node */}
                <audio 
                  ref={processedAudioRef}
                  src={processedAudioUrl}
                  onTimeUpdate={handleProcessedTimeUpdate}
                  onLoadedMetadata={handleProcessedLoadedMetadata}
                  onEnded={handleProcessedEnded}
                  onPlay={() => setIsProcessedPlaying(true)}
                  onPause={() => setIsProcessedPlaying(false)}
                  className="hidden"
                />

                {/* Custom Processed Tape Controls */}
                <div className="bg-slate-950/60 border border-slate-850 rounded-2xl p-5 shadow-inner">
                  
                  {/* Timeline progress slider */}
                  <div className="mb-4">
                    <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-1.5">
                      <span className="text-emerald-400 font-bold">16-bit 44.1kHz Stereo Lossless WAV</span>
                      <span>{formatTime(processedCurrentTime)} / {formatTime(processedDuration)}</span>
                    </div>
                    <input 
                      type="range" 
                      min="0" 
                      max={processedDuration || 1} 
                      step="0.05"
                      value={processedCurrentTime}
                      onChange={(e) => handleProcessedSeek(Number(e.target.value))}
                      className="w-full accent-emerald-400 bg-slate-800 h-1.5 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>

                  {/* Controls & local download */}
                  <div className="flex flex-col sm:flex-row items-center gap-4">
                    
                    {/* Play/Pause custom button */}
                    <button 
                      onClick={toggleProcessedPlay}
                      className={`w-full sm:w-auto px-6 py-3 rounded-xl font-bold text-sm transition flex items-center justify-center gap-2 border shadow ${
                        isProcessedPlaying
                          ? 'bg-emerald-500 border-emerald-500 text-slate-950 hover:bg-emerald-400'
                          : 'bg-slate-900 border-slate-800 hover:border-slate-700 text-emerald-400 hover:bg-slate-850'
                      }`}
                    >
                      {isProcessedPlaying ? <Pause className="w-4.5 h-4.5 fill-current" /> : <Play className="w-4.5 h-4.5 fill-current translate-x-0.5" />}
                      {isProcessedPlaying ? 'Pause Tape Playback' : 'Listen to Retro Audio'}
                    </button>

                    {/* Download Local File */}
                    {processedBlob && (
                      <a 
                        href={processedAudioUrl} 
                        download={processedName}
                        className="w-full sm:flex-1 py-3 px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-amber-500/10 cursor-pointer"
                      >
                        <Download className="w-5 h-5 text-slate-950" /> 
                        <span>Download High-Fidelity WAV</span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-950/10 border border-slate-950/5 ml-auto hidden sm:inline">
                          {(processedBlob.size / (1024 * 1024)).toFixed(2)} MB
                        </span>
                      </a>
                    )}

                  </div>

                </div>

              </div>

            </div>
          </section>
        )}

      </main>
    </div>
  );
}
